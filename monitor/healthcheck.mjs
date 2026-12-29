#!/usr/bin/env node
/**
 * Daily HTTP Watchdog / Health-Check for apify-actors-br (5 Brazilian Apify Actors).
 * Zero external dependencies — uses built-in Node.js ESM fetch.
 *
 * Usage:
 *   node monitor/healthcheck.mjs
 *   node monitor/healthcheck.mjs --json
 */

import http2 from 'node:http2';

const TIMEOUT_MS = 25_000;
const CHROME_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const JSON_MODE = process.argv.includes('--json');

function isCloudflareChallenge(status, body) {
    if (status !== 403 && status !== 503) return false;
    return (
        body.includes('Just a moment...') ||
        body.includes('cf-browser-verification') ||
        body.includes('challenge-platform') ||
        body.includes('Attention Required! | Cloudflare')
    );
}

async function timedCheck(actor, target, fn) {
    const start = performance.now();
    try {
        const res = await fn();
        const latencyMs = Math.round(performance.now() - start);
        return {
            actor,
            target,
            status: res.ok ? 'PASS' : 'FAIL',
            httpStatus: res.httpStatus ?? '-',
            latencyMs,
            records: res.records ?? 0,
            detail: res.detail ?? '',
        };
    } catch (err) {
        const latencyMs = Math.round(performance.now() - start);
        return {
            actor,
            target,
            status: 'FAIL',
            httpStatus: 'ERR',
            latencyMs,
            records: 0,
            detail: err instanceof Error ? err.message : String(err),
        };
    }
}

async function checkPncp() {
    const end = new Date();
    const start = new Date(end.getTime() - 10 * 86400_000);
    const fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
    const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${fmt(start)}&dataFinal=${fmt(end)}&codigoModalidadeContratacao=6&pagina=1&tamanhoPagina=10`;
    // PNCP's gov API is slow/variable (often 3-20s) and occasionally times out under load.
    // Retry on timeout/5xx with backoff so the watchdog doesn't raise a false FAIL on a slow day.
    const PNCP_ATTEMPTS = 3;
    let res;
    for (let attempt = 1; attempt <= PNCP_ATTEMPTS; attempt++) {
        try {
            res = await fetch(url, {
                headers: { 'User-Agent': 'apify-actors-br-healthcheck/1.0', Accept: 'application/json' },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            if (res.ok || (res.status < 500 && res.status !== 429)) break;
        } catch (err) {
            if (attempt === PNCP_ATTEMPTS) throw err;
        }
        if (attempt < PNCP_ATTEMPTS) await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    if (!res || !res.ok) {
        return { ok: false, httpStatus: res?.status ?? 'ERR', records: 0, detail: `HTTP ${res?.status ?? 'timeout'} after ${PNCP_ATTEMPTS} attempts` };
    }
    const json = await res.json();
    const items = Array.isArray(json?.data) ? json.data : [];
    const total = json?.totalRegistros ?? '?';
    return {
        ok: items.length > 0,
        httpStatus: res.status,
        records: items.length,
        detail: `PNCP Pregao Eletronico total=${total}`,
    };
}

async function checkCnpj() {
    const cnpj = '33000167000101'; // Petrobras
    const providers = [
        { name: 'BrasilAPI', url: `https://brasilapi.com.br/api/cnpj/v1/${cnpj}` },
        { name: 'CNPJ.ws', url: `https://publica.cnpj.ws/cnpj/${cnpj}` },
        { name: 'MinhaReceita', url: `https://minhareceita.org/${cnpj}` },
    ];

    let lastStatus = 'ERR';
    let lastErr = 'all providers failed';

    for (const provider of providers) {
        try {
            const res = await fetch(provider.url, {
                headers: { 'User-Agent': 'apify-actors-br-healthcheck/1.0', Accept: 'application/json' },
                signal: AbortSignal.timeout(TIMEOUT_MS),
            });
            lastStatus = res.status;
            if (!res.ok) {
                lastErr = `${provider.name} HTTP ${res.status}`;
                continue;
            }
            const json = await res.json();
            const companyName = json?.razao_social || json?.nome || json?.estabelecimento?.nome_fantasia;
            if (companyName) {
                const qsaCount = Array.isArray(json?.qsa)
                    ? json.qsa.length
                    : Array.isArray(json?.socios)
                        ? json.socios.length
                        : 0;
                return {
                    ok: true,
                    httpStatus: res.status,
                    records: 1,
                    detail: `${provider.name}: ${String(companyName).slice(0, 32)} (QSA=${qsaCount})`,
                };
            }
        } catch (err) {
            lastErr = `${provider.name}: ${err instanceof Error ? err.message : String(err)}`;
        }
    }
    return { ok: false, httpStatus: lastStatus, records: 0, detail: lastErr };
}

