import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import rateLimit from '@fastify/rate-limit';

import { InMemoryKeyStore, type KeyStore } from './keystore.js';
import { lookupCnpjWithFallback, isValidCnpj, stripNonDigits } from './engines/cnpj.js';
import { searchPncp } from './engines/pncp.js';
import { searchGupy } from './engines/gupy.js';
import { searchQuintoAndar } from './engines/quintoandar.js';
import { fetchJobs } from './engines/jobs.js';
import { itemsToCsv, parseFiscalXml, validateAndDecodeAccessKey } from './engines/nfe.js';
import {
    calculateBrazilBusinessDays,
    calculateMonetaryCorrection,
    fetchBcbIndicatorsSnapshot,
    fetchBcbPtax,
    fetchBcbSeries,
    getBrazilNationalHolidays,
} from './engines/bcb.js';

const API_KEY_HEADER = 'x-api-key';
const RAPIDAPI_PROXY_SECRET_HEADER = 'x-rapidapi-proxy-secret';

function readHeader(req: FastifyRequest, name: string): string | undefined {
    const raw = req.headers[name];
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
    if (Array.isArray(raw) && raw[0]?.trim()) return raw[0].trim();
    return undefined;
}

function getApiKey(req: FastifyRequest): string | undefined {
    return readHeader(req, API_KEY_HEADER) ?? readHeader(req, RAPIDAPI_PROXY_SECRET_HEADER);
}

export interface BuildServerOptions {
    keyStore?: KeyStore & { hasQuotaLeft?: (key: string) => boolean };
}

