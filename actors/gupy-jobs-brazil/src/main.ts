import { Actor, log } from 'apify';

type WorkplaceType = 'remote' | 'hybrid' | 'on-site';

interface ActorInput {
    searchTerms?: string[];
    maxJobsPerTerm?: number;
    workplaceTypes?: WorkplaceType[];
    jobTypes?: string[];
    state?: string;
}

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
    pagination?: {
        total?: number;
        limit?: number;
        offset?: number;
    };
}

interface GupyJobOutput {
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
    badges: {
        friendlyBadge: boolean;
        isPWD: boolean;
    };
    jobUrl: string | null;
    careerPageUrl: string | null;
    searchTerm: string;
    scrapedAt: string;
}

const CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 3;
const PAGE_SIZE = 50;

const BRAZIL_UF_TO_STATE: Record<string, string> = {
    AC: 'Acre',
    AL: 'Alagoas',
    AP: 'Amapá',
    AM: 'Amazonas',
    BA: 'Bahia',
    CE: 'Ceará',
    DF: 'Distrito Federal',
    ES: 'Espírito Santo',
    GO: 'Goiás',
    MA: 'Maranhão',
    MT: 'Mato Grosso',
    MS: 'Mato Grosso do Sul',
    MG: 'Minas Gerais',
    PA: 'Pará',
    PB: 'Paraíba',
    PR: 'Paraná',
    PE: 'Pernambuco',
    PI: 'Piauí',
    RJ: 'Rio de Janeiro',
    RN: 'Rio Grande do Norte',
    RS: 'Rio Grande do Sul',
    RO: 'Rondônia',
    RR: 'Roraima',
    SC: 'Santa Catarina',
    SP: 'São Paulo',
    SE: 'Sergipe',
    TO: 'Tocantins',
};

function resolveStateName(stateInput: string | undefined): string | undefined {
    const trimmed = stateInput?.trim();
    if (!trimmed) return undefined;
    const upper = trimmed.toUpperCase();
    return BRAZIL_UF_TO_STATE[upper] ?? trimmed;
}

const BASIC_HTML_ENTITIES: Record<string, string> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    laquo: '«',
    raquo: '»',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    bull: '•',
    aacute: 'á',
    Aacute: 'Á',
    agrave: 'à',
    Agrave: 'À',
    acirc: 'â',
    Acirc: 'Â',
    atilde: 'ã',
    Atilde: 'Ã',
    ccedil: 'ç',
    Ccedil: 'Ç',
    eacute: 'é',
    Eacute: 'É',
    ecirc: 'ê',
    Ecirc: 'Ê',
    iacute: 'í',
    Iacute: 'Í',
    oacute: 'ó',
    Oacute: 'Ó',
    ocirc: 'ô',
    Ocirc: 'Ô',
    otilde: 'õ',
    Otilde: 'Õ',
    uacute: 'ú',
    Uacute: 'Ú',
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
    return decodeHtmlEntities(
        text
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, ' '),
    )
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