async function checkWorkana() {
    return await new Promise((resolve) => {
        const client = http2.connect('https://www.workana.com');
        const timer = setTimeout(() => {
            client.destroy();
            resolve({ ok: false, httpStatus: 'TIMEOUT', records: 0, detail: 'HTTP/2 timeout' });
        }, TIMEOUT_MS);
        client.on('error', (err) => {
            clearTimeout(timer);
            resolve({ ok: false, httpStatus: 'ERR', records: 0, detail: err.message });
        });
        const req = client.request({
            ':method': 'GET',
            ':path': '/jobs?category=it-programming&language=pt&page=1',
            'user-agent': CHROME_UA,
            'x-requested-with': 'XMLHttpRequest',
            accept: 'application/json',
            'accept-language': 'pt-BR,pt;q=0.9,es;q=0.8,en;q=0.7',
        });
        let status = 0;
        const chunks = [];
        req.on('response', (hdrs) => {
            status = Number(hdrs[':status'] || 0);
        });
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            clearTimeout(timer);
            client.close();
            const text = Buffer.concat(chunks).toString('utf8');
            if (status >= 200 && status < 300) {
                try {
                    const json = JSON.parse(text);
                    const jobs = json?.results?.results ?? [];
                    resolve({
                        ok: Array.isArray(jobs) && jobs.length > 0,
                        httpStatus: status,
                        records: Array.isArray(jobs) ? jobs.length : 0,
                        detail: 'HTTP/2 XHR JSON jobs page 1',
                    });
                } catch {
                    resolve({ ok: false, httpStatus: status, records: 0, detail: 'invalid JSON response' });
                }
            } else if (isCloudflareChallenge(status, text)) {
                resolve({ ok: false, httpStatus: status, records: 0, detail: 'Cloudflare challenge on HTTP/2' });
            } else {
                resolve({ ok: false, httpStatus: status, records: 0, detail: `HTTP ${status}` });
            }
        });
        req.on('error', (err) => {
            clearTimeout(timer);
            client.close();
            resolve({ ok: false, httpStatus: 'ERR', records: 0, detail: err.message });
        });
        req.end();
    });
}

