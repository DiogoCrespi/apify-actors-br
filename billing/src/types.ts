/**
 * Shared domain types for the PIX/BRL billing module.
 */

/** Identifier of a billing plan. See `plans.ts`. */
export type PlanId = "starter" | "pro" | "business";

/** Lifecycle of an issued API key. */
export type KeyStatus =
  | "pending" // key issued, PIX charge created, payment NOT yet confirmed
  | "active" // payment confirmed, inside the paid window and quota
  | "expired" // paid window elapsed (PIX is a one-time charge per period)
  | "revoked"; // manually disabled

/** Normalized payment status, independent of provider-specific spelling. */
export type PaymentStatus = "pending" | "paid" | "expired" | "cancelled" | "refunded";

/** A persisted API-key record. */
export interface ApiKeyRecord {
  /** The opaque key string handed to the buyer (e.g. `bapi_ab12...`). */
  key: string;
  plan: PlanId;
  status: KeyStatus;
  customerEmail: string;
  /** Provider charge id this key is bound to (set when created via a PIX charge). */
  chargeId: string | null;
  /** Monthly request quota for the plan at issue time. */
  quotaLimit: number;
  /** Requests consumed in the current paid window. */
  usedThisPeriod: number;
  /** Epoch ms when the key was issued. */
  createdAt: number;
  /** Epoch ms when payment was confirmed and the key activated (null until paid). */
  activatedAt: number | null;
  /** Epoch ms when the current paid window ends (null until activated). */
  periodEndsAt: number | null;
}

/** Result returned to a caller after creating a PIX charge. */
export interface CreateChargeResult {
  chargeId: string;
  /** PIX QR Code image as a base64 data URI (provider `brCode` base64). */
  pixQrCode: string;
  /** PIX copia-e-cola string (provider `brCode`). */
  pixCopiaECola: string;
  /** Human-formatted amount, e.g. "R$ 29,00". */
  amountBRL: string;
  /** Raw amount in cents (integer), the unit AbacatePay uses. */
  amountCents: number;
  /** ISO-8601 expiry timestamp. */
  expiresAt: string;
  /** The pending API key bound to this charge; becomes active on payment. */
  apiKey: string;
}

/** Quota snapshot for a key, returned by the gateway-facing KeyStore. */
export interface QuotaInfo {
  key: string;
  plan: PlanId;
  status: KeyStatus;
  limit: number;
  used: number;
  remaining: number;
  /** ISO-8601 end of the paid window, or null if not active. */
  resetsAt: string | null;
}

/** Minimal, framework-agnostic view of an inbound webhook request. */
export interface WebhookRequest {
  /** Raw, unparsed request body bytes/string (required for HMAC verification). */
  rawBody: string | Buffer;
  /** Lower-cased header lookup is handled internally; pass headers as-is. */
  headers: Record<string, string | string[] | undefined>;
  /** Parsed query string params (e.g. `{ webhookSecret: "..." }`). */
  query?: Record<string, string | string[] | undefined>;
}

/** Outcome of handling a webhook. */
export interface WebhookResult {
  /** True if the delivery authenticated and was understood. */
  ok: boolean;
  /** HTTP status the gateway should return (2xx acks the delivery). */
  httpStatus: number;
  /** Parsed event name, if any (e.g. "billing.paid"). */
  event?: string;
  /** Charge id extracted from the payload, if any. */
  chargeId?: string;
  /** Whether an API key was activated as a result. */
  activatedKey?: string;
  /** Human-readable reason, useful for logging. */
  message: string;
}
