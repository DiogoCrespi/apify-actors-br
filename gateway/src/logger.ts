/**
 * Minimal structured logger shim.
 *
 * The engine modules were lifted from the Apify Actors, where they imported
 * `{ log }` from the `apify` package. This gateway has no Apify runtime, so we
 * provide a drop-in `log` with the same call shape (`log.info(msg, meta?)`).
 */

type Meta = Record<string, unknown> | unknown;

const LEVEL = (process.env.LOG_LEVEL ?? 'info').toLowerCase();
const LEVELS: Record<string, number> = { debug: 10, info: 20, warning: 30, error: 40 };
const threshold = LEVELS[LEVEL] ?? 20;

function emit(level: keyof typeof LEVELS, stream: 'log' | 'warn' | 'error', msg: string, meta?: Meta): void {
    if (LEVELS[level] < threshold) return;
    const line = `[${new Date().toISOString()}] ${level.toUpperCase()} ${msg}`;
    if (meta !== undefined) {
        console[stream](line, meta);
    } else {
        console[stream](line);
    }
}

export const log = {
    debug: (msg: string, meta?: Meta) => emit('debug', 'log', msg, meta),
    info: (msg: string, meta?: Meta) => emit('info', 'log', msg, meta),
    warning: (msg: string, meta?: Meta) => emit('warning', 'warn', msg, meta),
    error: (msg: string, meta?: Meta) => emit('error', 'error', msg, meta),
};
