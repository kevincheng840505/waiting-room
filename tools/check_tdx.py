"""檢查 TDX 資料有沒有照常更新。

用法：python3 tools/check_tdx.py <meta.json> [<status.json>]
結束碼：0 正常；1 有問題（原因印在標準輸出）；2 夜間不判斷

看的是台鐵誤點那個檔案的更新時間（meta.files），不是 meta.updated：
誤點抓失敗、其他資料抓成功時，updated 還是會前進。夜間 1:00～5:00 本來就不抓，再給 30 分鐘緩衝。
src/engine.js 的 staleDelayMin 是同一套規則，要改就一起改。"""
import json
import sys
import time

DELAY = "v2_Rail_TRA_LiveTrainDelay.json"
MAX_MIN = 45        # 每 10 分鐘抓一次，連續漏掉 4 次就算有問題
QUIET = (1.0, 5.5)  # 台灣時間
FAILS = 3           # 接力連續失敗幾輪算有問題


def check(meta, status, now):
    """回傳 (結束碼, 說明)"""
    hour = (now / 3600 + 8) % 24
    if QUIET[0] <= hour < QUIET[1]:
        return 2, "夜間沒有列車，不判斷"
    bad = []
    at = (meta.get("files") or {}).get(DELAY)
    if not at:
        bad.append("meta.json 裡沒有台鐵誤點的更新時間")
    elif (now - at) / 60 > MAX_MIN:
        bad.append("台鐵誤點已經 %d 分鐘沒有更新" % ((now - at) / 60))
    if status and not status.get("ok", True) and (status.get("fails", 0) >= FAILS or status.get("reason") == "auth"):
        bad.append("抓資料的接力連續失敗 %s 輪，最近一次的原因：%s" % (status.get("fails"), status.get("reason")))
    return (1, "；".join(bad)) if bad else (0, "正常")


def load(path):
    try:
        with open(path, encoding="utf-8") as fp:
            return json.load(fp)
    except (OSError, ValueError):
        return {}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    code, text = check(load(sys.argv[1]), load(sys.argv[2]) if len(sys.argv) > 2 else {}, time.time())
    print(text)
    sys.exit(code)
