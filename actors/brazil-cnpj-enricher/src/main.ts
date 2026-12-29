import { Actor, log } from 'apify';
import { formatCnpj, isValidCnpj, stripNonDigits } from './cnpj.js';
import { lookupCnpjWithFallback, sleep } from './sources.js';
import type { ActorInput, CnpjSourceName, FailedCnpjRecord, RunSummary } from './types.js';

async function safeCharge(eventName: string, count: number): Promise<void> {
    if (count <= 0) return;
    try {
        await Actor.charge({ eventName, count });
    } catch (err) {
        log.debug(`Pay-per-event charge skipped (likely local run): ${err instanceof Error ? err.message : String(err)}`);
    }
}

if (process.env.APIFY_LOCAL_STORAGE_DIR && !process.env.CRAWLEE_STORAGE_DIR) {
    process.env.CRAWLEE_STORAGE_DIR = process.env.APIFY_LOCAL_STORAGE_DIR;
}

await Actor.init();

const startedAt = Date.now();

try {
    const input = (await Actor.getInput<ActorInput>()) ?? ({ cnpjs: [] } as ActorInput);

    if (!Array.isArray(input.cnpjs) || input.cnpjs.length === 0) {
        throw new Error('Input field "cnpjs" must be a non-empty array of Brazilian CNPJ strings.');
    }

    const concurrency = Math.max(1, Math.min(5, Math.floor(input.concurrency ?? 2)));
    const delayMs = Math.max(0, Math.min(10_000, Math.floor(input.delayMs ?? 350)));
    const includeFailedRecords = Boolean(input.includeFailedRecords);

    // Deduplicate valid CNPJs while preserving original order; track invalid entries separately
    const seenValid = new Set<string>();
    const validQueue: Array<{ raw: string; cnpj14: string }> = [];
    const failures: FailedCnpjRecord[] = [];
    let invalidCount = 0;

    for (const entry of input.cnpjs) {
        const raw = typeof entry === 'string' ? entry.trim() : String(entry ?? '').trim();
        const digits = stripNonDigits(raw);

        if (!isValidCnpj(digits)) {
            invalidCount++;
            const failed: FailedCnpjRecord = {
                input: raw,
                cnpj: digits.length > 0 ? digits : null,
                cnpjFormatted: digits.length === 14 ? formatCnpj(digits) : null,
                status: 'invalid_cnpj',
                error: 'Invalid CNPJ check digits or length (expected 14 valid Brazilian CNPJ digits).',
                attemptedSources: [],
                enrichedAt: new Date().toISOString(),
            };
            failures.push(failed);
            log.warning(`Skipping invalid CNPJ: "${raw}"`);
            if (includeFailedRecords) {
                await Actor.pushData(failed);
            }
            continue;
        }

        if (!seenValid.has(digits)) {
            seenValid.add(digits);
            validQueue.push({ raw, cnpj14: digits });
        }
    }

    log.info(`Starting Brazil CNPJ Enricher`, {
        totalInput: input.cnpjs.length,
        uniqueValid: validQueue.length,
        invalidCount,
        concurrency,
        delayMs,
    });

    const sourceBreakdown: Record<CnpjSourceName, number> = {
        brasilapi: 0,
        cnpjws: 0,
        minhareceita: 0,
        receitaws: 0,
    };

    let enrichedCount = 0;
    let failedCount = 0;
    let cursor = 0;

    const worker = async (workerId: number): Promise<void> => {
        let handledByWorker = 0;

        while (true) {
            const index = cursor++;
            if (index >= validQueue.length) break;

            if (handledByWorker > 0 && delayMs > 0) {
                await sleep(delayMs);
            }
            handledByWorker++;

            const item = validQueue[index];
            const result = await lookupCnpjWithFallback(item.cnpj14);

            if (result.record) {
                await Actor.pushData(result.record);
                // Charge ONLY after a valid CNPJ was successfully enriched and stored
                await safeCharge('cnpj-enriched', 1);

                enrichedCount++;
                sourceBreakdown[result.record.source]++;
                log.info(
                    `[worker ${workerId}] Enriched ${result.record.cnpjFormatted} (${result.record.razaoSocial}) via ${result.record.source}`,
                );
            } else {
                failedCount++;
                const failed: FailedCnpjRecord = {
                    input: item.raw,
                    cnpj: item.cnpj14,
                    cnpjFormatted: formatCnpj(item.cnpj14),
                    status: 'lookup_failed',
                    error: result.errors.join(' | '),
                    attemptedSources: result.attemptedSources,
                    enrichedAt: new Date().toISOString(),
                };
                failures.push(failed);
                log.warning(
                    `[worker ${workerId}] Failed to enrich ${formatCnpj(item.cnpj14)} across all sources: ${failed.error}`,
                );
                if (includeFailedRecords) {
                    await Actor.pushData(failed);
                }
            }
        }
    };

    const workerCount = Math.min(concurrency, Math.max(1, validQueue.length));
    if (validQueue.length > 0) {
        await Promise.all(Array.from({ length: workerCount }, (_, idx) => worker(idx + 1)));
    }

    const summary: RunSummary = {
        totalInput: input.cnpjs.length,
        uniqueInput: validQueue.length + invalidCount,
        invalidCount,
        enrichedCount,
        failedCount,
        sourceBreakdown,
        durationMs: Date.now() - startedAt,
        failures,
    };

    await Actor.setValue('SUMMARY', summary);

    log.info('Brazil CNPJ Enricher finished', {
        enrichedCount: summary.enrichedCount,
        failedCount: summary.failedCount,
        invalidCount: summary.invalidCount,
        sourceBreakdown: summary.sourceBreakdown,
        durationMs: summary.durationMs,
    });

    await Actor.exit();
} catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error(`Brazil CNPJ Enricher failed: ${message}`);
    await Actor.fail(message);
}
