import { createHmac, timingSafeEqual } from "node:crypto";
import type { WebhookRequest } from "./types.js";

/**
 * AbacatePay webhook authentication, per docs.abacatepay.com (Dec 2026):
 *   - The `secret` set at webhook creation is echoed on every delivery, both as
 *     the `?webhookSecret=` query param AND the `X-Webhook-Secret` header.
 *     Prefer the header (query strings leak into access logs).
 *   - An optional `X-Webhook-Signature` header carries base64(HMAC-SHA256) of the
 *     RAW request body, keyed by AbacatePay's public key. Verifying it requires
 *     the unparsed body bytes, so the gateway must mount this route with a raw
 *     body parser (see INTERFACE.md).
 * All comparisons are constant-time.
 */

function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

function queryValue(
  query: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!query) return undefined;
  const v = query[name];
  return Array.isArray(v) ? v[0] : v;
}

/** Constant-time string compare that tolerates differing lengths. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    // Still run a comparison to avoid trivial early-exit timing, then fail.
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export interface WebhookAuthOptions {
  secret: string;
  /** If provided, the X-Webhook-Signature HMAC is verified as well. */
  publicKey?: string | null;
}

export interface WebhookAuthResult {
  ok: boolean;
  reason: string;
}

/** Verify a webhook delivery's shared secret and (optionally) its HMAC signature. */
export function verifyWebhook(
  req: WebhookRequest,
  opts: WebhookAuthOptions,
): WebhookAuthResult {
  if (!opts.secret) {
    return { ok: false, reason: "no webhook secret configured" };
  }
  const provided =
    headerValue(req.headers, "x-webhook-secret") ??
    queryValue(req.query, "webhookSecret") ??
    "";
  if (!provided || !safeEqual(provided, opts.secret)) {
    return { ok: false, reason: "webhook secret mismatch" };
  }

  if (opts.publicKey) {
    const sig = headerValue(req.headers, "x-webhook-signature");
    if (!sig) {
      return { ok: false, reason: "missing X-Webhook-Signature" };
    }
    const raw = Buffer.isBuffer(req.rawBody)
      ? req.rawBody
      : Buffer.from(req.rawBody, "utf8");
    const expected = createHmac("sha256", opts.publicKey).update(raw).digest("base64");
    if (!safeEqual(sig, expected)) {
      return { ok: false, reason: "HMAC signature mismatch" };
    }
  }

  return { ok: true, reason: "ok" };
}

export interface ParsedWebhook {
  event: string;
  chargeId: string | undefined;
  /** Status spelled out in the payload, if present (still re-verified via API). */
  statusHint: string | undefined;
  raw: unknown;
}

/**
 * Parse an AbacatePay webhook body and extract the event name + charge id.
 * Handles both the legacy v1 `billing.paid` shape (which nests
 * `data.pixQrCode.id` / `data.payment`) and the v2 `transparent.completed`
 * shape (`data.id` / `data.chargeId`). The charge id is treated as a hint and
 * the payment is always re-verified against the API before activation.
 */
export function parseWebhook(rawBody: string | Buffer): ParsedWebhook {
  const text = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : rawBody;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { event: "", chargeId: undefined, statusHint: undefined, raw: text };
  }
  const obj = isRecord(body) ? body : {};
  const event = typeof obj["event"] === "string" ? (obj["event"] as string) : "";
  const data = isRecord(obj["data"]) ? (obj["data"] as Record<string, unknown>) : {};

  const chargeId = firstString([
    data["id"],
    data["chargeId"],
    nested(data, "pixQrCode", "id"),
    nested(data, "billing", "id"),
    nested(data, "charge", "id"),
  ]);

  const statusHint = firstString([
    data["status"],
    nested(data, "pixQrCode", "status"),
    nested(data, "billing", "status"),
  ]);

  return { event, chargeId, statusHint, raw: body };
}

/** True if the event name / status hint indicates a successful payment. */
export function looksPaid(event: string, statusHint: string | undefined): boolean {
  const e = event.toLowerCase();
  if (e.includes("paid") || e.includes("completed") || e.includes("received")) {
    return true;
  }
  return (statusHint ?? "").toUpperCase() === "PAID";
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function nested(obj: Record<string, unknown>, a: string, b: string): unknown {
  const inner = obj[a];
  return isRecord(inner) ? inner[b] : undefined;
}

function firstString(values: unknown[]): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.length > 0) return v;
  }
  return undefined;
}
