#!/usr/bin/env python3
"""Daily Apify Cloud watchdog for Doid17 Actors (zero external dependencies).

Checks:
- Account identity & current monthly usage
- Each Actor's public/listed status, latest build, 30d users, runs, fail rate, and PPE config
- Optional `--smoke` flag to execute a minimal cloud run on each Actor and verify SUCCEEDED + chargedEventCounts

Usage:
    python3 monitor/check_apify_cloud.py
    python3 monitor/check_apify_cloud.py --json
    python3 monitor/check_apify_cloud.py --smoke
"""
import concurrent.futures
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ENV_PATH = os.path.join(ROOT, ".env")
JSON_MODE = "--json" in sys.argv
SMOKE_MODE = "--smoke" in sys.argv

ACTORS = [
    ("brazil-cnpj-enricher", "cnpj", {"cnpjs": ["00.000.000/0001-91"]}),
    ("pncp-licitacoes-brazil", "pncp", {"daysBack": 7, "modalidades": [6], "maxItems": 3}),
    ("workana-99freelas-jobs", "workana", {"sources": ["workana", "99freelas"], "maxPagesPerSource": 1}),
    ("gupy-jobs-brazil", "gupy", {"searchTerms": ["desenvolvedor"], "maxJobsPerTerm": 3}),
    ("quintoandar-brazil", "quintoandar", {"listingType": "rent", "locations": ["sao-paulo-sp-brasil"], "maxListingsPerLocation": 3}),
]


def load_token() -> str:
    tok = os.environ.get("APIFY_TOKEN", "").strip()
    if tok:
        return tok
    if os.path.exists(ENV_PATH):
        for line in open(ENV_PATH, encoding="utf-8"):
            if line.startswith("APIFY_TOKEN="):
                return line.split("=", 1)[1].strip()
    raise RuntimeError(f"APIFY_TOKEN not found in env or {ENV_PATH}")


def api_req(token: str, path: str, method: str = "GET", payload=None, timeout: int = 30):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Authorization": f"Bearer {token}"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"https://api.apify.com/v2{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def get_store_rank(username: str, name: str, query: str):
    try:
        url = "https://api.apify.com/v2/store?" + urllib.parse.urlencode({"search": query, "limit": 50})
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        items = json.loads(urllib.request.urlopen(req, timeout=15).read().decode("utf-8")).get("data", {}).get("items", [])
        for i, it in enumerate(items):
            if (it.get("username") or "").lower() == username.lower() and it.get("name") == name:
                return i + 1
        return None
    except Exception:
        return None


def inspect_actor(token: str, username: str, name: str, query: str, smoke_input: dict) -> dict:
    d = api_req(token, f"/acts/{username}~{name}").get("data", {})
    st = d.get("stats") or {}
    r30 = st.get("publicActorRunStats30Days") or {}
    succ = r30.get("SUCCEEDED", 0)
    fail = r30.get("FAILED", 0) + r30.get("TIMED-OUT", 0)
    tot30 = succ + fail + r30.get("ABORTED", 0)
    pi = (d.get("pricingInfos") or [{}])[-1]
    latest_build = ((d.get("taggedBuilds") or {}).get("latest") or {}).get("buildNumber")
    rank = get_store_rank(username, name, query)

    # Fetch last run (full object so chargedEventCounts is populated)
    runs = api_req(token, f"/acts/{username}~{name}/runs?limit=1&desc=1").get("data", {}).get("items", [])
    last_run = runs[0] if runs else {}
    if last_run.get("id"):
        last_run = api_req(token, f"/actor-runs/{last_run['id']}").get("data", last_run)

    out = {
        "actor": name,
        "id": d.get("id"),
        "public": bool(d.get("isPublic")),
        "listed": bool(d.get("isListed")),
        "notice": d.get("notice") or "NONE",
        "rankQuery": query,
        "storeRank": rank,
        "build": latest_build,
        "pricing": pi.get("pricingModel", "FREE"),
        "users30d": st.get("totalUsers30Days", 0),
        "usersTotal": st.get("totalUsers", 0),
        "runsTotal": st.get("totalRuns", 0),
        "runs30d": tot30,
        "fail30d": fail,
        "lastRunStatus": last_run.get("status"),
        "lastRunAt": last_run.get("startedAt"),
        "lastCharged": last_run.get("chargedEventCounts"),
    }

    if SMOKE_MODE:
        run_d = api_req(
            token,
            f"/acts/{username}~{name}/runs?waitForFinish=90&memory=256",
            method="POST",
            payload=smoke_input,
            timeout=110,
        ).get("data", {})
        time.sleep(2)
        run_id = run_d.get("id")
        final_d = api_req(token, f"/actor-runs/{run_id}").get("data", {}) if run_id else run_d
        ds_id = final_d.get("defaultDatasetId")
        items = api_req(token, f"/datasets/{ds_id}/items?limit=25") if ds_id else []
        out["smoke"] = {
            "runId": run_id,
            "status": final_d.get("status"),
            "items": len(items) if isinstance(items, list) else 0,
            "charged": final_d.get("chargedEventCounts"),
            "infraUsd": round(final_d.get("usageTotalUsd", 0), 5),
        }

    return out


def main() -> int:
    token = load_token()
    me = api_req(token, "/users/me").get("data", {})
    username = me.get("username", "Doid17")
    plan = (me.get("plan") or {}).get("id", "unknown")

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as ex:
        futs = [ex.submit(inspect_actor, token, username, n, q, inp) for n, q, inp in ACTORS]
        for f in futs:
            results.append(f.result())

    if JSON_MODE:
        print(json.dumps({"username": username, "plan": plan, "actors": results}, indent=2, ensure_ascii=False))
    else:
        print(f"\nApify Cloud Watchdog — account={username} plan={plan}\n")
        hdr = f"{'ACTOR':24s} {'LIST':4s} {'RANK':6s} {'U30':4s} {'RUNS':5s} {'FAIL30':6s} {'LAST_RUN':10s} {'NOTICE':7s} {'LAST_CHARGED'}"
        print(hdr)
        print("-" * len(hdr))
        for r in results:
            rank_s = f"#{r['storeRank']}" if r["storeRank"] else ">50"
            print(
                f"{r['actor']:24s} {('YES' if r['listed'] else 'NO'):4s} {rank_s:6s} "
                f"{r['users30d']:4d} {r['runsTotal']:5d} {r['fail30d']:6d} {str(r['lastRunStatus'] or '-'):10s} {str(r['notice'])[:7]:7s} {r['lastCharged']}"
            )
            if "smoke" in r:
                sm = r["smoke"]
                print(f"   -> SMOKE: status={sm['status']} items={sm['items']} charged={sm['charged']} infra=${sm['infraUsd']}")
        print()

    bad = [r for r in results if not r["public"] or not r["listed"] or r["notice"] != "NONE" or r["lastRunStatus"] not in ("SUCCEEDED", None)]
    if SMOKE_MODE:
        bad += [r for r in results if (r.get("smoke") or {}).get("status") != "SUCCEEDED" or (r.get("smoke") or {}).get("items", 0) == 0]
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
