# 候車室 waiting-room

網址：<https://kevincheng840505.github.io/waiting-room/>（2026-12 由「鐵道脈動 rail-pulse」改名）

全台鐵道即時動態地圖：台鐵、高鐵、台北捷運、桃園機場捷運、台中捷運、高雄捷運與環狀輕軌的列車在地圖上依時刻移動。介面參考 [軌島 railisland.tw](https://railisland.tw/)。

## 功能

- 放鬆看車（2026-12 改版，`src/relax.js`）：這個網站是給人放著看火車發呆的地方，畫面以安靜為主
  - 幾秒沒碰畫面，按鈕與字卡自動淡出，只留列車；點一下（手機）或動一下滑鼠就回來。淡出時的第一下觸碰只叫回介面，不會誤觸地圖離開跟拍。⚙「介面自動隱藏」可關
  - 右上角只有電台與「更多」兩顆按鈕，光線天氣、回到全台、分享、指揮台、隱藏介面、設定收在「更多」裡；指揮台預設關閉
  - 漫遊節奏（⚙ 看車節奏）：慢 5 分鐘、中 3 分鐘、快 1 分鐘換一列車，預設慢；換車時畫面淡出、直接切到下一列車再淡入
  - 風景路線優先：漫遊會加重海線、南迴、花東縱谷、北迴、東北角、平溪、集集、內灣、阿里山等路段的列車；黃昏偏好西海岸（夕陽）、清晨偏好東海岸（日出）、夜裡偏好台北、台中、高雄市區。選車清單最上面的「現在適合看」也是同一套規則（`scenicOf`）
  - 車窗視角：從中間車廂的窗邊往外看，有窗框與窗台；下雨時玻璃上有雨滴，列車開動時往車尾流
  - 火車聲（即時合成，不是音樂）：壓過鋼軌接縫的喀噠聲、車廂低鳴、電聯車馬達聲，停妥時放氣，台鐵起步偶爾鳴笛；高鐵只有風切聲。車窗、車頭視角聽起來像在車上。電台面板的「環境音」可開關、調音量
  - 睡前計時（電台面板）：30／60／90 分鐘，最後 5 分鐘聲音漸小、畫面漸暗，時間到停電台、停漫遊，點一下畫面恢復。iPhone 的網頁不能調電台音量，時間到時直接停
  - 看車時螢幕保持亮著（Wake Lock，⚙ 可關）；可以「加入主畫面」當成 App 全螢幕開啟（`manifest.webmanifest`、`icons/`）
  - 資料過期的防呆：資料分支的 `meta.json` 記錄每個檔案最後抓成功的時間；誤點超過 3 小時、營運快訊超過 6 小時沒更新就不套用、不顯示。時刻表過期時仍沿用最後一份官方時刻表（比班表推估接近實際）。跟拍時營運快訊只顯示正在看的那個系統
- 3D 地形（山脈起伏）與建築，列車沿 OpenStreetMap 的真實軌道行駛
- 列車依真實車型畫成一節節 3D 車廂：高鐵 700T、普悠瑪、太魯閣、EMU3000、莒光、區間車、各捷運與輕軌，編組、車長與塗裝各自不同；夜間車窗會亮燈
- 沉浸式畫面：只留「選一列車」與「漫遊」，選定後鏡頭貼近列車跟拍，有透視、車窗、追車、天橋、月台、頂樓、車頭、環繞、空拍 9 種視角（V 切換）。每個視角都避開被樓擋住：鏡頭夠高往下看，或站在軌道上方、沿著軌道看（軌道穿過的建物不畫）
- 漫遊模式每隔一段時間自動換一列車；拖動地圖會暫停跟拍，可一鍵回到列車
- 光線隨時間在清晨、白天、黃昏、夜晚之間漸變；天氣預設讀取列車所在地的即時天氣（[Open-Meteo](https://open-meteo.com/)），有晴、多雲、雨、雷雨、霧，時段與天氣都能在 ☀ 面板手動指定
- 台灣電台：右上角收音機按鈕，收聽各電台公開的網路直播（清單來自 Radio Browser），可搜尋、上下台、調音量；上次聽的電台下次按開始會接著播。電台節目有版權，不要直播到 YouTube
- 全線高架：台鐵、高鐵、捷運、輕軌、林鐵所有列車都走在離地 10 m 的高架橋上（箱型梁橋面、橋墩），車站月台也在高架上；轉乘站與共構站把各線再往上疊一層，列車沿高架坡道平順上下。因為全線高架，不再畫平交道
- 台鐵、高鐵車站的股道配置：從中線往外是本線（不停站的車直接開過去）→ 月台股道 → 月台（→ 第二條月台股道 → 月台），停站的車在月台前後 120 m 從本線轉進月台股道、開出後再轉回本線。大站（樞紐、轉乘站與主要車站名單）每個方向 2 條月台股道、中間是島式月台，小站 1 條；同一站同方向好幾列同時在站內時各停一條，不會疊在一起
- 月台上的旅客在上一班車開走後陸續到來排隊，列車進站後先下後上，真的走進車門
- 點車站看接下來的班次；畫面永遠是現在的時間
- 天上的飛機：桃園、松山、高雄、台中機場的班機在 3D 地圖上起降，起飛沿跑道爬升後轉向目的地，降落從跑道延長線以 3 度下滑角進場；國內線（往返花蓮、台東、澎湖、金門、馬祖）畫完整航程。用 TDX 當日航班的實際／預估時間（`v2/Air/FIDS/Airport/{Departure,Arrival}/{TPE,TSA,KHH,RMQ}`），讀不到時依各機場班次密度推估。跟拍的列車附近有低空飛機飛過時會打上字幕。在「選一列車」的「飛機・機場」分頁選一座機場（桃園、松山、高雄、台中）或一架正在起降的班機，就能在跑道旁觀察起降：鏡頭跟著正在起飛或降落的那架，用底部的「視角」按鈕（或 V 鍵）切換追機、側拍、迎面、翼尖、俯瞰、環繞、塔台七種視角，以及每 12 秒自動換視角的「自動」運鏡；字卡和列車一樣點一下就收成細長列，「換一架」會依序輪過機場附近正在起降的每一架，飛離機場範圍（約 25 公里或 2500 公尺）就自動換下一架；也可以直接點地圖上的飛機。飛機用 WebGL 自訂圖層繪製（模型建一次、每格只換位置，鏡頭與飛機同步不抖動），依真實機型尺寸建模（A321neo、737-800、A330-300、777-300ER、787-9、A350-900、ATR 72-600），有後掠翼、翼尖小翼、發動機、起落架與各航空公司的尾翼塗裝，機型依航空公司與航線推估。機場畫出跑道（含中心線、斑馬線、著陸區標線）、滑行道、停機坪、航廈、廊橋、塔台與棚廠，航廈與塔台位置為大略擺放。航線與跑道位置為推估
- 沿線景點字幕：跟拍的列車經過約 55 處景點（龜山島、多良車站、伯朗大道、台北 101⋯）或跨越北回歸線時，畫面上方淡入一行介紹
- 營運快訊跑馬燈：每 5 分鐘讀取台鐵、高鐵與各捷運的營運通阻，有停駛、延誤等狀況時才在畫面上方出現；網址加 `?alertdemo` 可預覽樣式。兩者都能在 ⚙ 關閉，隱藏介面時仍會顯示
- 畫質（⚙ 設定）：預設「省電」，動畫手機每秒 30 格、電腦 60 格、像素比 1、不畫地形與山影、背景車廂列數減半、不畫建築立面與月台旅客；想看完整效果可改成「高」（不限幀率）。開場畫面後面只畫平面地圖；分頁切到背景時暫停讀取 TDX，回到前景再補讀
- 真實城市：整座城市用 OpenStreetMap 的建物外框依高度拉成 3D（實心、有磁磚、水泥、玻璃帷幕等外牆顏色），窗戶由著色器一層層畫出來，入夜後隨機亮燈、深夜慢慢熄、偶爾有幾扇開開關關；遠處窗格自動合併，不會閃爍。鄉鎮裡 OSM 還沒畫到的房子用 Overture Maps 的開放建物資料補齊（全台本島）。OSM 沒寫高度的建築依佔地面積推估樓層。軌道穿過的建物（車站本身、蓋在軌道上的樓）不畫，車站用月台和雨棚表示。⚙ 地圖切到「真實」（衛星影像）時建築也疊在照片上。網址加 `?city=0` 可以關掉
- 道路：拉近時依道路等級畫成真實路寬（快速道路 26 m、主要道路 16 m…，OpenMapTiles 沒有車道數），有路緣與白色虛線標線；OSM 標成橋的快速道路與主要道路畫成架在橋墩上的高架橋面（約 8～10 m 高，第二層再加 6 m），橋頭降到地面像引道；平面的國道與快速道路（OSM 的 motorway、標了 expressway 的 trunk）兩側加紐澤西護欄、雙向畫成一條線的加中央分隔，每 45 m 一支路燈。地圖上不畫路名（貼在地面上很雜）
- 衛星影像缺圖：Esri 在山區、海岸高倍率常沒有影像（會出現「Map data not yet available」的灰格子），改成缺的圖磚自動往上一級找（最多 6 級）、裁出那一塊放大，看起來稍糊但都是真的照片。國土測繪中心的正射影像全台都有到 z19，但印有浮水印，網址加 `?sat=nlsc` 才用
- 森林：OSM 的林地（wood/forest）與公園裡種上一叢一叢的低多邊形樹（對齊世界格線，相鄰圖磚不會錯開；軌道兩側 12 m 內不種），每張圖磚手機最多 2500 棵、電腦 9000 棵；網址加 `?trees=0` 可以關掉（水面裡、國家公園與保護區範圍不種）
- 地景模式的地面：低解析度衛星照片（Esri，最多 z13）放大當底色，刻意糊掉只取色塊，林地、草地、城鎮只薄薄調色，上面再疊道路、水面、建築與樹
- 海岸：海岸線外一圈青綠色的淺水，貼著陸地一條模糊的白色浪花帶，入夜後跟著水面暗下來（插畫、地景模式）
- 地標精模：台北 101、高雄 85 大樓、淡江大橋、高雄流行音樂中心（海音館、音浪塔、珊瑚礁群）、大港橋用 Blender 做成精細模型，放在 OSM 標示的真實位置，夜裡樓板線、橋燈與鋼纜會亮；第二批 14 處（新光三越、圓山、中正紀念堂、國父紀念館、總統府、小巨蛋、台中歌劇院、台中舊站、扇形車庫、赤崁樓、奇美、龍虎塔、衛武營、鵝鑾鼻燈塔）；第三批 13 處（台北、台南、高雄、花蓮、台東車站，高鐵台中站，關渡大橋，龍騰斷橋，南山廣場，基隆西岸旅運大樓、基隆塔，嘉義與舞鶴的北回歸線標誌）。第三批起依地區分包（`models/lm-n`、`lm-c`、`lm-s`、`lm-e`），鏡頭靠近那一區才下載；第四批 16 處北部地標（陶朱隱園、大巨蛋、北藝中心、故宮、美麗華摩天輪、淡水情人橋、碧潭吊橋、板橋車站、三貂角燈塔、九份、新竹車站與東門城、蘭陽博物館、宜蘭車站、龜山島、南方澳跨港大橋）。桃園機場已有航廈模型，不重做；第五批 16 處中部地標（台中新站、台中市政府、路思義教堂、國美館、洲際棒球場、麗寶天空之夢摩天輪、高美燈塔與風車、大安溪花樑鋼橋、勝興車站、後龍好望角風車、八卦山大佛、鹿港天后宮、集集車站、慈恩塔、西螺大橋、北港朝天宮）；第六批 17 處南部地標（阿里山林鐵北門車站、故宮南院、高跟鞋教堂、南美館二館、林百貨、安平古堡、億載金城、美麗島站出入口、高雄展覽館、駁二倉庫群、夢時代摩天輪、中鋼總部大樓、旗津燈塔、佛陀紀念館、下淡水溪舊鐵橋、大鵬灣跨海大橋、海生館）；第七批 11 處東部與離島（長春祠、金城武樹、多良車站、鐵花村、三仙台跨海步橋、綠島燈塔、澎湖跨海大橋、七美雙心石滬、金門莒光樓、金門大橋、芹壁聚落），外島另成一包 `models/lm-i`。清水斷崖、七星潭是自然地景，開 3D 地形就看得到，不另做模型。重建：`python3 tools/blender/build.py landmarks lm-`
- 快捷鍵：R 漫遊、V 視角、M 播放／停止電台、F 隱藏介面（連地圖文字一起收起來）、Esc 離開

## 資料

- **TDX 即時（內建）**：訪客不用自己的金鑰。網站讀 GitHub Actions 定時從 [TDX](https://tdx.transportdata.tw/) 抓下來的資料（見下方），台鐵與高鐵改用當日官方時刻表（`v3/Rail/TRA/DailyTrainTimetable/Today`、`v2/Rail/THSR/DailyTimetable/Today`），台鐵套用即時誤點（約每 10 分鐘更新，`v2/Rail/TRA/LiveTrainDelay`），捷運與輕軌改用官方站間行駛時間、班距與首末班車（`v2/Rail/Metro/{S2STravelTime,Frequency,FirstLastTimetable}/{TRTC,TYMC,TMRT,KRTC,KLRT}`，含北捷的區間車路線），並每 5 分鐘讀取營運通阻（`v3/Rail/TRA/Alert`、`v2/Rail/THSR/AlertInfo`、`v2/Rail/Metro/Alert/{TRTC,TYMC,TMRT,KRTC,KLRT}`）。
- **讀不到 TDX 時**：依各營運單位班型推估時刻（班表推估），台鐵誤點為模擬值，3 分鐘後自動重試，連續失敗就拉長到 6、12、24、30 分鐘。
- 縣市底圖來自 [taiwan-atlas](https://www.npmjs.com/package/taiwan-atlas)（內政部資料）。
- 軌道線形與車站位置來自 [OpenStreetMap](https://www.openstreetmap.org/copyright)（ODbL），由 GitHub Actions（`.github/workflows/rail-data.yml`）每月執行 `tools/fetch_rail.py` 下載並轉成 `data/rail.json`。找不到合理軌道的區間會改畫站間直線。
- 建物外框與高度來自 OpenStreetMap（經 OpenFreeMap 向量圖磚，ODbL）；OSM 還沒畫到的房子用 [Overture Maps](https://overturemaps.org/) 2026-11-18 版的開放建物資料補上（非 OSM 來源，含 Google／Microsoft 衛星影像辨識外框，ODbL，`tools/buildings.py` 產生，放在 `bld-data` 分支，網址加 `?bld=0` 可關掉）；地標的位置、高度與外框取自 OpenStreetMap（經 [Overture Maps](https://overturemaps.org/) 2026-11-18 版，ODbL），造型依公開照片簡化自製。
- 地圖：[MapLibre GL JS](https://maplibre.org/) 4.7.1（從 unpkg 載入並檢查 SRI，失敗時用 `vendor/` 裡的同一版；升級時兩邊和 `src/template.html` 的 `integrity` 要一起換），向量圖磚 [OpenFreeMap](https://openfreemap.org/)，地形高程 [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/)（AWS Open Data）。

## 內建 TDX（GitHub Actions 定時抓資料）

GitHub Pages 是公開的靜態網站，放在前端的金鑰任何人都看得到，所以網站不直接連 TDX，也不經過其他伺服器：

1. 在 repo 的 Settings → Secrets and variables → Actions 加入 `TDX_CLIENT_ID`、`TDX_CLIENT_SECRET`。
2. `.github/workflows/tdx-data.yml` 每 10 分鐘執行 `tools/fetch_tdx.py`，把網站要用的資料存成 JSON，推到 `tdx-data` 分支（每次覆蓋，只留最新一份）。即時誤點、航班、營運快訊每次都抓；當日時刻表每小時、捷運資料每天抓一次。
3. 網站從 `https://raw.githubusercontent.com/kevincheng840505/waiting-room/tdx-data/` 讀這些檔案（`src/engine.js` 的 `TDX_DATA`）。

代價是即時誤點約 10～15 分鐘更新一次（GitHub 排程常會晚幾分鐘），而不是每分鐘。

抓資料失敗時：

- 每一輪（`tools/tdx_round.sh`）失敗會在執行紀錄印警告，並把原因寫進 `tdx-data` 分支的 `status.json`；那次接力結束時還沒恢復，工作會變紅。
- 連續失敗 3 輪或金鑰被拒時啟動 `.github/workflows/tdx-watch.yml`，開一則標題為「TDX 資料更新失敗」的 issue，恢復後自動關閉。
- 判斷標準是台鐵誤點檔案（`meta.json` 的 `files`）超過 45 分鐘沒更新，1:00～5:30 不判斷（`tools/check_tdx.py`）。網站的設定面板也會顯示警告。
- 拿不到 `tdx-data` 上的舊資料時那一輪不抓也不推，不會用不完整的資料蓋掉舊的。

## 開發

整個網站是單一靜態檔 `index.html`，由 `src/` 組成：

| 檔案 | 內容 |
| --- | --- |
| `src/sched.js` | 全站定時工作的排程（背景暫停、失敗退避） |
| `src/data.js` | 車站座標、路線、車種與停靠規則 |
| `src/engine.js` | 路網圖、班表推估、列車位置計算、TDX 介接 |
| `src/motion.js` | 列車動態的純計算（可在 Node 測試） |
| `src/app.js` | MapLibre 3D 地圖、跟車鏡頭、漫遊、選車 |
| `src/city.js` | 真實建物輪廓（每張圖磚一個網格、自己的 WebGL 著色器畫外牆與窗燈）、地標精模 |
| `src/sound.js` | 環境音：雨聲、雷聲、到站提示音（Web Audio 即時合成） |
| `src/radio.js` | 台灣電台：Radio Browser 電台清單、`<audio>`／hls.js 播放 |
| `src/air.js` | 機場、航班與 3D 飛機 |
| `src/extras.js` | 沿線景點清單與字幕、營運快訊跑馬燈 |
| `src/models.js` | 3D 模型產生器（車廂、飛機、旅客的曲面網格）與共用的 WebGL 繪製程式 |
| `src/blend.js` | 載入 Blender 做的模型包（`models/*.bin`），依車種塗裝、航空公司塗裝上色；還沒載入完成前先用舊的程式模型 |
| `src/scene.js` | 車型塗裝、車廂擺放、跟車視角、光線與天氣 |
| `tools/fetch_tdx.py` | GitHub Actions 定時抓 TDX 資料（金鑰放在 repo Secrets） |
| `data/rail.json` | 軌道線形（自動產生，勿手改） |
| `src/template.html` | 版面與樣式 |
| `src/geo.json` | 縣市輪廓（由 `tools/geo.py` 從 taiwan-atlas 轉出） |

修改 `src/` 後執行（需要 Node.js，JS 與 CSS 用 esbuild 壓縮；`--no-minify` 可輸出沒壓縮的版本方便除錯）：

```sh
npm ci               # 第一次：安裝 esbuild
python3 build.py
```

### 測試

```sh
npm test             # 單元測試與 index.html 檢查（Node 內建的測試工具，不用另外安裝）
```

`tests/helper.js` 把 `src/engine.js`、`src/motion.js` 放進 Node 執行，配一個五站的小路網。開 PR 時 GitHub Actions（`.github/workflows/test.yml`）會重新組一次 `index.html`、跑測試，並檢查提交的 `index.html` 和 `src/` 一致（改了 `src/` 忘了執行 `build.py` 會失敗）。

### 3D 模型（Blender）

列車、飛機、旅客、樹、路燈、電車線桿、高架橋墩、空橋、塔台與地標建築（`tools/blender/landmarks.py`）等物件都是用 Blender 的 Python（bpy）腳本產生，放在 `tools/blender/`。
網站依需要才下載各車種／機型的模型包（`models/tr-<車種>-hi.bin` 近看用、`-lo.bin` 遠看用），格式是 gzip 壓縮的量化網格。
在網址加上 `?blend=0` 可以切回舊的程式模型做比較。

重新產生模型：

```sh
pip install bpy                     # Blender 的 Python 模組
node tools/blender/specs.mjs        # 從 src/ 讀出車型尺寸、塗裝、機型等參數
python3 tools/blender/build.py      # 全部重做；也可以只做部分，例如 build.py tr-THSR pl-A359 props
```

`models/glb/` 另外會輸出每個模型的 GLB 檔，可以直接拖進 Blender 或其他 3D 檢視器看（不放進 repo）。

### 補充建物資料（bld-data 分支）

補充建物圖磚（`bld/index.json`、`bld/13/<x>/<y>.bin`，1,440 個檔、約 18 MB）放在 `bld-data` 分支，main 只放程式。
網站從 `https://raw.githubusercontent.com/kevincheng840505/waiting-room/bld-data/bld/` 讀（`src/city.js` 的 `EX_BASES`），跟 TDX 資料同一種做法；讀不到時改讀網站自己的 `bld/`。
更新資料時（Overture 出新版）：

```sh
python3 tools/buildings.py          # 在 main 產生 bld/（.gitignore 會略過）
git worktree add ../bld-data bld-data
rm -rf ../bld-data/bld && cp -r bld ../bld-data/
cd ../bld-data && git add -A && git commit -m "更新補充建物" && git push origin bld-data
```

`bld-data` 分支不能刪，刪了線上的補充建物就會消失。

## 部署（GitHub Pages）

Settings → Pages → Build and deployment → Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾 `/ (root)`，存檔後約一分鐘可在 `https://kevincheng840505.github.io/waiting-room/` 看到。
