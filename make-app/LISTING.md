# Make Developer Hub — Listing fields (paste-ready)

Copy each field below into the matching box in the Make Developer Hub when publishing **Brazil Data & Fiscal**. Icon: `make-app/icon-512.png` (512×512 PNG).

---

## App Name
```
Brazil Data & Fiscal
```

## Short description
`(≤ ~130 chars)`
```
Official Brazilian data in one app: CNPJ + partners (QSA), PNCP tenders, NF-e/CT-e fiscal XML, Central Bank (BCB) macro & FX.
```

## Long description
```
Brazil Data & Fiscal brings official, hard-to-reach Brazilian data into your Make scenarios through one connection — no scraping, no infrastructure to run.

Four clean data blocks (9 modules):

• Company registry (CNPJ & QSA) — look up any Brazilian company by its CNPJ and get razão social, nome fantasia, registration status, company size, share capital and the full list of partners/administrators (Quadro de Sócios).

• Public tenders (PNCP) — search live government procurement notices (licitações) from pncp.gov.br by date range, modalidade and state (UF).

• Fiscal documents (NF-e / NFC-e / CT-e) — parse a fiscal XML into structured fields (or CSV), and validate a 44-digit access key (check digit, issuing state, model, issuer CNPJ).

• Central Bank (BCB) — a snapshot of macro indicators (Selic, IPCA, IGP-M, INPC, CDI), any indicator's time series, official PTAX exchange rates, monetary correction of a BRL amount over a period, and a Brazilian banking/ANBIMA business-day calculator.

How it works: you connect with your own RapidAPI key for the "Brazil Data Hub" API — one key covers all 13 endpoints. Every response is clean, normalized JSON with stable field names, ready to map into sheets, CRMs, accounting tools, databases, Slack and more.

Great for lead enrichment, tender monitoring, fiscal/accounting automation, and finance dashboards.
```

## Categories
- **Primary:** Business Intelligence
- **Secondary:** Finance & Accounting
- **Tertiary (if a third is allowed):** Data & Analytics

## Website / Documentation URL
```
https://github.com/DiogoCrespi/apify-actors-br/tree/main/make-app
```

## Support URL
```
https://github.com/DiogoCrespi/apify-actors-br/issues
```

## Privacy policy URL
```
https://github.com/DiogoCrespi/apify-actors-br/blob/main/make-app/PRIVACY.md
```

## Connection setup help text (shown when adding the connection)
```
Paste your personal RapidAPI key for the "Brazil Data Hub" API. Find it at rapidapi.com → (your app) → Security → X-RapidAPI-Key. The key is sent only as the X-RapidAPI-Key header and is redacted from execution logs. One key covers every module.
```

---

## Example scenarios (3)

### 1. B2B lead enrichment from a spreadsheet
**Google Sheets** (Watch new rows: a CNPJ column) → **Brazil Data & Fiscal: Lookup a Company by CNPJ** → **Google Sheets** (Update row: razão social, situação cadastral, porte, capital social) → **Filter** (capital social ≥ threshold) → **Slack** (post high-value leads to a channel).

### 2. Daily public-tender radar
**Schedule** (every weekday 07:00) → **Brazil Data & Fiscal: Search Public Tenders (PNCP)** (UF = SP, last 24h) → **Iterator** over `tenders` → **Filter** (objetoCompra contains your keywords, valorTotalEstimado ≥ min) → **Email / Notion** (send each matching tender with its PNCP URL).

### 3. Fiscal XML intake & FX conversion
**Email** (Watch attachments: NF-e/CT-e XML) → **Brazil Data & Fiscal: Validate a 44-digit Fiscal Key** (guard clause) → **Brazil Data & Fiscal: Parse NF-e / NFC-e / CT-e XML** → **Brazil Data & Fiscal: Get PTAX FX Rate** (convert any USD totals to BRL) → **Accounting tool / Google Sheets** (append issuer, totals, line items).

---

## Submission checklist
- [ ] `make-app/icon-512.png` uploaded (512×512, institutional, no third-party logos).
- [ ] App name, short + long description pasted.
- [ ] Categories set (Business Intelligence / Finance).
- [ ] Website, Support, Privacy URLs set (all resolve on GitHub `main`).
- [ ] Base, Connection and all 9 modules created from the JSON files (see `README.md`).
- [ ] `node make-app/validate.mjs` → **PASS** before hitting Submit.
- [ ] Only the 4 clean blocks present — no QuintoAndar/Gupy/Workana/99Freelas modules.
