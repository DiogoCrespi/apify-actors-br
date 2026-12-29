# Billing ↔ Gateway integration contract

This document is the contract between the **billing module** (`billing/`, owned here)
and the **REST gateway** (`gateway/`, owned by another agent). The gateway imports
this module; **do not edit gateway files from here, and the gateway should not reach
into `billing/src` internals** — import only the public API from the package entry
point (`@apify-actors-br/billing`, i.e. `billing/dist/index.js` after build).

## 1. What the gateway imports

```ts
import { createBilling } from "@apify-actors-br/billing";

// Reads configuration from process.env (see §5). Build a single shared instance.
export const billing = createBilling();
```

`createBilling()` returns a `BillingService`. It wires the default AbacatePay PIX
provider and a JSON file store. You can override anything:

```ts
createBilling({
  memoryStore: true,            // or pass `store:` with your own BillingStore
  apiKey: "...", apiUrl: "...", // normally from env
  webhookSecret: "...",
  webhookPublicKey: null,       // set to enable HMAC body-signature checks
});
```

## 2. The KeyStore interface (what the gateway needs)

The gateway described a `KeyStore` with `isValid(key)`, `recordUsage(key)`,
`getQuota(key)`. `BillingService` implements exactly these three methods
(synchronous — no `await` needed), plus a bit more:

| Gateway call            | BillingService method            | Returns                                   |
| ----------------------- | -------------------------------- | ----------------------------------------- |
| `isValid(key)`          | `billing.isValid(key)`           | `boolean` — active, within window + quota |
| `recordUsage(key)`      | `billing.recordUsage(key)`       | `boolean` — `true` if counted, `false` if invalid/over quota |
| `getQuota(key)`         | `billing.getQuota(key)`          | `QuotaInfo \| undefined`                  |

`QuotaInfo = { key, plan, status, limit, used, remaining, resetsAt }`
where `status ∈ "pending" | "active" | "expired" | "revoked"` and
`resetsAt` is an ISO-8601 string (end of the paid window) or `null`.

If your `KeyStore` interface types `recordUsage` as returning `void`, the boolean
is simply ignored — it is safe to use directly. Recommended gateway middleware
order on each `/v1/*` request:

```ts
// 1. authenticate
const key = req.headers["x-api-key"];
if (typeof key !== "string" || !billing.isValid(key)) {
  return reply.code(401).send({ error: "invalid or inactive API key" });
}
// 2. count usage + enforce quota (do this AFTER you decide to serve)
if (!billing.recordUsage(key)) {
  return reply.code(429).send({ error: "quota exceeded", quota: billing.getQuota(key) });
}
// 3. serve the endpoint ...
```

`isValid` already returns `false` when over quota, so step 1 also guards quota;
step 2 is what actually decrements it. Call `recordUsage` **once per billable request**.

## 3. Selling flow (checkout endpoints the gateway may expose)

These are optional public routes the gateway can mount to sell plans. The billing
module does the provider work; the gateway only does HTTP.

```ts
// POST /billing/checkout  { plan: "starter"|"pro"|"business", email, customer? }
app.post("/billing/checkout", async (req, reply) => {
  const { plan, email, customer } = req.body;
  const charge = await billing.createCharge({ plan, customerEmail: email, customer });
  // Render charge.pixQrCode (data URI) + charge.pixCopiaECola to the buyer.
  // charge.apiKey is PENDING until payment; you may email it now or on activation.
  return charge; // { chargeId, pixQrCode, pixCopiaECola, amountBRL, amountCents, expiresAt, apiKey }
});
```

`customer` is optional: `{ name, taxId, cellphone }` (AbacatePay requires all of
name/email/taxId/cellphone together if any customer is sent — email comes from the
top-level `email`). Plans and prices live in `billing/src/plans.ts`
(Starter R$29 / Pro R$99 / Business R$299, monthly request quotas).

## 4. Webhook route (payment confirmation → key activation)

AbacatePay calls your webhook when a PIX charge is paid. **This route must receive
the RAW, unparsed request body** so the optional HMAC signature can be verified.
AbacatePay echoes the webhook secret as both the `?webhookSecret=` query param and
the `X-Webhook-Secret` header, and signs the raw body in `X-Webhook-Signature`
(base64 HMAC-SHA256). The module checks all of these.

### Fastify wiring (gateway side)

```ts
// Register a raw-body content-type parser for the webhook path only, OR use a
// plugin like @fastify/raw-body. Minimal inline approach:
app.addContentTypeParser(
  "application/json",
  { parseAs: "buffer" },
  (_req, body, done) => done(null, body), // keep the Buffer; we parse it ourselves
);
// NOTE: if other routes need parsed JSON, scope this parser to the webhook route
// via a separate Fastify instance/plugin, or use @fastify/raw-body's `routes` option.

app.post("/billing/webhook", async (req, reply) => {
  const result = await billing.handleWebhook({
    rawBody: req.body as Buffer,        // the raw bytes
    headers: req.headers,               // pass as-is; lookup is case-insensitive
    query: req.query as Record<string, string>,
  });
  return reply.code(result.httpStatus).send({ ok: result.ok, message: result.message });
});
```

`handleWebhook(req)` returns
`{ ok, httpStatus, event?, chargeId?, activatedKey?, message }`.
- Returns **401** on secret/HMAC mismatch.
- Returns **200** once authenticated (any 2xx stops provider retries), even for
  non-payment events — this is intentional.
- On a confirmed payment it **re-verifies against the API** (`GET /pixQrCode/check`)
  before activating the key; the webhook payload alone is never trusted.
- Idempotent: replays of a paid webhook do not reset usage or re-activate.

Register the webhook URL (HTTPS, public) with AbacatePay via `POST /v2/webhooks/create`
or the dashboard, with the same secret you put in `ABACATEPAY_WEBHOOK_SECRET`.

## 5. Environment variables (gateway process must provide these)

The gateway process needs these in its environment (`node --env-file=.env` or your
loader). See `billing/.env.example`.

| Var                             | Required | Purpose                                             |
| ------------------------------- | -------- | --------------------------------------------------- |
| `ABACATEPAY_API_KEY`            | yes      | AbacatePay key (TEST `abc_dev_…` or PROD `abc_prod_…`) |
| `ABACATEPAY_API_URL`            | no       | defaults to `https://api.abacatepay.com/v1`         |
| `ABACATEPAY_WEBHOOK_SECRET`     | yes      | shared secret validated on every webhook delivery   |
| `ABACATEPAY_WEBHOOK_PUBLIC_KEY` | no       | enable HMAC body-signature verification when set    |
| `BILLING_DATA_DIR`              | no       | JSON key store dir (default `./data`, gitignored)   |
| `BILLING_KEY_PREFIX`            | no       | issued-key prefix (default `bapi_`)                 |

## 6. Persistence note

The default store is a JSON file at `BILLING_DATA_DIR/keys.json` (gitignored). It is
single-process. If the gateway runs multiple instances, pass a shared `BillingStore`
implementation (SQLite/Postgres) into `createBilling({ store })` — the interface is
`billing/src/store/types.ts#BillingStore`. Do not point two processes at the same
JSON file.
