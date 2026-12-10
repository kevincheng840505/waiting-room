#!/usr/bin/env bash
# 抓一輪 TDX 資料並推到 tdx-data 分支（tdx-relay.yml 每 10 分鐘呼叫一次，tdx-data.yml 手動呼叫）
#
# 需要環境變數 REPO_URL（含權杖的 repo 網址）、TDX_CLIENT_ID、TDX_CLIENT_SECRET。
# 在 repo 根目錄執行，會用到 out/、prev/ 兩個資料夾。
#
# 結束碼：0 成功；1 失敗；2 夜間不抓；3 TDX 拒絕金鑰
# 失敗不會安靜地略過：印出 ::warning::、寫進這次執行的摘要，並更新 tdx-data 分支的 status.json（推得上去的話）。
# 連續失敗的輪數記在 $TDX_FAILS_FILE（跨輪次，預設 .tdx-fails）。
set -u
BRANCH=tdx-data
FAILS_FILE=${TDX_FAILS_FILE:-.tdx-fails}
RUN_URL="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-}"

push_dir() { # $1：要整個覆蓋上去的資料夾
  ( cd "$1" && rm -rf .git \
    && git init -q -b "$BRANCH" \
    && git config user.name "github-actions[bot]" \
    && git config user.email "41898282+github-actions[bot]@users.noreply.github.com" \
    && git add -A \
    && git commit -qm "TDX 資料 $(date -u +%Y-%m-%dT%H:%MZ)" \
    && git push -qf "$REPO_URL" "$BRANCH" )
}

status() { # $1：資料夾 $2：true/false $3：原因 $4：連續失敗輪數
  printf '{"ok":%s,"reason":"%s","fails":%d,"checked":%d,"run":"%s"}\n' "$2" "$3" "$4" "$(date +%s)" "$RUN_URL" > "$1/status.json"
}

fail() { # $1：原因代碼 $2：說明 $3：結束碼
  local n=$(( $(cat "$FAILS_FILE" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$FAILS_FILE"
  echo "::warning title=TDX 資料更新失敗（連續 $n 輪）::$2"
  [ -n "${GITHUB_STEP_SUMMARY:-}" ] && echo "- $(date -u +%H:%MZ) 連續第 $n 輪失敗：$2" >> "$GITHUB_STEP_SUMMARY"
  # 舊資料取得成功才推：原封不動的舊資料＋新的 status.json，絕不推抓到一半的 out/
  if [ -f prev/.cloned ]; then
    rm -f prev/.cloned
    status prev false "$1" "$n"
    push_dir prev || echo "status.json 也推不上去"
  fi
  rm -rf prev
  exit "$3"
}

# 1. 取出上一次的資料。網路或權限問題拿不到時，這一輪就停在這裡：
#    以前會從空資料夾開始抓再強制覆蓋，沒到重抓時間、或這次剛好抓失敗的檔案就全部不見了
rm -rf out prev
if git clone -q --depth 1 --branch "$BRANCH" "$REPO_URL" out; then
  rm -rf out/.git
  cp -r out prev && touch prev/.cloned
else
  rm -rf out
  git ls-remote --exit-code --heads "$REPO_URL" "$BRANCH" > /dev/null
  # 2 表示連得上、但真的沒有這個分支（第一次執行），才可以從空的開始
  [ $? = 2 ] || fail clone "拿不到 $BRANCH 分支上的舊資料，這一輪不抓也不推，以免覆蓋掉" 1
  mkdir -p out
fi
# 這一輪接力剛開始：接著上一輪的連續失敗次數
[ -f "$FAILS_FILE" ] || python3 -c 'import json;print(json.load(open("out/status.json"))["fails"])' > "$FAILS_FILE" 2>/dev/null || echo 0 > "$FAILS_FILE"

# 2. 抓
python3 tools/fetch_tdx.py out
case $? in
  0) ;;
  2) rm -rf prev; exit 2 ;;
  3) fail auth "TDX 拒絕金鑰（多半是額度用完被停用）" 3 ;;
  *) fail fetch "抓 TDX 資料失敗" 1 ;;
esac

# 3. 推。抓的東西有一部分成功也算成功，但台鐵誤點太久沒更新要算失敗
reason=$(python3 tools/check_tdx.py out/meta.json); fresh=$?
if [ "$fresh" = 1 ]; then status out false stale "$(( $(cat "$FAILS_FILE") + 1 ))"; else status out true "" 0; fi
rm -f prev/.cloned # 從這裡開始，失敗處理不可以再推舊資料：新的可能已經推上去了
push_dir out || fail push "推不上 $BRANCH 分支" 1
[ "$fresh" = 1 ] && fail stale "$reason" 1
rm -rf prev
echo 0 > "$FAILS_FILE"
exit 0
