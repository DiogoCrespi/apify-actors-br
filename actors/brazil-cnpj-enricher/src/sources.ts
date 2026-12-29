import { log } from 'apify';
import {
    buildLogradouro,
    cleanString,
    deduplicatePhones,
    formatCep,
    formatCnae,
    formatCnpj,
    normalizeDateIso,
    parseNumber,
} from './cnpj.js';
import type { CnaeItem, CnpjSourceName, EnrichedCnpjRecord, SocioNormalizado } from './types.js';

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RETRIES_PER_SOURCE = 2;

const DEFAULT_HEADERS: Record<string, string> = {
    'User-Agent': 'BrazilCnpjEnricher-ApifyActor/1.0 (+https://apify.com)',
    Accept: 'application/json',
};

/**
 * Tracks rate-limit cooldown timestamps per source so workers skip cooled-down
 * providers immediately and fall through to healthy providers.
 */
const sourceCooldownUntil = new Map<CnpjSourceName, number>();

/**
 * Minimum spacing (ms) between requests for rate-limited public providers.
 */
const SOURCE_MIN_INTERVAL_MS: Partial<Record<CnpjSourceName, number>> = {
    cnpjws: 21_000,    // publica.cnpj.ws allows 3 req/min on free tier
    receitaws: 21_000, // receitaws.com.br allows 3 req/min on free tier
};

const sourceLastRequestAt = new Map<CnpjSourceName, number>();

export const SOURCE_ORDER: readonly CnpjSourceName[] = [
    'brasilapi',
    'cnpjws',
    'minhareceita',
    'receitaws',
] as const;

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSourceUrl(source: CnpjSourceName, cnpj14: string): string {
    switch (source) {
        case 'brasilapi':
            return `https://brasilapi.com.br/api/cnpj/v1/${cnpj14}`;
        case 'cnpjws':
            return `https://publica.cnpj.ws/cnpj/${cnpj14}`;
        case 'minhareceita':
            return `https://minhareceita.org/${cnpj14}`;
        case 'receitaws':
            return `https://receitaws.com.br/v1/cnpj/${cnpj14}`;
    }
}

class HttpSourceError extends Error {
    constructor(
        message: string,
        public readonly status: number,
        public readonly retryable: boolean,
        public readonly rateLimited: boolean = false,
        public readonly retryAfterMs?: number,
    ) {
        super(message);
        this.name = 'HttpSourceError';
    }
}

async function fetchJsonWithRetry(source: CnpjSourceName, cnpj14: string): Promise<Record<string, unknown>> {
    const now = Date.now();
    const cooldownUntil = sourceCooldownUntil.get(source) ?? 0;
    if (now < cooldownUntil) {
        throw new HttpSourceError(
            `${source} is in rate-limit cooldown for ${cooldownUntil - now}ms`,
            429,
            false,
            true,
        );
    }

    const minInterval = SOURCE_MIN_INTERVAL_MS[source];
    if (minInterval) {
        const lastAt = sourceLastRequestAt.get(source) ?? 0;
        const elapsed = now - lastAt;
        if (lastAt > 0 && elapsed < minInterval) {
            // Respect public provider rate limit: mark short cooldown and let fallback proceed
            throw new HttpSourceError(
                `${source} throttled locally to respect public 3 req/min limit (${minInterval - elapsed}ms remaining)`,
                429,
                false,
                true,
            );
        }
    }

    const url = getSourceUrl(source, cnpj14);
    let lastError: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES_PER_SOURCE; attempt++) {
        try {
            sourceLastRequestAt.set(source, Date.now());
            const response = await fetch(url, {
                method: 'GET',
                headers: DEFAULT_HEADERS,
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });

            if (response.status === 429) {
                const retryAfterHeader = response.headers.get('retry-after');
                const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
                const cooldownMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
                    ? Math.min(retryAfterSec * 1000, 120_000)
                    : 60_000;
                sourceCooldownUntil.set(source, Date.now() + cooldownMs);
                throw new HttpSourceError(
                    `${source} returned HTTP 429 (cooldown ${cooldownMs}ms)`,
                    429,
                    false,
                    true,
                    cooldownMs,
                );
            }

            if (response.status === 404 || response.status === 400) {
                const body = await response.text().catch(() => '');
                throw new HttpSourceError(
                    `${source} returned HTTP ${response.status}: ${body.slice(0, 180)}`,
                    response.status,
                    false,
                );
            }

            if (response.status >= 500 || response.status === 408) {
                throw new HttpSourceError(
                    `${source} returned HTTP ${response.status}`,
                    response.status,
                    true,
                );
            }

            if (!response.ok) {
                throw new HttpSourceError(
                    `${source} returned unexpected HTTP ${response.status}`,
                    response.status,
                    false,
                );
            }

            const payload = (await response.json()) as Record<string, unknown>;

            // ReceitaWS returns HTTP 200 with { status: "ERROR", message: "..." }
            if (source === 'receitaws' && payload.status === 'ERROR') {
                const msg = String(payload.message ?? 'Unknown ReceitaWS error');
                const isRateMsg = /too many requests|limite/i.test(msg);
                if (isRateMsg) {
                    sourceCooldownUntil.set(source, Date.now() + 60_000);
                }
                throw new HttpSourceError(`receitaws ERROR: ${msg}`, isRateMsg ? 429 : 404, false, isRateMsg);
            }

            return payload;
        } catch (err) {
            lastError = err;
            const isRetryable = err instanceof HttpSourceError
                ? err.retryable
                : true; // Network error / timeout / AbortError

            if (!isRetryable || attempt === MAX_RETRIES_PER_SOURCE) {
                throw err;
            }

            const backoffMs = 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
            log.debug(`Retrying ${source} for ${cnpj14} in ${backoffMs}ms (attempt ${attempt + 1}/${MAX_RETRIES_PER_SOURCE})`);
            await sleep(backoffMs);
        }
    }

    throw lastError;
}

