# RapidAPI listing packet — Brazil Data API

Ready-to-paste copy + config for publishing this gateway on **RapidAPI Hub**. Also works as-is on **API.market** as a zero-cost mirror (same OpenAPI document).

> ⚠️ **You need a RapidAPI _provider_ account to publish an API** (not just a consumer account). Go to <https://rapidapi.com/provider> → "Add New API". This is a human/account step — flagged at the bottom.

---

## 1. Title & category

- **API Title:** `Brazil Data API — CNPJ, Licitações, Jobs & Real Estate`
- **Category:** Data / Business
- **Tags:** `brazil`, `cnpj`, `company-data`, `procurement`, `licitacao`, `jobs`, `real-estate`, `agent-tools`

## 2. Short description (≤ 100 chars)

> 5 fast Brazilian data sources in one API: CNPJ+partners, public tenders, jobs, real estate, freelance.

## 3. Long description

> **Brazil Data API** unifies five hard-to-reach Brazilian data sources behind one clean, fast, agent-friendly REST API — no browser automation, no scraping infra to run yourself.
>
> - **CNPJ enrichment** — full company registry + QSA (partners/shareholders), via a resilient 4-source cascade (BrasilAPI → CNPJ.ws → MinhaReceita → ReceitaWS). Normalized fields: razão social, nome fantasia, situação cadastral, CNAE, capital social, Simples/MEI, address, phones, partners.
> - **PNCP public procurement (licitações)** — live government tenders from pncp.gov.br, filterable by date range, modalidade and UF.
> - **Gupy jobs** — tech & corporate job postings searchable by free text.
> - **QuintoAndar real estate** — rental & sale listings by location, with price, area, bedrooms, amenities and photos.
> - **Freelance projects** — Workana + 99Freelas in one call, with proposal counts and a competition-level signal.
>
> Every response is clean normalized JSON with stable field names — ideal for AI agents, enrichment pipelines, dashboards and lead-gen. Pure HTTP under the hood = low latency and high reliability. Full OpenAPI 3.1 spec and Swagger UI included.

## 4. Base URL & auth

- RapidAPI injects `X-RapidAPI-Key` / `X-RapidAPI-Host` automatically at its proxy; your gateway's own auth is the `x-api-key` header. On RapidAPI, configure the API's **security** so the proxy forwards an `x-api-key` (set it as a static header or map it to the RapidAPI key) to your origin.
- Origin/base URL: your DCX deployment, e.g. `https://api.yourdomain.com` (the gateway listens on `PORT`, default 8080).
- OpenAPI import: upload `/openapi.json` (served by the running gateway) in "Add New API → Create from OpenAPI" to auto-generate all endpoints.

## 5. Endpoints

### `GET /v1/cnpj/{cnpj}`
Company registry + partners for a 14-digit CNPJ (digits only or formatted).
- Path: `cnpj` (e.g. `33000167000101`)
- Example: `/v1/cnpj/33000167000101` → `razaoSocial: "PETROLEO BRASILEIRO S A PETROBRAS"`, 8 partners.

### `GET /v1/pncp`
Public procurement notices.
- Query: `dataInicial` (YYYYMMDD), `dataFinal` (YYYYMMDD), `modalidade` (int, default 6 = Pregão Eletrônico), `pagina` (default 1), `tamanhoPagina` (10–50), `uf` (2-letter).
- Example: `/v1/pncp?tamanhoPagina=10` → `totalRegistros: 23469`, 10 tenders.
- Note: upstream gov API is slow (3–24s); the gateway uses a 30s timeout + retries.

### `GET /v1/gupy`
Job postings.
- Query: `q` (or `jobName`), `limit` (1–50, default 10), `offset` (default 0).
- Example: `/v1/gupy?q=desenvolvedor&limit=5`.

### `GET /v1/quintoandar`
Real-estate listings.
- Query: `location` (slug, e.g. `sao-paulo-sp-brasil`), `businessContext` (`RENT`|`SALE`), `pageSize` (1–50, default 20), `offset`.
- Example: `/v1/quintoandar?location=sao-paulo-sp-brasil&pageSize=5`.

### `GET /v1/jobs`
Freelance projects.
- Query: `source` (`workana`|`99freelas`|`both`, default both), `category` (platform slug), `page` (default 1).
- Example: `/v1/jobs?source=both&page=1`.

### `GET /v1/usage` · `GET /health`
Quota snapshot for the key; liveness probe (no auth).

## 6. Suggested pricing tiers (USD / month)

| Tier | Price | Quota | Overage | Rate |
|---|---|---|---|---|
| **Basic** (free) | $0 | 500 req/mo (hard cap) | — | 60/min |
| **Pro** | **$19/mo** | 25,000 req/mo | $1.50 / 1k | 120/min |
| **Ultra** | **$79/mo** | 150,000 req/mo | $0.90 / 1k | 300/min |
| **Mega / Custom** | **$249/mo** | 1,000,000 req/mo | $0.50 / 1k | 600/min |

Rationale: the free tier is deliberately small (a large free tier on RapidAPI attracts mostly free testers). CNPJ, PNCP and real-estate calls carry real upstream latency/cost, so paid tiers start low to convert, with overage pricing for heavy agent workloads. Map these to the gateway's plan quotas in `keystore.ts` (or your billing KeyStore).

RapidAPI billing reality to keep in mind: RapidAPI takes **~25% + PayPal fees/spread**, and payout to a Brazilian account lands roughly **~60 days later** (next month + dispute window). Treat RapidAPI as the USD/MRR channel; for Brazil-only endpoints (CNPJ, PNCP) a PIX/BRL path (Asaas / AbacatePay / Mercado Pago) on this same gateway keeps 96–99% net, same day.

## 7. Exact steps to publish

1. Deploy the gateway to a public HTTPS URL (DCX server + reverse proxy / TLS). Confirm `/health` and `/openapi.json` are reachable.
2. Create a **RapidAPI provider account**: <https://rapidapi.com/provider> (human step — see below).
3. **Add New API → Create from OpenAPI**; upload the gateway's `/openapi.json`. All 6 documented paths import automatically.
4. Set **Base URL** to your origin; under **Security**, make RapidAPI forward an `x-api-key` header your gateway recognizes (a provisioned provider key, or map from the RapidAPI key).
5. Create the **plans** from the table above (Basic/Pro/Ultra/Mega) with their quotas + rate limits.
6. Fill **title / short / long description** (sections 1–3), add logo + tags, and add request examples per endpoint (section 5).
7. Submit for review / make public.

## 8. API.market mirror (zero cost)

API.market accepts the **same OpenAPI document**. Organic volume is much smaller than RapidAPI, so publish it only as a free cost-mirror of the same origin — no code changes. Upload `/openapi.json`, point it at the same HTTPS origin, reuse the same `x-api-key` forwarding.

---

### ⚠️ Human / account steps (cannot be automated here)

- **RapidAPI provider account + API submission/review** — requires signup, logo upload, billing/payout setup, and RapidAPI's manual review.
- **Public HTTPS deploy on DCX** — domain, TLS cert, reverse proxy, and provisioning real `API_KEYS`.
- **Payout setup** — RapidAPI PayPal payout (≈60-day lag, ~25% + fees for Brazil); separately, PIX/BRL billing for the Brazilian endpoints is a future `KeyStore` + Asaas/Mercado Pago integration.
