# Glama listing packet — Brazil Data Scrapers (Apify)

Directory: **https://glama.ai/mcp/servers**
How Glama lists: it **auto-crawls public GitHub repos** that look like MCP servers,
clones the repo, checks out a pinned commit, runs your build, and runs your **CMD**.
The CMD **must launch a local stdio MCP server** — a CMD that just points at a URL is
rejected. So a hosted-URL-only listing is NOT enough for Glama.

> Prerequisite (human step): publish a tiny PUBLIC GitHub repo that launches the Apify
> stdio MCP server scoped to the 5 Brazilian Actors. Glama will then index it; you then
> "claim" the listing with your GitHub account to control the build and metadata.

---

## Minimal public repo to create (so Glama can crawl + run it)

**README.md** (first paragraph is what Glama shows):
> **Brazil Data Scrapers (MCP)** — Five MCP tools for Brazilian data via Apify:
> CNPJ/company enrichment (Receita Federal + QSA), PNCP public tenders (licitações),
> Gupy jobs, QuintoAndar rentals, and Workana/99Freelas freelance gigs.

**package.json**
```json
{
  "name": "brazil-data-apify-mcp",
  "version": "1.0.0",
  "description": "MCP server exposing 5 Brazilian-data Apify Actors (CNPJ, PNCP licitações, Gupy, QuintoAndar, Workana/99Freelas).",
  "bin": { "brazil-data-apify-mcp": "./index.js" },
  "dependencies": { "@apify/actors-mcp-server": "*" }
}
```

**Stdio launch command (CMD Glama runs):**
```
npx -y @apify/actors-mcp-server --tools Doid17/brazil-cnpj-enricher,Doid17/pncp-licitacoes-brazil,Doid17/gupy-jobs-brazil,Doid17/quintoandar-brazil,Doid17/workana-99freelas-jobs
```
Env required at runtime: `APIFY_TOKEN=<YOUR_APIFY_TOKEN>`

**Client config example (stdio) for the README:**
```json
{
  "mcpServers": {
    "brazil-data-apify": {
      "command": "npx",
      "args": [
        "-y", "@apify/actors-mcp-server",
        "--tools", "Doid17/brazil-cnpj-enricher,Doid17/pncp-licitacoes-brazil,Doid17/gupy-jobs-brazil,Doid17/quintoandar-brazil,Doid17/workana-99freelas-jobs"
      ],
      "env": { "APIFY_TOKEN": "<YOUR_APIFY_TOKEN>" }
    }
  }
}
```

---

## Listing metadata

**Name:** Brazil Data Scrapers (Apify)

**Short description:** Five MCP tools for Brazilian data — CNPJ enrichment (Receita Federal + QSA), PNCP public tenders, Gupy jobs, QuintoAndar rentals, Workana/99Freelas freelance gigs.

**Long description:**
AI-agent toolset for Brazil-specific data, each tool backed by a live, pure-HTTP Apify Actor:
- **brazil-cnpj-enricher** — Receita Federal company data for any CNPJ: razão social, nome
  fantasia, situação cadastral, CNAE, porte, capital social, Simples/MEI, address, phones,
  full QSA. Multi-source cascade + check-digit validation. (B2B leads, KYC, onboarding.)
- **pncp-licitacoes-brazil** — official public tenders/editais from PNCP (pncp.gov.br),
  filterable by modality, UF, keyword, date and BRL value. (Public-sector sales.)
- **gupy-jobs-brazil** — jobs from portal.gupy.io, fast pagination, workplace/state filters.
- **quintoandar-brazil** — QuintoAndar residential rental listings.
- **workana-99freelas-jobs** — freelance gigs from Workana + 99Freelas (LATAM leads).

**Tags:** brazil, cnpj, receita-federal, pncp, licitacoes, procurement, jobs, real-estate, freelance, b2b-leads, kyc, apify, portuguese, latam

**Exposed tool names (Glama will discover these):**
`Doid17--brazil-cnpj-enricher`, `Doid17--pncp-licitacoes-brazil`,
`Doid17--gupy-jobs-brazil`, `Doid17--quintoandar-brazil`, `Doid17--workana-99freelas-jobs`

## ⚠️ Known catch
Glama runs the stdio server during evaluation. If the Actor tools need a valid
`APIFY_TOKEN` to even list, set a repo/CI env var for the build, or expect the tool
catalog to appear only after a user connects with their own token. Do NOT commit a real
token to the public repo — use `<YOUR_APIFY_TOKEN>` in all examples.