function normalizeBrasilApiOrMinhaReceita(
    source: 'brasilapi' | 'minhareceita',
    cnpj14: string,
    data: Record<string, unknown>,
): EnrichedCnpjRecord {
    const rawSecundarios = Array.isArray(data.cnaes_secundarios) ? data.cnaes_secundarios : [];
    const cnaesSecundarios: CnaeItem[] = rawSecundarios
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .filter((item) => item.codigo !== 0 && item.codigo !== '0' && item.codigo != null)
        .map((item) => ({
            codigo: formatCnae(item.codigo),
            descricao: cleanString(item.descricao),
        }));

    const rawQsa = Array.isArray(data.qsa) ? data.qsa : [];
    const socios: SocioNormalizado[] = rawQsa
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
            nome: cleanString(item.nome_socio),
            qualificacao: cleanString(item.qualificacao_socio),
            dataEntrada: normalizeDateIso(item.data_entrada_sociedade),
            cpfCnpj: cleanString(item.cnpj_cpf_do_socio),
            faixaEtaria: cleanString(item.faixa_etaria),
        }));

    const cnaePrincipal: CnaeItem | null = data.cnae_fiscal
        ? {
            codigo: formatCnae(data.cnae_fiscal),
            descricao: cleanString(data.cnae_fiscal_descricao),
        }
        : null;

    const situacaoRaw = cleanString(data.descricao_situacao_cadastral)
        ?? (data.situacao_cadastral != null ? String(data.situacao_cadastral) : null);

    return {
        cnpj: cnpj14,
        cnpjFormatted: formatCnpj(cnpj14),
        source,
        razaoSocial: cleanString(data.razao_social),
        nomeFantasia: cleanString(data.nome_fantasia),
        situacaoCadastral: situacaoRaw ? situacaoRaw.toUpperCase() : null,
        dataInicioAtividade: normalizeDateIso(data.data_inicio_atividade),
        porte: cleanString(data.porte),
        capitalSocial: parseNumber(data.capital_social),
        naturezaJuridica: cleanString(data.natureza_juridica),
        cnaePrincipal,
        cnaesSecundarios,
        simplesNacional: {
            optante: typeof data.opcao_pelo_simples === 'boolean' ? data.opcao_pelo_simples : null,
            dataOpcao: normalizeDateIso(data.data_opcao_pelo_simples),
            dataExclusao: normalizeDateIso(data.data_exclusao_do_simples),
        },
        mei: {
            optante: typeof data.opcao_pelo_mei === 'boolean' ? data.opcao_pelo_mei : null,
            dataOpcao: normalizeDateIso(data.data_opcao_pelo_mei),
            dataExclusao: normalizeDateIso(data.data_exclusao_do_mei),
        },
        email: cleanString(data.email)?.toLowerCase() ?? null,
        telefones: deduplicatePhones([
            typeof data.ddd_telefone_1 === 'string' ? data.ddd_telefone_1 : null,
            typeof data.ddd_telefone_2 === 'string' ? data.ddd_telefone_2 : null,
        ]),
        endereco: {
            logradouro: buildLogradouro(data.descricao_tipo_de_logradouro, data.logradouro),
            numero: cleanString(data.numero),
            complemento: cleanString(data.complemento),
            bairro: cleanString(data.bairro),
            municipio: cleanString(data.municipio),
            uf: cleanString(data.uf)?.toUpperCase() ?? null,
            cep: formatCep(data.cep),
        },
        socios,
        enrichedAt: new Date().toISOString(),
    };
}

