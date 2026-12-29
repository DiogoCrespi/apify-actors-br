/**
 * Environment configuration. Secrets come from `.env` (never committed).
 * No external dotenv dependency: Node 22+ can load an env file natively via
 * `node --env-file=.env`, or the host process can populate process.env itself.
 */

export interface BillingConfig {
  apiKey: string;
  apiUrl: string;
  webhookSecret: string;
  /** Optional AbacatePay public key for HMAC body-signature checks. */
  webhookPublicKey: string | null;
  dataDir: string;
  keyPrefix: string;
}

export interface BillingConfigOverrides {
  apiKey?: string;
  apiUrl?: string;
  webhookSecret?: string;
  webhookPublicKey?: string | null;
  dataDir?: string;
  keyPrefix?: string;
}

function env(name: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === "" ? undefined : v;
}

/**
 * Build config from process.env, with optional explicit overrides (handy for
 * tests). `apiKey` and `webhookSecret` are only required at the point they are
 * actually used, so this never throws on import.
 */
export function loadConfig(overrides: BillingConfigOverrides = {}): BillingConfig {
  return {
    apiKey: overrides.apiKey ?? env("ABACATEPAY_API_KEY") ?? "",
    apiUrl: overrides.apiUrl ?? env("ABACATEPAY_API_URL") ?? "https://api.abacatepay.com/v1",
    webhookSecret: overrides.webhookSecret ?? env("ABACATEPAY_WEBHOOK_SECRET") ?? "",
    webhookPublicKey:
      overrides.webhookPublicKey ?? env("ABACATEPAY_WEBHOOK_PUBLIC_KEY") ?? null,
    dataDir: overrides.dataDir ?? env("BILLING_DATA_DIR") ?? "./data",
    keyPrefix: overrides.keyPrefix ?? env("BILLING_KEY_PREFIX") ?? "bapi_",
  };
}
