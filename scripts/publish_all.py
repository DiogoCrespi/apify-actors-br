#!/usr/bin/env python3
"""Activate PAY_PER_EVENT monetization and publish all 5 Actors to Apify Store."""
import datetime
import json
import os
import sys
import urllib.error
import urllib.request

ENV_PATH = "/home/diogo/Documentos/apify-actors-br/.env"
TOKEN = [
    line.split("=", 1)[1].strip()
    for line in open(ENV_PATH).read().splitlines()
    if line.startswith("APIFY_TOKEN=")
][0]

ACTORS = [
    (
        "brazil-cnpj-enricher",
        "cnpj-enriched",
        "CNPJ Enriched",
        "Charged once per Brazilian CNPJ successfully validated and enriched from Receita Federal data.",
        0.002,
    ),
    (
        "pncp-licitacoes-brazil",
        "tender-scraped",
        "Tender Scraped",
        "Charged once per official Brazilian public tender extracted from PNCP API.",
        0.001,
    ),
    (
        "workana-99freelas-jobs",
        "job-scraped",
        "Freelance Project Scraped",
        "Charged once per unique freelance project extracted from Workana or 99Freelas.",
        0.002,
    ),
    (
        "gupy-jobs-brazil",
        "job-scraped",
        "Gupy Job Scraped",
        "Charged once per unique Brazilian job listing extracted from Gupy.",
        0.0015,
    ),
    (
        "quintoandar-brazil",
        "listing-scraped",
        "Real Estate Listing Scraped",
        "Charged once per unique QuintoAndar rental or sale listing extracted.",
        0.002,
    ),
]

now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
failures = 0

for name, ev_key, ev_title, ev_desc, ev_price in ACTORS:
    payload = {
        "isPublic": True,
        "pricingInfos": [
            {
                "pricingModel": "PAY_PER_EVENT",
                "startedAt": now_iso,
                "pricingPerEvent": {
                    "actorChargeEvents": {
                        ev_key: {
                            "eventTitle": ev_title,
                            "eventDescription": ev_desc,
                            "eventPriceUsd": ev_price,
                        }
                    }
                },
            }
        ],
    }
    req = urllib.request.Request(
        f"https://api.apify.com/v2/acts/Doid17~{name}",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
        method="PUT",
    )
    try:
        resp = json.loads(urllib.request.urlopen(req, timeout=20).read().decode()).get("data", {})
        pi = (resp.get("pricingInfos") or [{}])[-1]
        print(
            f"PUBLISHED {name:24s} | public={resp.get('isPublic')} | model={pi.get('pricingModel')} | url=https://apify.com/doid17/{name}"
        )
    except urllib.error.HTTPError as e:
        failures += 1
        print(f"ERROR {name}: HTTP {e.code} {e.read().decode(errors='replace')[:300]}")

sys.exit(1 if failures else 0)
