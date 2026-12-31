import https from 'node:https';

/**
 * Pure-HTTP engine for official Central Bank of Brazil (Banco Central / BCB)
 * macroeconomic series (SGS), PTAX official FX rates (Olinda OData),
 * monetary correction calculator, and Brazilian national holidays / business days.
 *
 * Zero disk writes (100% compatible with --read-only containers); bounded in-memory TTL cache.
 */

const BCB_SGS_BASE = 'https://api.bcb.gov.br/dados/serie';
const BCB_PTAX_BASE = 'https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata';
const UPSTREAM_TIMEOUT_MS = 12_000;
const MAX_CACHE_ENTRIES = 256;

export interface SeriesMeta {
    slug: string;
    code: number;
    name: string;
    unit: string;
    frequency: 'daily' | 'monthly' | 'annual_target';
    compoundable: boolean;
}

export const BCB_SERIES: Record<string, SeriesMeta> = {
    selic: {
        slug: 'selic',
        code: 432,
        name: 'Taxa Selic Meta (COPOM)',
        unit: '% a.a.',
        frequency: 'annual_target',
        compoundable: false,
    },
    selic_mensal: {
        slug: 'selic_mensal',
        code: 4390,
        name: 'Taxa Selic Acumulada no Mês',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
    selic_diaria: {
        slug: 'selic_diaria',
        code: 11,
        name: 'Taxa Selic Diária',
        unit: '% a.d.',
        frequency: 'daily',
        compoundable: true,
    },
    ipca: {
        slug: 'ipca',
        code: 433,
        name: 'IPCA (IBGE) — Variação Mensal',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
    ipca_15: {
        slug: 'ipca_15',
        code: 7478,
        name: 'IPCA-15 (IBGE) — Variação Mensal',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
    igpm: {
        slug: 'igpm',
        code: 189,
        name: 'IGP-M (FGV) — Variação Mensal',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
    inpc: {
        slug: 'inpc',
        code: 188,
        name: 'INPC (IBGE) — Variação Mensal',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
    cdi: {
        slug: 'cdi',
        code: 12,
        name: 'Taxa CDI Diária',
        unit: '% a.d.',
        frequency: 'daily',
        compoundable: true,
    },
    cdi_mensal: {
        slug: 'cdi_mensal',
        code: 4391,
        name: 'Taxa CDI Acumulada no Mês',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
    tr: {
        slug: 'tr',
        code: 226,
        name: 'Taxa Referencial (TR)',
        unit: '% a.m.',
        frequency: 'monthly',
        compoundable: true,
    },
};

const SUPPORTED_PTAX_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'CHF', 'AUD', 'DKK', 'NOK', 'SEK']);

interface CacheEntry<T> {
    value: T;
    expiresAt: number;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();

function cacheGet<T>(key: string): T | null {
    const entry = memoryCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        memoryCache.delete(key);
        return null;
    }
    return entry.value as T;
}

function cacheSet<T>(key: string, value: T, ttlMs: number): void {
    if (memoryCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = memoryCache.keys().next().value;
        if (oldestKey) memoryCache.delete(oldestKey);
    }
    memoryCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function httpsGetJsonIpv4<T>(urlStr: string): Promise<T> {
    return new Promise((resolve, reject) => {
        const req = https.get(
            urlStr,
            {
                family: 4,
                timeout: UPSTREAM_TIMEOUT_MS,
                headers: {
                    Accept: 'application/json',
                    'User-Agent': 'BrazilDataAPI/1.0 (+https://br-data.diogocrespi.site)',
                },
            },
            (res) => {
                const status = res.statusCode ?? 0;
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer) => chunks.push(chunk));
                res.on('end', () => {
                    const body = Buffer.concat(chunks).toString('utf8');
                    if (status < 200 || status >= 300) {
                        reject(new Error(`BCB upstream returned HTTP ${status} for ${urlStr}`));
                        return;
                    }
                    try {
                        resolve(JSON.parse(body) as T);
                    } catch (e) {
                        reject(new Error(`Invalid JSON from BCB (${urlStr}): ${(e as Error).message}`));
                    }
                });
            },
        );
        req.on('timeout', () => {
            req.destroy(new Error(`BCB upstream timed out after ${UPSTREAM_TIMEOUT_MS}ms`));
        });
        req.on('error', reject);
    });
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            return await httpsGetJsonIpv4<T>(url);
        } catch (err) {
            lastErr = err;
            if (attempt === 0) {
                await new Promise((r) => setTimeout(r, 350));
            }
        }
    }
    throw lastErr;
}

function isoToBcbDate(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!m) {
        const err = new Error(`Invalid date "${iso}". Expected YYYY-MM-DD.`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }
    return `${m[3]}/${m[2]}/${m[1]}`;
}

function isoToOlindaDate(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
    if (!m) {
        const err = new Error(`Invalid date "${iso}". Expected YYYY-MM-DD.`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }
    return `${m[2]}-${m[3]}-${m[1]}`;
}

function bcbDateToIso(brDate: string): string {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(brDate.trim());
    if (!m) return brDate;
    return `${m[3]}-${m[2]}-${m[1]}`;
}

export interface SeriesPoint {
    date: string; // YYYY-MM-DD
    value: number;
}

export interface SeriesResponse {
    indicator: string;
    sgsCode: number;
    name: string;
    unit: string;
    frequency: string;
    source: string;
    count: number;
    latest: SeriesPoint | null;
    compoundedPct: number | null;
    points: SeriesPoint[];
}

export function resolveSeriesMeta(indicator: string): SeriesMeta {
    const clean = indicator.trim().toLowerCase();
    if (BCB_SERIES[clean]) return BCB_SERIES[clean];
    if (/^\d{1,6}$/.test(clean)) {
        const code = Number(clean);
        return {
            slug: clean,
            code,
            name: `BCB SGS Series #${code}`,
            unit: 'native',
            frequency: 'monthly',
            compoundable: true,
        };
    }
    const err = new Error(
        `Unknown indicator "${indicator}". Supported slugs: ${Object.keys(BCB_SERIES).join(', ')} (or any numeric BCB SGS code).`,
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
}

export async function fetchBcbSeries(params: {
    indicator: string;
    startDate?: string;
    endDate?: string;
    last?: number;
}): Promise<SeriesResponse> {
    const meta = resolveSeriesMeta(params.indicator);
    const last = params.last !== undefined ? Math.min(Math.max(Math.trunc(params.last), 1), 120) : undefined;

    let url: string;
    let sliceLast: number | null = null;
    if (params.startDate || params.endDate) {
        const endIso = params.endDate ?? new Date().toISOString().slice(0, 10);
        const startIso = params.startDate ?? (() => {
            const d = new Date(`${endIso}T00:00:00Z`);
            d.setUTCFullYear(d.getUTCFullYear() - 1);
            return d.toISOString().slice(0, 10);
        })();
        url = `${BCB_SGS_BASE}/bcdata.sgs.${meta.code}/dados?formato=json&dataInicial=${isoToBcbDate(startIso)}&dataFinal=${isoToBcbDate(endIso)}`;
    } else {
        // BCB's Azure CDN occasionally returns bare HTTP 304 on /dados/ultimos/{N};
        // querying explicit dataInicial/dataFinal and slicing the last N points is reliable.
        const n = last ?? 12;
        sliceLast = n;
        const end = new Date();
        const start = new Date(end.getTime());
        if (meta.frequency === 'monthly') {
            start.setUTCMonth(start.getUTCMonth() - (n + 4));
        } else {
            start.setUTCDate(start.getUTCDate() - Math.max(n * 2 + 15, 60));
        }
        url = `${BCB_SGS_BASE}/bcdata.sgs.${meta.code}/dados?formato=json&dataInicial=${isoToBcbDate(start.toISOString().slice(0, 10))}&dataFinal=${isoToBcbDate(end.toISOString().slice(0, 10))}`;
    }

    const cacheKey = `${url}|last=${sliceLast ?? ''}`;
    const cached = cacheGet<SeriesResponse>(cacheKey);
    if (cached) return cached;

    const raw = await fetchJsonWithTimeout<Array<{ data: string; valor: string }>>(url);
    let points: SeriesPoint[] = Array.isArray(raw)
        ? raw
              .map((row) => ({
                  date: bcbDateToIso(row.data),
                  value: Number(row.valor),
              }))
              .filter((p) => Number.isFinite(p.value))
        : [];

    if (sliceLast !== null && points.length > sliceLast) {
        points = points.slice(-sliceLast);
    }

    let compoundedPct: number | null = null;
    if (meta.compoundable && points.length > 0) {
        const factor = points.reduce((acc, p) => acc * (1 + p.value / 100), 1);
        compoundedPct = Number(((factor - 1) * 100).toFixed(4));
    }

    const result: SeriesResponse = {
        indicator: meta.slug,
        sgsCode: meta.code,
        name: meta.name,
        unit: meta.unit,
        frequency: meta.frequency,
        source: 'Banco Central do Brasil (SGS)',
        count: points.length,
        latest: points.length > 0 ? points[points.length - 1] : null,
        compoundedPct,
        points,
    };

    cacheSet(cacheKey, result, 6 * 60 * 60 * 1000); // 6h TTL
    return result;
}

// ------------------------------------------------------------ PTAX FX

export interface PtaxQuote {
    currency: string;
    date: string;
    quotedAt: string;
    buyRate: number;
    sellRate: number;
    bulletinType?: string;
}

export async function fetchBcbPtax(params: {
    currency?: string;
    date?: string;
    startDate?: string;
    endDate?: string;
}): Promise<Record<string, unknown>> {
    const currency = (params.currency ?? 'USD').trim().toUpperCase();
    if (!SUPPORTED_PTAX_CURRENCIES.has(currency)) {
        const err = new Error(
            `Unsupported PTAX currency "${currency}". Supported: ${Array.from(SUPPORTED_PTAX_CURRENCIES).join(', ')}.`,
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    if (params.startDate && params.endDate) {
        const url =
            currency === 'USD'
                ? `${BCB_PTAX_BASE}/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial='${isoToOlindaDate(params.startDate)}'&@dataFinalCotacao='${isoToOlindaDate(params.endDate)}'&$format=json`
                : `${BCB_PTAX_BASE}/CotacaoMoedaPeriodo(moeda=@moeda,dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@moeda='${currency}'&@dataInicial='${isoToOlindaDate(params.startDate)}'&@dataFinalCotacao='${isoToOlindaDate(params.endDate)}'&$filter=tipoBoletim%20eq%20'Fechamento'&$format=json`;

        const cached = cacheGet<Record<string, unknown>>(url);
        if (cached) return cached;

        const payload = await fetchJsonWithTimeout<{
            value?: Array<{
                cotacaoCompra: number;
                cotacaoVenda: number;
                dataHoraCotacao: string;
                tipoBoletim?: string;
            }>;
        }>(url);

        const quotes: PtaxQuote[] = (payload.value ?? []).map((q) => ({
            currency,
            date: q.dataHoraCotacao.slice(0, 10),
            quotedAt: q.dataHoraCotacao,
            buyRate: q.cotacaoCompra,
            sellRate: q.cotacaoVenda,
            bulletinType: q.tipoBoletim,
        }));

        const result = {
            currency,
            baseCurrency: 'BRL',
            source: 'Banco Central do Brasil (PTAX Olinda)',
            startDate: params.startDate,
            endDate: params.endDate,
            count: quotes.length,
            latest: quotes.length > 0 ? quotes[quotes.length - 1] : null,
            quotes,
        };
        cacheSet(url, result, 60 * 60 * 1000);
        return result;
    }

    // Single date with automatic fallback up to 7 calendar days back (weekends / holidays)
    const targetIso = params.date ?? new Date().toISOString().slice(0, 10);
    const cacheKey = `ptax:single:${currency}:${targetIso}`;
    const cached = cacheGet<Record<string, unknown>>(cacheKey);
    if (cached) return cached;

    const baseDate = new Date(`${targetIso}T12:00:00Z`);
    if (Number.isNaN(baseDate.getTime())) {
        const err = new Error(`Invalid date "${targetIso}". Expected YYYY-MM-DD.`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    for (let offset = 0; offset <= 7; offset += 1) {
        const probe = new Date(baseDate.getTime() - offset * 86_400_000);
        const probeIso = probe.toISOString().slice(0, 10);
        const url =
            currency === 'USD'
                ? `${BCB_PTAX_BASE}/CotacaoDolarDia(dataCotacao=@dataCotacao)?@dataCotacao='${isoToOlindaDate(probeIso)}'&$format=json`
                : `${BCB_PTAX_BASE}/CotacaoMoedaDia(moeda=@moeda,dataCotacao=@dataCotacao)?@moeda='${currency}'&@dataCotacao='${isoToOlindaDate(probeIso)}'&$format=json`;

        const payload = await fetchJsonWithTimeout<{
            value?: Array<{
                cotacaoCompra: number;
                cotacaoVenda: number;
                dataHoraCotacao: string;
                tipoBoletim?: string;
            }>;
        }>(url);

        const rows = payload.value ?? [];
        if (rows.length > 0) {
            const closing = rows.find((r) => r.tipoBoletim === 'Fechamento') ?? rows[rows.length - 1];
            const result = {
                currency,
                baseCurrency: 'BRL',
                source: 'Banco Central do Brasil (PTAX Olinda)',
                requestedDate: targetIso,
                effectiveDate: probeIso,
                fallbackDays: offset,
                buyRate: closing.cotacaoCompra,
                sellRate: closing.cotacaoVenda,
                quotedAt: closing.dataHoraCotacao,
                bulletinType: closing.tipoBoletim ?? 'Fechamento',
            };
            cacheSet(cacheKey, result, 60 * 60 * 1000);
            return result;
        }
    }

    throw new Error(`No PTAX quote found for ${currency} within 7 days of ${targetIso}.`);
}

// ------------------------------------------------------------ Indicators snapshot

export async function fetchBcbIndicatorsSnapshot(): Promise<Record<string, unknown>> {
    const cacheKey = 'bcb:indicators:snapshot';
    const cached = cacheGet<Record<string, unknown>>(cacheKey);
    if (cached) return cached;

    const [selic, ipca, igpm, inpc, cdi, ptaxUsd] = await Promise.all([
        fetchBcbSeries({ indicator: 'selic', last: 1 }),
        fetchBcbSeries({ indicator: 'ipca', last: 12 }),
        fetchBcbSeries({ indicator: 'igpm', last: 12 }),
        fetchBcbSeries({ indicator: 'inpc', last: 12 }),
        fetchBcbSeries({ indicator: 'cdi_mensal', last: 12 }),
        fetchBcbPtax({ currency: 'USD' }).catch(() => null),
    ]);

    const result = {
        country: 'BR',
        source: 'Banco Central do Brasil (SGS + PTAX Olinda)',
        retrievedAt: new Date().toISOString(),
        indicators: {
            selicTargetAnnualPct: selic.latest,
            ipca: {
                latestMonthlyPct: ipca.latest,
                accumulated12mPct: ipca.compoundedPct,
            },
            igpm: {
                latestMonthlyPct: igpm.latest,
                accumulated12mPct: igpm.compoundedPct,
            },
            inpc: {
                latestMonthlyPct: inpc.latest,
                accumulated12mPct: inpc.compoundedPct,
            },
            cdi: {
                latestMonthlyPct: cdi.latest,
                accumulated12mPct: cdi.compoundedPct,
            },
            ptaxUsdBrl: ptaxUsd
                ? {
                      effectiveDate: ptaxUsd.effectiveDate,
                      buyRate: ptaxUsd.buyRate,
                      sellRate: ptaxUsd.sellRate,
                  }
                : null,
        },
    };

    cacheSet(cacheKey, result, 60 * 60 * 1000); // 1h TTL
    return result;
}

// ------------------------------------------------------------ Monetary Correction

const CORRECTION_INDEX_MAP: Record<string, string> = {
    ipca: 'ipca',
    igpm: 'igpm',
    inpc: 'inpc',
    selic: 'selic_mensal',
    cdi: 'cdi_mensal',
    tr: 'tr',
};

export async function calculateMonetaryCorrection(params: {
    amount: number;
    index: string;
    startDate: string;
    endDate: string;
    interestMonthlyPct?: number;
    interestMode?: 'simple' | 'compound';
}): Promise<Record<string, unknown>> {
    if (!Number.isFinite(params.amount) || params.amount <= 0) {
        const err = new Error('Parameter "amount" must be a positive number.') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    const indexKey = params.index.trim().toLowerCase();
    const mappedSlug = CORRECTION_INDEX_MAP[indexKey];
    if (!mappedSlug) {
        const err = new Error(
            `Unsupported correction index "${params.index}". Supported: ${Object.keys(CORRECTION_INDEX_MAP).join(', ')}.`,
        ) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    if (params.startDate > params.endDate) {
        const err = new Error('"startDate" must be earlier than or equal to "endDate".') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    const series = await fetchBcbSeries({
        indicator: mappedSlug,
        startDate: params.startDate,
        endDate: params.endDate,
    });

    let factor = 1;
    const breakdown: Array<{ month: string; ratePct: number; cumulativeFactor: number; runningAmount: number }> = [];

    for (const pt of series.points) {
        factor *= 1 + pt.value / 100;
        breakdown.push({
            month: pt.date.slice(0, 7),
            ratePct: pt.value,
            cumulativeFactor: Number(factor.toFixed(6)),
            runningAmount: Number((params.amount * factor).toFixed(2)),
        });
    }

    const correctedAmount = Number((params.amount * factor).toFixed(2));
    const correctionPct = Number(((factor - 1) * 100).toFixed(4));

    const interestMonthlyPct = params.interestMonthlyPct ?? 0;
    const interestMode = params.interestMode ?? 'simple';
    const monthsCount = series.points.length;

    let interestAmount = 0;
    if (interestMonthlyPct > 0 && monthsCount > 0) {
        if (interestMode === 'compound') {
            const iFactor = Math.pow(1 + interestMonthlyPct / 100, monthsCount) - 1;
            interestAmount = Number((correctedAmount * iFactor).toFixed(2));
        } else {
            interestAmount = Number((correctedAmount * (interestMonthlyPct / 100) * monthsCount).toFixed(2));
        }
    }

    const totalAmount = Number((correctedAmount + interestAmount).toFixed(2));

    return {
        index: indexKey,
        sgsCode: series.sgsCode,
        indexName: series.name,
        source: series.source,
        startDate: params.startDate,
        endDate: params.endDate,
        monthsApplied: monthsCount,
        originalAmount: Number(params.amount.toFixed(2)),
        correctionFactor: Number(factor.toFixed(6)),
        correctionPct,
        correctedAmount,
        interestMonthlyPct,
        interestMode,
        interestAmount,
        totalAmount,
        breakdown,
    };
}

// ------------------------------------------------------------ Brazilian Holidays & Business Days

/** Anonymous Gregorian algorithm (Meeus/Jones/Butcher) for Easter Sunday. */
function computeEasterUtc(year: number): Date {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31); // 3=March, 4=April
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
}

function addCalendarDaysUtc(d: Date, days: number): Date {
    return new Date(d.getTime() + days * 86_400_000);
}

function toIsoDate(d: Date): string {
    return d.toISOString().slice(0, 10);
}

export interface HolidayItem {
    date: string;
    name: string;
    type: 'national' | 'bank_optional';
}

export function getBrazilNationalHolidays(year: number, includeBankOptional = false): HolidayItem[] {
    const easter = computeEasterUtc(year);
    const goodFriday = addCalendarDaysUtc(easter, -2);
    const carnivalMon = addCalendarDaysUtc(easter, -48);
    const carnivalTue = addCalendarDaysUtc(easter, -47);
    const corpusChristi = addCalendarDaysUtc(easter, 60);

    const list: HolidayItem[] = [
        { date: `${year}-01-01`, name: 'Confraternização Universal', type: 'national' },
        { date: toIsoDate(goodFriday), name: 'Sexta-feira Santa', type: 'national' },
        { date: `${year}-04-21`, name: 'Tiradentes', type: 'national' },
        { date: `${year}-05-01`, name: 'Dia do Trabalho', type: 'national' },
        { date: `${year}-09-07`, name: 'Independência do Brasil', type: 'national' },
        { date: `${year}-10-12`, name: 'Nossa Senhora Aparecida', type: 'national' },
        { date: `${year}-11-02`, name: 'Finados', type: 'national' },
        { date: `${year}-11-15`, name: 'Proclamação da República', type: 'national' },
        { date: `${year}-12-25`, name: 'Natal', type: 'national' },
    ];

    // Dia Nacional de Zumbi e da Consciência Negra became national holiday via Law 14.759/2023
    if (year >= 2024) {
        list.push({ date: `${year}-11-20`, name: 'Dia Nacional de Zumbi e da Consciência Negra', type: 'national' });
    }

    if (includeBankOptional) {
        list.push(
            { date: toIsoDate(carnivalMon), name: 'Carnaval (Segunda-feira - ANBIMA/Febraban)', type: 'bank_optional' },
            { date: toIsoDate(carnivalTue), name: 'Carnaval (Terça-feira - ANBIMA/Febraban)', type: 'bank_optional' },
            { date: toIsoDate(corpusChristi), name: 'Corpus Christi (ANBIMA/Febraban)', type: 'bank_optional' },
        );
    }

    return list.sort((a, b) => a.date.localeCompare(b.date));
}

function buildHolidaySet(startYear: number, endYear: number, includeAnbima: boolean): Set<string> {
    const set = new Set<string>();
    for (let y = startYear; y <= endYear; y += 1) {
        for (const h of getBrazilNationalHolidays(y, includeAnbima)) {
            set.add(h.date);
        }
    }
    return set;
}

export function calculateBrazilBusinessDays(params: {
    startDate: string;
    endDate?: string;
    addDays?: number;
    includeAnbima?: boolean;
}): Record<string, unknown> {
    const includeAnbima = params.includeAnbima !== false; // default true (Brazilian banking standard)
    const start = new Date(`${params.startDate}T00:00:00Z`);
    if (Number.isNaN(start.getTime())) {
        const err = new Error(`Invalid startDate "${params.startDate}". Expected YYYY-MM-DD.`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    if (params.addDays !== undefined) {
        const steps = Math.trunc(params.addDays);
        if (Math.abs(steps) > 3650) {
            const err = new Error('"addDays" must be between -3650 and 3650.') as Error & { statusCode?: number };
            err.statusCode = 400;
            throw err;
        }
        const direction = steps >= 0 ? 1 : -1;
        let remaining = Math.abs(steps);
        let cur = new Date(start.getTime());
        const minY = start.getUTCFullYear() - 15;
        const maxY = start.getUTCFullYear() + 15;
        const holidays = buildHolidaySet(minY, maxY, includeAnbima);

        while (remaining > 0) {
            cur = addCalendarDaysUtc(cur, direction);
            const dow = cur.getUTCDay();
            const iso = toIsoDate(cur);
            if (dow !== 0 && dow !== 6 && !holidays.has(iso)) {
                remaining -= 1;
            }
        }

        const resultDate = toIsoDate(cur);
        return {
            mode: 'add',
            calendar: includeAnbima ? 'brazil_banking_anbima' : 'brazil_national_statutory',
            startDate: params.startDate,
            addBusinessDays: steps,
            resultDate,
            isStartBusinessDay: start.getUTCDay() !== 0 && start.getUTCDay() !== 6 && !holidays.has(params.startDate),
        };
    }

    const endIso = params.endDate ?? params.startDate;
    const end = new Date(`${endIso}T00:00:00Z`);
    if (Number.isNaN(end.getTime()) || end < start) {
        const err = new Error(`Invalid endDate "${endIso}". Must be YYYY-MM-DD >= startDate.`) as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    const diffDays = Math.round((end.getTime() - start.getTime()) / 86_400_000);
    if (diffDays > 3660) {
        const err = new Error('Date range cannot exceed 10 years (3660 calendar days).') as Error & { statusCode?: number };
        err.statusCode = 400;
        throw err;
    }

    const holidays = buildHolidaySet(start.getUTCFullYear(), end.getUTCFullYear(), includeAnbima);
    let businessDays = 0;
    let weekendDays = 0;
    const holidaysInRange: HolidayItem[] = [];
    const allHolidayMap = new Map<string, HolidayItem>();
    for (let y = start.getUTCFullYear(); y <= end.getUTCFullYear(); y += 1) {
        for (const h of getBrazilNationalHolidays(y, includeAnbima)) {
            allHolidayMap.set(h.date, h);
        }
    }

    for (let i = 0; i <= diffDays; i += 1) {
        const d = addCalendarDaysUtc(start, i);
        const dow = d.getUTCDay();
        const iso = toIsoDate(d);
        const h = allHolidayMap.get(iso);
        if (h) holidaysInRange.push(h);
        if (dow === 0 || dow === 6) {
            weekendDays += 1;
        } else if (!holidays.has(iso)) {
            businessDays += 1;
        }
    }

    return {
        mode: 'between',
        calendar: includeAnbima ? 'brazil_banking_anbima' : 'brazil_national_statutory',
        startDate: params.startDate,
        endDate: endIso,
        calendarDaysInclusive: diffDays + 1,
        businessDaysInclusive: businessDays,
        weekendDays,
        holidaysInRange,
    };
}
