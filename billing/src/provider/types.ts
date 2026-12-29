import type { PaymentStatus } from "../types.js";

/** Parameters for creating a PIX charge. */
export interface ProviderChargeParams {
  amountCents: number;
  description: string;
  /** Seconds until the QR Code expires. */
  expiresInSeconds: number;
  /** Optional customer identity (AbacatePay requires all four fields if sent). */
  customer?: {
    name: string;
    email: string;
    taxId: string;
    cellphone: string;
  };
  /** Free-form metadata echoed back by the provider. */
  metadata?: Record<string, unknown>;
}

/** Normalized charge returned by any PIX provider. */
export interface ProviderCharge {
  id: string;
  amountCents: number;
  status: PaymentStatus;
  /** PIX copia-e-cola string. */
  brCode: string;
  /** PIX QR image as a base64 data URI. */
  brCodeBase64: string;
  expiresAt: string;
  devMode: boolean;
}

/**
 * A PIX payment provider. AbacatePay is the default implementation; the
 * interface is intentionally small so Asaas (or a mock) can be dropped in.
 */
export interface PixProvider {
  createCharge(params: ProviderChargeParams): Promise<ProviderCharge>;
  /** Fetch current status for a charge (source of truth over webhook payloads). */
  verifyPayment(chargeId: string): Promise<PaymentStatus>;
  /** Simulate a payment. Works ONLY with a test/dev API key. */
  simulatePayment(chargeId: string): Promise<ProviderCharge>;
}

/** Injectable fetch, so tests can supply a fake without real network calls. */
export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
}>;
