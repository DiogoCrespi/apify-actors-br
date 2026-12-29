import http2 from 'node:http2';
import { Actor, log } from 'apify';

type SourceName = 'workana' | '99freelas';
type CompetitionLevel = 'low' | 'medium' | 'high' | 'unknown';

interface ActorInput {
    sources?: SourceName[];
    maxPagesPerSource?: number;
    keywords?: string[];
    maxProposals?: number;
    workanaCategory?: string;
    workanaLanguage?: string;
    freelasCategory?: string;
}

interface FreelanceJobItem {
    dedupKey: string;
    source: SourceName;
    id: string;
    title: string;
    description: string;
    budget: string | null;
    proposalsCount: number | null;
    interestedCount: number | null;
    competitionLevel: CompetitionLevel;
    matchedKeywords: string[];
    skills: string[];
    category: string | null;
    experienceLevel: string | null;
    country: string | null;
    publishedText: string | null;
    publishedAt: string | null;
    authorName: string | null;
    isHourly: boolean | null;
    isUrgent: boolean | null;
    isExclusive: boolean | null;
    url: string;
    scrapedAt: string;
}

interface WorkanaSkillRaw {
    anchorText?: string;
    title?: string;
}

interface WorkanaProjectRaw {
    slug?: string;
    title?: string;
    description?: string;
    budget?: string;
    totalBids?: string;
    postedDate?: string;
    publishedDate?: string;
    skills?: WorkanaSkillRaw[];
    country?: string;
    authorName?: string;
    isHourly?: boolean;
    isUrgent?: boolean;
}

interface WorkanaResponse {
    results?: {
        results?: WorkanaProjectRaw[];
        pagination?: {
            page?: number;
            pages?: number;
            nextPage?: number | null;
            total?: number;
        };
    };
}

const CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_RETRIES = 3;

const NAMED_HTML_ENTITIES: Record<string, string> = {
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
    middot: '·',
    copy: '©',
    reg: '®',
    trade: '™',
    euro: '€',
    pound: '£',
    yen: '¥',
    cent: '¢',
    deg: '°',
    ordm: 'º',
    ordf: 'ª',
    aacute: 'á',
    Aacute: 'Á',
    agrave: 'à',
    Agrave: 'À',
    acirc: 'â',
    Acirc: 'Â',
    atilde: 'ã',
    Atilde: 'Ã',
    auml: 'ä',
    Auml: 'Ä',
    ccedil: 'ç',
    Ccedil: 'Ç',
    eacute: 'é',
    Eacute: 'É',
    egrave: 'è',
    Egrave: 'È',
    ecirc: 'ê',
    Ecirc: 'Ê',
    euml: 'ë',
    Euml: 'Ë',
    iacute: 'í',
    Iacute: 'Í',
    igrave: 'ì',
    Igrave: 'Ì',
    icirc: 'î',
    Icirc: 'Î',
    iuml: 'ï',
    Iuml: 'Ï',
    ntilde: 'ñ',
    Ntilde: 'Ñ',
    oacute: 'ó',
    Oacute: 'Ó',
    ograve: 'ò',
    Ograve: 'Ò',
    ocirc: 'ô',
    Ocirc: 'Ô',
    otilde: 'õ',
    Otilde: 'Õ',
    ouml: 'ö',
    Ouml: 'Ö',
    uacute: 'ú',
    Uacute: 'Ú',
    ugrave: 'ù',
    Ugrave: 'Ù',
    ucirc: 'û',
    Ucirc: 'Û',
    uuml: 'ü',
    Uuml: 'Ü',
    yacute: 'ý',
    Yacute: 'Ý',
    yuml: 'ÿ',
    iquest: '¿',
    iexcl: '¡',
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
        return NAMED_HTML_ENTITIES[entity] ?? full;
    });
}

