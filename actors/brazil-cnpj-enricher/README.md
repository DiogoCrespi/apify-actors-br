# Brazil CNPJ Enricher (Multi-Source Receita Federal API)

Fast, pure-HTTP Apify Actor to enrich Brazilian company records (**CNPJ — Cadastro Nacional da Pessoa Jurídica**) with official **Receita Federal** data, **QSA (Quadro de Sócios e Administradores)**, **CNAE**, **Simples Nacional / MEI**, **Capital Social**, and normalized address/contact fields.

Zero Playwright, zero headless browser, and zero expensive proxy requirements — built for low-latency enrichment pipelines, B2B lead scoring, KYB/KYC compliance, CRM enrichment, n8n workflows, and AI Agents via MCP.

## Key Features

- **4-Source Automatic Fallback**: Queries public Receita Federal data mirrors in resilient order with automatic failover and rate-limit awareness:
  1. **BrasilAPI** (`brasilapi.com.br`)
  2. **CNPJ.ws** (`publica.cnpj.ws`)
  3. **MinhaReceita** (`minhareceita.org`)
  4. **ReceitaWS** (`receitaws.com.br`)
- **Strict Mod-11 CNPJ Check-Digit Validation**: Validates every CNPJ locally before sending HTTP requests, automatically stripping formatting masks and deduplicating repeated entries.
- **Unified, Clean JSON Schema**: Normalizes differences across all four APIs (dates converted to ISO `YYYY-MM-DD`, CNAE codes formatted as `XXXX-X/XX`, CEP as `XXXXX-XXX`, phone numbers deduplicated, QSA partners unified).
- **Safe Pay-Per-Event Billing**: Charges `cnpj-enriched` **only** when a valid CNPJ is successfully enriched and written to the dataset. Invalid CNPJs and failed lookups are never billed.

## Input Example

```json
{
  "cnpjs": [
    "00.000.000/0001-91",
    "18.236.120/0001-58",
    "33.000.167/0001-01"
  ],
  "concurrency": 2,
  "delayMs": 350,
  "includeFailedRecords": false
}
```

### Input Parameters

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `cnpjs` | `string[]` | *(required)* | Brazilian CNPJs (formatted `00.000.000/0001-91` or raw 14 digits `00000000000191`). |
| `concurrency` | `integer` | `2` | Concurrent HTTP workers (`1` to `5`). |
| `delayMs` | `integer` | `350` | Delay in milliseconds between requests per worker (`0` to `10000`). |
| `includeFailedRecords` | `boolean` | `false` | If `true`, invalid or unresolvable CNPJs are also emitted to the dataset (never charged). |

## Output Example (Dataset Record)

```json
{
  "cnpj": "18236120000158",
  "cnpjFormatted": "18.236.120/0001-58",
  "source": "brasilapi",
  "razaoSocial": "NU PAGAMENTOS S.A. - INSTITUICAO DE PAGAMENTO",
  "nomeFantasia": null,
  "situacaoCadastral": "ATIVA",
  "dataInicioAtividade": "2013-06-04",
  "porte": "DEMAIS",
  "capitalSocial": 10320194000,
  "naturezaJuridica": "Sociedade Anonima Fechada",
  "cnaePrincipal": {
    "codigo": "6619-3/99",
    "descricao": "Outras atividades auxiliares dos serviços financeiros não especificadas anteriormente"
  },
  "cnaesSecundarios": [
    {
      "codigo": "5913-8/00",
      "descricao": "Distribuição cinematográfica, de vídeo e de programas de televisão"
    }
  ],
  "simplesNacional": {
    "optante": null,
    "dataOpcao": null,
    "dataExclusao": null
  },
  "mei": {
    "optante": null,
    "dataOpcao": null,
    "dataExclusao": null
  },
  "email": null,
  "telefones": ["(11) 2222-2222"],
  "endereco": {
    "logradouro": "RUA CAPOTE VALENTE",
    "numero": "120",
    "complemento": "ANDAR 01 AO 8 E 9 ANDAR CONJ 902 E 16 ANDAR",
    "bairro": "PINHEIROS",
    "municipio": "SAO PAULO",
    "uf": "SP",
    "cep": "05409-000"
  },
  "socios": [
    {
      "nome": "ARTHUR FERREIRA VALADAO",
      "qualificacao": "Diretor",
      "dataEntrada": "2021-08-03",
      "cpfCnpj": "***897248**",
      "faixaEtaria": "Entre 31 a 40 anos"
    }
  ],
  "enrichedAt": "2026-12-28T17:40:00.000Z"
}
```

A run summary (counts, source breakdown, duration, and any invalid/failed entries) is also saved to the default Key-Value Store under the key `SUMMARY`.

## Integrations (n8n & MCP)

### n8n HTTP Request / Apify Node

Call the Apify Run-Sync endpoint to enrich CNPJs directly inside an n8n workflow:

```bash
curl -X POST "https://api.apify.com/v2/acts/<YOUR_USERNAME>~brazil-cnpj-enricher/run-sync-get-dataset-items?token=$APIFY_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "cnpjs": ["18.236.120/0001-58", "33.000.167/0001-01"],
    "concurrency": 2,
    "delayMs": 350
  }'
```

### AI Agents / Model Context Protocol (MCP)

Expose this Actor as an MCP tool via Apify's official MCP server (`https://mcp.apify.com`) so Claude, Cursor, or custom agents can perform live Brazilian KYB / consulta CNPJ lookups:

```json
{
  "mcpServers": {
    "apify": {
      "url": "https://mcp.apify.com/?actors=<YOUR_USERNAME>/brazil-cnpj-enricher",
      "headers": {
        "Authorization": "Bearer YOUR_APIFY_TOKEN"
      }
    }
  }
}
```

## Keywords

Consulta CNPJ, API CNPJ grátis, Receita Federal CNPJ, QSA sócios empresa Brasil, CNAE principal e secundário, Simples Nacional, MEI, enriquecimento B2B Brasil, KYB Brasil, razão social, nome fantasia, BrasilAPI, CNPJ.ws, MinhaReceita, ReceitaWS.