async function check99Freelas() {
    const url = 'https://www.99freelas.com.br/projects?page=1';
    const res = await fetch(url, {
        headers: {
            'User-Agent': CHROME_UA,
            Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const html = await res.text();
    if (!res.ok) {
        return { ok: false, httpStatus: res.status, records: 0, detail: `HTTP ${res.status}` };
    }
    const cards = html.match(/<li[^>]+class="[^"]*result-item[^"]*"/gi) ?? [];
    return {
        ok: cards.length > 0,
        httpStatus: res.status,
        records: cards.length,
        detail: cards.length > 0 ? 'HTML project cards parsed' : 'no .result-item cards found (markup changed?)',
    };
}

async function checkGupy() {
    const url = 'https://portal.gupy.io/api/job-search/jobs?jobName=desenvolvedor&limit=10&offset=0';
    const res = await fetch(url, {
        headers: {
            'User-Agent': CHROME_UA,
            Accept: 'application/json',
            Referer: 'https://portal.gupy.io/job-search/term=desenvolvedor',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
        return { ok: false, httpStatus: res.status, records: 0, detail: `HTTP ${res.status}` };
    }
    const json = await res.json();
    const jobs = Array.isArray(json?.data) ? json.data : [];
    const total = json?.pagination?.total ?? '?';
    return {
        ok: jobs.length > 0,
        httpStatus: res.status,
        records: jobs.length,
        detail: `total=${total} jobs available`,
    };
}

async function checkQuintoAndar() {
    const locRes = await fetch(
        'https://apigw.prod.quintoandar.com.br/house-listing-search/v1/search/location/slug/sao-paulo-sp-brasil?country=BR',
        {
            headers: { 'User-Agent': CHROME_UA, Accept: 'application/json' },
            signal: AbortSignal.timeout(TIMEOUT_MS),
        },
    );
    if (!locRes.ok) {
        return { ok: false, httpStatus: locRes.status, records: 0, detail: `location API HTTP ${locRes.status}` };
    }
    const loc = await locRes.json();

    const searchRes = await fetch(
        'https://apigw.prod.quintoandar.com.br/house-listing-search/v3/search/list',
        {
            method: 'POST',
            headers: {
                'User-Agent': CHROME_UA,
                Accept: 'application/json',
                'Content-Type': 'application/json',
                Origin: 'https://www.quintoandar.com.br',
                Referer: 'https://www.quintoandar.com.br/',
            },
            body: JSON.stringify({
                context: { mapShowing: true, listShowing: true, numPhotos: 4, isSSR: false },
                filters: {
                    businessContext: 'RENT',
                    location: {
                        coordinate: loc.center,
                        viewport: loc.viewport,
                        neighborhoods: [],
                        city: loc.city,
                        countryCode: 'BR',
                        address: loc.formattedName,
                    },
                    priceRange: [],
                    specialConditions: [],
                    excludedSpecialConditions: [],
                    houseSpecs: {
                        area: { range: {} },
                        houseTypes: [],
                        amenities: [],
                        installations: [],
                        bathrooms: { range: {} },
                        bedrooms: { range: {} },
                        parkingSpace: { range: {} },
                        suites: { range: {} },
                    },
                    availability: 'ANY',
                    occupancy: 'ANY',
                    partnerIds: [],
                    categories: [],
                    origin: 'HYBRID',
                },
                sorting: { criteria: 'RELEVANCE', order: 'DESC' },
                pagination: { pageSize: 10, offset: 0 },
                slug: 'sao-paulo-sp-brasil',
                fields: ['id', 'rent', 'totalCost', 'area', 'bedrooms', 'neighbourhood', 'city'],
            }),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        },
    );

    if (!searchRes.ok) {
        return { ok: false, httpStatus: searchRes.status, records: 0, detail: `search v3 HTTP ${searchRes.status}` };
    }
    const json = await searchRes.json();
    const hits = Array.isArray(json?.hits?.hits) ? json.hits.hits : [];
    const total = json?.hits?.total?.value ?? json?.hits?.total ?? '?';
    return {
        ok: hits.length > 0,
        httpStatus: searchRes.status,
        records: hits.length,
        detail: `v3 search total=${total} listings in SP`,
    };
}

function renderTable(results) {
    const cols = [
        { key: 'actor', label: 'ACTOR' },
        { key: 'target', label: 'ENDPOINT' },
        { key: 'status', label: 'STATUS' },
        { key: 'httpStatus', label: 'HTTP' },
        { key: 'latencyMs', label: 'LATENCY', fmt: (v) => `${v}ms` },
        { key: 'records', label: 'RECORDS' },
        { key: 'detail', label: 'DETAIL' },
    ];

    const rows = results.map((r) =>
        cols.map((c) => (c.fmt ? c.fmt(r[c.key]) : String(r[c.key]))),
    );
    const widths = cols.map((c, i) =>
        Math.max(c.label.length, ...rows.map((row) => row[i].length)),
    );

    const line = (parts) => parts.map((p, i) => p.padEnd(widths[i])).join('  ');
    const sep = widths.map((w) => '-'.repeat(w)).join('  ');

    console.log(`\napify-actors-br Health-Check — ${new Date().toISOString()}\n`);
    console.log(line(cols.map((c) => c.label)));
    console.log(sep);
    for (const row of rows) {
        console.log(line(row));
    }
    console.log(sep);

    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.length - passed;
    console.log(`Summary: ${passed}/${results.length} PASS, ${failed} FAIL\n`);
}

async function main() {
    const checks = await Promise.all([
        timedCheck('pncp-licitacoes-brazil', 'pncp', checkPncp),
        timedCheck('brazil-cnpj-enricher', 'cnpj', checkCnpj),
        timedCheck('workana-99freelas-jobs', 'workana', checkWorkana),
        timedCheck('workana-99freelas-jobs', '99freelas', check99Freelas),
        timedCheck('gupy-jobs-brazil', 'gupy', checkGupy),
        timedCheck('quintoandar-brazil', 'quintoandar', checkQuintoAndar),
    ]);

    if (JSON_MODE) {
        console.log(
            JSON.stringify(
                {
                    timestamp: new Date().toISOString(),
                    passed: checks.filter((c) => c.status === 'PASS').length,
                    failed: checks.filter((c) => c.status !== 'PASS').length,
                    checks,
                },
                null,
                2,
            ),
        );
    } else {
        renderTable(checks);
    }

    if (checks.some((c) => c.status !== 'PASS')) {
        process.exitCode = 1;
    }
}

await main();
