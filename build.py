"""把 src/ 內的檔案組成單一的 index.html（可直接放到 GitHub Pages 等靜態主機）。

用法：python3 build.py [--no-minify]
JS 用 esbuild 壓縮（版本寫在 package.json；先 `npm ci`，沒裝的話會用 npx 下載同一版）。"""
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
src = root / "src"
PARTS = [("GEO", "geo.json"), ("SCHED", "sched.js"), ("DATA", "data.js"), ("ENGINE", "engine.js"), ("SOUND", "sound.js"), ("RADIO", "radio.js"), ("MODELS", "models.js"), ("BLEND", "blend.js"), ("SCENE", "scene.js"), ("MOTION", "motion.js"), ("APP", "app.js"), ("CITY", "city.js"), ("EXTRAS", "extras.js"), ("AIR", "air.js"), ("HUD", "hud.js"), ("RELAX", "relax.js")]


def esbuild():
    """esbuild 的執行指令：優先用 node_modules 裡的，沒有就用 npx 抓 package.json 指定的版本"""
    local = root / "node_modules" / ".bin" / "esbuild"
    if local.exists():
        return [str(local)]
    if shutil.which("npx"):
        ver = json.loads((root / "package.json").read_text(encoding="utf-8"))["devDependencies"]["esbuild"]
        return ["npx", "--yes", "esbuild@" + ver]
    sys.exit("找不到 esbuild：請安裝 Node.js 後執行 npm ci，或用 python3 build.py --no-minify")


def minify(code, loader, cmd):
    """壓縮一個檔案。各 <script> 共用全域變數，所以不打包、不設輸出格式：esbuild 這樣就不會改最外層的名字"""
    r = subprocess.run(cmd + ["--minify", "--loader=" + loader, "--target=es2020", "--charset=utf8", "--legal-comments=none"],
                       input=code, capture_output=True, text=True, encoding="utf-8")
    if r.returncode:
        sys.exit("esbuild 失敗：\n" + r.stderr)
    return r.stdout.strip()


def build(mini=True):
    cmd = esbuild() if mini else None
    page = (src / "template.html").read_text(encoding="utf-8")
    if mini:
        page = re.sub(r"(<style>)(.*?)(</style>)", lambda m: m[1] + minify(m[2], "css", cmd) + m[3], page, flags=re.S)
    for key, name in PARTS:
        code = (src / name).read_text(encoding="utf-8")
        if key == "GEO":
            code = "const GEO=" + code.strip() + ";"
        elif mini:
            # 一定要先壓縮再填進版面：/*KEY*/ 本身就是註解，先壓縮版面會把這些位置一起刪掉
            code = minify(code, "js", cmd)
        slot = "/*%s*/" % key
        if page.count(slot) != 1:
            sys.exit("template.html 裡的 %s 應該剛好出現一次，現在是 %d 次" % (slot, page.count(slot)))
        page = page.replace(slot, code, 1)
    left = re.findall(r"<script>\s*/\*[A-Z]+\*/\s*</script>", page)
    if left:
        sys.exit("還有沒填的位置：" + " ".join(left))
    head = ('<!doctype html>\n<html lang="zh-Hant"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n')
    return head + page.replace('<div id="map"', '</head><body>\n<div id="map"', 1) + "\n</body></html>\n"


if __name__ == "__main__":
    out = build("--no-minify" not in sys.argv[1:])
    (root / "index.html").write_text(out, encoding="utf-8", newline="\n")
    print("index.html", len(out.encode("utf-8")), "bytes")