function normalizeCnpjWs(cnpj14: string, data: Record<string, unknown>): EnrichedCnpjRecord {
    const est = (data.estabelecimento && typeof data.estabelecimento === 'object'
        ? data.estabelecimento
        : {}) as Record<string, unknown>;

    const porteObj = (data.porte && typeof data.porte === 'object' ? data.porte : null) as Record<string, unknown> | null;
    const natObj = (data.natureza_juridica && typeof data.natureza_juridica === 'object'
        ? data.natureza_juridica
        : null) as Record<string, unknown> | null;
    const simplesObj = (data.simples && typeof data.simples === 'object'
        ? data.simples
        : null) as Record<string, unknown> | null;

    const ativPrinc = (est.atividade_principal && typeof est.atividade_principal === 'object'
        ? est.atividade_principal
        : null) as Record<string, unknown> | null;

    const rawSec = Array.isArray(est.atividades_secundarias) ? est.atividades_secundarias : [];
    const cnaesSecundarios: CnaeItem[] = rawSec
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
            codigo: formatCnae(item.id ?? item.subclasse),
            descricao: cleanString(item.descricao),
        }));

    const rawSocios = Array.isArray(data.socios) ? data.socios : [];
    const socios: SocioNormalizado[] = rawSocios
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
            const qualObj = (item.qualificacao_socio && typeof item.qualificacao_socio === 'object'
                ? item.qualificacao_socio
                : null) as Record<string, unknown> | null;
            return {
                nome: cleanString(item.nome),
                qualificacao: cleanString(qualObj?.descricao),
                dataEntrada: normalizeDateIso(item.data_entrada),
                cpfCnpj: cleanString(item.cpf_cnpj_socio),
                faixaEtaria: cleanString(item.faixa_etaria),
            };
        });

    const cidadeObj = (est.cidade && typeof est.cidade === 'object' ? est.cidade : null) as Record<string, unknown> | null;
    const estadoObj = (est.estado && typeof est.estado === 'object' ? est.estado : null) as Record<string, unknown> | null;

    const phone1 = est.ddd1 && est.telefone1 ? `${est.ddd1}${est.telefone1}` : null;
    const phone2 = est.ddd2 && est.telefone2 ? `${est.ddd2}${est.telefone2}` : null;

    const parseSimNao = (val: unknown): boolean | null => {
        if (typeof val === 'boolean') return val;
        if (typeof val !== 'string') return null;
        if (/^sim$/i.test(val.trim())) return true;
        if (/^n[aã]o$/i.test(val.trim())) return false;
        return null;
    };

    const situacaoRaw = cleanString(est.situacao_cadastral);

    return {
        cnpj: cnpj14,
        cnpjFormatted: formatCnpj(cnpj14),
        source: 'cnpjws',
        razaoSocial: cleanString(data.razao_social),
        nomeFantasia: cleanString(est.nome_fantasia),
        situacaoCadastral: situacaoRaw ? situacaoRaw.toUpperCase() : null,
        dataInicioAtividade: normalizeDateIso(est.data_inicio_atividade),
        porte: cleanString(porteObj?.descricao)?.toUpperCase() ?? null,
        capitalSocial: parseNumber(data.capital_social),
        naturezaJuridica: cleanString(natObj?.descricao),
        cnaePrincipal: ativPrinc
            ? {
                codigo: formatCnae(ativPrinc.id ?? ativPrinc.subclasse),
                descricao: cleanString(ativPrinc.descricao),
            }
            : null,
        cnaesSecundarios,
        simplesNacional: {
            optante: parseSimNao(simplesObj?.simples),
            dataOpcao: normalizeDateIso(simplesObj?.data_opcao_simples),
            dataExclusao: normalizeDateIso(simplesObj?.data_exclusao_simples),
        },
        mei: {
            optante: parseSimNao(simplesObj?.mei),
            dataOpcao: normalizeDateIso(simplesObj?.data_opcao_mei),
            dataExclusao: normalizeDateIso(simplesObj?.data_exclusao_mei),
        },
        email: cleanString(est.email)?.toLowerCase() ?? null,
        telefones: deduplicatePhones([phone1, phone2]),
        endereco: {
            logradouro: buildLogradouro(est.tipo_logradouro, est.logradouro),
            numero: cleanString(est.numero),
            complemento: cleanString(est.complemento),
            bairro: cleanString(est.bairro),
            municipio: cleanString(cidadeObj?.nome),
            uf: cleanString(estadoObj?.sigla)?.toUpperCase() ?? null,
            cep: formatCep(est.cep),
        },
        socios,
        enrichedAt: new Date().toISOString(),
    };
}