function stripHtml(html: string): string {
    if (!html) return '';
    const withBreaks = html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
        .replace(/<[^>]+>/g, '');
    const decoded = decodeHtmlEntities(withBreaks);
    return decoded
        .replace(/\r\n/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}

function normalizeForMatch(text: string): string {
    return text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function computeCompetitionLevel(proposalsCount: number | null): CompetitionLevel {
    if (proposalsCount === null || !Number.isFinite(proposalsCount)) return 'unknown';
    if (proposalsCount <= 10) return 'low';
    if (proposalsCount <= 30) return 'medium';
    return 'high';
}

function parseFirstInt(text: string | null | undefined): number | null {
    if (!text) return null;
    const match = text.match(/(\d+)/);
    return match ? Number.parseInt(match[1], 10) : null;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTextWithRetry(
    url: string,
    headers: Record<string, string>,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ status: number; body: string }> {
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
            const body = await res.text();
            clearTimeout(timer);
            if (res.status >= 200 && res.status < 300) {
                return { status: res.status, body };
            }
            if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
                await sleep(500 * 2 ** (attempt - 1));
                continue;
            }
            throw new Error(`HTTP ${res.status} for ${url}`);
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

async function http2GetOnce(
    urlStr: string,
    extraHeaders: Record<string, string>,
    timeoutMs: number,
): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
        const url = new URL(urlStr);
        const client = http2.connect(url.origin);
        let settled = false;

        const finish = (err: Error | null, res?: { status: number; body: string }) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
                client.close();
            } catch {
                // ignore close errors
            }
            if (err) reject(err);
            else if (res) resolve(res);
        };

        const timer = setTimeout(() => {
            finish(new Error(`HTTP/2 timeout after ${timeoutMs}ms for ${urlStr}`));
        }, timeoutMs);

        client.on('error', (err) => finish(err));

        const req = client.request({
            ':method': 'GET',
            ':path': `${url.pathname}${url.search}`,
            'user-agent': CHROME_UA,
            ...extraHeaders,
        });

        let status = 0;
        const chunks: Buffer[] = [];

        req.on('response', (headers) => {
            const rawStatus = headers[':status'];
            status = typeof rawStatus === 'number' ? rawStatus : Number(rawStatus ?? 0);
        });
        req.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
        });
        req.on('end', () => {
            finish(null, { status, body: Buffer.concat(chunks).toString('utf8') });
        });
        req.on('error', (err) => finish(err));
        req.end();
    });
}

async function http2GetWithRetry(
    urlStr: string,
    extraHeaders: Record<string, string>,
    timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{ status: number; body: string }> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            const res = await http2GetOnce(urlStr, extraHeaders, timeoutMs);
            if (res.status >= 200 && res.status < 300) {
                return res;
            }
            if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
                await sleep(600 * 2 ** (attempt - 1));
                continue;
            }
            throw new Error(`HTTP/2 ${res.status} for ${urlStr}`);
        } catch (err) {
            lastError = err;
            if (attempt < MAX_RETRIES) {
                await sleep(600 * 2 ** (attempt - 1));
            }
        }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function extractWorkanaTitle(rawTitleHtml: string | undefined): string {
    if (!rawTitleHtml) return '';
    const titleAttrMatch = rawTitleHtml.match(/<span[^>]*\btitle="([^"]+)"/i);
    if (titleAttrMatch?.[1]) {
        return decodeHtmlEntities(titleAttrMatch[1]).trim();
    }
    return stripHtml(rawTitleHtml);
}

function extractWorkanaCategory(descriptionText: string, fallbackCategory: string): string {
    const match = descriptionText.match(/Categoria:\s*([^\n]+)/i);
    return match?.[1]?.trim() || fallbackCategory;
}

async function scrapeWorkana(
    category: string,
    language: string,
    maxPages: number,
): Promise<FreelanceJobItem[]> {
    const items: FreelanceJobItem[] = [];
    const scrapedAt = new Date().toISOString();

    for (let page = 1; page <= maxPages; page++) {
        const params = new URLSearchParams();
        if (category) params.set('category', category);
        if (language) params.set('language', language);
        params.set('page', String(page));

        const url = `https://www.workana.com/jobs?${params.toString()}`;
        log.info(`[Workana] Fetching page ${page}/${maxPages}`, { url });

        const { body } = await http2GetWithRetry(url, {
            'x-requested-with': 'XMLHttpRequest',
            accept: 'application/json',
            'accept-language': 'pt-BR,pt;q=0.9,es;q=0.8,en;q=0.7',
        });

        let parsed: WorkanaResponse;
        try {
            parsed = JSON.parse(body) as WorkanaResponse;
        } catch {
            throw new Error(`[Workana] Non-JSON response on page ${page} (preview: ${body.slice(0, 120)})`);
        }

        const rawList = parsed.results?.results ?? [];
        log.info(`[Workana] Page ${page} returned ${rawList.length} raw projects`);
        if (rawList.length === 0) break;

        for (const raw of rawList) {
            const slug = raw.slug?.trim();
            if (!slug) continue;

            const title = extractWorkanaTitle(raw.title);
            const description = stripHtml(raw.description ?? '');
            const proposalsCount = parseFirstInt(raw.totalBids);
            const skills = (raw.skills ?? [])
                .map((s) => decodeHtmlEntities(s.anchorText ?? '').trim())
                .filter(Boolean);
            const country = stripHtml(raw.country ?? '') || null;
            const publishedText =
                stripHtml(raw.postedDate ?? raw.publishedDate ?? '') || null;

            items.push({
                dedupKey: `workana:${slug}`,
                source: 'workana',
                id: slug,
                title,
                description,
                budget: raw.budget ? decodeHtmlEntities(raw.budget).trim() : null,
                proposalsCount,
                interestedCount: null,
                competitionLevel: computeCompetitionLevel(proposalsCount),
                matchedKeywords: [],
                skills,
                category: extractWorkanaCategory(description, category),
                experienceLevel: null,
                country,
                publishedText,
                publishedAt: null,
                authorName: raw.authorName ? decodeHtmlEntities(raw.authorName).trim() : null,
                isHourly: typeof raw.isHourly === 'boolean' ? raw.isHourly : null,
                isUrgent: typeof raw.isUrgent === 'boolean' ? raw.isUrgent : null,
                isExclusive: null,
                url: `https://www.workana.com/job/${slug}`,
                scrapedAt,
            });
        }

        const nextPage = parsed.results?.pagination?.nextPage;
        if (!nextPage || nextPage <= page) break;
        if (page < maxPages) await sleep(350);
    }

    return items;
}

