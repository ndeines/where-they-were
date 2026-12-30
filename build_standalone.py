#!/usr/bin/env python3
"""
Bundle index.html + styles.css + app.js + all 4 time-of-day street scenes
+ gzipped columnar 185k dataset into a single self-contained HTML file.
"""
import base64
import json
import os
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT_PATH = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "standalone.html")

html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
css = open(os.path.join(ROOT, "styles.css"), encoding="utf-8").read()
js = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()

scenes = {}
for name in ("morning", "afternoon", "dusk", "night"):
    p = os.path.join(ROOT, "assets", f"banner_{name}.jpg")
    if os.path.exists(p):
        b64 = base64.b64encode(open(p, "rb").read()).decode("ascii")
        scenes[name] = f"data:image/jpeg;base64,{b64}"

default_src = scenes.get("dusk") or next(iter(scenes.values()), "")
if default_src:
    html = html.replace('src="assets/banner_dusk.jpg"', f'src="{default_src}"')

atlas_path = os.path.join(ROOT, "assets", "place_atlas.jpg")
if os.path.exists(atlas_path):
    atlas_b64 = base64.b64encode(open(atlas_path, "rb").read()).decode("ascii")
    html = html.replace('src="assets/place_atlas.jpg"', f'src="data:image/jpeg;base64,{atlas_b64}"')

gz_path = os.path.join(ROOT, "data", "cases_bundle.json.gz")
json_path = os.path.join(ROOT, "data", "cases_bundle.json")

if os.path.exists(gz_path):
    gz_b64 = base64.b64encode(open(gz_path, "rb").read()).decode("ascii")
    data_script = f"window.__CORONER_DATA_GZ__ = {json.dumps(gz_b64)};"
    mode_desc = f"gzipped columnar ({os.path.getsize(gz_path)/1024:.1f} KB gz)"
else:
    bundle_raw = open(json_path, encoding="utf-8").read()
    json.loads(bundle_raw)
    bundle_safe = bundle_raw.replace("</script>", "<\\/script>").replace("</SCRIPT>", "<\\/SCRIPT>")
    data_script = f"window.__CORONER_DATA__ = {bundle_safe};"
    mode_desc = f"inline JSON ({os.path.getsize(json_path)/1024:.1f} KB)"

obs_path = os.path.join(ROOT, "observations.js")
obs_js = open(obs_path, encoding="utf-8").read() if os.path.exists(obs_path) else ""
tour_path = os.path.join(ROOT, "tour.js")
tour_js = open(tour_path, encoding="utf-8").read() if os.path.exists(tour_path) else ""

scenes_json = json.dumps(scenes, separators=(",", ":"))
html = html.replace('<link rel="stylesheet" href="styles.css" />', f"<style>\n{css}\n</style>")
html = html.replace('<script src="observations.js"></script>', f"<script>\n{obs_js}\n</script>")
html = html.replace('<script src="tour.js"></script>', f"<script>\n{tour_js}\n</script>")
html = html.replace(
    '<script src="app.js"></script>',
    f"<script>window.__BANNER_SCENES__ = {scenes_json};\n{data_script}</script>\n<script>\n{js}\n</script>",
)

os.makedirs(os.path.dirname(os.path.abspath(OUT_PATH)), exist_ok=True)
with open(OUT_PATH, "w", encoding="utf-8") as f:
    f.write(html)

print(f"Built {OUT_PATH}: {os.path.getsize(OUT_PATH) / (1024*1024):.2f} MB ({mode_desc}, {len(scenes)} scenes)")