function normalizeReceitaWs(cnpj14: string, data: Record<string, unknown>): EnrichedCnpjRecord {
    const rawPrinc = Array.isArray(data.atividade_principal) ? data.atividade_principal : [];
    const firstPrinc = (rawPrinc[0] && typeof rawPrinc[0] === 'object'
        ? rawPrinc[0]
        : null) as Record<string, unknown> | null;

    const rawSec = Array.isArray(data.atividades_secundarias) ? data.atividades_secundarias : [];
    const cnaesSecundarios: CnaeItem[] = rawSec
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .filter((item) => item.code !== '00.00-0-00')
        .map((item) => ({
            codigo: formatCnae(item.code),
            descricao: cleanString(item.text),
        }));

    const rawQsa = Array.isArray(data.qsa) ? data.qsa : [];
    const socios: SocioNormalizado[] = rawQsa
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => {
            const rawQual = cleanString(item.qual);
            return {
                nome: cleanString(item.nome),
                qualificacao: rawQual ? rawQual.replace(/^\d+\s*-\s*/, '').trim() : null,
                dataEntrada: null,
                cpfCnpj: null,
                faixaEtaria: null,
            };
        });

    const simplesObj = (data.simples && typeof data.simples === 'object' ? data.simples : null) as Record<string, unknown> | null;
    const simeiObj = (data.simei && typeof data.simei === 'object' ? data.simei : null) as Record<string, unknown> | null;

    const rawPhones = typeof data.telefone === 'string'
        ? data.telefone.split('/').map((p) => p.trim())
        : [];

    const natRaw = cleanString(data.natureza_juridica);
    const natClean = natRaw ? natRaw.replace(/^\d{3}-\d\s*-\s*/, '').trim() : null;

    const situacaoRaw = cleanString(data.situacao);

    return {
        cnpj: cnpj14,
        cnpjFormatted: formatCnpj(cnpj14),
        source: 'receitaws',
        razaoSocial: cleanString(data.nome),
        nomeFantasia: cleanString(data.fantasia),
        situacaoCadastral: situacaoRaw ? situacaoRaw.toUpperCase() : null,
        dataInicioAtividade: normalizeDateIso(data.abertura),
        porte: cleanString(data.porte),
        capitalSocial: parseNumber(data.capital_social),
        naturezaJuridica: natClean,
        cnaePrincipal: firstPrinc && firstPrinc.code !== '00.00-0-00'
            ? {
                codigo: formatCnae(firstPrinc.code),
                descricao: cleanString(firstPrinc.text),
            }
            : null,
        cnaesSecundarios,
        simplesNacional: {
            optante: typeof simplesObj?.optante === 'boolean' ? simplesObj.optante : null,
            dataOpcao: normalizeDateIso(simplesObj?.data_opcao),
            dataExclusao: normalizeDateIso(simplesObj?.data_exclusao),
        },
        mei: {
            optante: typeof simeiObj?.optante === 'boolean' ? simeiObj.optante : null,
            dataOpcao: normalizeDateIso(simeiObj?.data_opcao),
            dataExclusao: normalizeDateIso(simeiObj?.data_exclusao),
        },
        email: cleanString(data.email)?.toLowerCase() ?? null,
        telefones: deduplicatePhones(rawPhones),
        endereco: {
            logradouro: cleanString(data.logradouro),
            numero: cleanString(data.numero),
            complemento: cleanString(data.complemento),
            bairro: cleanString(data.bairro),
            municipio: cleanString(data.municipio),
            uf: cleanString(data.uf)?.toUpperCase() ?? null,
            cep: formatCep(data.cep),
        },
        socios,
        enrichedAt: new Date().toISOString(),
    };
}

function normalizeBySource(
    source: CnpjSourceName,
    cnpj14: string,
    payload: Record<string, unknown>,
): EnrichedCnpjRecord {
    switch (source) {
        case 'brasilapi':
        case 'minhareceita':
            return normalizeBrasilApiOrMinhaReceita(source, cnpj14, payload);
        case 'cnpjws':
            return normalizeCnpjWs(cnpj14, payload);
        case 'receitaws':
            return normalizeReceitaWs(cnpj14, payload);
    }
}

export interface LookupResult {
    record: EnrichedCnpjRecord | null;
    attemptedSources: CnpjSourceName[];
    errors: string[];
}

export async function lookupCnpjWithFallback(
    cnpj14: string,
    sources: readonly CnpjSourceName[] = SOURCE_ORDER,
): Promise<LookupResult> {
    const attemptedSources: CnpjSourceName[] = [];
    const errors: string[] = [];

    for (const source of sources) {
        attemptedSources.push(source);
        try {
            const payload = await fetchJsonWithRetry(source, cnpj14);
            const record = normalizeBySource(source, cnpj14, payload);
            if (!record.razaoSocial) {
                throw new Error(`${source} returned empty razaoSocial`);
            }
            return { record, attemptedSources, errors };
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            errors.push(`${source}: ${message}`);
            log.debug(`Fallback from ${source} for ${cnpj14}: ${message}`);
        }
    }

    return { record: null, attemptedSources, errors };
}
