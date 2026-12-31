# Privacy Policy — Brazil Data & Fiscal (Make app)

_Last updated: 2026-12-31_

**Brazil Data & Fiscal** is a Make (Integromat) Custom App that forwards your requests to the *Brazil Data Hub* API hosted on RapidAPI (`brazil-data-hub2.p.rapidapi.com`). It is a thin connector — it stores no personal data of its own.

## What the app handles
- **Your RapidAPI key** (`X-RapidAPI-Key`): supplied by you when you create the connection in Make. It is sent only as an HTTP header to the API host so your calls are authenticated and billed by RapidAPI. The key is **redacted from Make execution logs** (`log.sanitize`) and is never stored or transmitted anywhere else.
- **Request inputs** (e.g. a CNPJ, a 44-digit fiscal key, an NF-e/CT-e XML document, PNCP search filters, BCB parameters): passed through to the API to produce the response. They are processed in transit only.
- **Responses**: returned to your Make scenario. The app keeps no copy.

## What the app does NOT do
- It does not collect, sell, or share your data with third parties beyond the API call you initiate.
- It does not run background jobs, analytics, or tracking.
- It does not access any Brazilian citizen's personal data beyond what the official public sources (Receita Federal CNPJ registry, PNCP, Banco Central) already publish, or what you submit in a fiscal XML you already hold.

## Data controllers
- **RapidAPI** processes your key and request for authentication, metering and billing. See RapidAPI's own privacy policy.
- **Make** processes the scenario execution. See Make's privacy policy.

## Contact
Questions or removal requests: open an issue at the project repository — <https://github.com/DiogoCrespi/apify-actors-br/issues>.
