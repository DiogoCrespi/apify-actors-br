import type { PaymentStatus } from "../types.js";
import type {
  FetchLike,
  PixProvider,
  ProviderCharge,
  ProviderChargeParams,
} from "./types.js";

/**
 * AbacatePay v1 PIX QR Code provider.
 *
 * Verified against the official docs (docs.abacatepay.com, Dec 2026):
 *   - POST {base}/pixQrCode/create            — create a PIX charge
 *   - GET  {base}/pixQrCode/check?id=...       — check charge status
 *   - POST {base}/pixQrCode/simulate-payment?id=...  — simulate payment (TEST MODE ONLY)
 * Base URL defaults to https://api.abacatepay.com/v1. Auth is `Authorization: Bearer <key>`.
 * Amounts are integer cents. Status enum: PENDING | PAID | EXPIRED | CANCELLED | REFUNDED.
 */
export class AbacatePayProvider implements PixProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(opts: { apiKey: string; baseUrl?: string; fetchImpl?: FetchLike }) {
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? "https://api.abacatepay.com/v1").replace(/\/+$/, "");
    // Node 22+ provides a global fetch; cast through the minimal FetchLike shape.
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (!this.fetchImpl) {
      throw new Error("No fetch implementation available; pass fetchImpl explicitly.");
    }
  }

  private authHeaders(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  private async call(path: string, method: string, body?: unknown): Promise<unknown> {
    if (!this.apiKey) {
      throw new Error("ABACATEPAY_API_KEY is not set; cannot call AbacatePay.");
    }
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: this.authHeaders(),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed: unknown = undefined;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = undefined;
    }
    if (!res.ok) {
      const errMsg = extractError(parsed) ?? text ?? `HTTP ${res.status}`;
      throw new Error(`AbacatePay ${method} ${path} failed (${res.status}): ${errMsg}`);
    }
    const envErr = extractError(parsed);
    if (envErr) {
      throw new Error(`AbacatePay ${method} ${path} returned error: ${envErr}`);
    }
    return parsed;
  }

  async createCharge(params: ProviderChargeParams): Promise<ProviderCharge> {
    const body: Record<string, unknown> = {
      amount: params.amountCents,
      expiresIn: params.expiresInSeconds,
      // v1 silently truncates description beyond 37 chars; trim defensively.
      description: params.description.slice(0, 37),
      metadata: params.metadata ?? {},
    };
    if (params.customer) {
      body["customer"] = {
        name: params.customer.name,
        email: params.customer.email,
        taxId: params.customer.taxId,
        cellphone: params.customer.cellphone,
      };
    }
    const resp = await this.call("/pixQrCode/create", "POST", body);
    return toCharge(getData(resp));
  }

  async verifyPayment(chargeId: string): Promise<PaymentStatus> {
    const resp = await this.call(
      `/pixQrCode/check?id=${encodeURIComponent(chargeId)}`,
      "GET",
    );
    const data = getData(resp);
    return normalizeStatus(readString(data, "status"));
  }

  async simulatePayment(chargeId: string): Promise<ProviderCharge> {
    const resp = await this.call(
      `/pixQrCode/simulate-payment?id=${encodeURIComponent(chargeId)}`,
      "POST",
      { metadata: {} },
    );
    return toCharge(getData(resp));
  }
}

// --- response helpers -------------------------------------------------------

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

function extractError(parsed: unknown): string | null {
  if (!isRecord(parsed)) return null;
  const err = parsed["error"];
  if (typeof err === "string" && err.length > 0) return err;
  return null;
}

/** AbacatePay wraps payloads as `{ data, error }`. Return the inner data. */
function getData(resp: unknown): Record<string, unknown> {
  if (isRecord(resp) && isRecord(resp["data"])) return resp["data"];
  if (isRecord(resp)) return resp; // tolerate an un-enveloped object
  throw new Error("AbacatePay response had no data object.");
}

function readString(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  return typeof v === "string" ? v : "";
}

function readNumber(obj: Record<string, unknown>, key: string): number {
  const v = obj[key];
  return typeof v === "number" ? v : Number(v ?? 0) || 0;
}

export function normalizeStatus(raw: string): PaymentStatus {
  switch (raw.toUpperCase()) {
    case "PAID":
      return "paid";
    case "EXPIRED":
      return "expired";
    case "CANCELLED":
    case "CANCELED":
      return "cancelled";
    case "REFUNDED":
      return "refunded";
    case "PENDING":
    default:
      return "pending";
  }
}

function toCharge(data: Record<string, unknown>): ProviderCharge {
  return {
    id: readString(data, "id"),
    amountCents: readNumber(data, "amount"),
    status: normalizeStatus(readString(data, "status")),
    brCode: readString(data, "brCode"),
    brCodeBase64: readString(data, "brCodeBase64"),
    expiresAt: readString(data, "expiresAt"),
    devMode: data["devMode"] === true,
  };
}
