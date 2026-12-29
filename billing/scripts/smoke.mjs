// LIVE sandbox smoke test against the real AbacatePay v1 API.
// Requires a TEST-mode key. Run with:
//   node --env-file=.env scripts/smoke.mjs
// It self-skips (exit 0) if ABACATEPAY_API_KEY is missing, so CI never blocks.
//
// Flow: createCharge -> verifyPayment(PENDING) -> simulate-payment (dev only)
//       -> webhook activation -> isValid true. Nothing is persisted to disk
//       (in-memory store).
import { createBilling, AbacatePayProvider } from "../dist/index.js";

const apiKey = process.env.ABACATEPAY_API_KEY;
if (!apiKey) {
  console.log("[smoke] ABACATEPAY_API_KEY not set — skipping live sandbox test.");
  console.log("[smoke] To run: get a TEST key at https://app.abacatepay.com, put it in .env,");
  console.log("[smoke] then: node --env-file=.env scripts/smoke.mjs");
  process.exit(0);
}

const webhookSecret = process.env.ABACATEPAY_WEBHOOK_SECRET || "smoke-secret";

const billing = createBilling({
  memoryStore: true,
  apiKey,
  webhookSecret,
  // no public key -> secret-only webhook auth for the smoke test
});

console.log("[smoke] creating PIX charge (plan: starter, R$ 29,00) ...");
const charge = await billing.createCharge({ plan: "starter", customerEmail: "smoke@example.br" });
console.log("[smoke] chargeId:", charge.chargeId);
console.log("[smoke] amountBRL:", charge.amountBRL);
console.log("[smoke] expiresAt:", charge.expiresAt);
console.log("[smoke] copia-e-cola (first 40):", charge.pixCopiaECola.slice(0, 40), "...");
console.log("[smoke] issued pending key:", charge.apiKey);

const before = await billing.verifyPayment(charge.chargeId);
console.log("[smoke] status before payment:", before, "| isValid:", billing.isValid(charge.apiKey));

const provider = new AbacatePayProvider({ apiKey, baseUrl: process.env.ABACATEPAY_API_URL });
console.log("[smoke] simulating payment (dev mode only) ...");
try {
  await provider.simulatePayment(charge.chargeId);
} catch (e) {
  console.error("[smoke] simulate-payment failed (is this a TEST key?):", e.message);
  process.exit(1);
}

const after = await billing.verifyPayment(charge.chargeId);
console.log("[smoke] status after simulate:", after);

const result = await billing.handleWebhook({
  rawBody: JSON.stringify({
    event: "billing.paid",
    data: { pixQrCode: { id: charge.chargeId, status: "PAID" } },
  }),
  headers: { "X-Webhook-Secret": webhookSecret },
  query: {},
});
console.log("[smoke] webhook result:", result);
console.log("[smoke] key isValid after activation:", billing.isValid(charge.apiKey));
console.log("[smoke] quota:", billing.getQuota(charge.apiKey));

if (after === "paid" && result.activatedKey === charge.apiKey && billing.isValid(charge.apiKey)) {
  console.log("[smoke] PASS");
  process.exit(0);
}
console.error("[smoke] FAIL — payment/activation did not complete as expected.");
process.exit(1);
