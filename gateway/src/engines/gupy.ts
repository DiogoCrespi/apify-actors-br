/**
 * Gupy jobs engine.
 *
 * Copied + refactored from actors/gupy-jobs-brazil/src/main.ts (the HTTP fetch +
 * normalize core, minus the Apify Actor batching loop). Hits the public Gupy BFF
 * at portal.gupy.io/api/job-search/jobs.
 */
interface GupyRawBadges {
    friendlyBadge?: boolean;
    isPWD?: boolean;
    [key: string]: unknown;
}

interface GupyRawJob {
    id: number;
    name?: string;
    careerPageName?: string;
    description?: string;
    city?: string;
    state?: string;
    workplaceType?: string;
    type?: string;
    publishedDate?: string;
    applicationDeadline?: string | null;
    badges?: GupyRawBadges;
    disabilities?: boolean;
    jobUrl?: string;
    careerPageUrl?: string;
}

interface GupyApiResponse {
    data?: GupyRawJob[];
    pagination?: { total?: number; limit?: number; offset?: number };
}

export interface GupyJobOutput {
    id: number;
    name: string;
    companyName: string | null;
    description: string;
    city: string | null;
    state: string | null;
    workplaceType: string | null;
    type: string | null;
    publishedDate: string | null;
    applicationDeadline: string | null;
    isRemote: boolean;
    badges: { friendlyBadge: boolean; isPWD: boolean };
    jobUrl: string | null;
    careerPageUrl: string | null;
    searchTerm: string;
    scrapedAt: string;
}

const CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 3;

const BASIC_HTML_ENTITIES: Record<string, string> = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…',
    laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•',
    aacute: 'á', Aacute: 'Á', agrave: 'à', Agrave: 'À', acirc: 'â', Acirc: 'Â', atilde: 'ã', Atilde: 'Ã',
    ccedil: 'ç', Ccedil: 'Ç', eacute: 'é', Eacute: 'É', ecirc: 'ê', Ecirc: 'Ê', iacute: 'í', Iacute: 'Í',
    oacute: 'ó', Oacute: 'Ó', ocirc: 'ô', Ocirc: 'Ô', otilde: 'õ', Otilde: 'Õ', uacute: 'ú', Uacute: 'Ú',
};

function decodeHtmlEntities(input: string): string {
    return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (full, entity: string) => {
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : full;
        }
        if (entity.startsWith('#')) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : full;
        }
        return BASIC_HTML_ENTITIES[entity] ?? full;
    });
}

function cleanText(text: string | undefined): string {
    if (!text) return '';
    return decodeHtmlEntities(text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
        .replace(/\u00A0/g, ' ')
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function deriveCareerPageUrl(careerPageUrl: string | undefined, jobUrl: string | undefined): string | null {
    const direct = careerPageUrl?.trim();
    if (direct) return direct;
    if (!jobUrl) return null;
    try {
        return new URL(jobUrl).origin;
    } catch {
        return null;
    }
}

function normalizeJob(raw: GupyRawJob, searchTerm: string, scrapedAt: string): GupyJobOutput {
    const workplaceType = raw.workplaceType?.trim() || null;
    const jobUrl = raw.jobUrl?.trim() || null;
    return {
        id: raw.id,
        name: cleanText(raw.name),
        companyName: raw.careerPageName?.trim() || null,
        description: cleanText(raw.description),
        city: raw.city?.trim() || null,
        state: raw.state?.trim() || null,
        workplaceType,
        type: raw.type?.trim() || null,
        publishedDate: raw.publishedDate ?? null,
        applicationDeadline: raw.applicationDeadline ?? null,
        isRemote: workplaceType === 'remote',
        badges: {
            friendlyBadge: Boolean(raw.badges?.friendlyBadge),
            isPWD: Boolean(raw.badges?.isPWD ?? raw.disabilities),
        },
        jobUrl,
        careerPageUrl: deriveCareerPageUrl(raw.careerPageUrl, jobUrl ?? undefined),
        searchTerm,
        scrapedAt,
    };
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(url: string, headers: Record<string, string>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(url, { method: 'GET', headers, signal: controller.signal });
            clearTimeout(timer);
            if (res.ok) return res;
            if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
                await sleep(500 * 2 ** (attempt - 1));
                continue;
            }
            const errText = await res.text().catch(() => '');
            throw new Error(`HTTP ${res.status} for ${url}: ${errText.slice(0, 160)}`);
        } catch (err) {
            clearTimeout(timer);
            lastError = err;
            if (attempt < MAX_RETRIES) await sleep(500 * 2 ** (attempt - 1));
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export interface GupySearchParams {
    q: string;
    limit?: number;
    offset?: number;
}

export interface GupySearchResult {
    searchTerm: string;
    limit: number;
    offset: number;
    total: number;
    count: number;
    jobs: GupyJobOutput[];
}

export async function searchGupy(params: GupySearchParams): Promise<GupySearchResult> {
    const term = (params.q ?? 'desenvolvedor').trim() || 'desenvolvedor';
    const limit = Math.min(50, Math.max(1, Math.floor(params.limit ?? 10)));
    const offset = Math.max(0, Math.floor(params.offset ?? 0));

    const qs = new URLSearchParams();
    qs.set('jobName', term);
    qs.set('limit', String(limit));
    qs.set('offset', String(offset));

    const url = `https://portal.gupy.io/api/job-search/jobs?${qs.toString()}`;
    const res = await fetchWithRetry(url, {
        'User-Agent': CHROME_UA,
        Accept: 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        Referer: `https://portal.gupy.io/job-search/term=${encodeURIComponent(term)}`,
    });

    const json = (await res.json()) as GupyApiResponse;
    const scrapedAt = new Date().toISOString();
    const rawJobs = json.data ?? [];
    const jobs = rawJobs
        .filter((raw) => typeof raw.id === 'number')
        .map((raw) => normalizeJob(raw, term, scrapedAt));

    return {
        searchTerm: term,
        limit,
        offset,
        total: json.pagination?.total ?? jobs.length,
        count: jobs.length,
        jobs,
    };
}
