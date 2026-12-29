import { Actor, log } from 'apify';
import {
    compileKeywords,
    fetchPncpPage,
    matchTender,
    normalizeTender,
    PNCP_MAX_PAGE_SIZE,
    PNCP_MIN_PAGE_SIZE,
    resolveDateRange,
    sleep,
    VALID_UFS,
} from './pncp.js';
import type { ActorInput, ModalityStats, RunSummary, TenderRecord } from './types.js';

if (process.env.APIFY_LOCAL_STORAGE_DIR && !process.env.CRAWLEE_STORAGE_DIR) {
    process.env.CRAWLEE_STORAGE_DIR = process.env.APIFY_LOCAL_STORAGE_DIR;
}

async function safeCharge(eventName: string, count: number): Promise<void> {
    if (count <= 0) return;
    try {
        await Actor.charge({ eventName, count });
    } catch (err) {
        log.debug(`Pay-per-event charge skipped (likely local run): ${err instanceof Error ? err.message : String(err)}`);
    }
}

await Actor.init();

const startedAt = Date.now();

try {
    const input = (await Actor.getInput<ActorInput>()) ?? {};

    const daysBack = Math.max(0, Math.min(365, Math.floor(input.daysBack ?? 7)));
    const { dataInicial, dataFinal } = resolveDateRange(daysBack, input.dataInicial, input.dataFinal);

    const rawModalidades = Array.isArray(input.modalidades) && input.modalidades.length > 0
        ? input.modalidades
        : [6, 8];
    const modalidades = Array.from(
        new Set(
            rawModalidades
                .map((m) => Math.floor(Number(m)))
                .filter((m) => Number.isFinite(m) && m >= 1 && m <= 20),
        ),
    );
    if (modalidades.length === 0) {
        throw new Error('At least one valid PNCP modalidade code (1..20) must be provided.');
    }

    const ufRaw = typeof input.uf === 'string' ? input.uf.trim().toUpperCase() : '';
    const uf = ufRaw.length > 0 ? ufRaw : null;
    if (uf && !VALID_UFS.has(uf)) {
        throw new Error(`Invalid Brazilian state UF "${uf}". Expected 2-letter code like SP, PR, RJ, MG.`);
    }

    const compiledKeywords = compileKeywords(input.keywords);
    const minEstimatedValue = typeof input.minEstimatedValue === 'number' && Number.isFinite(input.minEstimatedValue)
        ? input.minEstimatedValue
        : null;
    const maxEstimatedValue = typeof input.maxEstimatedValue === 'number' && Number.isFinite(input.maxEstimatedValue)
        ? input.maxEstimatedValue
        : null;

    if (minEstimatedValue !== null && maxEstimatedValue !== null && minEstimatedValue > maxEstimatedValue) {
        throw new Error(`minEstimatedValue (${minEstimatedValue}) cannot exceed maxEstimatedValue (${maxEstimatedValue}).`);
    }

    const maxItems = Math.max(1, Math.min(2000, Math.floor(input.maxItems ?? 50)));
    const maxPagesPerModalidade = Math.max(1, Math.min(500, Math.floor(input.maxPagesPerModalidade ?? 60)));

    const hasLocalFilters = compiledKeywords.length > 0 || minEstimatedValue !== null || maxEstimatedValue !== null;
    // Use max page size (50) when filtering locally or when needing > 10 items; clamp to valid PNCP range [10..50]
    const pageSize = hasLocalFilters
        ? PNCP_MAX_PAGE_SIZE
        : Math.max(PNCP_MIN_PAGE_SIZE, Math.min(PNCP_MAX_PAGE_SIZE, maxItems));

    log.info('Starting PNCP Licitações Brazil scraper', {
        dataInicial,
        dataFinal,
        modalidades,
        uf,
        keywords: compiledKeywords.map((k) => k.original),
        minEstimatedValue,
        maxEstimatedValue,
        maxItems,
        pageSize,
    });

    const seenIds = new Set<string>();
    let extractedCount = 0;
    let totalRawScanned = 0;
    let totalPagesFetched = 0;
    const modalityStats: ModalityStats[] = [];

    for (const modalidadeId of modalidades) {
        if (extractedCount >= maxItems) break;

        let pagina = 1;
        let pagesFetched = 0;
        let rawScanned = 0;
        let matchedSaved = 0;
        let totalRegistrosApi = 0;

        while (extractedCount < maxItems && pagesFetched < maxPagesPerModalidade) {
            if (pagesFetched > 0) {
                await sleep(200);
            }

            const page = await fetchPncpPage({
                dataInicial,
                dataFinal,
                modalidadeId,
                pagina,
                tamanhoPagina: pageSize,
                uf,
            });

            pagesFetched++;
            totalPagesFetched++;
            if (pagina === 1) {
                totalRegistrosApi = page.totalRegistros;
                log.info(
                    `Modalidade ${modalidadeId}: ${page.totalRegistros} total records across ${page.totalPaginas} pages (pageSize=${pageSize})`,
                );
            }

            if (page.empty || page.data.length === 0) {
                break;
            }

            const batch: TenderRecord[] = [];
            for (const raw of page.data) {
                rawScanned++;
                totalRawScanned++;

                const id = raw.numeroControlePNCP?.trim()
                    ?? `${raw.orgaoEntidade?.cnpj ?? ''}-${raw.anoCompra ?? ''}-${raw.sequencialCompra ?? ''}`;
                if (id && seenIds.has(id)) continue;

                const { matched, matchedKeywords } = matchTender(
                    raw,
                    compiledKeywords,
                    minEstimatedValue,
                    maxEstimatedValue,
                );
                if (!matched) continue;

                if (id) seenIds.add(id);
                batch.push(normalizeTender(raw, matchedKeywords));

                if (extractedCount + batch.length >= maxItems) {
                    break;
                }
            }

            if (batch.length > 0) {
                await Actor.pushData(batch);
                // Charge ONLY for actual tender records saved to the dataset
                await safeCharge('tender-scraped', batch.length);
                extractedCount += batch.length;
                matchedSaved += batch.length;
                log.info(
                    `Modalidade ${modalidadeId} page ${pagina}/${Math.max(1, page.totalPaginas)}: saved ${batch.length} tenders (total=${extractedCount}/${maxItems})`,
                );
            }

            if (page.paginasRestantes <= 0 || pagina >= page.totalPaginas) {
                break;
            }
            pagina++;
        }

        modalityStats.push({
            modalidadeId,
            pagesFetched,
            rawScanned,
            matchedSaved,
            totalRegistrosApi,
        });
    }

    const summary: RunSummary = {
        dataInicial,
        dataFinal,
        uf,
        modalidades,
        keywords: compiledKeywords.map((k) => k.original),
        minEstimatedValue,
        maxEstimatedValue,
        maxItems,
        extractedCount,
        totalRawScanned,
        totalPagesFetched,
        modalityStats,
        durationMs: Date.now() - startedAt,
    };

    await Actor.setValue('SUMMARY', summary);

    log.info('PNCP Licitações Brazil finished', {
        extractedCount: summary.extractedCount,
        totalRawScanned: summary.totalRawScanned,
        totalPagesFetched: summary.totalPagesFetched,
        durationMs: summary.durationMs,
    });

    await Actor.exit();
} catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`PNCP Licitações Brazil failed: ${message}`);
    await Actor.fail(message);
}
