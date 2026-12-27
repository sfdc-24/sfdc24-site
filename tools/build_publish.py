"""Build the published tree of www.sfdc24.com from an allowlist.

GitHub Pages used to serve the whole repository root, so scripts, tests and
internal docs were reachable on the live domain. The Pages workflow
(.github/workflows/pages-publish.yml) now uploads only what this script copies:

  * the top-level files in ROOT_FILES,
  * the folders in PAGE_DIRS, and inside them only files whose extension is in
    WEB_TYPES (no .py, .md, .cjs, .csv, dotfiles or other repo internals).

Fail closed: every top-level entry tracked by git must be listed here, either
published (ROOT_FILES, PAGE_DIRS) or kept off the site (NEVER). A new folder or
file that is in neither list stops the build until someone decides.

Usage:
  python tools/build_publish.py --out _site     build the tree
  python tools/build_publish.py --check         classify only (CI), build nothing
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

ROOT_FILES = {"index.html", "404.html", "robots.txt", "sitemap.xml", "site.webmanifest", "CNAME"}

PAGE_DIRS = {
    "about", "agents", "assets", "book", "conference", "conferences", "dashboard", "data", "delivery", "demo",
    "experience", "governor", "guest", "history", "intake", "listen", "looks", "members", "method",
    "operating-model", "ops", "org", "p", "panels", "present", "preview", "privacy", "process", "projects",
    "releases",
    "review", "speed", "stats", "stream", "studio", "terms", "voice", "xp", "xray",
}

# Tracked, and never published.
NEVER = {
    ".github", ".gitattributes", ".gitignore", ".nojekyll", "docs", "tests", "tools", "services",
    "package.json", "package-lock.json", "playwright.config.cjs",
    "CONFERENCES_BACKEND_NEEDS.md", "SITE_REFRESH_SOURCES.md",
}

WEB_TYPES = {
    ".html", ".css", ".js", ".json", ".jsonl", ".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico",
    ".woff", ".woff2", ".mp3", ".mp4", ".webm", ".wav", ".txt", ".xml", ".webmanifest", ".vtt",
}


def tracked() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    return [p for p in out.decode("utf-8").split("\0") if p]


def classify(paths: list[str]) -> tuple[list[str], list[str]]:
    """(files to publish, problems). A problem is a top-level entry nobody has classified."""
    publish, problems, unknown = [], [], set()
    for rel in paths:
        top = rel.split("/", 1)[0]
        if top in NEVER:
            continue
        if "/" not in rel:
            if rel in ROOT_FILES:
                publish.append(rel)
            else:
                unknown.add(top)
            continue
        if top not in PAGE_DIRS:
            unknown.add(top)
            continue
        name = rel.rsplit("/", 1)[-1]
        ext = os.path.splitext(name)[1].lower()
        if name.startswith(".") or ext not in WEB_TYPES:
            continue
        publish.append(rel)
    for top in sorted(unknown):
        problems.append("%s is tracked but not classified: add it to PAGE_DIRS/ROOT_FILES or NEVER in "
                        "tools/build_publish.py" % top)
    return publish, problems


def links(paths: list[str]) -> list[str]:
    """Paths that are a symbolic link in git (mode 120000) or on disk, or sit under a linked folder. A link could
    point outside the allowlist, so none is ever published."""
    out = subprocess.run(["git", "ls-files", "-s", "-z"], cwd=ROOT, capture_output=True, check=True).stdout
    linked = {e.split("\t", 1)[1] for e in out.decode("utf-8").split("\0") if e.startswith("120000 ")}
    found = []
    for rel in paths:
        parts = rel.split("/")
        on_disk = any(os.path.islink(os.path.join(ROOT, *parts[:i + 1])) for i in range(len(parts)))
        if rel in linked or on_disk:
            found.append(rel)
    return found


def build(out: str, files: list[str]) -> None:
    if os.path.exists(out):
        shutil.rmtree(out)
    real_root = os.path.realpath(ROOT)
    for rel in files:
        src = os.path.join(ROOT, *rel.split("/"))
        # Never follow a link: the path was allowlisted, not what a link might point at.
        if os.path.islink(src) or os.path.realpath(src) != os.path.join(real_root, *rel.split("/")):
            raise SystemExit("STOP: %s is a link or resolves outside its own path; links are never published" % rel)
        dest = os.path.join(out, *rel.split("/"))
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        shutil.copyfile(src, dest, follow_symlinks=False)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    files, problems = classify(tracked())
    problems += ["%s is a symbolic link; links are never published" % rel for rel in links(files)]
    for p in problems:
        print("STOP: " + p)
    if problems:
        return 1
    leaked = [f for f in files if f.split("/", 1)[0] in NEVER
              or ("/" in f and os.path.splitext(f)[1].lower() not in WEB_TYPES)]
    if leaked:
        print("STOP: would publish " + ", ".join(leaked[:10]))
        return 1
    if args.check or not args.out:
        print("publish allowlist: %d files, every top-level entry classified" % len(files))
        return 0
    build(os.path.join(ROOT, args.out) if not os.path.isabs(args.out) else args.out, files)
    print("built %s: %d files" % (args.out, len(files)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
