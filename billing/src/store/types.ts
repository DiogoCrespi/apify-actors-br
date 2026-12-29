import type { ApiKeyRecord } from "../types.js";

/**
 * Pluggable persistence for API-key records. The default implementation is a
 * JSON file store (`jsonStore.ts`); swap in SQLite/Postgres by implementing
 * this interface. All methods are synchronous to keep the default store simple;
 * an async store can wrap values in resolved promises if ever needed, but the
 * BillingService treats these as sync.
 */
export interface BillingStore {
  getKey(key: string): ApiKeyRecord | undefined;
  getKeyByChargeId(chargeId: string): ApiKeyRecord | undefined;
  putKey(record: ApiKeyRecord): void;
  /** Shallow-merge a patch onto an existing record; returns the updated record. */
  updateKey(key: string, patch: Partial<ApiKeyRecord>): ApiKeyRecord | undefined;
  allKeys(): ApiKeyRecord[];
}
