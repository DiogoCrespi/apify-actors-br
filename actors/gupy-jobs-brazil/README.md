# Gupy Jobs Brazil Scraper (`portal.gupy.io`)

Fast, **100% pure-HTTP** Apify Actor for scraping Brazilian job openings from **Gupy** (`portal.gupy.io`), the leading recruiting platform in Brazil.

Uses Gupy's official portal search BFF (`/api/job-search/jobs`) with automatic `__NEXT_DATA__` SSR fallback — no Playwright, no headless browser, and real pagination well beyond the initial 12 cards (up to 500 jobs per search term).

## Features

- **Full pagination (>12 jobs)**: Fetches up to 50 jobs per HTTP request across paginated offsets (`0, 50, 100, ...`) with global deduplication by job `id`.
- **Smart Brazilian state filter**: Accepts either 2-letter UF codes (`SP`, `RJ`, `MG`, `PR`, `RS`, etc.) or full state names (`São Paulo`, `Minas Gerais`), automatically translating UF codes to the format Gupy expects.
- **Modality & contract filters**: Filter by `workplaceTypes` (`remote`, `hybrid`, `on-site`) and `jobTypes` (`vacancy_type_effective`, `vacancy_type_internship`, `vacancy_type_trainee`, `vacancy_legal_entity`, etc.).
- **Clean structured output**: Normalized company name, description, city/state, remote flag, badges (`friendlyBadge`, `isPWD`), career page URL, and direct job URL.
- **Pay-Per-Event**: Charged strictly per unique job saved to the dataset.

## Input parameters

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `searchTerms` | `string[]` | `["desenvolvedor"]` | Job titles, roles, or keywords to search. |
| `maxJobsPerTerm` | `integer` | `30` | Max unique jobs per search term (1–500). |
| `workplaceTypes` | `string[]` | — | Optional filter: `remote`, `hybrid`, `on-site`. |
| `jobTypes` | `string[]` | — | Optional Gupy vacancy types (e.g., `vacancy_type_effective`). |
| `state` | `string` | — | Optional Brazilian state UF (`SP`, `RJ`) or full name (`São Paulo`). |

### Example Input

```json
{
  "searchTerms": ["desenvolvedor", "engenheiro de software"],
  "maxJobsPerTerm": 50,
  "workplaceTypes": ["remote", "hybrid"],
  "state": "SP"
}
```

## Output sample

```json
{
  "id": 12846763,
  "name": "ANALISTA DESENVOLVEDOR SR",
  "companyName": "Globalweb",
  "description": "Nosso time é formado por excelentes profissionais da área da tecnologia...",
  "city": "Goiânia",
  "state": "Goiás",
  "workplaceType": "on-site",
  "type": "vacancy_type_effective",
  "publishedDate": "2026-12-28T13:38:45.900Z",
  "applicationDeadline": "2027-01-05T00:00:00.000Z",
  "isRemote": false,
  "badges": {
    "friendlyBadge": true,
    "isPWD": true
  },
  "jobUrl": "https://sejaglobalweb.gupy.io/job/eyJqb2JJZCI6MTI4NDY3NjMsInNvdXJjZSI6Imd1cHlfcG9ydGFsIn0=?jobBoardSource=gupy_portal",
  "careerPageUrl": "https://sejaglobalweb.gupy.io",
  "searchTerm": "desenvolvedor",
  "scrapedAt": "2026-12-28T17:40:00.000Z"
}
```

## Integrations: n8n, Make, Zapier & MCP (AI Agents)

### n8n / Make / Recruiting & Job Alerts
Run this Actor on a daily schedule via Apify Schedules or n8n HTTP/Apify nodes to feed HR market intelligence dashboards, recruiting pipelines, or automated Telegram/Slack/Email job alerts filtered by `workplaceTypes: ["remote"]` and `state: "SP"`.

### Model Context Protocol (MCP) for AI Agents
Attach this Actor to Claude Desktop, Cursor, or custom AI agents via the **Apify MCP Server** (`https://mcp.apify.com`) to let your agent search Brazilian tech openings, compare skill requirements across companies, or match candidate resumes against live Gupy listings.

## Pricing

Uses Apify **Pay-Per-Event** (`job-scraped`). Charges apply only when real unique job listings are extracted and saved.
