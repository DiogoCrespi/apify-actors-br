# Make.com Custom App — **Brazil Data & Fiscal**

Submission package for the [Make Developer Hub](https://www.make.com/en/help/apps/about-apps). This app exposes the **clean, official** Brazilian data blocks of the *Brazil Data Hub* API (published on RapidAPI) as native Make modules.

- **Origin API (RapidAPI):** `https://brazil-data-hub2.p.rapidapi.com`
- **Auth model:** each Make user connects with **their own** `X-RapidAPI-Key` (RapidAPI is the biller — no per-customer secrets live in the app).
- **Validator:** `node make-app/validate.mjs` → must print `RESULT: PASS`.

## Scope — only 4 clean blocks (Make QA compliance)

This app intentionally ships **only** official/registry/fiscal data. **No scraping-brand modules** (QuintoAndar, Gupy, Workana, 99Freelas are deliberately excluded — their presence is an automatic QA rejection). The validator greps for those brands and fails if any appears.

| Block | Modules |
|---|---|
| **CNPJ & QSA** | Lookup a Company by CNPJ |
| **PNCP Public Tenders** | Search Public Tenders (PNCP) |
| **NF-e / NFC-e / CT-e** | Parse Fiscal XML · Validate 44-digit Key |
| **Central Bank (BCB)** | Indicators snapshot · Time series · PTAX FX · Monetary correction · Business days |

9 modules total.

## File map → where it goes in Make

| File | Make Developer Hub location |
|---|---|
| `app.json` | App **General** (name, label, description, theme `#009739`, country `br`) |
| `base.json` | App **Base** — shared `baseUrl`, the two RapidAPI headers, readable error handlers, `log.sanitize` |
| `connection.json` | **Connection** (type *API Key*) — the single `X-RapidAPI-Key` field + validation call to `GET /v1/bcb/indicators` |
| `modules/<id>/communication.json` | Module → **Communication** (the `_meta` key holds label/description; drop it when pasting) |
| `modules/<id>/expect.json` | Module → **Mappable parameters** (`expect`) |
| `modules/<id>/mappable_params.json` | Identical mirror of `expect.json` (the validator asserts equality) |
| `modules/<id>/interface.json` | Module → **Interface** (output fields) |
| `modules.json` | Local manifest (id → label → path); not uploaded |

## Auth & security (QA checklist)

- **Connection = API Key.** The user pastes only their `X-RapidAPI-Key` (found at rapidapi.com → Apps → Security). The app adds `X-RapidAPI-Host: brazil-data-hub2.p.rapidapi.com` automatically.
- **Base** sends `X-RapidAPI-Key: {{connection.apiKey}}` on every call; the **connection test** uses `{{parameters.apiKey}}` against `/v1/bcb/indicators` (cheap, always-on) so a bad key fails at connect time.
- **Log sanitization:** `request.headers.X-RapidAPI-Key` (and `parameters.apiKey` in the connection) are redacted from logs — the key never appears in execution history.
- **Readable errors** for `400 / 401 / 403 / 404 / 429 / 500 / 502` with typed Make errors (`DataError`, `ConnectionError`, `RateLimitError`, `RuntimeError`) so users get an actionable message, not a raw stack.

## Test endpoints (for manual QA in Make)

- Connection test: `GET /v1/bcb/indicators` → `200` with `indicators.*`.
- Quick no-input call: **Get Macro Indicators Snapshot** or **Get PTAX FX Rate** (defaults to USD).
- Key validator sample key: `35261233000167000101550010000001231123456780` → `valid: true`, `uf: SP`.
- CNPJ sample: `33000167000101` → `razaoSocial: PETROLEO BRASILEIRO S A PETROBRAS`.

## Build order in the Developer Hub

1. Create app from `app.json` (General).
2. Paste `base.json` into **Base**.
3. Create the **Connection** (API Key) from `connection.json`.
4. For each folder in `modules/`, create a module: paste **Communication**, **Mappable parameters** (`expect.json`), **Interface**. Set the module's label/description from `communication.json._meta`.
5. Run `node make-app/validate.mjs` locally before submitting; fix anything that isn't `PASS`.
6. Submit for Make review.

## Notes

- `nfe-parse` is a **POST** that takes the raw fiscal XML as the request body (`Content-Type: application/xml`); `format` (json/csv) and `includeItems` are query params.
- All query-param modules omit empty optional params automatically (Make drops unmapped values).
- Field names in `interface.json` mirror the live API response exactly (verified against the running gateway), so downstream Make mapping is 1:1 with the JSON.
