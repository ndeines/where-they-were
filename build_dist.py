#!/usr/bin/env python3
"""
Assemble a clean, minimal dist/ folder for static hosting (GitHub Pages,
Cloudflare Pages, Netlify) containing only the public modular runtime files.
Excludes the 44 MB raw CSV, raw archive JSON, legacy banners, and scripts.
"""
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(ROOT, "dist")

PUBLIC_FILES = [
    "index.html",
    "styles.css",
    "observations.js",
    "tour.js",
    "app.js",
    "assets/banner_morning.jpg",
    "assets/banner_afternoon.jpg",
    "assets/banner_dusk.jpg",
    "assets/banner_night.jpg",
    "assets/place_atlas.jpg",
    "data/cases_bundle.json.gz",
    "CNAME",
    "robots.txt",
    "sitemap.xml",
]


def main() -> int:
    if os.path.exists(DIST):
        shutil.rmtree(DIST)
    os.makedirs(DIST, exist_ok=True)

    total = 0
    for rel in PUBLIC_FILES:
        src = os.path.join(ROOT, rel)
        if not os.path.exists(src):
            print(f"ERROR: missing required file {rel}", file=sys.stderr)
            return 1
        dst = os.path.join(DIST, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)
        size = os.path.getsize(dst)
        total += size
        print(f"  + {rel:30s} {size / 1024:7.1f} KB")

    # Prevent GitHub Pages Jekyll processing so assets/data paths serve verbatim
    with open(os.path.join(DIST, ".nojekyll"), "w", encoding="utf-8") as f:
        f.write("")

    print(f"Built dist/ ({len(PUBLIC_FILES)} files, {total / 1024:.1f} KB raw)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