async function fetchWithRetry(
    url: string,
    headers: Record<string, string>,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            const res = await fetch(url, {
                method: 'GET',
                headers,
                signal: controller.signal,
            });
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
            if (attempt < MAX_RETRIES) {
                await sleep(500 * 2 ** (attempt - 1));
            }
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function fetchGupyApiPage(params: {
    term: string;
    limit: number;
    offset: number;
    workplaceTypes?: WorkplaceType[];
    jobTypes?: string[];
    state?: string;
}): Promise<GupyApiResponse> {
    const qs = new URLSearchParams();
    qs.set('jobName', params.term);
    qs.set('limit', String(params.limit));
    qs.set('offset', String(params.offset));
    if (params.workplaceTypes && params.workplaceTypes.length > 0) {
        qs.set('workplaceType', params.workplaceTypes.join(','));
    }
    if (params.jobTypes && params.jobTypes.length > 0) {
        qs.set('type', params.jobTypes.join(','));
    }
    if (params.state) {
        qs.set('state', params.state);
    }

    const url = `https://portal.gupy.io/api/job-search/jobs?${qs.toString()}`;
    const res = await fetchWithRetry(url, {
        'User-Agent': CHROME_UA,
        Accept: 'application/json',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        Referer: `https://portal.gupy.io/job-search/term=${encodeURIComponent(params.term)}`,
    });

    return (await res.json()) as GupyApiResponse;
}

async function fetchGupyNextDataFallback(params: {
    term: string;
    workplaceTypes?: WorkplaceType[];
    jobTypes?: string[];
    state?: string;
}): Promise<{ jobs: GupyRawJob[]; buildId?: string }> {
    const pathParts: string[] = [`term=${encodeURIComponent(params.term)}`];
    if (params.workplaceTypes && params.workplaceTypes.length > 0) {
        pathParts.push(`workplaceTypes[]=${params.workplaceTypes.join(',')}`);
    }
    if (params.jobTypes && params.jobTypes.length > 0) {
        pathParts.push(`type=${encodeURIComponent(params.jobTypes.join(','))}`);
    }
    if (params.state) {
        pathParts.push(`state=${encodeURIComponent(params.state)}`);
    }

    const url = `https://portal.gupy.io/job-search/${pathParts.join('&')}`;
    const res = await fetchWithRetry(url, {
        'User-Agent': CHROME_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
    });
    const html = await res.text();
    const match = html.match(/<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!match?.[1]) {
        throw new Error(`__NEXT_DATA__ script not found on ${url}`);
    }

    const nextData = JSON.parse(match[1]) as {
        buildId?: string;
        props?: {
            pageProps?: {
                initialJobList?: GupyApiResponse;
            };
        };
    };

    return {
        jobs: nextData.props?.pageProps?.initialJobList?.data ?? [],
        buildId: nextData.buildId,
    };
}

async function safeCharge(eventName: string, count: number): Promise<void> {
    if (count <= 0) return;
    try {
        await Actor.charge({ eventName, count });
    } catch (err) {
        log.debug(`PPE charge skipped/ignored (local or non-PPE environment): ${String(err)}`);
    }
}

if (process.env.APIFY_LOCAL_STORAGE_DIR && !process.env.CRAWLEE_STORAGE_DIR) {
    process.env.CRAWLEE_STORAGE_DIR = process.env.APIFY_LOCAL_STORAGE_DIR;
}

await Actor.init();

try {
    const input = (await Actor.getInput<ActorInput>()) ?? {};

    const searchTerms = (
        Array.isArray(input.searchTerms) && input.searchTerms.length > 0
            ? input.searchTerms
            : ['desenvolvedor']
    )
        .map((t) => t.trim())
        .filter(Boolean);

    const maxJobsPerTerm = Math.min(500, Math.max(1, Number(input.maxJobsPerTerm ?? 30) || 30));
    const validWorkplaceTypes: WorkplaceType[] = ['remote', 'hybrid', 'on-site'];
    const workplaceTypes = Array.isArray(input.workplaceTypes)
        ? input.workplaceTypes.filter((w): w is WorkplaceType => validWorkplaceTypes.includes(w))
        : undefined;
    const jobTypes = Array.isArray(input.jobTypes)
        ? input.jobTypes.map((t) => t.trim()).filter(Boolean)
        : undefined;
    const resolvedState = resolveStateName(input.state);

    log.info('Starting Gupy Jobs Brazil scraper', {
        searchTerms,
        maxJobsPerTerm,
        workplaceTypes,
        jobTypes,
        stateInput: input.state,
        resolvedState,
    });

    const globalSeenIds = new Set<number>();
    let totalSaved = 0;
    const perTermCounts: Record<string, number> = {};

    for (const term of searchTerms) {
        const scrapedAt = new Date().toISOString();
        let collectedForTerm = 0;
        let offset = 0;

        while (collectedForTerm < maxJobsPerTerm) {
            const remaining = maxJobsPerTerm - collectedForTerm;
            const limit = Math.min(PAGE_SIZE, remaining);

            let rawJobs: GupyRawJob[] = [];
            try {
                const pageRes = await fetchGupyApiPage({
                    term,
                    limit,
                    offset,
                    workplaceTypes,
                    jobTypes,
                    state: resolvedState,
                });
                rawJobs = pageRes.data ?? [];
                log.info(`[Gupy] Term="${term}" offset=${offset} limit=${limit} -> ${rawJobs.length} jobs`);
            } catch (apiErr) {
                if (offset === 0) {
                    log.warning(
                        `[Gupy] BFF API failed on offset=0 for "${term}", falling back to __NEXT_DATA__: ${
                            apiErr instanceof Error ? apiErr.message : String(apiErr)
                        }`,
                    );
                    const fallback = await fetchGupyNextDataFallback({
                        term,
                        workplaceTypes,
                        jobTypes,
                        state: resolvedState,
                    });
                    rawJobs = fallback.jobs.slice(0, remaining);
                } else {
                    log.error(
                        `[Gupy] BFF API failed on offset=${offset} for "${term}": ${
                            apiErr instanceof Error ? apiErr.message : String(apiErr)
                        }`,
                    );
                    break;
                }
            }

            if (rawJobs.length === 0) break;

            const batch: GupyJobOutput[] = [];
            for (const raw of rawJobs) {
                if (typeof raw.id !== 'number') continue;
                if (globalSeenIds.has(raw.id)) continue;
                globalSeenIds.add(raw.id);
                batch.push(normalizeJob(raw, term, scrapedAt));
                collectedForTerm++;
                if (collectedForTerm >= maxJobsPerTerm) break;
            }

            if (batch.length > 0) {
                await Actor.pushData(batch);
                await safeCharge('job-scraped', batch.length);
                totalSaved += batch.length;
            } else {
                // Avoid infinite loop if backend repeats identical jobs
                break;
            }

            offset += rawJobs.length;
            if (rawJobs.length < limit) break;
            if (collectedForTerm < maxJobsPerTerm) await sleep(250);
        }

        perTermCounts[term] = collectedForTerm;
    }

    log.info('Gupy scraping finished', {
        totalSaved,
        uniqueJobs: globalSeenIds.size,
        perTermCounts,
    });
} finally {
    await Actor.exit();
}
