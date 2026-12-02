#!/usr/bin/env python3
"""Read back the live site after an allowlisted publish (tools/build_publish.py).

Waits (up to --timeout seconds) until every PUBLIC path answers 200 and every
INTERNAL path answers 404, then prints PASS. Anything else at the deadline
prints FAIL with the paths that were wrong. No secrets, no writes.

  python3 tools/publish_readback.py
  python3 tools/publish_readback.py --base https://www.sfdc24.com --timeout 900
"""
from __future__ import annotations

import argparse
import sys
import time
import urllib.error
import urllib.request

UA = "sfdc24-publish-readback/1.0 (+https://www.sfdc24.com)"

PUBLIC = ("/", "/about/", "/members/", "/guest/", "/assets/members.js", "/assets/guest-room.js",
          "/data/guest-join.json", "/data/members.json")
INTERNAL = ("/tools/build_publish.py", "/tools/site_csp.py", "/tests/test_build_publish.py", "/docs/STAGING.md",
            "/package.json", "/playwright.config.cjs", "/.github/workflows/pages-publish.yml",
            "/SITE_REFRESH_SOURCES.md", "/services/stt-relay/Dockerfile", "/assets/make_og.py")


def status(url: str) -> int:
    req = urllib.request.Request(url, method="GET", headers={"User-Agent": UA, "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except Exception:  # noqa: BLE001 - a network error is a wrong answer; keep polling
        return 0


def wrong(base: str) -> list[str]:
    bust = "?rb=%d" % int(time.time())
    out = []
    for p in PUBLIC:
        code = status(base + p + bust)
        if code != 200:
            out.append("%s=%d (want 200)" % (p, code))
    for p in INTERNAL:
        code = status(base + p + bust)
        if code != 404:
            out.append("%s=%d (want 404)" % (p, code))
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="https://www.sfdc24.com")
    ap.add_argument("--timeout", type=int, default=900)
    ap.add_argument("--interval", type=int, default=20)
    args = ap.parse_args()
    deadline = time.time() + args.timeout
    while True:
        bad = wrong(args.base.rstrip("/"))
        if not bad:
            print("PASS: %d public paths 200, %d internal paths 404" % (len(PUBLIC), len(INTERNAL)))
            return 0
        if time.time() >= deadline:
            print("FAIL: " + "; ".join(bad))
            return 1
        time.sleep(args.interval)


if __name__ == "__main__":
    sys.exit(main())