function parse99FreelasPage(html: string, fallbackCategory: string, scrapedAt: string): FreelanceJobItem[] {
    const items: FreelanceJobItem[] = [];
    const liRegex = /<li\b[^>]*class="[^"]*\bresult-item\b[^"]*"[^>]*>[\s\S]*?<\/li>/gi;
    const blocks = html.match(liRegex) ?? [];

    for (const block of blocks) {
        const idMatch = block.match(/\bdata-id="([^"]+)"/i);
        const id = idMatch?.[1]?.trim();
        if (!id) continue;

        const titleAnchorMatch = block.match(/<h1\s+class="title"[^>]*>[\s\S]*?<a\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        const rawHref = titleAnchorMatch?.[1]?.trim() ?? '';
        const cleanHref = rawHref.replace(/\?fs=t$/i, '');
        const url = cleanHref.startsWith('http')
            ? cleanHref
            : `https://www.99freelas.com.br${cleanHref.startsWith('/') ? cleanHref : `/${cleanHref}`}`;

        const dataNomeMatch = block.match(/\bdata-nome="([^"]+)"/i);
        const title = decodeHtmlEntities(
            (titleAnchorMatch?.[2] ? stripHtml(titleAnchorMatch[2]) : dataNomeMatch?.[1] ?? '').trim(),
        );

        const infoMatch = block.match(/<p\s+class="item-text information"[^>]*>([\s\S]*?)(?:<\/p>|<\/hgroup>)/i);
        const infoHtml = infoMatch?.[1] ?? '';

        const infoSegments = stripHtml(infoHtml)
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean);
        const category = infoSegments[0] || fallbackCategory || null;
        const experienceLevel =
            infoSegments[1] && !/^Publicado:/i.test(infoSegments[1]) ? infoSegments[1] : null;

        const proposalsMatch = infoHtml.match(/Propostas:\s*<b>(\d+)<\/b>/i);
        const proposalsCount = proposalsMatch ? Number.parseInt(proposalsMatch[1], 10) : null;

        const interestedMatch = infoHtml.match(/Interessados:\s*<b>(\d+)<\/b>/i);
        const interestedCount = interestedMatch ? Number.parseInt(interestedMatch[1], 10) : null;

        const datetimeMsMatch = infoHtml.match(/<b\s+class="datetime"[^>]*cp-datetime="(\d+)"/i);
        let publishedAt: string | null = null;
        let publishedText: string | null = null;
        if (datetimeMsMatch?.[1]) {
            const ts = Number.parseInt(datetimeMsMatch[1], 10);
            if (Number.isFinite(ts) && ts > 0) {
                const iso = new Date(ts).toISOString();
                publishedAt = iso;
                publishedText = iso;
            }
        }
        if (!publishedText) {
            const pubSegment = infoSegments.find((s) => /^Publicado:/i.test(s));
            publishedText = pubSegment ? pubSegment.replace(/^Publicado:\s*/i, '').trim() || null : null;
        }

        const descDivMatch = block.match(
            /<div\s+class="item-text description[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
        );
        let description = descDivMatch?.[1] ? stripHtml(descDivMatch[1]) : '';
        if (!description) {
            const dataContentMatch = block.match(/\bdata-content="([^"]+)"/i);
            if (dataContentMatch?.[1]) {
                description = stripHtml(decodeHtmlEntities(dataContentMatch[1]));
            }
        }

        const skills: string[] = [];
        const skillRegex = /<a\s+class="habilidade"[^>]*>([\s\S]*?)<\/a>/gi;
        let sm: RegExpExecArray | null;
        while ((sm = skillRegex.exec(block)) !== null) {
            const skill = stripHtml(sm[1]);
            if (skill) skills.push(skill);
        }

        const isExclusive = /flat_project_exclusive|Projeto exclusivo/i.test(block);

        items.push({
            dedupKey: `99freelas:${id}`,
            source: '99freelas',
            id,
            title,
            description,
            budget: null,
            proposalsCount,
            interestedCount,
            competitionLevel: computeCompetitionLevel(proposalsCount),
            matchedKeywords: [],
            skills,
            category,
            experienceLevel,
            country: 'Brasil',
            publishedText,
            publishedAt,
            authorName: null,
            isHourly: null,
            isUrgent: null,
            isExclusive,
            url,
            scrapedAt,
        });
    }

    return items;
}

