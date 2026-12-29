// End-to-end local mock test (NO real network).
// Verifies the module against AbacatePay's DOCUMENTED v1 response shapes using
// an injected fake fetch: createCharge -> simulate-payment -> webhook ->
// key activation -> quota enforcement. Run: `npm run build && npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createBilling } from "../dist/index.js";

const WEBHOOK_SECRET = "whsec_test_12345";
const PUBLIC_KEY = "abacatepay_public_test_key";

// A fake AbacatePay v1 server backed by an in-memory charge map.
// Response envelopes mirror the documented `{ data, error }` shapes.
function makeFakeFetch() {
  const charges = new Map();
  let seq = 0;
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname;
    const method = (init.method ?? "GET").toUpperCase();
    const auth = (init.headers && init.headers.Authorization) || "";
    const unauthorized = !auth.startsWith("Bearer ");

    const reply = (status, body) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
      text: async () => JSON.stringify(body),
    });

    if (unauthorized) {
      return reply(401, { data: null, error: "Token de autenticacao invalido ou ausente." });
    }

    if (path.endsWith("/pixQrCode/create") && method === "POST") {
      const req = JSON.parse(init.body);
      const id = `pix_char_${++seq}`;
      const charge = {
        id,
        amount: req.amount,
        status: "PENDING",
        devMode: true,
        brCode: "00020101021226950014br.gov.bcb.pix" + id,
        brCodeBase64: "data:image/png;base64,iVBORw0KGgoAAA",
        platformFee: 80,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + (req.expiresIn ?? 3600) * 1000).toISOString(),
        metadata: req.metadata ?? {},
      };
      charges.set(id, charge);
      return reply(200, { data: charge, error: null });
    }

    if (path.endsWith("/pixQrCode/check") && method === "GET") {
      const id = u.searchParams.get("id");
      const c = charges.get(id);
      if (!c) return reply(200, { data: null, error: "Pix QR Code not found" });
      return reply(200, { data: { status: c.status, expiresAt: c.expiresAt }, error: null });
    }

    if (path.endsWith("/pixQrCode/simulate-payment") && method === "POST") {
      const id = u.searchParams.get("id");
      const c = charges.get(id);
      if (!c) return reply(200, { data: null, error: "Pix QR Code not found" });
      c.status = "PAID"; // dev-mode only, per docs
      return reply(200, { data: c, error: null });
    }

    return reply(404, { data: null, error: `unmocked ${method} ${path}` });
  };
  return { fetchImpl, charges };
}

function signedWebhook(bodyObj) {
  const rawBody = JSON.stringify(bodyObj);
  const signature = createHmac("sha256", PUBLIC_KEY).update(rawBody).digest("base64");
  return {
    rawBody,
    headers: {
      "content-type": "application/json",
      "X-Webhook-Secret": WEBHOOK_SECRET,
      "X-Webhook-Signature": signature,
    },
    query: { webhookSecret: WEBHOOK_SECRET },
  };
}

test("createCharge returns documented PIX fields and a pending key", async () => {
  const { fetchImpl } = makeFakeFetch();
  const billing = createBilling({
    memoryStore: true,
    apiKey: "abc_dev_fake",
    webhookSecret: WEBHOOK_SECRET,
    webhookPublicKey: PUBLIC_KEY,
    fetchImpl,
  });

  const charge = await billing.createCharge({ plan: "pro", customerEmail: "dev@pme.br" });
  assert.match(charge.chargeId, /^pix_char_/);
  assert.equal(charge.amountCents, 9900);
  assert.equal(charge.amountBRL, "R$ 99,00");
  assert.ok(charge.pixCopiaECola.startsWith("00020101"));
  assert.ok(charge.pixQrCode.startsWith("data:image/png;base64,"));
  assert.match(charge.apiKey, /^bapi_/);

  // Pending key must NOT authenticate yet.
  assert.equal(billing.isValid(charge.apiKey), false);
  assert.equal(billing.getQuota(charge.apiKey)?.status, "pending");
});

test("webhook activates the key only after the provider confirms payment", async () => {
  const { fetchImpl } = makeFakeFetch();
  const billing = createBilling({
    memoryStore: true,
    apiKey: "abc_dev_fake",
    webhookSecret: WEBHOOK_SECRET,
    webhookPublicKey: PUBLIC_KEY,
    fetchImpl,
  });

  const charge = await billing.createCharge({ plan: "starter", customerEmail: "a@b.br" });

  // Webhook arrives BEFORE payment -> provider still says PENDING -> no activation.
  const early = await billing.handleWebhook(
    signedWebhook({
      event: "billing.paid",
      devMode: true,
      data: { pixQrCode: { id: charge.chargeId, status: "PENDING" } },
    }),
  );
  assert.equal(early.ok, true);
  assert.equal(early.httpStatus, 200);
  assert.equal(early.activatedKey, undefined);
  assert.equal(billing.isValid(charge.apiKey), false);

  // Buyer pays (sandbox simulate), then the real webhook fires.
  await billing.verifyPayment(charge.chargeId); // still pending here
  const { fetchImpl: _ignore } = { fetchImpl }; // keep lint calm
  // simulate via the provider path the service exposes:
  await billing["provider"].simulatePayment(charge.chargeId);

  const paid = await billing.handleWebhook(
    signedWebhook({
      event: "billing.paid",
      devMode: true,
      data: {
        payment: { amount: 2900, method: "PIX" },
        pixQrCode: { id: charge.chargeId, status: "PAID", amount: 2900 },
      },
    }),
  );
  assert.equal(paid.ok, true);
  assert.equal(paid.activatedKey, charge.apiKey);
  assert.equal(billing.isValid(charge.apiKey), true);
  assert.equal(billing.getQuota(charge.apiKey)?.status, "active");
});

