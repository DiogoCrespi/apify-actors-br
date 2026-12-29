# Workana & 99Freelas Freelance Jobs Scraper (LATAM & Brazil)

Fast, lightweight, **100% pure-HTTP** Apify Actor for extracting live freelance projects from **Workana** and **99Freelas** — the two largest freelance marketplaces in Brazil and Latin America.

No headless browser, no Playwright, no expensive residential proxies required. Runs in seconds with minimal compute units.

## Why use this scraper?

- **Unified LATAM & Brazil feed**: Combine projects from Workana and 99Freelas in a single normalized dataset, deduplicated by `source:id`.
- **Lead scoring built-in**: Automatically computes `competitionLevel` (`low`, `medium`, `high`) from proposal counts and filters by `maxProposals` to surface low-competition opportunities first.
- **Smart keyword matching**: Accent-insensitive and case-insensitive keyword filtering across title, description, and skills, returning `matchedKeywords` per project.
- **Clean text & UTF-8**: Strips HTML tags and decodes Portuguese/Spanish HTML entities cleanly.
- **Pay-Per-Event ready**: You only pay for real projects saved to the dataset.

## Input parameters

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `sources` | `string[]` | `["workana", "99freelas"]` | Platforms to scrape (`workana`, `99freelas`). |
| `maxPagesPerSource` | `integer` | `2` | Pages to fetch per source (1–10). |
| `keywords` | `string[]` | `[]` | Optional accent/case-insensitive filter keywords. |
| `maxProposals` | `integer` | — | Optional maximum proposal count (e.g., `15` for low competition). |
| `workanaCategory` | `string` | `"it-programming"` | Workana category slug. |
| `workanaLanguage` | `string` | `"pt"` | Workana language (`pt`, `es`, `en`). |
| `freelasCategory` | `string` | `"web-mobile-e-software"` | 99Freelas category slug. |

### Example Input

```json
{
  "sources": ["workana", "99freelas"],
  "maxPagesPerSource": 2,
  "keywords": ["react", "node", "automacao", "api"],
  "maxProposals": 30,
  "workanaCategory": "it-programming",
  "workanaLanguage": "pt",
  "freelasCategory": "web-mobile-e-software"
}
```

## Output sample

```json
{
  "dedupKey": "workana:desenvolvimento-de-plataforma-saas-com-agente-de-ia-para-whatsapp",
  "source": "workana",
  "id": "desenvolvimento-de-plataforma-saas-com-agente-de-ia-para-whatsapp",
  "title": "Desenvolvimento de plataforma SaaS com agente de IA para WhatsApp",
  "description": "Buscamos profissional experiente em Node.js e WhatsApp API...",
  "budget": "USD 500 - 1.000",
  "proposalsCount": 14,
  "interestedCount": null,
  "competitionLevel": "medium",
  "matchedKeywords": ["node", "api"],
  "skills": ["Node.js", "API", "WhatsApp"],
  "category": "TI e Programação",
  "experienceLevel": null,
  "country": "Brasil",
  "publishedText": "Ontem",
  "publishedAt": null,
  "authorName": "D. M.",
  "isHourly": false,
  "isUrgent": false,
  "isExclusive": null,
  "url": "https://www.workana.com/job/desenvolvimento-de-plataforma-saas-com-agente-de-ia-para-whatsapp",
  "scrapedAt": "2026-12-28T17:40:00.000Z"
}
```

## Integrations: n8n, Make, Zapier & MCP (AI Agents)

### n8n / Make / Webhook automation
Schedule this Actor every 30–60 minutes with `maxPagesPerSource: 1` and `maxProposals: 10`, then pipe the dataset output to Slack, Telegram, WhatsApp, Notion, or Airtable to alert your agency or freelance team about fresh low-competition projects.

### Model Context Protocol (MCP) for AI Agents
Connect this Actor directly to Claude Desktop, Cursor, or any MCP-compatible AI agent using the **Apify MCP Server** (`https://mcp.apify.com`) to let your assistant monitor LATAM freelance demand, draft tailored proposals, or analyze trending skills in real time.

## Pricing

Uses Apify **Pay-Per-Event** (`job-scraped`). Charges apply only when unique freelance projects are extracted and pushed to the dataset.
