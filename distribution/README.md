# Distribution assets — Plan 1 (leverage what's already live, zero new infra)

Goal: free organic traffic → paid Apify Actor runs. Each Actor that gets a **paid** run
unlocks **+1 publish slot** on the FREE Apify plan, so driving real usage to the 5 live
Actors compounds. These assets drive that traffic via two free channels: **n8n templates**
and **MCP directory listings**.

## Account that owns everything
- Apify account username: **`Doid17`** (FREE plan, identity verified → payouts enabled)
- Store profile: https://apify.com/Doid17
- Billing model on all Actors: `PAY_PER_EVENT`

## Confirmed live Actors (verified via Apify API on 2026-12-29)

| Actor slug (`Doid17/<slug>`) | Title | Billed event (USD) |
|---|---|---|
| `brazil-cnpj-enricher` | Brazil CNPJ & B2B Enricher (Multi-Source) | `cnpj-enriched` $0.002 |
| `pncp-licitacoes-brazil` | Brazil PNCP Public Tenders & Licitações Scraper | `tender-scraped` $0.001 |
| `gupy-jobs-brazil` | Gupy Jobs Brazil Scraper (Fast Pagination) | `job-scraped` $0.0015 |
| `quintoandar-brazil` | QuintoAndar Brazil Real Estate Scraper | — |
| `workana-99freelas-jobs` | Workana & 99Freelas Jobs Scraper (LATAM Leads) | — |

Public run-sync endpoint used by the n8n workflows:
`https://api.apify.com/v2/acts/Doid17~<slug>/run-sync-get-dataset-items`

---

## Asset 1 — n8n template workflows (channel: n8n.io gallery → organic traffic)

Files (import directly into any n8n instance via *Workflows → Import from File*):
- `n8n-pncp-licitacoes-brazil.json` — "Brazil Public Tenders (PNCP Licitações) Monitor"
- `n8n-brazil-cnpj-enricher.json` — "Brazil CNPJ Company Enricher (Receita Federal)"
- `n8n-gupy-jobs-brazil.json` — "Gupy Brazil Jobs Scraper → Daily Feed"

Each workflow: **Manual Trigger → HTTP Request (Apify run-sync) → Set (Pick key fields)**,
plus 4 Sticky Notes (overview, token setup, parameters, output fields). No secrets stored:
the Authorization header reads `$env.APIFY_TOKEN` and falls back to the literal placeholder
`<YOUR_APIFY_TOKEN>`.

### How to test locally (before submitting)
1. In n8n, set an env var `APIFY_TOKEN`, **or** open the HTTP node and swap the
   Authorization header for an n8n *Header Auth* credential (value `Bearer <token>`).
2. Import the JSON, click *Execute workflow*, confirm rows come back.

### How to publish to the n8n.io gallery (NEEDS A HUMAN + ACCOUNT)
1. Create / sign in to an **n8n.io creator account**: https://n8n.io/creators/
   (the public gallery at https://n8n.io/workflows is fed from creator submissions).
2. Submit each workflow (paste the JSON or publish from your n8n instance's *Share* →
   *Submit as template*). The gallery **only accepts free templates** — there is no direct
   sale; the payoff is organic traffic to the paid Apify Actors.
3. Submissions pass **manual review**: must be clean, no hardcoded secrets/PII, sticky
   notes present. These files already meet that bar — just confirm no real token before
   submitting.
4. In the template description, link the Actor Store page (e.g.
   https://apify.com/Doid17/pncp-licitacoes-brazil) so readers land on the paid Actor.

Most sellable first: **PNCP**, then **CNPJ**, then **Gupy**.

---

## Asset 2 — MCP directory listings (channel: AI-agent tool directories)

The 5 Actors are exposed to AI agents through **Apify's official hosted MCP server**
(`https://mcp.apify.com`), scoped with the `?tools=` parameter. Verified against current
Apify docs (2026-12): the current selector is `tools` (URL param) / `--tools` (CLI);
the older `--actors` / `?actors=` still work and are merged into `tools`. Each selected
Actor becomes a tool named `Doid17--<slug>`. Auth: OAuth **or** `Authorization: Bearer
<APIFY_TOKEN>` (hosted) / `APIFY_TOKEN` env (local stdio, Node 22+).

Scoped hosted URL (reused in every packet):
```
https://mcp.apify.com?tools=Doid17/brazil-cnpj-enricher,Doid17/pncp-licitacoes-brazil,Doid17/gupy-jobs-brazil,Doid17/quintoandar-brazil,Doid17/workana-99freelas-jobs
```

Ready-to-submit packets (each has name, descriptions, tags, connect config, submit URL,
and the real catch to expect):
- `mcp-listing-smithery.md` — submit at **https://smithery.ai/new** as an *External URL*
  (hosted, no repo). Catch: Smithery's unauthenticated `tools/list` scan 401s unless you
  declare a required `apifyToken` config mapped to the Authorization header.
- `mcp-listing-glama.md` — Glama **clones a GitHub repo and runs a stdio CMD**; a URL-only
  entry is rejected. Needs a tiny PUBLIC GitHub repo (template repo contents provided in
  the packet). Directory: https://glama.ai/mcp/servers
- `mcp-listing-mcp.so.md` — submit at **https://mcp.so/submit** or via PR to
  `chatmcp/mcpso` README (one markdown line, provided). Easiest of the three.

---

## What still needs a HUMAN / an account (nothing here auto-publishes)

| Step | Blocker |
|---|---|
| Publish 3 n8n templates | **n8n.io creator account** (https://n8n.io/creators) + manual gallery review |
| Smithery listing | **Smithery account** (GitHub sign-in) + configure `apifyToken` so the scan passes |
| Glama listing | A **public GitHub repo** with a stdio CMD (Glama won't take a bare URL) + **Glama account** to claim it |
| mcp.so listing | **mcp.so account** for the form, or a GitHub PR to `chatmcp/mcpso`; ideally a repo/profile URL to point at |
| Any run that bills | Each end user supplies **their own Apify token**; a paid run on an Actor is what unlocks the +1 slot |

Reminder from the coordinator note: before pushing heavy traffic at
`pncp-licitacoes-brazil`, harden its timeout/retry (it timed out in the healthcheck) so
user-side failures don't dent the Actor's Quality Score. That hardening lives in the
`actors/` folder (owned by another agent) — out of scope for this `distribution/` work.
