/**
 * @apify-actors-br/billing — Brazilian PIX/BRL billing for the REST gateway.
 *
 * Quick start (see INTERFACE.md for how the gateway wires this in):
 *
 *   import { createBilling } from "@apify-actors-br/billing";
 *   const billing = createBilling();            // reads .env
 *   const charge = await billing.createCharge({ plan: "pro", customerEmail: "x@y.com" });
 *   // ... buyer pays PIX ... provider calls your webhook ...
 *   app.post("/billing/webhook", (req, res) => billing.handleWebhook(...));
 *   // gateway KeyStore:
 *   billing.isValid(key); billing.recordUsage(key); billing.getQuota(key);
 */

import { BillingService } from "./billing.js";
import { loadConfig, type BillingConfigOverrides } from "./config.js";
import { AbacatePayProvider } from "./provider/abacatepay.js";
import type { FetchLike, PixProvider } from "./provider/types.js";
import { JsonFileStore, MemoryStore } from "./store/jsonStore.js";
import type { BillingStore } from "./store/types.js";

export { BillingService } from "./billing.js";
export type { BillingServiceOptions } from "./billing.js";
export { loadConfig } from "./config.js";
export type { BillingConfig, BillingConfigOverrides } from "./config.js";
export { AbacatePayProvider, normalizeStatus } from "./provider/abacatepay.js";
export type {
  FetchLike,
  PixProvider,
  ProviderCharge,
  ProviderChargeParams,
} from "./provider/types.js";
export { JsonFileStore, MemoryStore } from "./store/jsonStore.js";
export type { BillingStore } from "./store/types.js";
export { PLANS, getPlan, isPlanId, formatBRL } from "./plans.js";
export type { Plan } from "./plans.js";
export {
  generateKey,
  isKeyValid,
  quotaOf,
  effectiveStatus,
  newKeyRecord,
} from "./keys.js";
export {
  verifyWebhook,
  parseWebhook,
  looksPaid,
  safeEqual,
} from "./webhook.js";
export type { ParsedWebhook, WebhookAuthOptions, WebhookAuthResult } from "./webhook.js";
export type * from "./types.js";

export interface CreateBillingOptions extends BillingConfigOverrides {
  /** Supply a custom store (default: JSON file store at config.dataDir). */
  store?: BillingStore;
  /** Supply a custom provider (default: AbacatePayProvider from config). */
  provider?: PixProvider;
  /** Inject a fetch implementation into the default provider (tests). */
  fetchImpl?: FetchLike;
  /** Use an in-memory store instead of the JSON file store. */
  memoryStore?: boolean;
}

/**
 * Convenience factory: builds a ready-to-use BillingService from env config
 * (overridable). This is the single entry point the gateway should import.
 */
export function createBilling(opts: CreateBillingOptions = {}): BillingService {
  const cfg = loadConfig(opts);
  const store: BillingStore =
    opts.store ?? (opts.memoryStore ? new MemoryStore() : new JsonFileStore(cfg.dataDir));
  const provider: PixProvider =
    opts.provider ??
    new AbacatePayProvider({
      apiKey: cfg.apiKey,
      baseUrl: cfg.apiUrl,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    });

  return new BillingService({
    provider,
    store,
    keyPrefix: cfg.keyPrefix,
    webhookSecret: cfg.webhookSecret,
    webhookPublicKey: cfg.webhookPublicKey,
  });
}
