# mcp.so listing packet — Brazil Data Scrapers (Apify)

Directory: **https://mcp.so**
Two ways to submit:
1. **Submit form** on the site: **https://mcp.so/submit** (sign in; paste the GitHub URL
   / server details below).
2. **Pull request** to the directory's source repo **`chatmcp/mcpso`**: add one markdown
   line to `README.md` right after the preview image. No build, no scan — the maintainer
   merges and the indexer syncs.

mcp.so "wants a markdown line" — it does not run your server, so a hosted-URL listing is fine.

---

## Markdown line for the chatmcp/mcpso README PR
```markdown
- [Brazil Data Scrapers (Apify)](https://github.com/<your-gh>/brazil-data-apify-mcp) — Five MCP tools for Brazilian data: CNPJ enrichment (Receita Federal + QSA), PNCP public tenders (licitações), Gupy jobs, QuintoAndar rentals, and Workana/99Freelas freelance gigs.
```
(Replace `<your-gh>` with the GitHub repo you publish — see the Glama packet for the
minimal repo. If you have no repo yet, you may point the link at the Apify Actor Store
profile `https://apify.com/Doid17` instead.)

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
