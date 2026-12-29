# billing — PIX/BRL monetization module

Self-contained Brazilian **PIX / BRL** billing for the `apify-actors-br` REST gateway.
Captures buyers (BR devs / PMEs) who won't pay USD or use an international credit card:
they pay in **reais via PIX**, and a paid charge activates a gateway API key with a
monthly request quota.

Provider: **[AbacatePay](https://docs.abacatepay.com)** (v1 PIX QR Code API) — chosen
because it is PIX-native, dev-friendly (simple REST, amounts in cents), pays out to a
Brazilian bank account in BRL, and has a **sandbox ("Modo Teste") with a
`simulate-payment` endpoint** so the full charge→paid→activation flow can be exercised
without real money. Asaas sandbox is a documented fallback (swap the `PixProvider`).

## What it does

- `createCharge({ plan, customerEmail })` → creates a PIX charge, returns
  `{ chargeId, pixQrCode (QR data URI), pixCopiaECola, amountBRL, amountCents, expiresAt, apiKey }`.
- `verifyPayment(chargeId)` → polls the provider: `pending | paid | expired | cancelled | refunded`.
- `handleWebhook(req)` → authenticates the delivery (shared secret + optional HMAC),
  re-verifies the payment against the API, and **activates the issued key**.
- `issueKey({ email, plan })` → generates an API key, persisted with its plan quota.
- `isValid(key)` / `recordUsage(key)` / `getQuota(key)` → back the gateway `KeyStore`.

Full wiring for the gateway is in [`INTERFACE.md`](./INTERFACE.md).

## Plans (`src/plans.ts`)

| Plan     | Price      | Monthly quota | Window  |
| -------- | ---------- | ------------- | ------- |
| Starter  | R$ 29,00   | 10 000 req    | 30 days |
| Pro      | R$ 99,00   | 100 000 req   | 30 days |
| Business | R$ 299,00  | 1 000 000 req | 30 days |

PIX is a one-time charge per cycle: a paid charge activates the key for a 30-day
window; after it elapses the key becomes `expired` (the buyer pays again). Edit
prices/quotas in `src/plans.ts`.

## Install, build, test

```bash
cd billing
npm install
npm run build        # strict TypeScript -> dist/
npm test             # local mock E2E (no network): createCharge -> webhook -> activation -> quota
```

## Live sandbox smoke test

```bash
# 1. Get a TEST-mode key at https://app.abacatepay.com (see "Going live" below)
cp .env.example .env     # then edit .env with your test key + webhook secret
npm run build
node --env-file=.env scripts/smoke.mjs
```

`scripts/smoke.mjs` self-skips (exit 0) when `ABACATEPAY_API_KEY` is unset, so it is
CI-safe. With a test key it: creates a charge, confirms `pending`, calls the dev-only
`simulate-payment`, confirms `paid`, fires a webhook, and asserts the key activates.

## Design

- **Zero runtime dependencies.** Node 22+ built-ins only (`fetch`, `crypto`, `fs`).
- **Injectable `fetch`** (`FetchLike`) so tests run fully offline against documented
  response shapes.
- **Pluggable store** (`BillingStore`): default JSON file store (`data/`, gitignored),
  plus an in-memory store; swap in SQLite/Postgres without touching callers.
- **Webhook payloads are never trusted blindly** — the charge is always re-checked via
  `GET /pixQrCode/check` before a key is activated.

## Security

- `.env` holds the API key and webhook secret and is **gitignored** — never commit it.
- Webhook auth: constant-time secret comparison + optional HMAC-SHA256 over the raw body
  (set `ABACATEPAY_WEBHOOK_PUBLIC_KEY`). The gateway must deliver the **raw** body to the
  webhook handler (see `INTERFACE.md` §4).
- The `data/` key store is gitignored (contains live API keys).

## Files

```
billing/
├─ src/
│  ├─ index.ts              # public API + createBilling() factory
│  ├─ billing.ts            # BillingService: charges, activation, KeyStore methods
│  ├─ plans.ts              # BRL plan tiers + formatBRL()
│  ├─ keys.ts               # key generation + quota/validity math
│  ├─ config.ts             # env loading
│  ├─ types.ts              # shared domain types
│  ├─ webhook.ts            # secret + HMAC verification, payload parsing
│  ├─ provider/
│  │  ├─ types.ts           # PixProvider + FetchLike interfaces
│  │  └─ abacatepay.ts      # AbacatePay v1 client
│  └─ store/
│     ├─ types.ts           # BillingStore interface
│     └─ jsonStore.ts       # JsonFileStore (default) + MemoryStore
├─ test/mock.test.mjs       # local E2E against documented shapes
├─ scripts/smoke.mjs        # live sandbox smoke test (self-skips w/o key)
├─ INTERFACE.md             # gateway integration contract
├─ .env.example             # config placeholders
└─ .gitignore
```
