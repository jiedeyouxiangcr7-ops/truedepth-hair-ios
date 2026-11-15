"""Build the offline HTML resource for the iPhone shell from the shared UI."""

import json
from pathlib import Path


IOS = Path(__file__).resolve().parent
ROOT = IOS.parent


def build():
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "style.css").read_text(encoding="utf-8")
    core = (IOS / "offline_core.js").read_text(encoding="utf-8")
    viewer = (ROOT / "viewer.js").read_text(encoding="utf-8").replace("export class MeshView", "class MeshView")
    app = (ROOT / "app.js").read_text(encoding="utf-8").split("\n", 1)[1]
    catalog = json.loads((ROOT / "hairstyles.json").read_text(encoding="utf-8"))
    catalog_js = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    runtime = f"""
const bundledStyles = {catalog_js};
globalThis.TrueDepthOffline = {{
  analyze: payload => OfflineCore.analyze(payload, bundledStyles),
  parsePLY: OfflineCore.parsePLY,
  demoMesh: OfflineCore.demoMesh,
  prepareFaceScan: OfflineCore.prepareFaceScan,
}};
"""
    markup = {
        '<link rel="stylesheet" href="/style.css">': f"<style>\n{css}</style>",
        '  <script type="module" src="/app.js"></script>\n': "",
        '<meta charset="utf-8">': (
            '<meta charset="utf-8">\n'
            '  <meta http-equiv="Content-Security-Policy" '
            'content="default-src \'none\'; img-src blob: data:; script-src \'unsafe-inline\'; '
            'style-src \'unsafe-inline\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">'
        ),
        'id="mesh-file" accept=".ply"': 'id="mesh-file"',
    }
    for before, after in markup.items():
        if before not in html:
            raise RuntimeError(f"Expected offline anchor missing: {before}")
        html = html.replace(before, after, 1)
    notice = (ROOT / "trim_sync" / "LICENSE").read_text(encoding="utf-8").strip()
    scripts = "\n".join((core, runtime, viewer, app))
    if "</script" in scripts.lower():
        raise RuntimeError("Embedded scripts contain an unexpected HTML closing tag")
    html = html.replace("</body>", f"<!--\n{notice}\n-->\n<script>\n{scripts}\n</script>\n</body>", 1)
    path = IOS / "App" / "Offline.html"
    path.write_text(html, encoding="utf-8", newline="\n")
    print(path)


if __name__ == "__main__":
    build()
