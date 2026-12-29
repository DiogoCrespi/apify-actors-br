import { formatBRL, getPlan } from "./plans.js";
import {
  generateKey,
  isKeyValid,
  newKeyRecord,
  quotaOf,
  reconcile,
} from "./keys.js";
import type { PixProvider } from "./provider/types.js";
import type { BillingStore } from "./store/types.js";
import type {
  ApiKeyRecord,
  CreateChargeResult,
  PaymentStatus,
  PlanId,
  QuotaInfo,
  WebhookRequest,
  WebhookResult,
} from "./types.js";
import { looksPaid, parseWebhook, verifyWebhook } from "./webhook.js";

export interface BillingServiceOptions {
  provider: PixProvider;
  store: BillingStore;
  keyPrefix?: string;
  webhookSecret?: string;
  webhookPublicKey?: string | null;
  /** Default PIX QR expiry in seconds (default 3600). */
  defaultExpirySeconds?: number;
}

/**
 * Orchestrates PIX charges, API-key issuance, webhook-driven activation and
 * quota enforcement. The subset { isValid, recordUsage, getQuota } satisfies
 * the gateway's KeyStore interface — see INTERFACE.md.
 */
export class BillingService {
  private readonly provider: PixProvider;
  private readonly store: BillingStore;
  private readonly keyPrefix: string;
  private readonly webhookSecret: string;
  private readonly webhookPublicKey: string | null;
  private readonly defaultExpirySeconds: number;

  constructor(opts: BillingServiceOptions) {
    this.provider = opts.provider;
    this.store = opts.store;
    this.keyPrefix = opts.keyPrefix ?? "bapi_";
    this.webhookSecret = opts.webhookSecret ?? "";
    this.webhookPublicKey = opts.webhookPublicKey ?? null;
    this.defaultExpirySeconds = opts.defaultExpirySeconds ?? 3600;
  }

  /**
   * Issue a new pending API key for a plan, optionally bound to a charge.
   * The key cannot authenticate requests until payment activates it.
   */
  issueKey(customer: {
    email: string;
    plan: PlanId;
    chargeId?: string | null;
  }): ApiKeyRecord {
    getPlan(customer.plan); // validate plan id early
    const record = newKeyRecord({
      key: generateKey(this.keyPrefix),
      plan: customer.plan,
      customerEmail: customer.email,
      chargeId: customer.chargeId ?? null,
    });
    this.store.putKey(record);
    return record;
  }

  /**
   * Create a PIX charge for a plan and issue the pending key bound to it.
   * Returns everything the frontend needs to render the QR + copia-e-cola.
   */
  async createCharge(input: {
    plan: PlanId;
    customerEmail: string;
    customer?: { name: string; taxId: string; cellphone: string };
    expiresInSeconds?: number;
  }): Promise<CreateChargeResult> {
    const plan = getPlan(input.plan);
    const charge = await this.provider.createCharge({
      amountCents: plan.priceCents,
      description: plan.description,
      expiresInSeconds: input.expiresInSeconds ?? this.defaultExpirySeconds,
      metadata: { plan: plan.id, customerEmail: input.customerEmail },
      ...(input.customer
        ? {
            customer: {
              name: input.customer.name,
              email: input.customerEmail,
              taxId: input.customer.taxId,
              cellphone: input.customer.cellphone,
            },
          }
        : {}),
    });

    const key = this.issueKey({
      email: input.customerEmail,
      plan: input.plan,
      chargeId: charge.id,
    });

    return {
      chargeId: charge.id,
      pixQrCode: charge.brCodeBase64,
      pixCopiaECola: charge.brCode,
      amountBRL: formatBRL(charge.amountCents || plan.priceCents),
      amountCents: charge.amountCents || plan.priceCents,
      expiresAt: charge.expiresAt,
      apiKey: key.key,
    };
  }

  /** Ask the provider for a charge's current payment status. */
  async verifyPayment(chargeId: string): Promise<PaymentStatus> {
    return this.provider.verifyPayment(chargeId);
  }

  /**
   * Activate the key bound to a charge if (and only if) the provider confirms
   * the charge is PAID. Idempotent: re-activating an active key is a no-op.
   * Returns the activated key string, or null if nothing was activated.
   */
  async activateByCharge(chargeId: string, now = Date.now()): Promise<string | null> {
    const rec = this.store.getKeyByChargeId(chargeId);
    if (!rec) return null;
    if (rec.status === "active") return rec.key; // already done
    const status = await this.provider.verifyPayment(chargeId);
    if (status !== "paid") return null;
    const plan = getPlan(rec.plan);
    this.store.updateKey(rec.key, {
      status: "active",
      activatedAt: now,
      periodEndsAt: now + plan.windowDays * 24 * 60 * 60 * 1000,
      usedThisPeriod: 0,
    });
    return rec.key;
  }

  /**
   * Handle an inbound provider webhook: authenticate it, parse the event,
   * re-verify the payment against the API, and activate the key on success.
   * Always returns a 2xx httpStatus once authenticated so the provider stops
   * retrying; auth failures return 401.
   */
  async handleWebhook(req: WebhookRequest): Promise<WebhookResult> {
    const auth = verifyWebhook(req, {
      secret: this.webhookSecret,
      publicKey: this.webhookPublicKey,
    });
    if (!auth.ok) {
      return { ok: false, httpStatus: 401, message: `unauthorized: ${auth.reason}` };
    }

    const parsed = parseWebhook(req.rawBody);
    const base: WebhookResult = {
      ok: true,
      httpStatus: 200,
      message: "acknowledged",
      ...(parsed.event ? { event: parsed.event } : {}),
      ...(parsed.chargeId ? { chargeId: parsed.chargeId } : {}),
    };

    if (!parsed.chargeId) {
      return { ...base, message: "no charge id in payload; acknowledged" };
    }
    if (!looksPaid(parsed.event, parsed.statusHint)) {
      return { ...base, message: `event '${parsed.event}' not a payment; acknowledged` };
    }

    const activated = await this.activateByCharge(parsed.chargeId);
    if (activated) {
      return { ...base, activatedKey: activated, message: "key activated" };
    }
    return {
      ...base,
      message: "payment not confirmed by provider; no activation",
    };
  }

  // --- gateway KeyStore interface ------------------------------------------

  /** KeyStore.isValid — true if the key may authenticate a request right now. */
  isValid(key: string): boolean {
    const rec = reconcile(this.store, key);
    return isKeyValid(rec);
  }

  /**
   * KeyStore.recordUsage — count one request against the key's quota.
   * Returns true if the request is allowed (and was counted), false if the key
   * is invalid or over quota (nothing counted).
   */
  recordUsage(key: string): boolean {
    const rec = reconcile(this.store, key);
    if (!isKeyValid(rec) || !rec) return false;
    this.store.updateKey(key, { usedThisPeriod: rec.usedThisPeriod + 1 });
    return true;
  }

  /** KeyStore.getQuota — quota snapshot, or undefined if the key is unknown. */
  getQuota(key: string): QuotaInfo | undefined {
    const rec = reconcile(this.store, key);
    if (!rec) return undefined;
    return quotaOf(rec);
  }
}
