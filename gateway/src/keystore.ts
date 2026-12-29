import { timingSafeEqual } from 'node:crypto';

/**
 * Pluggable API-key store.
 *
 * The gateway ships with an in-memory implementation seeded from the
 * `API_KEYS` env var (comma-separated). A future billing module can implement
 * the same `KeyStore` interface (backed by Postgres, Redis, Stripe metadata,
 * PIX/Asaas subscriptions, etc.) and be dropped in without touching the server.
 */

export interface KeyQuota {
    /** Monthly request allowance. `null` = unlimited (e.g. internal/admin keys). */
    monthlyLimit: number | null;
    /** Requests consumed so far in the current window. */
    used: number;
    /** Plan label surfaced to the caller (basic | pro | ultra | unlimited). */
    plan: string;
    /** Per-key rate limit: max requests per `rateWindowMs`. */
    rateMax: number;
    rateWindowMs: number;
}

export interface KeyStore {
    /** True if the key is known and active. */
    isValid(key: string): boolean | Promise<boolean>;
    /** Record a single successful billable request against the key. */
    recordUsage(key: string): void | Promise<void>;
    /** Current quota + usage snapshot, or null if the key is unknown. */
    getQuota(key: string): KeyQuota | null | Promise<KeyQuota | null>;
}

interface KeyEntry {
    plan: string;
    monthlyLimit: number | null;
    used: number;
    rateMax: number;
    rateWindowMs: number;
}

const DEFAULT_RATE_MAX = Number(process.env.RATE_LIMIT_MAX ?? 60);
const DEFAULT_RATE_WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000);

/**
 * In-memory KeyStore. Usage counters reset on process restart; this is a
 * reference implementation, not durable billing state.
 */
export class InMemoryKeyStore implements KeyStore {
    private readonly keys = new Map<string, KeyEntry>();

    constructor(seed?: string) {
        const raw = seed ?? process.env.API_KEYS ?? '';
        for (const part of raw.split(',')) {
            const key = part.trim();
            if (key) this.addKey(key);
        }
    }

    /**
     * Add a key. Accepts either a bare key (defaults to the "basic" plan) or a
     * `key:plan` pair where plan ∈ {basic, pro, ultra, unlimited}.
     */
    addKey(spec: string): void {
        const [key, planRaw] = spec.split(':');
        const plan = (planRaw ?? 'basic').trim().toLowerCase();
        this.keys.set(key.trim(), this.entryForPlan(plan));
    }

    private entryForPlan(plan: string): KeyEntry {
        switch (plan) {
            case 'unlimited':
                return { plan, monthlyLimit: null, used: 0, rateMax: 600, rateWindowMs: DEFAULT_RATE_WINDOW_MS };
            case 'ultra':
                return { plan, monthlyLimit: 1_000_000, used: 0, rateMax: 300, rateWindowMs: DEFAULT_RATE_WINDOW_MS };
            case 'pro':
                return { plan, monthlyLimit: 100_000, used: 0, rateMax: 120, rateWindowMs: DEFAULT_RATE_WINDOW_MS };
            case 'basic':
            default:
                return {
                    plan: 'basic',
                    monthlyLimit: 1_000,
                    used: 0,
                    rateMax: DEFAULT_RATE_MAX,
                    rateWindowMs: DEFAULT_RATE_WINDOW_MS,
                };
        }
    }

    isValid(key: string): boolean {
        const keyBuf = Buffer.from(key, 'utf8');
        let matched = false;
        for (const candidate of this.keys.keys()) {
            const candBuf = Buffer.from(candidate, 'utf8');
            if (candBuf.length === keyBuf.length && timingSafeEqual(candBuf, keyBuf)) {
                matched = true;
            }
        }
        return matched;
    }

    recordUsage(key: string): void {
        const entry = this.keys.get(key);
        if (entry) entry.used += 1;
    }

    getQuota(key: string): KeyQuota | null {
        const entry = this.keys.get(key);
        if (!entry) return null;
        return {
            monthlyLimit: entry.monthlyLimit,
            used: entry.used,
            plan: entry.plan,
            rateMax: entry.rateMax,
            rateWindowMs: entry.rateWindowMs,
        };
    }

    /** True if the key still has monthly quota remaining. */
    hasQuotaLeft(key: string): boolean {
        const entry = this.keys.get(key);
        if (!entry) return false;
        if (entry.monthlyLimit === null) return true;
        return entry.used < entry.monthlyLimit;
    }

    /** Total count of configured keys (handy for logging on boot). */
    size(): number {
        return this.keys.size;
    }
}
