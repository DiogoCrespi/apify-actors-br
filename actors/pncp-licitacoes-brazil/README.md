# PNCP Licitações Brazil — Official Public Tenders Scraper

Pure-HTTP Apify Actor to extract Brazilian government public tenders (**licitações, editais, pregões eletrônicos, dispensas de licitação**) directly from the official **PNCP (Portal Nacional de Contratações Públicas — `pncp.gov.br`)** open government API.

Zero Playwright, zero headless browser, zero anti-bot blocks, and zero proxy overhead — built for B2G sales intelligence, government tender monitoring, automated alerts in **n8n**, and **AI Agents via MCP**.

## Key Features

- **100% Official Open Government API**: Queries `pncp.gov.br/api/consulta/v1/contratacoes/publicacao` directly with automatic pagination (`tamanhoPagina` up to 50), HTTP `204 No Content` handling, and exponential retry/backoff.
- **Flexible Date Window**: Pass `daysBack` (default `7`, computed in Brasília timezone `America/Sao_Paulo`) or explicit `dataInicial` / `dataFinal` (`YYYYMMDD`).
- **Multi-Modality & Native UF Filter**: Query multiple procurement modalities in one run (default `[6, 8]` — Pregão Eletrônico + Dispensa de Licitação) and filter by Brazilian state (`uf`, e.g. `SP`, `PR`, `RJ`, `MG`) natively on the API.
- **Accent-Insensitive Keyword & Value Filtering**: Match keywords across `objetoCompra` and `informacaoComplementar` ignoring accents and case (e.g. `"informatica"` matches `"Informática"`), plus `minEstimatedValue` / `maxEstimatedValue` in BRL.
- **Direct Edital Links & Clean Output**: Builds direct `pncpUrl` links (`https://pncp.gov.br/app/editais/{orgaoCnpj}/{anoCompra}/{sequencialCompra}`) and deduplicates records by `numeroControlePNCP`.
- **Safe Pay-Per-Event Billing**: Charges `tender-scraped` **only** when real tender records are extracted and written to the dataset.

## Official PNCP Modality Codes (`modalidades`)

| Code | Modalidade (PT-BR) | English Equivalent |
| --- | --- | --- |
| `1` | Leilão - Eletrônico | Electronic Auction |
| `4` | Concorrência - Eletrônica | Electronic Competitive Bidding |
| `5` | Concorrência - Presencial | In-Person Competitive Bidding |
| `6` | **Pregão - Eletrônico** *(default)* | Electronic Reverse Auction |
| `7` | Pregão - Presencial | In-Person Reverse Auction |
| `8` | **Dispensa de Licitação** *(default)* | Direct Contracting / Waiver |
| `9` | Inexigibilidade | Sole-Source / Non-Competitive |
| `12` | Credenciamento | Accreditation |
| `13` | Leilão - Presencial | In-Person Auction |

## Input Example

```json
{
  "daysBack": 7,
  "modalidades": [6, 8],
  "uf": "SP",
  "keywords": ["software", "nuvem", "informatica"],
  "minEstimatedValue": 50000,
  "maxItems": 50
}
```

## Output Example (Dataset Record)

```json
{
  "numeroControlePNCP": "05550055000199-1-000028/2026",
  "anoCompra": 2026,
  "sequencialCompra": 28,
  "numeroCompra": "0019",
  "processo": "26.2.000002411-6",
  "modalidadeId": 6,
  "modalidadeNome": "Pregão - Eletrônico",
  "situacaoCompraNome": "Divulgada no PNCP",
  "objetoCompra": "Registro de preços para futura e eventual aquisição de materiais de escritório, materiais de limpeza e consumo para cozinha, bem como outros insumos correlatos",
  "valorTotalEstimado": 39687.16,
  "valorTotalHomologado": null,
  "dataPublicacaoPncp": "2026-12-21T00:26:51",
  "dataAberturaProposta": "2026-12-21T16:10:00",
  "dataEncerramentoProposta": "2027-01-12T10:00:00",
  "orgaoCnpj": "05550055000199",
  "orgaoRazaoSocial": "INSTITUTO DE PREVIDENCIA E ASSISTENCIA DOS SERVIDORES MUNICIPAIS DE CANOAS - CANOASPREV",
  "unidadeNome": "Instituto de Previdência e Assistência dos Servidores Municipais de Canoas",
  "municipioNome": "Canoas",
  "ufSigla": "RS",
  "linkSistemaOrigem": "https://pregaobanrisul.com.br/editais/0019_2026/360007",
  "pncpUrl": "https://pncp.gov.br/app/editais/05550055000199/2026/28",
  "matchedKeywords": []
}
```

## Integrations (n8n & MCP)

### n8n Automated Daily Tender Radar

Schedule an n8n Cron node + HTTP Request (or Apify node) to pull new daily public tenders and route alerts to Slack, WhatsApp, or your CRM:

```bash
curl -X POST "https://api.apify.com/v2/acts/<YOUR_USERNAME>~pncp-licitacoes-brazil/run-sync-get-dataset-items?token=$APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "daysBack": 1,
    "modalidades": [6, 8],
    "uf": "SP",
    "keywords": ["servidor", "cloud", "software"],
    "maxItems": 100
  }'
```

### AI Agents / Model Context Protocol (MCP)

Connect this Actor to Claude, Cursor, or custom B2G agents via Apify's official MCP endpoint:

```json
{
  "mcpServers": {
    "apify": {
      "url": "https://mcp.apify.com/?actors=<YOUR_USERNAME>/pncp-licitacoes-brazil",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

## Keywords

PNCP API, licitações Brasil, monitor de licitações, pregão eletrônico, dispensa de licitação, editais governo federal, ComprasNet, Compras.gov.br, Lei 14.133/2021, B2G Brasil, contratos públicos, public procurement Brazil, government tenders scraper.
