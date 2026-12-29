"""Build the offline HTML resource for the iPhone shell from the shared UI."""

import base64
import json
import sys
from pathlib import Path


IOS = Path(__file__).resolve().parent
ROOT = IOS.parent


def build(original=False):
    ui_dir = IOS if original else (IOS / "impeccable")
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "style.css").read_text(encoding="utf-8") + "\n" + (ui_dir / "flow.css").read_text(encoding="utf-8")
    flow = (ui_dir / "flow.js").read_text(encoding="utf-8")
    screens = (ui_dir / "flow.html").read_text(encoding="utf-8")
    if "__HAIR_ICON__" in screens:
        icon = IOS / "App" / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon.png"
        icon_data = base64.b64encode(icon.read_bytes()).decode("ascii")
        screens = screens.replace("__HAIR_ICON__", "data:image/png;base64," + icon_data)
    if "__WELCOME_MODEL__" in screens:
        welcome_img = ui_dir / "welcome_model.jpg"
        welcome_data = base64.b64encode(welcome_img.read_bytes()).decode("ascii")
        screens = screens.replace("__WELCOME_MODEL__", "data:image/jpeg;base64," + welcome_data)
    core = (IOS / "offline_core.js").read_text(encoding="utf-8")
    hair3d_assets = (IOS / "hair3d_assets.js").read_text(encoding="utf-8")
    studio_cuts = (IOS / "studio_cuts.js").read_text(encoding="utf-8")
    sculpt = (IOS / "style_mesh.js").read_text(encoding="utf-8")
    hair3d = (IOS / "hair3d.js").read_text(encoding="utf-8")
    viewer = (ROOT / "viewer.js").read_text(encoding="utf-8").replace("export class MeshView", "class MeshView")
    app = (ROOT / "app.js").read_text(encoding="utf-8").split("\n", 1)[1]
    catalog = json.loads((ROOT / "hairstyles.json").read_text(encoding="utf-8"))
    locale = (ROOT / "locale.js").read_text(encoding="utf-8")
    palette = json.loads((IOS / "App" / "StudioPalette.json").read_text(encoding="utf-8"))
    palette_js = json.dumps(palette, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    catalog_js = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")).replace("<", r"\u003c")
    runtime = f"""
const bundledStyles = {catalog_js};
globalThis.HairLocale.setCatalog(bundledStyles);
globalThis.StudioPalette = {palette_js};
globalThis.TrueDepthOffline = {{
  analyze: payload => OfflineCore.analyze(payload, bundledStyles),
  parsePLY: OfflineCore.parsePLY,
  demoMesh: OfflineCore.demoMesh,
  prepareFaceScan: OfflineCore.prepareFaceScan,
}};
"""
    markup = {
        '<title>TrueDepth 发型原型</title>': '<title>Hair X</title>',
        'width=device-width, initial-scale=1"': 'width=device-width, initial-scale=1, viewport-fit=cover"',
        '<link rel="stylesheet" href="/style.css">': f"<style>\n{css}</style>",
        '  <script defer src="/locale.js"></script>\n': "",
        '  <script type="module" src="/app.js"></script>\n': "",
        '<meta charset="utf-8">': (
            '<meta charset="utf-8">\n'
            '  <meta http-equiv="Content-Security-Policy" '
            'content="default-src \'none\'; img-src blob: data:; script-src \'unsafe-inline\'; '
            'style-src \'unsafe-inline\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'">'
        ),
        'id="mesh-file" accept=".ply"': 'id="mesh-file"',
    }
    # Language is controlled by Profile in iOS. The desktop toolbar is not embedded.
    start = html.index('<div class="language-tools">')
    end = html.index("</div>", start) + len("</div>")
    html = html[:start] + html[end:]
    for before, after in markup.items():
        if before not in html:
            raise RuntimeError(f"Expected offline anchor missing: {before}")
        html = html.replace(before, after, 1)
    notice = (ROOT / "trim_sync" / "LICENSE").read_text(encoding="utf-8").strip()
    assets_notice = (
        "\n\n3D Assets Attribution:\n"
        "- MakeHuman base.obj & system hair assets (short01..04, afro01): CC0 (MakeHuman Community, makehumancommunity.org)\n"
        "- culturalibre hair assets (culturalibre_hair_02, culturalibre_hair_05): CC0\n"
        "- Elvaerwyn hair assets (elvs_maxwell_hair, elvs_short_daisy_hair): CC-BY 4.0 (Elvaerwyn via MakeHuman Community)\n"
        "- punkduck hair assets (punkduck_alpha7_curly2, punkduck_alpha7_long2): CC-BY 4.0 (punkduck via MakeHuman Community)"
    )
    notice = notice + assets_notice
    eyewear = (IOS / "eyewear.js").read_text(encoding="utf-8")
    scripts = "\n".join((locale, core, eyewear, hair3d_assets, studio_cuts, sculpt, hair3d, runtime, viewer, flow, app))
    if "</script" in scripts.lower():
        raise RuntimeError("Embedded scripts contain an unexpected HTML closing tag")
    html = html.replace("</body>", f"{screens}\n<!--\n{notice}\n-->\n<script>\n{scripts}\n</script>\n</body>", 1)
    path = IOS / "App" / "Offline.html"
    path.write_text(html, encoding="utf-8", newline="\n")
    print(path)


if __name__ == "__main__":
    build(original=("--original" in sys.argv[1:]))
