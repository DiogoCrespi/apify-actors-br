# QuintoAndar Brazil Real Estate Scraper

Extract rental (`alugar`) and purchase (`comprar`) real estate listings from **QuintoAndar Brazil** (`quintoandar.com.br`) using **100% pure HTTP requests** — no headless browser, no Playwright overhead, full multi-page pagination up to 1,000 listings per location.

Designed for real estate analytics, rental yield modeling, pricing intelligence, lead pipelines, **n8n** workflows, and **AI agents via Apify MCP**.

## Key Features

- **100% Pure HTTP (Zero Browser):** Resolves location slugs and paginates directly through QuintoAndar's JSON search API (`house-listing-search`), with automatic SSR `__NEXT_DATA__` fallback.
- **Full Pagination Beyond the Initial 24 Listings:** Fetch up to `1,000` unique deduplicated properties per city or neighbourhood slug.
- **Rent & Sale Support:** Switch cleanly between `"rent"` (`alugar`) and `"sale"` (`comprar`).
- **Native Server-Side Filters:** Filter by `minPrice`, `maxPrice`, `minBedrooms`, and `furnishedOnly` (`mobiliado`).
- **Clean Structured Output:** Normalized numeric prices (`rentPrice`, `salePrice`, `condoIptu`, `totalCost`), area, bedrooms, bathrooms, parking spots, full CDN photo URLs, amenities, and direct listing URLs.
- **Pay-Per-Event Friendly:** Charges only for real listings extracted and pushed to the dataset.

## Input Configuration

| Field | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `listingType` | `"rent"` \| `"sale"` | `"rent"` | Scrape rental properties or properties for sale. |
| `locations` | `string[]` | `["sao-paulo-sp-brasil"]` | List of QuintoAndar city or neighbourhood slugs (e.g., `sao-paulo-sp-brasil`, `rio-de-janeiro-rj-brasil`, `curitiba-pr-brasil`, `pinheiros-sao-paulo-sp-brasil`). |
| `maxListingsPerLocation` | `integer` | `50` | Maximum unique listings to extract per location (`1`–`1000`). |
| `minPrice` | `integer` | — | Optional minimum price in BRL (total monthly cost for rent, sale price for sale). |
| `maxPrice` | `integer` | — | Optional maximum price in BRL (total monthly cost for rent, sale price for sale). |
| `minBedrooms` | `integer` | — | Optional minimum number of bedrooms (`1`–`10`). |
| `furnishedOnly` | `boolean` | `false` | Return only furnished properties (`mobiliado`). |

### Example Input

```json
{
  "listingType": "rent",
  "locations": [
    "sao-paulo-sp-brasil",
    "pinheiros-sao-paulo-sp-brasil"
  ],
  "maxListingsPerLocation": 100,
  "minPrice": 2000,
  "maxPrice": 6000,
  "minBedrooms": 2,
  "furnishedOnly": false
}
```

## Output Schema

Each item pushed to the Apify Dataset has the following structure:

```json
{
  "id": "895943042",
  "listingType": "rent",
  "propertyType": "Apartamento",
  "rentPrice": 1600,
  "salePrice": null,
  "condoIptu": 740,
  "totalCost": 2402,
  "area": 48,
  "bedrooms": 1,
  "bathrooms": 1,
  "parkingSpots": 0,
  "isFurnished": false,
  "neighbourhood": "Sé",
  "city": "São Paulo",
  "address": "Avenida Rangel Pestana",
  "regionName": "Liberdade",
  "photos": [
    "https://www.quintoandar.com.br/img/med/original895943042-683.108801204172101.jpg"
  ],
  "amenities": [
    "VISTA_LIVRE",
    "BOX",
    "SOL_DA_MANHA",
    "PERTO_DE_METRO_OU_TREM"
  ],
  "url": "https://www.quintoandar.com.br/imovel/895943042/alugar",
  "locationSlug": "sao-paulo-sp-brasil"
}
```

## Integrations: MCP, AI Agents & n8n

### Apify MCP Server (Claude, Cursor, OpenAI Agents)
Expose this Actor as a tool via the Apify MCP Server so AI assistants can query live Brazilian real estate inventory on demand (e.g., *"Find 50 furnished 2-bedroom apartments under R$ 5,000 in Pinheiros, São Paulo"*).

### n8n / Make / REST API
Call the Actor synchronously via Apify's run-sync endpoint to feed Google Sheets, PostgreSQL, Airtable, or Slack price-drop alerts:

```bash
curl -X POST "https://api.apify.com/v2/acts/YOUR_USERNAME~quintoandar-brazil/run-sync-get-dataset-items?token=YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"listingType":"rent","locations":["sao-paulo-sp-brasil"],"maxListingsPerLocation":50}'
```

## Pricing (Pay-Per-Event)

This Actor uses **Pay-Per-Event** pricing (`listing-scraped`). You are charged strictly per unique listing extracted and stored — never for empty runs or failed requests.
