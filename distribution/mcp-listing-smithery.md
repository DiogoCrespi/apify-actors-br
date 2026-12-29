# Smithery listing packet — Brazil Data Scrapers (Apify)

Submit page: **https://smithery.ai/new** (requires a Smithery account — sign in with GitHub)
Deployment type: **External URL** (no GitHub repo required — you paste a hosted HTTPS MCP URL)

> The 5 Brazilian Actors are served through Apify's official hosted MCP server
> (`https://mcp.apify.com`), scoped via the `?tools=` parameter to just our Actors.
> You are listing a *scoped instance* of the Apify MCP server.

---

## Server name
Brazil Data Scrapers (Apify)

## Slug / qualified name
brazil-data-apify

## One-line description
Five production MCP tools for Brazilian data: CNPJ company enrichment (Receita Federal + QSA), public tenders (PNCP licitações), Gupy jobs, QuintoAndar rentals, and Workana/99Freelas freelance gigs.

## Long description
A focused toolset for AI agents that work with Brazilian data. Each tool wraps a live,
pure-HTTP Apify Actor (zero browser, fast, with per-event pricing):

- **brazil-cnpj-enricher** — Enrich any Brazilian CNPJ with official Receita Federal data:
  razão social, nome fantasia, situação cadastral, CNAE, porte, capital social,
  Simples Nacional / MEI status, address, phones and the full **QSA** (partner list).
  Multi-source cascade (BrasilAPI → CNPJ.ws → MinhaReceita → ReceitaWS) with CNPJ
  check-digit validation. Ideal for B2B lead enrichment, KYC and supplier onboarding.
- **pncp-licitacoes-brazil** — Official Brazilian government public tenders (licitações /
  editais) from the PNCP open API (pncp.gov.br). Filter by date window, procurement
  modality (Pregão Eletrônico, Dispensa, Concorrência…), state (UF), keyword and
  estimated value in BRL. For companies that sell to the public sector.
- **gupy-jobs-brazil** — Brazilian job openings from portal.gupy.io with fast pagination;
  filter by role/skill, workplace type (remote/hybrid/on-site), contract type and state.
- **quintoandar-brazil** — QuintoAndar rental listings (Brazilian residential real estate).
- **workana-99freelas-jobs** — Freelance gigs from Workana and 99Freelas (LATAM leads).

All five sources are 100% Brazil-specific — data you cannot get from generic global scrapers.

## Connection / config
- Transport: Streamable HTTP
- URL (scoped to the 5 Brazilian Actors):
  ```
  https://mcp.apify.com?tools=Doid17/brazil-cnpj-enricher,Doid17/pncp-licitacoes-brazil,Doid17/gupy-jobs-brazil,Doid17/quintoandar-brazil,Doid17/workana-99freelas-jobs
  ```
- Auth: the server requires an **Apify API token** sent as `Authorization: Bearer <token>`.
  In Smithery, define a required config field `apifyToken` and map it to the
  `Authorization` header as `Bearer {apifyToken}`. Each user supplies their own token.

Client config block (for the listing's "Connect" example):
```json
{
  "mcpServers": {
    "brazil-data-apify": {
      "url": "https://mcp.apify.com?tools=Doid17/brazil-cnpj-enricher,Doid17/pncp-licitacoes-brazil,Doid17/gupy-jobs-brazil,Doid17/quintoandar-brazil,Doid17/workana-99freelas-jobs",
      "headers": { "Authorization": "Bearer <YOUR_APIFY_TOKEN>" }
    }
  }
}
```

## Tags
brazil, cnpj, receita-federal, licitacoes, pncp, procurement, jobs, real-estate,
freelance, b2b-leads, kyc, apify, portuguese, latam, scraping

## ⚠️ Known catch (be ready for it)
Smithery's first scan calls `tools/list` **without credentials**. The Apify hosted MCP
requires a token, so an unauthenticated scan returns 401. Fix: in the Smithery server
form, declare the `apifyToken` as a required connection config so Smithery passes the
`Authorization` header during discovery. If Smithery still cannot scan, the Actors remain
discoverable through the already-listed generic `apify/actors-mcp-server` entry.
