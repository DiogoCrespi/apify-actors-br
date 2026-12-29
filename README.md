# apify-actors-br

Monorepo of **5 production-ready Brazilian Apify Actors** built with TypeScript, Node.js 22 (ESM), and an HTTP-first architecture (zero Playwright overhead whenever direct JSON/SSR endpoints exist), ready for the **Apify Store**, **Pay-Per-Event (PPE)** billing, **n8n** workflows, and **AI Agents via Apify MCP**.

## Actors Catalog

| Actor | Directory | Target Platform(s) | Transport | PPE Event |
| :--- | :--- | :--- | :--- | :--- |
| **Reclame Aqui Scraper** | [`actors/reclame-aqui-scraper`](./actors/reclame-aqui-scraper) | `reclameaqui.com.br` | HTTP / Proxy-aware | Complaint / company metrics |
| **Brazil CNPJ Enricher** | [`actors/brazil-cnpj-enricher`](./actors/brazil-cnpj-enricher) | BrasilAPI, CNPJ.ws, MinhaReceita, ReceitaWS | Pure HTTP cascade | `cnpj-enriched` |
| **Workana & 99Freelas Jobs** | [`actors/workana-99freelas-jobs`](./actors/workana-99freelas-jobs) | `workana.com` + `99freelas.com.br` | Pure HTTP/2 + HTML | Freelance job scraped |
| **Gupy Jobs Brazil** | [`actors/gupy-jobs-brazil`](./actors/gupy-jobs-brazil) | `portal.gupy.io` | Pure HTTP JSON API | Job listing scraped |
| **QuintoAndar Brazil** | [`actors/quintoandar-brazil`](./actors/quintoandar-brazil) | `quintoandar.com.br` | Pure HTTP JSON API + SSR fallback | `listing-scraped` |

## Architecture Principles

- **HTTP-First, Zero Unnecessary Browser Cost:** Actors target official backend JSON APIs (`apigw.prod.quintoandar.com.br`, `portal.gupy.io/api`, `brasilapi.com.br`, etc.) for 10x–50x faster execution and minimal Apify Compute Unit usage.
- **Official Apify Actor Layout:** Every Actor includes `.actor/actor.json`, `.actor/input_schema.json`, `.actor/pay_per_event.json`, multi-stage `Dockerfile` (`FROM apify/actor-node:22`), strict TypeScript (`tsconfig.json`), and Store-ready `README.md`.
- **Safe Pay-Per-Event Charging:** `Actor.charge(...)` is called strictly after real records are extracted and pushed to the dataset, wrapped safely for local development runs.
- **MCP & Automation Ready:** Clean JSON schemas designed for direct consumption by Claude / Cursor via Apify MCP Server, n8n HTTP/Apify nodes, Make, and custom data pipelines.

## Local Development & Testing

Run any Actor locally with an isolated storage folder:

```bash
cd actors/quintoandar-brazil
npm install
npm run build

mkdir -p tmp_test_storage/key_value_stores/default
echo '{"listingType":"rent","locations":["sao-paulo-sp-brasil"],"maxListingsPerLocation":40}' \
  > tmp_test_storage/key_value_stores/default/INPUT.json

APIFY_LOCAL_STORAGE_DIR=./tmp_test_storage npm start
```

Inspect extracted records in `tmp_test_storage/datasets/default/` and remove `tmp_test_storage/` when finished.

## Daily Watchdog / Health-Check

The repository includes a zero-dependency Node.js ESM smoke-test script at [`monitor/healthcheck.mjs`](./monitor/healthcheck.mjs) that probes the live upstream endpoints of all 5 Actors in parallel, reporting status (`PASS`/`FAIL`), HTTP code, latency, and parsed record count:

```bash
# Human-readable table
node monitor/healthcheck.mjs

# Machine-readable JSON (for cron / GitHub Actions / alerting)
node monitor/healthcheck.mjs --json
```

Exit code is `0` when all upstream endpoints return valid records, and `1` if any endpoint fails or encounters a WAF/Cloudflare challenge — enabling automated daily monitoring and fast self-healing when upstream sites change.
