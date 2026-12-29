/**
 * PNCP (public procurement / licitações) engine.
 *
 * Copied + refactored from actors/pncp-licitacoes-brazil/src/{pncp,types}.ts.
 * The PNCP gov API is slow/variable (3–24s) and occasionally times out, so this
 * keeps the Actor's 30s timeout + retry/backoff pattern verbatim.
 */
import { log } from '../logger.js';

const PNCP_BASE_URL = 'https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao';
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;

// Validated live against pncp.gov.br: min is 10, max is 50 (500 returns HTTP 400).
export const PNCP_MIN_PAGE_SIZE = 10;
export const PNCP_MAX_PAGE_SIZE = 50;

export const VALID_UFS = new Set([
    'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
    'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
    'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface PncpRawOrgao {
    cnpj?: string | null;
    razaoSocial?: string | null;
}

interface PncpRawUnidade {
    municipioNome?: string | null;
    nomeUnidade?: string | null;
    ufSigla?: string | null;
}

export interface PncpRawContratacao {
    numeroControlePNCP?: string | null;
    anoCompra?: number | null;
    sequencialCompra?: number | null;
    numeroCompra?: string | null;
    processo?: string | null;
    modalidadeId?: number | null;
    modalidadeNome?: string | null;
    situacaoCompraNome?: string | null;
    objetoCompra?: string | null;
    informacaoComplementar?: string | null;
    valorTotalEstimado?: number | null;
    valorTotalHomologado?: number | null;
    dataPublicacaoPncp?: string | null;
    dataAberturaProposta?: string | null;
    dataEncerramentoProposta?: string | null;
    linkSistemaOrigem?: string | null;
    orgaoEntidade?: PncpRawOrgao | null;
    unidadeOrgao?: PncpRawUnidade | null;
}

export interface PncpPageResponse {
    data: PncpRawContratacao[];
    empty: boolean;
    numeroPagina: number;
    paginasRestantes: number;
    totalPaginas: number;
    totalRegistros: number;
}

export interface TenderRecord {
    numeroControlePNCP: string | null;
    anoCompra: number | null;
    sequencialCompra: number | null;
    numeroCompra: string | null;
    processo: string | null;
    modalidadeId: number | null;
    modalidadeNome: string | null;
    situacaoCompraNome: string | null;
    objetoCompra: string | null;
    valorTotalEstimado: number | null;
    valorTotalHomologado: number | null;
    dataPublicacaoPncp: string | null;
    dataAberturaProposta: string | null;
    dataEncerramentoProposta: string | null;
    orgaoCnpj: string | null;
    orgaoRazaoSocial: string | null;
    unidadeNome: string | null;
    municipioNome: string | null;
    ufSigla: string | null;
    linkSistemaOrigem: string | null;
    pncpUrl: string | null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Formats a Date in America/Sao_Paulo (Brasília) timezone as YYYYMMDD. */
export function formatDateBrasilia(date: Date): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${year}${month}${day}`;
}

export function resolveDateRange(
    daysBack: number,
    explicitStart?: string,
    explicitEnd?: string,
): { dataInicial: string; dataFinal: string } {
    const now = new Date();
    const defaultEnd = formatDateBrasilia(now);
    const defaultStart = formatDateBrasilia(new Date(now.getTime() - daysBack * 86_400_000));

    const dataFinal = explicitEnd?.trim() ? explicitEnd.trim() : defaultEnd;
    const dataInicial = explicitStart?.trim() ? explicitStart.trim() : defaultStart;

    if (!/^\d{8}$/.test(dataInicial) || !/^\d{8}$/.test(dataFinal)) {
        throw new Error(`Invalid date format. Expected YYYYMMDD, got dataInicial="${dataInicial}", dataFinal="${dataFinal}".`);
    }
    if (dataInicial > dataFinal) {
        throw new Error(`dataInicial (${dataInicial}) cannot be later than dataFinal (${dataFinal}).`);
    }
    return { dataInicial, dataFinal };
}

function cleanString(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.replace(/\s+/g, ' ').trim();
    return trimmed.length > 0 ? trimmed : null;
}

function parseNullableNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim().length > 0) {
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

export interface FetchPageParams {
    dataInicial: string;
    dataFinal: string;
    modalidadeId: number;
    pagina: number;
    tamanhoPagina: number;
    uf?: string | null;
}

export async function fetchPncpPage(params: FetchPageParams): Promise<PncpPageResponse> {
    const pageSize = Math.max(PNCP_MIN_PAGE_SIZE, Math.min(PNCP_MAX_PAGE_SIZE, params.tamanhoPagina));
    const qs = new URLSearchParams({
        dataInicial: params.dataInicial,
        dataFinal: params.dataFinal,
        codigoModalidadeContratacao: String(params.modalidadeId),
        pagina: String(params.pagina),
        tamanhoPagina: String(pageSize),
    });
    if (params.uf) qs.set('uf', params.uf);

    const url = `${PNCP_BASE_URL}?${qs.toString()}`;
    let lastErr: unknown;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        try {
            const response = await fetch(url, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    'User-Agent': 'apify-actors-br-gateway/1.0',
                },
                signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
            });

            if (response.status === 204) {
                return { data: [], empty: true, numeroPagina: params.pagina, paginasRestantes: 0, totalPaginas: 0, totalRegistros: 0 };
            }

            if (response.status === 429 || response.status >= 500 || response.status === 408) {
                const retryAfter = Number(response.headers.get('retry-after'));
                const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
                    ? Math.min(retryAfter * 1000, 15_000)
                    : 800 * Math.pow(2, attempt) + Math.floor(Math.random() * 400);
                if (attempt < MAX_RETRIES) {
                    log.warning(`PNCP HTTP ${response.status} on mod=${params.modalidadeId} page=${params.pagina}; retrying in ${waitMs}ms`);
                    await sleep(waitMs);
                    continue;
                }
                throw new Error(`PNCP API returned HTTP ${response.status} after ${MAX_RETRIES + 1} attempts`);
            }

            if (!response.ok) {
                const errText = await response.text().catch(() => '');
                throw new Error(`PNCP API HTTP ${response.status}: ${errText.slice(0, 300)}`);
            }

            const text = await response.text();
            if (!text.trim()) {
                return { data: [], empty: true, numeroPagina: params.pagina, paginasRestantes: 0, totalPaginas: 0, totalRegistros: 0 };
            }

            const parsed = JSON.parse(text) as Partial<PncpPageResponse>;
            return {
                data: Array.isArray(parsed.data) ? parsed.data : [],
                empty: Boolean(parsed.empty) || !Array.isArray(parsed.data) || parsed.data.length === 0,
                numeroPagina: typeof parsed.numeroPagina === 'number' ? parsed.numeroPagina : params.pagina,
                paginasRestantes: typeof parsed.paginasRestantes === 'number' ? parsed.paginasRestantes : 0,
                totalPaginas: typeof parsed.totalPaginas === 'number' ? parsed.totalPaginas : 0,
                totalRegistros: typeof parsed.totalRegistros === 'number' ? parsed.totalRegistros : 0,
            };
        } catch (err) {
            lastErr = err;
            const isAbortOrNetwork = err instanceof Error && (
                err.name === 'TimeoutError' || err.name === 'AbortError' || err instanceof TypeError
            );
            if (!isAbortOrNetwork || attempt === MAX_RETRIES) throw err;
            const waitMs = 1_000 * Math.pow(2, attempt) + Math.floor(Math.random() * 400);
            log.warning(`PNCP network/timeout on mod=${params.modalidadeId} page=${params.pagina}; retrying in ${waitMs}ms`);
            await sleep(waitMs);
        }
    }

    throw lastErr;
}

export function normalizeTender(raw: PncpRawContratacao): TenderRecord {
    const orgaoCnpj = cleanString(raw.orgaoEntidade?.cnpj)?.replace(/\D/g, '') ?? null;
    const anoCompra = typeof raw.anoCompra === 'number' ? raw.anoCompra : null;
    const sequencialCompra = typeof raw.sequencialCompra === 'number' ? raw.sequencialCompra : null;

    const pncpUrl = orgaoCnpj && anoCompra !== null && sequencialCompra !== null
        ? `https://pncp.gov.br/app/editais/${orgaoCnpj}/${anoCompra}/${sequencialCompra}`
        : null;

    return {
        numeroControlePNCP: cleanString(raw.numeroControlePNCP),
        anoCompra,
        sequencialCompra,
        numeroCompra: cleanString(raw.numeroCompra),
        processo: cleanString(raw.processo),
        modalidadeId: typeof raw.modalidadeId === 'number' ? raw.modalidadeId : null,
        modalidadeNome: cleanString(raw.modalidadeNome),
        situacaoCompraNome: cleanString(raw.situacaoCompraNome),
        objetoCompra: cleanString(raw.objetoCompra),
        valorTotalEstimado: parseNullableNumber(raw.valorTotalEstimado),
        valorTotalHomologado: parseNullableNumber(raw.valorTotalHomologado),
        dataPublicacaoPncp: cleanString(raw.dataPublicacaoPncp),
        dataAberturaProposta: cleanString(raw.dataAberturaProposta),
        dataEncerramentoProposta: cleanString(raw.dataEncerramentoProposta),
        orgaoCnpj,
        orgaoRazaoSocial: cleanString(raw.orgaoEntidade?.razaoSocial),
        unidadeNome: cleanString(raw.unidadeOrgao?.nomeUnidade),
        municipioNome: cleanString(raw.unidadeOrgao?.municipioNome),
        ufSigla: cleanString(raw.unidadeOrgao?.ufSigla)?.toUpperCase() ?? null,
        linkSistemaOrigem: cleanString(raw.linkSistemaOrigem),
        pncpUrl,
    };
}

export interface PncpSearchParams {
    dataInicial?: string;
    dataFinal?: string;
    modalidade?: number;
    pagina?: number;
    tamanhoPagina?: number;
    uf?: string | null;
}

export interface PncpSearchResult {
    dataInicial: string;
    dataFinal: string;
    modalidadeId: number;
    pagina: number;
    tamanhoPagina: number;
    totalRegistros: number;
    totalPaginas: number;
    count: number;
    tenders: TenderRecord[];
}

/**
 * High-level search used by the gateway: resolves defaults, fetches one page,
 * and returns normalized tenders. Modalidade defaults to 6 (Pregão Eletrônico).
 */
export async function searchPncp(params: PncpSearchParams): Promise<PncpSearchResult> {
    const { dataInicial, dataFinal } = resolveDateRange(30, params.dataInicial, params.dataFinal);
    const modalidadeId = Number.isFinite(params.modalidade) ? Number(params.modalidade) : 6;
    const pagina = params.pagina && params.pagina > 0 ? Math.floor(params.pagina) : 1;
    const tamanhoPagina = Math.max(
        PNCP_MIN_PAGE_SIZE,
        Math.min(PNCP_MAX_PAGE_SIZE, params.tamanhoPagina ?? PNCP_MIN_PAGE_SIZE),
    );
    const uf = params.uf && VALID_UFS.has(params.uf.toUpperCase()) ? params.uf.toUpperCase() : null;

    const page = await fetchPncpPage({ dataInicial, dataFinal, modalidadeId, pagina, tamanhoPagina, uf });
    const tenders = page.data.map((raw) => normalizeTender(raw));

    return {
        dataInicial,
        dataFinal,
        modalidadeId,
        pagina,
        tamanhoPagina,
        totalRegistros: page.totalRegistros,
        totalPaginas: page.totalPaginas,
        count: tenders.length,
        tenders,
    };
}
