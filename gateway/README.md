# Brazil Data API — Gateway

A production REST + OpenAPI gateway that exposes **five pure-HTTP (zero-browser) Brazilian data sources** behind one authenticated, agent-friendly API. It reuses the extraction engines from the `apify-actors-br` Actors so the same logic can be distributed **beyond Apify's 5-actors-per-month cap** — on RapidAPI (USD MRR), API.market, an x402 middleware, or self-hosted with PIX/BRL billing.

| Endpoint | Source | What it returns |
|---|---|---|
| `GET /v1/cnpj/:cnpj` | BrasilAPI → CNPJ.ws → MinhaReceita → ReceitaWS cascade | Company registry + QSA (partners) |
| `GET /v1/pncp` | `pncp.gov.br` | Public procurement notices (licitações) |
| `GET /v1/gupy` | `portal.gupy.io` | Tech / corporate job postings |
| `GET /v1/quintoandar` | `apigw.prod.quintoandar.com.br` | Rental & sale real-estate listings |
| `GET /v1/jobs` | Workana (HTTP/2 JSON) + 99Freelas (HTML) | Freelance projects |
| `GET /v1/usage` | — | Plan + quota for the calling key |
| `GET /health` | — | Liveness (no auth) |

- **Stack:** Fastify 5 · TypeScript (strict, ESM) · Node 22
- **Docs:** Swagger UI at `/docs`, OpenAPI 3.1 JSON at `/openapi.json`
- **Auth:** `x-api-key` header on every `/v1/*` route
- **Per-key rate limiting + monthly quota + usage metering** (pluggable key store)

## Run locally

```bash
cp .env.example .env          # then edit API_KEYS
npm install
npm run build                 # strict tsc -> dist/
API_KEYS="mykey:pro" PORT=8080 npm start
# dev (no build step, uses tsx):
API_KEYS="mykey:pro" npm run dev
```

Smoke test:

```bash
curl localhost:8080/health
curl -H "x-api-key: mykey" "localhost:8080/v1/cnpj/33000167000101"
curl -H "x-api-key: mykey" "localhost:8080/v1/pncp?tamanhoPagina=10"
curl -H "x-api-key: mykey" "localhost:8080/v1/gupy?q=desenvolvedor&limit=5"
curl -H "x-api-key: mykey" "localhost:8080/v1/quintoandar?location=sao-paulo-sp-brasil&pageSize=5"
curl -H "x-api-key: mykey" "localhost:8080/v1/jobs?source=both&page=1"
open http://localhost:8080/docs
```

## Docker

```bash
docker build -t brazil-data-api ./gateway
docker run --rm -p 8080:8080 \
  -e API_KEYS="prodkey1:pro,prodkey2:basic" \
  -e NODE_ENV=production \
  brazil-data-api
```

Multi-stage build on `node:22-slim`; runs as the non-root `node` user; honors `PORT` (default 8080). Ready to deploy on the DCX server.

## Environment variables

| Var | Default | Notes |
|---|---|---|
| `API_KEYS` | *(empty)* | Comma-separated. `key` (basic) or `key:plan`. Plans: `basic`, `pro`, `ultra`, `unlimited`. In non-production, if empty, a `dev-local-key` is auto-seeded. |
| `PORT` | `8080` | Listen port. |
| `HOST` | `0.0.0.0` | Listen host. |
| `NODE_ENV` | `development` | In `production`, an empty `API_KEYS` rejects all `/v1` calls (no dev key). |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warning`/`warn` \| `error`. |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Rate-limit window (per key). |
| `RATE_LIMIT_MAX` | `60` | Basic-plan per-window request ceiling. |

## Plans (default quotas)

| Plan | Monthly requests | Rate / min |
|---|---|---|
| basic | 1,000 | 60 |
| pro | 100,000 | 120 |
| ultra | 1,000,000 | 300 |
| unlimited | ∞ | 600 |

`401` on missing/invalid key · `429` on rate limit or monthly quota exhausted · `400` on invalid input · `502`/`upstream_error` on source failure.

## Architecture

```
src/
  index.ts              boot + graceful shutdown
  server.ts             Fastify app: swagger, rate-limit, auth hook, routes
  keystore.ts           KeyStore interface + InMemoryKeyStore (billing plugs in here)
  logger.ts             apify `log` shim (engines were lifted from the Actors)
  engines/
    cnpj.ts             CNPJ validator + multi-source cascade
    pncp.ts             PNCP fetch (30s timeout + retry/backoff) + normalize
    gupy.ts             Gupy BFF search + normalize
    quintoandar.ts      location resolve + v3/v2 search + normalize
    jobs.ts             Workana (HTTP/2) + 99Freelas (HTML) + merge
```

The engines are **copies** of the Actor logic (`actors/*/src/*.ts`) with only the logger import swapped. The original Actors are untouched.

### Plugging in billing

`keystore.ts` exports a `KeyStore` interface (`isValid`, `recordUsage`, `getQuota`). Implement it against Postgres / Redis / Stripe metadata / Asaas or Mercado Pago (PIX) subscriptions and pass it to `buildServer({ keyStore })` — no route changes required.
