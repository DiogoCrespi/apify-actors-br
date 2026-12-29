import { randomBytes } from "node:crypto";
import type { ApiKeyRecord, KeyStatus, PlanId, QuotaInfo } from "./types.js";
import { getPlan } from "./plans.js";
import type { BillingStore } from "./store/types.js";

/** Generate an opaque API key, e.g. `bapi_3f9c1a...` (24 random bytes, base64url). */
export function generateKey(prefix: string): string {
  return `${prefix}${randomBytes(24).toString("base64url")}`;
}

/**
 * Build a fresh pending key record for a plan. Not persisted here; the caller
 * (BillingService.issueKey) writes it to the store.
 */
export function newKeyRecord(opts: {
  key: string;
  plan: PlanId;
  customerEmail: string;
  chargeId: string | null;
  now?: number;
}): ApiKeyRecord {
  const plan = getPlan(opts.plan);
  const now = opts.now ?? Date.now();
  return {
    key: opts.key,
    plan: opts.plan,
    status: "pending",
    customerEmail: opts.customerEmail,
    chargeId: opts.chargeId,
    quotaLimit: plan.monthlyQuota,
    usedThisPeriod: 0,
    createdAt: now,
    activatedAt: null,
    periodEndsAt: null,
  };
}

/**
 * Reconcile a record's status against the clock: an active key whose paid
 * window has elapsed becomes `expired`. Returns the (possibly new) status
 * without mutating the store; callers persist if it changed.
 */
export function effectiveStatus(rec: ApiKeyRecord, now = Date.now()): KeyStatus {
  if (rec.status === "active" && rec.periodEndsAt !== null && now >= rec.periodEndsAt) {
    return "expired";
  }
  return rec.status;
}

/** Whether a key may currently authenticate a request. */
export function isKeyValid(rec: ApiKeyRecord | undefined, now = Date.now()): boolean {
  if (!rec) return false;
  return effectiveStatus(rec, now) === "active" && rec.usedThisPeriod < rec.quotaLimit;
}

/** Compute a quota snapshot for a record. */
export function quotaOf(rec: ApiKeyRecord, now = Date.now()): QuotaInfo {
  const status = effectiveStatus(rec, now);
  const remaining = Math.max(0, rec.quotaLimit - rec.usedThisPeriod);
  return {
    key: rec.key,
    plan: rec.plan,
    status,
    limit: rec.quotaLimit,
    used: rec.usedThisPeriod,
    remaining,
    resetsAt: rec.periodEndsAt !== null ? new Date(rec.periodEndsAt).toISOString() : null,
  };
}

/**
 * Persist an elapsed-window transition if needed. Returns the current record
 * (updated to `expired` when applicable).
 */
export function reconcile(
  store: BillingStore,
  key: string,
  now = Date.now(),
): ApiKeyRecord | undefined {
  const rec = store.getKey(key);
  if (!rec) return undefined;
  const eff = effectiveStatus(rec, now);
  if (eff !== rec.status) {
    return store.updateKey(key, { status: eff });
  }
  return rec;
}