async function scrape99Freelas(category: string, maxPages: number): Promise<FreelanceJobItem[]> {
    const items: FreelanceJobItem[] = [];
    const scrapedAt = new Date().toISOString();

    for (let page = 1; page <= maxPages; page++) {
        const params = new URLSearchParams();
        if (category) params.set('categoria', category);
        params.set('ordem', 'mais-recentes');
        params.set('page', String(page));

        const url = `https://www.99freelas.com.br/projects?${params.toString()}`;
        log.info(`[99Freelas] Fetching page ${page}/${maxPages}`, { url });

        const { body } = await fetchTextWithRetry(url, {
            'User-Agent': CHROME_UA,
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        });

        const parsed = parse99FreelasPage(body, category, scrapedAt);
        log.info(`[99Freelas] Page ${page} returned ${parsed.length} projects`);
        if (parsed.length === 0) break;

        items.push(...parsed);
        if (page < maxPages) await sleep(350);
    }

    return items;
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

    const validSources: SourceName[] = ['workana', '99freelas'];
    const requestedSources =
        Array.isArray(input.sources) && input.sources.length > 0
            ? input.sources.filter((s): s is SourceName => validSources.includes(s))
            : validSources;

    const maxPagesPerSource = Math.min(10, Math.max(1, Number(input.maxPagesPerSource ?? 2) || 2));
    const keywords = (input.keywords ?? [])
        .map((k) => k.trim())
        .filter(Boolean);
    const normalizedKeywords = keywords.map((k) => ({ raw: k, norm: normalizeForMatch(k) }));
    const maxProposals =
        typeof input.maxProposals === 'number' && Number.isFinite(input.maxProposals)
            ? input.maxProposals
            : undefined;

    const workanaCategory = (input.workanaCategory ?? 'it-programming').trim();
    const workanaLanguage = (input.workanaLanguage ?? 'pt').trim();
    const freelasCategory = (input.freelasCategory ?? 'web-mobile-e-software').trim();

    log.info('Starting Workana & 99Freelas scraper', {
        sources: requestedSources,
        maxPagesPerSource,
        keywords,
        maxProposals,
        workanaCategory,
        workanaLanguage,
        freelasCategory,
    });

    const sourceTasks = requestedSources.map(async (source) => {
        try {
            if (source === 'workana') {
                return await scrapeWorkana(workanaCategory, workanaLanguage, maxPagesPerSource);
            }
            return await scrape99Freelas(freelasCategory, maxPagesPerSource);
        } catch (err) {
            log.error(`Failed scraping source "${source}": ${err instanceof Error ? err.message : String(err)}`);
            return [] as FreelanceJobItem[];
        }
    });

    const resultsPerSource = await Promise.all(sourceTasks);
    const allRawItems = resultsPerSource.flat();

    const seen = new Set<string>();
    const finalItems: FreelanceJobItem[] = [];

    for (const item of allRawItems) {
        if (seen.has(item.dedupKey)) continue;
        seen.add(item.dedupKey);

        if (maxProposals !== undefined) {
            if (item.proposalsCount === null || item.proposalsCount > maxProposals) {
                continue;
            }
        }

        if (normalizedKeywords.length > 0) {
            const haystack = normalizeForMatch(
                `${item.title} ${item.description} ${item.skills.join(' ')}`,
            );
            const matched = normalizedKeywords
                .filter((kw) => haystack.includes(kw.norm))
                .map((kw) => kw.raw);
            if (matched.length === 0) continue;
            item.matchedKeywords = matched;
        }

        finalItems.push(item);
    }

    const batchSize = 50;
    for (let i = 0; i < finalItems.length; i += batchSize) {
        const batch = finalItems.slice(i, i + batchSize);
        if (batch.length > 0) {
            await Actor.pushData(batch);
            await safeCharge('job-scraped', batch.length);
        }
    }

    const bySource = finalItems.reduce<Record<string, number>>((acc, item) => {
        acc[item.source] = (acc[item.source] ?? 0) + 1;
        return acc;
    }, {});

    log.info('Scraping finished', {
        totalRaw: allRawItems.length,
        totalSaved: finalItems.length,
        bySource,
    });
} finally {
    await Actor.exit();
}