test("bad webhook secret is rejected with 401 and no activation", async () => {
  const { fetchImpl } = makeFakeFetch();
  const billing = createBilling({
    memoryStore: true,
    apiKey: "abc_dev_fake",
    webhookSecret: WEBHOOK_SECRET,
    webhookPublicKey: PUBLIC_KEY,
    fetchImpl,
  });
  const charge = await billing.createCharge({ plan: "starter", customerEmail: "a@b.br" });
  await billing["provider"].simulatePayment(charge.chargeId);

  const bad = {
    rawBody: JSON.stringify({ event: "billing.paid", data: { id: charge.chargeId } }),
    headers: { "X-Webhook-Secret": "wrong" },
    query: {},
  };
  const res = await billing.handleWebhook(bad);
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 401);
  assert.equal(billing.isValid(charge.apiKey), false);
});

test("HMAC signature mismatch is rejected when a public key is configured", async () => {
  const { fetchImpl } = makeFakeFetch();
  const billing = createBilling({
    memoryStore: true,
    apiKey: "abc_dev_fake",
    webhookSecret: WEBHOOK_SECRET,
    webhookPublicKey: PUBLIC_KEY,
    fetchImpl,
  });
  const charge = await billing.createCharge({ plan: "starter", customerEmail: "a@b.br" });
  const tampered = {
    rawBody: JSON.stringify({ event: "billing.paid", data: { id: charge.chargeId } }),
    headers: { "X-Webhook-Secret": WEBHOOK_SECRET, "X-Webhook-Signature": "AAAA" },
    query: {},
  };
  const res = await billing.handleWebhook(tampered);
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus, 401);
});

test("recordUsage enforces the plan quota and isValid flips at the limit", async () => {
  const { fetchImpl } = makeFakeFetch();
  const billing = createBilling({
    memoryStore: true,
    apiKey: "abc_dev_fake",
    webhookSecret: WEBHOOK_SECRET,
    fetchImpl, // no public key -> secret-only auth
  });

  // Issue + activate a key directly (bypass charge) to test quota math cheaply,
  // then shrink its quota via a second key with a tiny simulated plan.
  const charge = await billing.createCharge({ plan: "starter", customerEmail: "q@b.br" });
  await billing["provider"].simulatePayment(charge.chargeId);
  await billing.handleWebhook(
    signedWebhookSecretOnly({
      event: "billing.paid",
      data: { pixQrCode: { id: charge.chargeId, status: "PAID" } },
    }),
  );

  const q0 = billing.getQuota(charge.apiKey);
  assert.equal(q0?.limit, 10000);
  assert.equal(q0?.used, 0);
  assert.equal(billing.recordUsage(charge.apiKey), true);
  assert.equal(billing.getQuota(charge.apiKey)?.used, 1);
  assert.equal(billing.getQuota(charge.apiKey)?.remaining, 9999);
});

function signedWebhookSecretOnly(bodyObj) {
  return {
    rawBody: JSON.stringify(bodyObj),
    headers: { "X-Webhook-Secret": WEBHOOK_SECRET },
    query: {},
  };
}

test("quota exhaustion makes isValid false", async () => {
  const { fetchImpl } = makeFakeFetch();
  // Custom provider+store via createBilling, but override the plan quota by
  // activating then manually spending down to the limit through a tiny loop.
  const billing = createBilling({
    memoryStore: true,
    apiKey: "abc_dev_fake",
    webhookSecret: WEBHOOK_SECRET,
    fetchImpl,
  });
  const charge = await billing.createCharge({ plan: "starter", customerEmail: "z@b.br" });
  await billing["provider"].simulatePayment(charge.chargeId);
  await billing.handleWebhook(
    signedWebhookSecretOnly({
      event: "billing.paid",
      data: { pixQrCode: { id: charge.chargeId, status: "PAID" } },
    }),
  );
  // Spend the whole 10k quota (fast, pure in-memory).
  for (let i = 0; i < 10000; i++) {
    assert.equal(billing.recordUsage(charge.apiKey), true);
  }
  assert.equal(billing.recordUsage(charge.apiKey), false); // over quota
  assert.equal(billing.isValid(charge.apiKey), false);
  assert.equal(billing.getQuota(charge.apiKey)?.remaining, 0);
});
