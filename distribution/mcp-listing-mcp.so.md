# mcp.so listing packet — Brazil Data Scrapers (Apify)

Directory: **https://mcp.so**
Dedicated repo for this server: **https://github.com/DiogoCrespi/brazil-data-apify-mcp**

**How to submit (verified 2026-12-29):** mcp.so is a database-backed Next.js site
(`chatmcp/mcpso`), not a markdown list — it does **not** take a README-line PR. Use the
**submit form** at **https://mcp.so/submit** (sign in, paste the repo URL + fields below).
mcp.so also auto-indexes servers it discovers (incl. via Glama), so a clean public repo
often appears on its own.

For a **PR-based** listing, use the awesome lists instead:
- `punkpeye/awesome-mcp-servers` (installable servers) — **requires a Glama listing
  backlink in your repo README before merge**, so claim the Glama listing first.
- `punkpeye/awesome-remote-mcp-servers` (for the hosted `https://mcp.apify.com` URL).

## Submit-form fields

**Name:** Brazil Data Scrapers (Apify)

**One-line:** Five MCP tools for Brazilian data — CNPJ enrichment (Receita Federal + QSA), PNCP public tenders, Gupy jobs, QuintoAndar rentals, Workana/99Freelas freelance gigs.

**Description:**
MCP toolset for Brazil-specific data, each tool a live pure-HTTP Apify Actor:
- **brazil-cnpj-enricher** — Receita Federal data for any CNPJ (razão social, situação
  cadastral, CNAE, porte, capital social, Simples/MEI, address, phones, full QSA);
  multi-source cascade with check-digit validation. B2B leads / KYC.
- **pncp-licitacoes-brazil** — official public tenders (licitações) from PNCP
  (pncp.gov.br), filterable by modality, UF, keyword, date and BRL value.
- **gupy-jobs-brazil** — Brazilian jobs from portal.gupy.io with fast pagination.
- **quintoandar-brazil** — QuintoAndar residential rental listings.
- **workana-99freelas-jobs** — freelance gigs from Workana + 99Freelas.

**Category / tags:** Brazil, data, scraping, CNPJ, procurement, jobs, real-estate, freelance, apify, latam

**Connect (remote / hosted):**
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

**Connect (local / stdio):**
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

## ⚠️ Known catch
mcp.so entries usually link to a GitHub repo. The cleanest listing points at a small
public repo (see the Glama packet). If you submit before creating that repo, link the
Apify Store profile and update the link once the repo exists. Never paste a real token.