export async function buildServer(opts: BuildServerOptions = {}): Promise<FastifyInstance> {
    const keyStore = opts.keyStore ?? new InMemoryKeyStore();
    // Map our shim's level names to pino-valid ones ("warning" -> "warn").
    const rawLevel = (process.env.LOG_LEVEL ?? 'info').toLowerCase();
    const pinoLevel = rawLevel === 'warning' ? 'warn' : rawLevel;
    const app = Fastify({
        logger: { level: pinoLevel },
        trustProxy: true,
        bodyLimit: 1_048_576, // 1 MiB max body (protects XML parser & JSON payloads)
        // `example` is an OpenAPI doc keyword, not a JSON-Schema validation one;
        // register it as a no-op so ajv strict mode keeps it in the spec instead of throwing.
        ajv: { customOptions: { keywords: ['example'] } },
    });

    // Accept raw XML payloads directly on /v1/nfe/parse in addition to JSON { xml: "..." }
    for (const mime of ['application/xml', 'text/xml', 'text/plain']) {
        app.addContentTypeParser(mime, { parseAs: 'string', bodyLimit: 1_048_576 }, (_req, body, done) => {
            done(null, body);
        });
    }

    // ---------------------------------------------------------------- OpenAPI
    await app.register(swagger, {
        openapi: {
            openapi: '3.1.0',
            info: {
                title: 'Brazil Data API — 5 pure-HTTP Brazilian sources',
                description:
                    'Unified, agent-friendly REST gateway over five pure-HTTP Brazilian data sources: '
                    + 'company registry (CNPJ + QSA), public procurement (PNCP licitações), tech jobs (Gupy), '
                    + 'real-estate listings (QuintoAndar) and freelance projects (Workana + 99Freelas). '
                    + 'Authenticate with an `x-api-key` header on every `/v1/*` endpoint.',
                version: '1.0.0',
                contact: { name: 'Brazil Data API' },
            },
            servers: [{ url: '/', description: 'This server' }],
            components: {
                securitySchemes: {
                    apiKey: { type: 'apiKey', name: API_KEY_HEADER, in: 'header' },
                },
            },
            security: [{ apiKey: [] }],
            tags: [
                { name: 'cnpj', description: 'Brazilian company registry enrichment' },
                { name: 'pncp', description: 'Public procurement (licitações)' },
                { name: 'gupy', description: 'Tech & corporate job postings' },
                { name: 'quintoandar', description: 'Rental & sale real-estate listings' },
                { name: 'jobs', description: 'Freelance projects (Workana + 99Freelas)' },
                { name: 'nfe', description: 'Brazilian fiscal XML parser (NF-e, NFC-e, CT-e + IBS/CBS) & 44-digit key validator' },
                { name: 'bcb', description: 'Central Bank of Brazil (Selic, IPCA, IGP-M, CDI, PTAX), monetary correction & business days' },
                { name: 'meta', description: 'Health & usage' },
            ],
        },
    });

    const exposeDocs = process.env.EXPOSE_DOCS === 'true' || (process.env.NODE_ENV ?? 'development') !== 'production';
    if (exposeDocs) {
        await app.register(swaggerUi, {
            routePrefix: '/docs',
            uiConfig: { docExpansion: 'list', deepLinking: true },
        });
    }

    // ------------------------------------------------------ Security headers
    app.addHook('onSend', async (_req, reply, payload) => {
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('X-Frame-Options', 'DENY');
        reply.header('Referrer-Policy', 'no-referrer');
        reply.header('Cache-Control', 'no-store');
        return payload;
    });

    // ------------------------------------------------------------ Rate limit
    await app.register(rateLimit, {
        global: true,
        keyGenerator: (req) => getApiKey(req) ?? req.ip,
        max: async (req) => {
            const key = getApiKey(req);
            if (!key) return 30;
            const quota = await keyStore.getQuota(key);
            return quota?.rateMax ?? 30;
        },
        timeWindow: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
        addHeadersOnExceeding: { 'x-ratelimit-limit': true, 'x-ratelimit-remaining': true },
    });

    // ------------------------------------------------------- Auth + metering
    app.addHook('onRequest', async (req, reply) => {
        if (!req.url.startsWith('/v1')) return; // only /v1/* is protected

        const key = getApiKey(req);
        if (!key || !(await keyStore.isValid(key))) {
            reply.code(401).send({
                error: 'unauthorized',
                message: `Missing or invalid API key. Send it in the "${API_KEY_HEADER}" header.`,
            });
            return reply;
        }

        // Monthly quota enforcement (usage endpoint itself is not billed/capped).
        const isUsageEndpoint = req.url.startsWith('/v1/usage');
        if (!isUsageEndpoint) {
            const quota = await keyStore.getQuota(key);
            if (quota && quota.monthlyLimit !== null && quota.used >= quota.monthlyLimit) {
                reply.code(429).send({
                    error: 'quota_exceeded',
                    message: `Monthly quota of ${quota.monthlyLimit} requests reached for plan "${quota.plan}".`,
                });
                return reply;
            }
            await keyStore.recordUsage(key);
        }
        return undefined;
    });

    // ------------------------------------------------------------- Error map
    app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
        const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 502;
        req.log.error({ err }, 'request failed');
        const isProd = (process.env.NODE_ENV ?? 'development') === 'production';
        reply.code(status).send({
            error: status === 400 ? 'bad_request' : status === 429 ? 'rate_limited' : 'upstream_error',
            message: isProd && status >= 500 ? 'Upstream data source error. Please retry.' : err.message,
        });
    });

    // --------------------------------------------------------------- Schemas
    const errorResponse = {
        type: 'object',
        properties: { error: { type: 'string' }, message: { type: 'string' } },
    };

    // ------------------------------------------------------------- /health
    app.get(
        '/health',
        {
            schema: {
                tags: ['meta'],
                summary: 'Liveness probe (no auth)',
                security: [],
                response: {
                    200: {
                        type: 'object',
                        properties: {
                            status: { type: 'string', example: 'ok' },
                            uptimeSeconds: { type: 'number', example: 123.4 },
                            sources: { type: 'array', items: { type: 'string' }, example: ['cnpj', 'pncp', 'gupy', 'quintoandar', 'jobs', 'nfe', 'bcb'] },
                            timestamp: { type: 'string', example: '2026-12-29T18:00:00.000Z' },
                        },
                    },
                },
            },
        },
        async () => ({
            status: 'ok',
            uptimeSeconds: Number(process.uptime().toFixed(1)),
            sources: ['cnpj', 'pncp', 'gupy', 'quintoandar', 'jobs', 'nfe', 'bcb'],
            timestamp: new Date().toISOString(),
        }),
    );

    // ------------------------------------------------------------- /v1/usage
    app.get(
        '/v1/usage',
        {
            schema: {
                tags: ['meta'],
                summary: 'Usage & quota for the calling API key',
                security: [{ apiKey: [] }],
                response: {
                    200: {
                        type: 'object',
                        properties: {
                            plan: { type: 'string', example: 'basic' },
                            used: { type: 'number', example: 12 },
                            monthlyLimit: { type: ['number', 'null'], example: 1000 },
                            remaining: { type: ['number', 'null'], example: 988 },
                            rateMax: { type: 'number', example: 60 },
                            rateWindowMs: { type: 'number', example: 60000 },
                        },
                    },
                    401: errorResponse,
                },
            },
        },
        async (req, reply) => {
            const key = getApiKey(req)!;
            const quota = await keyStore.getQuota(key);
            if (!quota) return reply.code(401).send({ error: 'unauthorized', message: 'Unknown key.' });
            return {
                plan: quota.plan,
                used: quota.used,
                monthlyLimit: quota.monthlyLimit,
                remaining: quota.monthlyLimit === null ? null : Math.max(0, quota.monthlyLimit - quota.used),
                rateMax: quota.rateMax,
                rateWindowMs: quota.rateWindowMs,
            };
        },
    );

    // ------------------------------------------------------------- /v1/cnpj
    app.get<{ Params: { cnpj: string } }>(
        '/v1/cnpj/:cnpj',
        {
            schema: {
                tags: ['cnpj'],
                summary: 'Enrich a Brazilian CNPJ (company + QSA / partners)',
                description:
                    'Looks up a 14-digit CNPJ through a resilient source cascade '
                    + '(BrasilAPI → CNPJ.ws → MinhaReceita → ReceitaWS) and returns a normalized company record.',
                params: {
                    type: 'object',
                    required: ['cnpj'],
                    properties: {
                        cnpj: { type: 'string', description: 'CNPJ, digits only or formatted', example: '33000167000101' },
                    },
                },
                response: {
                    200: {
                        type: 'object',
                        additionalProperties: true,
                        example: {
                            cnpj: '33000167000101',
                            cnpjFormatted: '33.000.167/0001-01',
                            source: 'brasilapi',
                            razaoSocial: 'PETROLEO BRASILEIRO S A PETROBRAS',
                            nomeFantasia: 'PETROBRAS',
                            situacaoCadastral: 'ATIVA',
                            porte: 'DEMAIS',
                            capitalSocial: 205431960490.52,
                            socios: [{ nome: 'EXEMPLO', qualificacao: 'Diretor', dataEntrada: '2021-01-01', cpfCnpj: null, faixaEtaria: null }],
                            enrichedAt: '2026-12-29T18:00:00.000Z',
                        },
                    },
                    400: errorResponse,
                    404: errorResponse,
                },
            },
        },
        async (req, reply) => {
            const digits = stripNonDigits(req.params.cnpj);
            if (!isValidCnpj(digits)) {
                return reply.code(400).send({ error: 'bad_request', message: `Invalid CNPJ: "${req.params.cnpj}". Expected 14 valid digits.` });
            }
            const result = await lookupCnpjWithFallback(digits);
            if (!result.record) {
                return reply.code(404).send({
                    error: 'not_found',
                    message: `No data for CNPJ ${digits}. Attempted: ${result.attemptedSources.join(', ')}.`,
                });
            }
            return result.record;
        },
    );

    // ------------------------------------------------------------- /v1/pncp
    app.get<{
        Querystring: { dataInicial?: string; dataFinal?: string; modalidade?: number; pagina?: number; tamanhoPagina?: number; uf?: string };
    }>(
        '/v1/pncp',
        {
            schema: {
                tags: ['pncp'],
                summary: 'Search public procurement notices (PNCP licitações)',
                description:
                    'Queries pncp.gov.br for published procurement notices. Dates are YYYYMMDD (default: last 30 days). '
                    + 'Modalidade defaults to 6 (Pregão Eletrônico). The upstream gov API is slow (3–24s); this endpoint uses a 30s timeout + retries.',
                querystring: {
                    type: 'object',
                    properties: {
                        dataInicial: { type: 'string', description: 'Start date YYYYMMDD', example: '20261201' },
                        dataFinal: { type: 'string', description: 'End date YYYYMMDD', example: '20261229' },
                        modalidade: { type: 'integer', description: 'codigoModalidadeContratacao (6 = Pregão Eletrônico)', example: 6 },
                        pagina: { type: 'integer', minimum: 1, default: 1 },
                        tamanhoPagina: { type: 'integer', minimum: 10, maximum: 50, default: 10 },
                        uf: { type: 'string', description: '2-letter state code filter', example: 'SP' },
                    },
                },
                response: {
                    200: {
                        type: 'object',
                        additionalProperties: true,
                        example: {
                            dataInicial: '20261201',
                            dataFinal: '20261229',
                            modalidadeId: 6,
                            pagina: 1,
                            tamanhoPagina: 10,
                            totalRegistros: 48213,
                            totalPaginas: 4822,
                            count: 10,
                            tenders: [{ numeroControlePNCP: '00000000000000-1-000001/2026', objetoCompra: 'Aquisição de material', valorTotalEstimado: 125000.0, ufSigla: 'SP', pncpUrl: 'https://pncp.gov.br/app/editais/...' }],
                        },
                    },
                    400: errorResponse,
                },
            },
        },
        async (req) => {
            return searchPncp({
                dataInicial: req.query.dataInicial,
                dataFinal: req.query.dataFinal,
                modalidade: req.query.modalidade !== undefined ? Number(req.query.modalidade) : undefined,
                pagina: req.query.pagina !== undefined ? Number(req.query.pagina) : undefined,
                tamanhoPagina: req.query.tamanhoPagina !== undefined ? Number(req.query.tamanhoPagina) : undefined,
                uf: req.query.uf,
            });
        },
    );

    // ------------------------------------------------------------- /v1/gupy
    app.get<{ Querystring: { q?: string; jobName?: string; limit?: number; offset?: number } }>(
        '/v1/gupy',
        {
            schema: {
                tags: ['gupy'],
                summary: 'Search Gupy job postings',
                description: 'Searches portal.gupy.io for job openings by free-text term.',
                querystring: {
                    type: 'object',
                    properties: {
                        q: { type: 'string', description: 'Search term (alias: jobName)', example: 'desenvolvedor' },
                        jobName: { type: 'string', description: 'Alias of q', example: 'desenvolvedor' },
                        limit: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
                        offset: { type: 'integer', minimum: 0, default: 0 },
                    },
                },
                response: {
                    200: {
                        type: 'object',
                        additionalProperties: true,
                        example: {
                            searchTerm: 'desenvolvedor',
                            limit: 10,
                            offset: 0,
                            total: 3120,
                            count: 10,
                            jobs: [{ id: 123456, name: 'Desenvolvedor(a) Backend', companyName: 'Empresa X', city: 'São Paulo', state: 'São Paulo', workplaceType: 'remote', isRemote: true, jobUrl: 'https://empresax.gupy.io/jobs/123456' }],
                        },
                    },
                },
            },
        },
        async (req) =>
            searchGupy({
                q: req.query.q ?? req.query.jobName ?? 'desenvolvedor',
                limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
                offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
            }),
    );

    // ------------------------------------------------------- /v1/quintoandar
    app.get<{ Querystring: { location?: string; businessContext?: string; pageSize?: number; offset?: number } }>(
        '/v1/quintoandar',
        {
            schema: {
                tags: ['quintoandar'],
                summary: 'Search QuintoAndar real-estate listings',
                description: 'Resolves a location slug and returns rental or sale listings for that area.',
                querystring: {
                    type: 'object',
                    properties: {
                        location: { type: 'string', description: 'Location slug', example: 'sao-paulo-sp-brasil' },
                        businessContext: { type: 'string', enum: ['RENT', 'SALE'], default: 'RENT' },
                        pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
                        offset: { type: 'integer', minimum: 0, default: 0 },
                    },
                },
                response: {
                    200: {
                        type: 'object',
                        additionalProperties: true,
                        example: {
                            locationSlug: 'sao-paulo-sp-brasil',
                            businessContext: 'RENT',
                            listingType: 'rent',
                            pageSize: 20,
                            offset: 0,
                            total: 54210,
                            count: 20,
                            listings: [{ id: '894512', rentPrice: 2500, totalCost: 3200, area: 65, bedrooms: 2, neighbourhood: 'Pinheiros', city: 'São Paulo', url: 'https://www.quintoandar.com.br/imovel/894512/alugar' }],
                        },
                    },
                    502: errorResponse,
                },
            },
        },
        async (req) =>
            searchQuintoAndar({
                location: req.query.location,
                businessContext: req.query.businessContext,
                pageSize: req.query.pageSize !== undefined ? Number(req.query.pageSize) : undefined,
                offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
            }),
    );

    // ------------------------------------------------------------- /v1/jobs
    app.get<{ Querystring: { source?: string; category?: string; page?: number } }>(
        '/v1/jobs',
        {
            schema: {
                tags: ['jobs'],
                summary: 'Search freelance projects (Workana + 99Freelas)',
                description:
                    'Fetches one page of freelance projects. `source=both` (default) merges Workana (HTTP/2 JSON) and 99Freelas (HTML).',
                querystring: {
                    type: 'object',
                    properties: {
                        source: { type: 'string', enum: ['workana', '99freelas', 'both'], default: 'both' },
                        category: { type: 'string', description: 'Platform-specific category slug', example: 'it-programming' },
                        page: { type: 'integer', minimum: 1, default: 1 },
                    },
                },
                response: {
                    200: {
                        type: 'object',
                        additionalProperties: true,
                        example: {
                            source: 'both',
                            category: null,
                            page: 1,
                            count: 42,
                            bySource: { workana: 20, '99freelas': 22 },
                            errors: [],
                            jobs: [{ source: 'workana', id: 'projeto-exemplo', title: 'Desenvolver API REST', budget: 'R$ 1.000', proposalsCount: 5, competitionLevel: 'low', url: 'https://www.workana.com/job/projeto-exemplo' }],
                        },
                    },
                },
            },
        },
        async (req) =>
            fetchJobs({
                source: req.query.source,
                category: req.query.category,
                page: req.query.page !== undefined ? Number(req.query.page) : undefined,
            }),
    );

    // ------------------------------------------------------------- /v1/nfe/validate-key/:key
    app.get<{ Params: { key: string } }>(
        '/v1/nfe/validate-key/:key',
        {
            schema: {
                tags: ['nfe'],
                summary: 'Validate & decode a 44-digit Brazilian fiscal Access Key (NF-e / NFC-e / CT-e / MDF-e)',
                description:
                    'Validates the Mod-11 check digit and issuer CNPJ of any 44-digit Brazilian electronic invoice access key '
                    + 'and decodes state (UF), issue month, model, series, document number and emission type.',
                params: {
                    type: 'object',
                    required: ['key'],
                    properties: {
                        key: {
                            type: 'string',
                            description: '44-digit access key (spaces/punctuation ignored)',
                            example: '35261233000167000101550010000001231000000124',
                        },
                    },
                },
                response: {
                    200: { type: 'object', additionalProperties: true },
                    401: errorResponse,
                },
            },
        },
        async (req) => validateAndDecodeAccessKey(req.params.key),
    );

    // ------------------------------------------------------------- /v1/nfe/parse
    app.post<{
        Querystring: { format?: 'json' | 'csv'; includeItems?: boolean };
        Body: string | { xml?: string; format?: 'json' | 'csv'; includeItems?: boolean };
    }>(
        '/v1/nfe/parse',
        {
            schema: {
                tags: ['nfe'],
                summary: 'Parse Brazilian NF-e / NFC-e / CT-e XML to normalized JSON or CSV (stateless, XXE-safe)',
                description:
                    'Accepts raw XML (application/xml or text/xml) or JSON `{ "xml": "..." }`. '
                    + 'Extracts identification, issuer, recipient, items (NCM/CFOP/ICMS/IPI/PIS/COFINS + 2026 Tax Reform IBS/CBS/IS), '
                    + 'totals, payments, transport, protocol, Mod-11 key validation and consistency warnings. '
                    + 'Zero fiscal data is persisted.',
                querystring: {
                    type: 'object',
                    properties: {
                        format: { type: 'string', enum: ['json', 'csv'], default: 'json' },
                        includeItems: { type: 'boolean', default: true },
                    },
                },
                response: {
                    200: { type: ['object', 'string'], additionalProperties: true },
                    400: errorResponse,
                    401: errorResponse,
                },
            },
        },
        async (req, reply) => {
            let xml = '';
            let format: 'json' | 'csv' = req.query.format ?? 'json';
            let includeItems = req.query.includeItems !== false;

            if (typeof req.body === 'string') {
                xml = req.body;
            } else if (req.body && typeof req.body === 'object') {
                xml = typeof req.body.xml === 'string' ? req.body.xml : '';
                if (req.body.format === 'csv' || req.body.format === 'json') format = req.body.format;
                if (typeof req.body.includeItems === 'boolean') includeItems = req.body.includeItems;
            }

            if (!xml.trim()) {
                return reply.code(400).send({
                    error: 'bad_request',
                    message: 'Missing XML payload. Send raw XML (Content-Type: application/xml) or JSON { "xml": "<nfeProc>...</nfeProc>" }.',
                });
            }

            const parsed = parseFiscalXml(xml, { includeItems: format === 'csv' ? true : includeItems });
            if (format === 'csv') {
                const items = Array.isArray(parsed.items) ? (parsed.items as Array<Record<string, unknown>>) : [];
                const csv = itemsToCsv(typeof parsed.accessKey === 'string' ? parsed.accessKey : null, items);
                reply.header('Content-Type', 'text/csv; charset=utf-8');
                return csv;
            }
            return parsed;
        },
    );

    // ------------------------------------------------------------- /v1/bcb/indicators
    app.get(
        '/v1/bcb/indicators',
        {
            schema: {
                tags: ['bcb'],
                summary: 'Consolidated Brazil macro snapshot (Selic, IPCA, IGP-M, INPC, CDI, PTAX USD/BRL)',
                description:
                    'Returns the latest official Central Bank of Brazil (BCB) indicators and 12-month compounded inflation rates in a single call.',
                response: {
                    200: { type: 'object', additionalProperties: true },
                    401: errorResponse,
                },
            },
        },
        async () => fetchBcbIndicatorsSnapshot(),
    );

    // ------------------------------------------------------------- /v1/bcb/series/:indicator
    app.get<{
        Params: { indicator: string };
        Querystring: { startDate?: string; endDate?: string; last?: number };
    }>(
        '/v1/bcb/series/:indicator',
        {
            schema: {
                tags: ['bcb'],
                summary: 'Historical Central Bank of Brazil (SGS) macroeconomic series',
                description:
                    'Queries official BCB SGS series by slug (selic, selic_mensal, selic_diaria, ipca, ipca_15, igpm, inpc, cdi, cdi_mensal, tr) or numeric SGS code.',
                params: {
                    type: 'object',
                    required: ['indicator'],
                    properties: {
                        indicator: { type: 'string', example: 'ipca' },
                    },
                },
                querystring: {
                    type: 'object',
                    properties: {
                        startDate: { type: 'string', description: 'YYYY-MM-DD', example: '2026-01-01' },
                        endDate: { type: 'string', description: 'YYYY-MM-DD', example: '2026-12-01' },
                        last: { type: 'integer', minimum: 1, maximum: 120, default: 12 },
                    },
                },
                response: {
                    200: { type: 'object', additionalProperties: true },
                    400: errorResponse,
                    401: errorResponse,
                },
            },
        },
        async (req) =>
            fetchBcbSeries({
                indicator: req.params.indicator,
                startDate: req.query.startDate,
                endDate: req.query.endDate,
                last: req.query.last !== undefined ? Number(req.query.last) : undefined,
            }),
    );

    // ------------------------------------------------------------- /v1/bcb/ptax
    app.get<{
        Querystring: { currency?: string; date?: string; startDate?: string; endDate?: string };
    }>(
        '/v1/bcb/ptax',
        {
            schema: {
                tags: ['bcb'],
                summary: 'Official Central Bank of Brazil PTAX exchange rate (USD, EUR, GBP, etc. vs BRL)',
                description:
                    'Fetches official BCB PTAX closing buy/sell rates for a specific date (with automatic fallback to previous business day) or a date range.',
                querystring: {
                    type: 'object',
                    properties: {
                        currency: { type: 'string', default: 'USD', example: 'USD' },
                        date: { type: 'string', description: 'YYYY-MM-DD', example: '2026-12-29' },
                        startDate: { type: 'string', description: 'YYYY-MM-DD (range mode)' },
                        endDate: { type: 'string', description: 'YYYY-MM-DD (range mode)' },
                    },
                },
                response: {
                    200: { type: 'object', additionalProperties: true },
                    400: errorResponse,
                    401: errorResponse,
                },
            },
        },
        async (req) =>
            fetchBcbPtax({
                currency: req.query.currency,
                date: req.query.date,
                startDate: req.query.startDate,
                endDate: req.query.endDate,
            }),
    );

    // ------------------------------------------------------------- /v1/bcb/monetary-correction
    app.get<{
        Querystring: {
            amount: number;
            index?: string;
            startDate: string;
            endDate: string;
            interestMonthlyPct?: number;
            interestMode?: 'simple' | 'compound';
        };
    }>(
        '/v1/bcb/monetary-correction',
        {
            schema: {
                tags: ['bcb'],
                summary: 'Brazilian monetary correction calculator (IPCA, IGP-M, INPC, Selic, CDI, TR) + optional interest',
                description:
                    'Compounds an original BRL amount across an official Central Bank of Brazil monthly index between startDate and endDate, with optional monthly simple or compound interest and auditable monthly breakdown.',
                querystring: {
                    type: 'object',
                    required: ['amount', 'startDate', 'endDate'],
                    properties: {
                        amount: { type: 'number', example: 10000 },
                        index: { type: 'string', enum: ['ipca', 'igpm', 'inpc', 'selic', 'cdi', 'tr'], default: 'ipca' },
                        startDate: { type: 'string', description: 'YYYY-MM-DD', example: '2026-01-01' },
                        endDate: { type: 'string', description: 'YYYY-MM-DD', example: '2026-11-30' },
                        interestMonthlyPct: { type: 'number', minimum: 0, maximum: 50, default: 0, example: 1 },
                        interestMode: { type: 'string', enum: ['simple', 'compound'], default: 'simple' },
                    },
                },
                response: {
                    200: { type: 'object', additionalProperties: true },
                    400: errorResponse,
                    401: errorResponse,
                },
            },
        },
        async (req) =>
            calculateMonetaryCorrection({
                amount: Number(req.query.amount),
                index: req.query.index ?? 'ipca',
                startDate: req.query.startDate,
                endDate: req.query.endDate,
                interestMonthlyPct:
                    req.query.interestMonthlyPct !== undefined ? Number(req.query.interestMonthlyPct) : undefined,
                interestMode: req.query.interestMode,
            }),
    );

    // ------------------------------------------------------------- /v1/bcb/business-days
    app.get<{
        Querystring: {
            startDate?: string;
            endDate?: string;
            addDays?: number;
            year?: number;
            includeAnbima?: boolean;
        };
    }>(
        '/v1/bcb/business-days',
        {
            schema: {
                tags: ['bcb'],
                summary: 'Brazilian business days calculator & national/ANBIMA banking holidays',
                description:
                    'List Brazilian national/ANBIMA holidays for a `year`, count business days between `startDate` and `endDate`, or shift `startDate` by `addDays` business days.',
                querystring: {
                    type: 'object',
                    properties: {
                        startDate: { type: 'string', description: 'YYYY-MM-DD', example: '2026-12-20' },
                        endDate: { type: 'string', description: 'YYYY-MM-DD', example: '2027-01-10' },
                        addDays: { type: 'integer', description: 'Add N business days to startDate', example: 5 },
                        year: { type: 'integer', minimum: 1990, maximum: 2100, description: 'Return holiday calendar for year' },
                        includeAnbima: { type: 'boolean', default: true, description: 'Include Carnaval & Corpus Christi (ANBIMA/Febraban)' },
                    },
                },
                response: {
                    200: { type: 'object', additionalProperties: true },
                    400: errorResponse,
                    401: errorResponse,
                },
            },
        },
        async (req, reply) => {
            const includeAnbima = req.query.includeAnbima !== false;
            if (req.query.year !== undefined && !req.query.startDate) {
                const year = Number(req.query.year);
                const holidays = getBrazilNationalHolidays(year, includeAnbima);
                return {
                    year,
                    calendar: includeAnbima ? 'brazil_banking_anbima' : 'brazil_national_statutory',
                    count: holidays.length,
                    holidays,
                };
            }
            if (!req.query.startDate) {
                return reply.code(400).send({
                    error: 'bad_request',
                    message: 'Provide either "year" (holiday list) or "startDate" with "endDate" or "addDays".',
                });
            }
            return calculateBrazilBusinessDays({
                startDate: req.query.startDate,
                endDate: req.query.endDate,
                addDays: req.query.addDays !== undefined ? Number(req.query.addDays) : undefined,
                includeAnbima,
            });
        },
    );

    // Expose the raw OpenAPI document at /openapi.json only when docs are enabled
    if (exposeDocs) {
        app.get('/openapi.json', { schema: { hide: true } as never }, async () => app.swagger());
    }

    return app;
}
