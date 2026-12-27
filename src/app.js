/* ===== 3D 沉浸式介面 ===== */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('rp.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('rp.' + k, JSON.stringify(v)); } catch {} },
};
const TW = 8 * 3600e3;
const minOfDay = ms => { const d = new Date(ms + TW); return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60 + d.getUTCMilliseconds() / 60000; };
const dayStart = ms => { const d = new Date(ms + TW); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - TW; };
const fmtHM = m => { m = ((Math.floor(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const sysGroup = sys => SYSTEMS[sys].group;
const DEG = 180 / Math.PI;

/* ---------- 狀態 ---------- */
const S = {
  capOpen: store.get('capOpen', false),
  simMs: Date.now(), speed: 1, playing: true, live: true,
  positions: [], follow: null, followPaused: false, roam: false, roamAt: 0,
  view: store.get('view2', 'persp'), rel: null, trans: null, ts: null,
  flying: false, mapReady: false, P: null, lookKey: '',
  tod: store.get('tod', 'auto'), wx: store.get('wx', 'auto'), realWx: null, realWxAt: 0, realWxPos: null,
  pickGroup: 'all', terrain: store.get('terrain', true), buildings: store.get('buildings', true), labels: store.get('labels', true),
};
// 已移除的視角（例如舊的「車頭」）存在瀏覽器裡時，改回預設
if (!VIEWS.some(v => v.id === S.view)) S.view = 'persp';
const curMin = () => minOfDay(S.simMs);
const lookHour = () => S.tod === 'auto' ? curMin() / 60 : TOD_FIXED[S.tod];
const lookWx = () => S.wx === 'auto' ? (S.realWx ? S.realWx.wx : 'clear') : S.wx;

/* ---------- 地圖樣式 ---------- */
const COUNTIES_GEOJSON = {
  type: 'FeatureCollection',
  features: GEO.c.map(c => ({ type: 'Feature', properties: { name: c.n }, geometry: { type: 'MultiPolygon', coordinates: c.r.map(r => {
    const ring = []; let qx = r[0], qy = r[1];
    for (let i = 0; i < r.length; i += 2) { if (i) { qx += r[i]; qy += r[i + 1]; } ring.push([qx * GEO.q, qy * GEO.q]); }
    ring.push(ring[0]);
    return [ring];
  }) } })),
};
S.P = paletteAt(lookHour(), lookWx());
const P0 = S.P;
const NAME = ['coalesce', ['get', 'name:zh-Hant'], ['get', 'name:zh'], ['get', 'name']];
const DEM = { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 13, encoding: 'terrarium' };
// 地形與山影只用在大範圍視野：手機上把每張高程圖當成 512 像素，同一個畫面只抓約四分之一張數（每張約 100 KB）
// 山影同理；只有電腦開「高」畫質時維持原本的精細度
const DEM_LITE = matchMedia('(pointer: coarse)').matches || store.get('quality', 'low') !== 'high';
const DEM_TERRAIN = { ...DEM, tileSize: DEM_LITE ? 512 : 256 };
const railColor = P => ['case', ['==', ['get', 'color'], ''], P.tra, ['get', 'color']];
// 近看時路線色帶就在高架橋正下方：漸漸換成深色，當成橋的影子（彩色的帶子落在地上很怪）
const railShade = P => ['interpolate', ['linear'], ['zoom'], 15, railColor(P), 16.2, P.lit ? '#04070C' : '#2B3036'];
/* 道路寬度（公尺）：OpenMapTiles 沒有車道數，依道路等級估；z14 以上換算成像素（台灣緯度一公尺約 2^z/71500 像素） */
const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'];
const ROAD_F = ['all', ['in', ['get', 'class'], ['literal', ROAD_CLASSES]], ['!=', ['get', 'brunnel'], 'tunnel']];
const ROAD_M = ['match', ['get', 'class'], 'motorway', 26, 'trunk', 20, 'primary', 16, 'secondary', 12, 'tertiary', 9, 'minor', 6, 4];
function roadW(extra) {
  const m = extra ? ['+', ROAD_M, extra] : ROAD_M;
  return ['interpolate', ['exponential', 2], ['zoom'],
    8, ['match', ['get', 'class'], ['motorway', 'trunk'], 0.8, ['service', 'minor'], 0, 0.4],
    13, ['match', ['get', 'class'], ['motorway', 'trunk'], 2.6, ['primary', 'secondary'], 1.6, ['service'], 0.3, 0.9],
    14, ['*', m, 0.229], 20, ['*', m, 14.66]];
}
const STYLE = {
  version: 8,
  // 關掉 MapLibre 預設 0.3 秒的樣式漸變：任何一個圖層改顏色，地圖都會把光源、天空也重新排一次漸變；
  // 流動虛線每秒換好幾次樣式，漸變永遠做不完，地圖因此停不下來、每秒重畫 60 次（手機發燙的主因）。
  // 本站的日夜顏色本來就是每幾分鐘一小步慢慢換，不需要這個漸變。
  transition: { duration: 0, delay: 0 },
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
    dem: DEM_TERRAIN, demhs: { ...DEM, maxzoom: 11, tileSize: DEM_LITE ? 512 : 256 }, // 山影近看幾乎看不到：最多讀到 zoom 11，再近就放大使用，跟拍時不再一路下載高程圖
    land: { type: 'geojson', data: COUNTIES_GEOJSON },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': P0.sea } },
    { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': P0.land } },
    { id: 'wood', type: 'fill', source: 'omt', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest']]], paint: { 'fill-color': P0.wood, 'fill-opacity': 0.6 } },
    { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', minzoom: 12, paint: { 'fill-color': P0.wood, 'fill-opacity': 0.55 } },
    { id: 'grass', type: 'fill', source: 'omt', 'source-layer': 'landcover', minzoom: 13, filter: ['in', ['get', 'class'], ['literal', ['grass', 'farmland']]], paint: { 'fill-color': P0.wood, 'fill-opacity': 0.35 } },
    { id: 'hills', type: 'hillshade', source: 'demhs', maxzoom: 12, paint: { 'hillshade-shadow-color': P0.hsShadow, 'hillshade-highlight-color': P0.hsHigh, 'hillshade-accent-color': P0.hsAccent, 'hillshade-exaggeration': 0.55 } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': P0.water } },
    // 海岸：淺水的青綠色一圈，貼著陸地再一條白色浪花帶（模糊的線，拉近才變寬）
    { id: 'shore-shallow', type: 'line', source: 'omt', 'source-layer': 'water', minzoom: 7, filter: ['==', ['get', 'class'], 'ocean'],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#6FC2C8', 'line-opacity': 0.45, 'line-width': ['interpolate', ['exponential', 1.7], ['zoom'], 7, 2, 12, 14, 16, 90], 'line-blur': ['interpolate', ['exponential', 1.7], ['zoom'], 7, 2, 12, 12, 16, 70] } },
    { id: 'shore-foam', type: 'line', source: 'omt', 'source-layer': 'water', minzoom: 9, filter: ['==', ['get', 'class'], 'ocean'],
      layout: { 'line-join': 'round' },
      paint: { 'line-color': '#F4F8F6', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 10.5, 0.8], 'line-width': ['interpolate', ['exponential', 1.7], ['zoom'], 9, 1, 12, 4, 16, 26], 'line-blur': ['interpolate', ['exponential', 1.7], ['zoom'], 9, 0.5, 12, 2.5, 16, 14] } },
    { id: 'county', type: 'line', source: 'land', paint: { 'line-color': P0.edge, 'line-width': 0.8, 'line-opacity': 0.6 } },
    // 道路：遠看是細線；拉近（z14 以上）照道路等級換成真實路寬（公尺），外面一圈路緣，再近畫上白色標線
    { id: 'road-case', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 14, filter: ROAD_F,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': P0.edge, 'line-width': roadW(1.6), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 0.9] } },
    { id: 'roads', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 8, filter: ROAD_F,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': P0.road, 'line-width': roadW(0), 'line-opacity': 0.85 } },
    { id: 'road-mark', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 16,
      filter: ['all', ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]], ['!=', ['get', 'brunnel'], 'tunnel']],
      paint: { 'line-color': '#F4F1E6', 'line-dasharray': [3, 3],
        'line-width': ['interpolate', ['exponential', 2], ['zoom'], 16, 0.6, 20, 3], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0, 16.8, 0.75] } },
    { id: 'buildings', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 13.5,
      paint: { 'fill-extrusion-color': P0.bld, 'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0], 'fill-extrusion-opacity': 0.32, 'fill-extrusion-vertical-gradient': false } },
    // 透視感：半透明建築加上貼地的輪廓線
    { id: 'bld-edge', type: 'line', source: 'omt', 'source-layer': 'building', minzoom: 14,
      paint: { 'line-color': P0.bldEdge, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.5, 18, 1.4], 'line-opacity': 0.85 } },
    // 近看時的城市小細節：店家、廟宇、學校等地標（路名不畫：貼在地上很雜，跟拍時也擋畫面）
    { id: 'poi', type: 'symbol', source: 'omt', 'source-layer': 'poi', minzoom: 16.5, filter: ['has', 'name'],
      layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': 10.5, 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'] },
      paint: { 'text-color': P0.label, 'text-halo-color': P0.halo, 'text-halo-width': 1.5, 'text-opacity': 0.92 } },
    { id: 'places', type: 'symbol', source: 'omt', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
      layout: { 'text-field': NAME, 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11, 12, 15], 'text-letter-spacing': 0.15 },
      paint: { 'text-color': P0.label, 'text-halo-color': P0.halo, 'text-halo-width': 1.6, 'text-opacity': 0.92 } },
  ],
};

/* ---------- 真實地圖（衛星影像底圖） ----------
   參考軌島的「衛星」外觀：把插畫風的陸地、森林、水面、道路換成真實的航空與衛星照片，
   鐵道、車站、列車、3D 模型與地名照舊疊在上面。影像用 Esri World Imagery（沒有浮水印）；
   內政部國土測繪中心的正射影像比較清楚但印有浮水印，網址加 ?sat=nlsc 才用。兩者都是公開圖磚，不需要金鑰。 */
const SAT_SRC = {
  nlsc: { type: 'raster', tiles: ['https://wmts.nlsc.gov.tw/wmts/PHOTO2/default/GoogleMapsCompatible/{z}/{y}/{x}'], tileSize: 256, minzoom: 7, maxzoom: 19,
    attribution: '影像 © 內政部國土測繪中心', bounds: [118.0, 21.8, 122.2, 26.5] },
  esri: { type: 'raster', tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], tileSize: 256, maxzoom: 19,
    attribution: '影像 © Esri, Maxar, Earthstar Geographics' },
};
/* Esri 在山區、海岸（例如蘇花）高倍率常沒有影像，會回一張灰底寫「Map data not yet available」的圖。
   近看用的衛星圖磚改走 esrifb://：加 blankTile=false 讓缺的圖磚回 404，缺就往上一級找（最多 6 級），
   找到後裁出對應的那一塊放大，畫面上是稍糊的真實照片而不是一格格的提示字 */
const ESRI_TILE = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/';
const esriParents = new Map();
function esriBlob(z, y, x, signal) {
  const k = z + '/' + y + '/' + x;
  let p = esriParents.get(k);
  if (!p) {
    p = fetch(ESRI_TILE + k + '?blankTile=false', { signal, mode: 'cors' }).then(r => r.ok && r.status !== 204 ? r.blob() : null).catch(e => { esriParents.delete(k); if (e && e.name === 'AbortError') throw e; return null; });
    esriParents.set(k, p); if (esriParents.size > 160) esriParents.delete(esriParents.keys().next().value);
  }
  return p;
}
if (window.maplibregl && maplibregl.addProtocol) maplibregl.addProtocol('esrifb', async (params, ac) => {
  const [z, y, x] = params.url.slice('esrifb://'.length).split('/').map(Number);
  for (let d = 0; d <= 6 && z - d >= 0; d++) {
    // 只有自己這一格會被取消；上一級的圖磚別的格子也在用，不跟著取消
    const b = await esriBlob(z - d, y >> d, x >> d, d ? undefined : ac.signal);
    if (!b || b.size < 200) continue;
    if (!d) return { data: await b.arrayBuffer() };
    const img = await createImageBitmap(b), n = 1 << d, sz = img.width / n;
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    const g = cv.getContext('2d'); g.imageSmoothingQuality = 'high';
    g.drawImage(img, (x % n) * sz, (y % n) * sz, sz, sz, 0, 0, 256, 256); img.close && img.close();
    const out = cv.convertToBlob ? await cv.convertToBlob({ type: 'image/jpeg', quality: 0.86 }) : await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.86));
    return { data: await out.arrayBuffer() };
  }
  throw new Error('沒有衛星影像 ' + z + '/' + y + '/' + x);
});
if (window.maplibregl && maplibregl.addProtocol) SAT_SRC.esri.tiles = ['esrifb://{z}/{y}/{x}'];
// 插畫風才有的圖層：真實地圖時隱藏
const ART_LAYERS = ['wood', 'park', 'grass', 'hills', 'water', 'shore-shallow', 'shore-foam', 'road-case', 'roads', 'road-mark', 'buildings', 'bld-edge'];
const Basemap = {
  pref: ['real', 'land'].includes(store.get('basemap', 'art')) ? store.get('basemap', 'art') : 'art',
  src: null, failed: false,
  get real() { return this.pref === 'real'; },
  get land() { return this.pref === 'land'; },
  // 依時間與天氣調暗：夜裡照片壓暗、陰雨天降低飽和度，跟原本的光線系統一致
  paint(P, W) {
    const bmax = Math.max(0.28, Math.min(1, 1.15 - P.glow * 1.4)) * (1 - (W.dark || 0) * 0.5);
    return { 'raster-brightness-max': bmax, 'raster-saturation': -0.1 - (W.grey || 0) * 0.5 - (P.lit ? 0.25 : 0), 'raster-contrast': P.lit ? 0.1 : 0.05, 'raster-fade-duration': 150 };
  },
  ensure() {
    if (this.src || !map) return;
    // 國土測繪中心的正射影像有「NLSC 2023」浮水印，預設改用 Esri；網址加 ?sat=nlsc 仍可切回
    this.src = this.failed || new URLSearchParams(location.search).get('sat') !== 'nlsc' ? 'esri' : 'nlsc';
    // 高解析度螢幕（手機、Retina）用 256 的圖磚會糊：宣告成 128，MapLibre 就會抓高一級、一個圖磚像素對到一個實體像素附近
    map.addSource('sat', { ...SAT_SRC[this.src], tileSize: (window.devicePixelRatio || 1) >= 1.5 ? 128 : 256 });
    // 國土測繪中心只涵蓋台灣：外圍（外海、離島以外）放一層 Esri 當底
    if (this.src === 'nlsc' && !map.getSource('sat-world')) map.addSource('sat-world', { ...SAT_SRC.esri, maxzoom: 9 });
    const before = map.getLayer('county') ? 'county' : undefined;
    if (map.getSource('sat-world')) map.addLayer({ id: 'sat-world', type: 'raster', source: 'sat-world', maxzoom: 10 }, before);
    map.addLayer({ id: 'sat', type: 'raster', source: 'sat' }, before);
  },
  // 國土測繪中心的圖磚讀不到（例如瀏覽器擋跨網域）：換成 Esri
  fail() {
    if (this.failed || this.src !== 'nlsc') return;
    this.failed = true; console.warn('國土測繪中心影像讀不到，改用 Esri 衛星影像');
    for (const l of ['sat', 'sat-world']) try { map.removeLayer(l); } catch {}
    for (const s of ['sat', 'sat-world']) try { map.removeSource(s); } catch {}
    this.src = null; this.apply();
  },
  /* 地景：參考軌島的「地景」外觀。用自然的顏色畫森林、農田、城鎮、水面，山影加深、開 3D 地形；
     入夜後城鎮與道路亮起暖色燈光，從高處看就是一片夜景 */
  ensureLand() {
    if (!map || map.getLayer('urban')) return;
    // 地面底色：低解析度（最多 z13）的衛星照片放大使用，刻意糊掉只取顏色，
    // 遠看田野、山林、河床都有真實的色塊變化，上面再疊向量的道路、水面、建築與樹
    if (!map.getSource('sat-soft')) map.addSource('sat-soft', { ...SAT_SRC.esri, maxzoom: 13 });
    map.addLayer({ id: 'sat-soft', type: 'raster', source: 'sat-soft', paint: { 'raster-opacity': 0.9, 'raster-saturation': 0.1, 'raster-contrast': 0.05, 'raster-fade-duration': 200, 'raster-resampling': 'linear' } }, 'wood');
    map.addLayer({ id: 'urban', type: 'fill', source: 'omt', 'source-layer': 'landuse', minzoom: 8,
      filter: ['in', ['get', 'class'], ['literal', ['residential', 'commercial', 'industrial', 'retail', 'suburb', 'neighbourhood', 'quarter']]],
      paint: { 'fill-color': '#C9C1B4', 'fill-opacity': 0.75 } }, 'hills');
    map.addLayer({ id: 'road-lights', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 8,
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#FFB257', 'line-opacity': 0,
        'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 8, ['match', ['get', 'class'], ['motorway', 'trunk'], 2.2, 1], 14, ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], 7, 4], 18, 26],
        'line-blur': ['interpolate', ['linear'], ['zoom'], 8, 1.5, 14, 4, 18, 10] } }, 'buildings');
  },
  look(P, W, set) {
    // 夜的程度：白天 0、深夜 1（黃昏、清晨在中間）
    const n = Math.max(0, Math.min(1, (P.glow - 0.15) / 0.45)), wet = (W.grey || 0);
    const c = (day, night, k) => mixHex(mixHex(day, night, n), P[k] || day, 0.22 + wet * 0.3);
    set('bg', 'background-color', c('#2E5D7E', '#040A12', 'sea'));
    set('land', 'fill-color', c('#B9BE95', '#0E1418', 'land'));
    set('county', 'line-color', c('#8E9474', '#1A232B', 'edge'));
    set('wood', 'fill-color', c('#4F7344', '#0A140F', 'wood')); set('wood', 'fill-opacity', 0.35);
    // 衛星底色：入夜後跟著壓暗；林地、草地、城鎮的顏色只薄薄一層幫照片調色
    { const sp = Basemap.paint(P, W); set('sat-soft', 'raster-brightness-max', sp['raster-brightness-max'] * 0.95); set('sat-soft', 'raster-saturation', sp['raster-saturation'] + 0.2); }
    set('park', 'fill-color', c('#6E9258', '#0C1711', 'wood'));
    set('grass', 'fill-color', c('#A6B97E', '#121A14', 'wood')); set('grass', 'fill-opacity', 0.25);
    set('water', 'fill-color', c('#3C6D90', '#06111D', 'water'));
    set('urban', 'fill-color', c('#CBC3B5', '#3A2A1A', 'land')); set('urban', 'fill-opacity', 0.3 + n * 0.5);
    // 柏油路：深灰路面、淺色路緣；入夜後路面靠路燈的暖光
    set('roads', 'line-color', c('#5F6368', '#2A241E', 'road')); set('road-case', 'line-color', c('#C9C6BC', '#1C1A17', 'edge'));
    set('road-mark', 'line-opacity', ['interpolate', ['linear'], ['zoom'], 16, 0, 16.8, 0.8 - n * 0.5]);
    set('road-lights', 'line-opacity', n * 0.85 * (1 - wet * 0.3));
    set('hills', 'hillshade-exaggeration', 0.85);
    set('hills', 'hillshade-shadow-color', mixHex('#2B3A2C', '#000000', n));
    set('hills', 'hillshade-highlight-color', mixHex('#FFF6DE', '#1E2A36', n));
    set('hills', 'hillshade-accent-color', mixHex('#4A5A3E', '#05090D', n));
  },
  apply() {
    if (!map || !S.mapReady) return;
    const real = this.real, land = this.land, vis = on => on ? 'visible' : 'none';
    if (real) this.ensure();
    if (land) this.ensureLand();
    for (const l of ['sat', 'sat-world']) try { map.setLayoutProperty(l, 'visibility', vis(real)); } catch {}
    for (const l of ['urban', 'road-lights', 'sat-soft']) try { map.setLayoutProperty(l, 'visibility', vis(land)); } catch {}
    // 地景模式的山影在省電畫質也開（山影本身不貴，貴的是 3D 地形）
    for (const l of ART_LAYERS) try { map.setLayoutProperty(l, 'visibility', vis(!real && (l !== 'hills' || !Quality.low || land) && (!/^b/.test(l) || S.buildings))); } catch {}
    if (!land) try { map.setPaintProperty('hills', 'hillshade-exaggeration', 0.55); map.setPaintProperty('wood', 'fill-opacity', 0.6); map.setPaintProperty('grass', 'fill-opacity', 0.35); } catch {}
    try { City.sync(); } catch {}
    document.body.classList.toggle('realmap', real);
    document.body.classList.toggle('landmap', land);
    syncTerrain(true);
    applyLook(true);
  },
  set(v) { this.pref = ['real', 'land'].includes(v) ? v : 'art'; store.set('basemap', this.pref); this.render(); this.apply(); },
  render() { for (const b of document.querySelectorAll('#baserow button')) b.setAttribute('aria-pressed', String(b.dataset.v === this.pref)); },
};

/* ---------- 路線與車站資料 ---------- */
function lineCoords(L) {
  const out = [], joints = [];
  for (let i = 1; i < L.nodes.length; i++) {
    const a = L.nodes[i - 1], b = L.nodes[i], s = segGeom(a, b);
    const seg = s ? (s.rev ? s.g.coords.slice().reverse() : s.g.coords) : [[a.lon, a.lat], [b.lon, b.lat]];
    if (out.length) joints.push(out.length - 1);
    out.push(...(out.length ? seg.slice(1) : seg));
  }
  return smoothJoints(out, joints);
}
/* 車站接點常有幾公尺的錯位：跟列車用一樣的前後 25 公尺三角加權平均，把接點附近重新取樣，軌道與列車才會疊在一起 */
function smoothJoints(coords, joints) {
  if (!joints.length) return coords;
  const pts = coords.map(([lon, lat]) => proj(lat, lon)), cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const tot = cum[cum.length - 1];
  const at = d => {
    d = Math.max(0, Math.min(tot, d));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const t = (d - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * t, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * t];
  };
  const sm = d => { let x = 0, y = 0; SMOOTH_W.forEach((w, i) => { const q = at(d + (i - 5) * SMOOTH_STEP); x += q[0] * w; y += q[1] * w; }); return [x / SMOOTH_SUM, y / SMOOTH_SUM]; };
  const W = 0.05, out = [], done = new Set();
  let j = 0;
  for (let i = 0; i < pts.length; i++) {
    while (j < joints.length && cum[joints[j]] + W <= cum[i]) j++;
    const dj = j < joints.length ? cum[joints[j]] : Infinity;
    if (cum[i] > dj - W) {
      if (!done.has(j)) { done.add(j); for (let d = dj - W; d <= dj + W + 1e-9; d += SMOOTH_STEP) out.push(unproj(...sm(d))); }
      continue;
    }
    out.push(coords[i]);
  }
  return out;
}
function railsGeoJSON() {
  return { type: 'FeatureCollection', features: LINES.filter(L => L.nodes && L.nodes.length > 1).map(L => ({ type: 'Feature',
    properties: { sys: L.sys, g: sysGroup(L.sys), color: L.sys === 'TRA' ? '' : L.color, name: L.name },
    geometry: { type: 'LineString', coordinates: lineCoords(L) } })) };
}
const MAJOR = new Set('基隆 台北 桃園 新竹 苗栗 台中 彰化 嘉義 台南 高雄 屏東 台東 花蓮 宜蘭 瑞芳 蘇澳新 新左營 斗六 玉里 枋寮 潮州'.split(' '));
function stationsGeoJSON() {
  return { type: 'FeatureCollection', features: NODES.map(n => ({ type: 'Feature', id: n.id,
    properties: { id: n.id, name: n.sys === 'THSR' ? '高鐵' + n.name : n.name, g: sysGroup(n.sys), rank: n.sys === 'THSR' ? 1 : n.sys === 'TRA' ? (MAJOR.has(n.name) ? 1 : TZE_STOPS.has(n.name) ? 2 : 3) : 3 },
    geometry: { type: 'Point', coordinates: [n.lon, n.lat] } })) };
}

/* ---------- 地圖 ---------- */
let map = null;
const TAIWAN = { center: [120.95, 23.65], zoom: 6.7, pitch: 35, bearing: -8 };
const EMPTY = { type: 'FeatureCollection', features: [] };
const CAR_ZOOM = 14.5;
const COARSE = matchMedia('(pointer: coarse)').matches;
/* ---------- 畫質：省電（預設）／高 ----------
   省電：動畫手機每秒 30 格、電腦 60 格（120Hz 手機原本會畫到每秒 120 次）、像素比 1、不開地形與山影、
         背景車廂列數減半、不畫建築立面與月台旅客。
   高：完整效果、不限幀率，想看完整畫面的人自己在 ⚙ 打開。 */
const Quality = {
  pref: store.get('quality', 'low') === 'high' ? 'high' : 'low',
  get level() { return this.pref; },
  get low() { return this.pref === 'low'; },
  // 手機省電限每秒 30 格；電腦螢幕大、靠滑鼠操作，30 格看起來一頓一頓，所以電腦省電只限 60 格（擋掉 120／144Hz 螢幕多畫的格數）
  get fps() { return this.low ? (COARSE ? 30 : 60) : 0; },
  // 手機螢幕是 3 倍像素，像素比 1 會讓文字和模型邊緣糊成一片；省電模式在手機上也至少用 1.5
  get pixelRatio() { return Math.max(1, Math.min(window.devicePixelRatio || 1, this.low ? (COARSE ? 1.5 : 1) : 2) * this.scale); },
  // 自動降解析度：顯示卡跟不上（實際每秒畫不到目標格數）時把像素比往下調一階，跑得動了再慢慢調回來
  scale: 1,
};
/* 自動畫質：畫面一直在動（跟車、巡航，每一格都要重畫）時，量相鄰兩格的間隔。間隔長期超過目標的 1.4 倍
   （實際每秒格數不到目標的七成），代表顯示卡已經滿載（手機會一直發燙、畫面一頓一頓），就降一階像素比；
   連續一分鐘都跑滿目標，再升回一階。列車停站、畫面靜止時本來就不重畫，不算。像素比最低 1，不會糊掉 */
const AutoQ = {
  sum: 0, n: 0, t0: 0, last: 0, prev: false, good: 0, upAt: -1e9, lock: false,
  STEPS: [1, 0.85, 0.7],
  // 每個限幀後的格子呼叫一次；busy：這一格有重畫
  tick(now, busy) {
    const dt = now - this.last, prev = this.prev; this.last = now; this.prev = busy;
    const want = 1000 / (Quality.fps || 60);
    if (!busy || document.hidden) return;
    if (!this.t0) { this.t0 = now; this.sum = 0; this.n = 0; return; }
    if (prev && dt < 1000) { this.sum += dt; this.n++; } // 前一格也有重畫才算（中間停過、切到背景的不算）
    // 至少 4 秒、20 格才判斷；很慢的裝置（每秒不到 5 格）就繼續累積到夠為止
    if (now - this.t0 < 4000 || this.n < 20) return;
    const avg = this.sum / this.n;
    this.t0 = now; this.sum = 0; this.n = 0;
    const i = this.STEPS.indexOf(Quality.scale);
    // 調回去不到半分鐘又跟不上：這台裝置就停在低一階，不再來回切換（解析度忽高忽低反而看得出來）
    if (avg > want / 0.7 && i < this.STEPS.length - 1) { this.good = 0; if (now - this.upAt < 30e3) this.lock = true; this.set(this.STEPS[i + 1]); }
    else if (avg < want * 1.1 && i > 0 && !this.lock) { if (++this.good >= 15) { this.good = 0; this.upAt = now; this.set(this.STEPS[i - 1]); } }
    else this.good = 0;
  },
  set(v) {
    const before = Quality.pixelRatio; Quality.scale = v;
    if (Quality.pixelRatio !== before) try { map.setPixelRatio(Quality.pixelRatio); } catch {}
    if (PERF) perfMark('自動畫質：像素比 ' + Quality.pixelRatio.toFixed(2));
  },
};
const maxCarTrains = () => (COARSE ? 8 : 18) / (Quality.low ? 2 : 1); // 同時畫成車廂的列車上限（跟拍的列車另計）
const liveTrains = () => Quality.low ? 3 : COARSE ? 5 : 8; // 其中每一格都更新的列數
// 幀率上限：同一格（同一個時間戳）裡主迴圈與飛機共用一個判斷，被跳過的格什麼都不送給地圖，地圖也就不重畫
const Pace = { at: -1, ok: true, last: -1e9 };
function paceOk(now) {
  if (now !== Pace.at) {
    Pace.at = now;
    const fps = Quality.fps;
    Pace.ok = !fps || now - Pace.last >= 1000 / fps - 4;
    if (Pace.ok) Pace.last = now;
  }
  return Pace.ok;
}
const DOT = COARSE ? 1.35 : 1; // 手機上列車圓點放大 // 這個縮放以上把列車畫成一節節車廂
/* ---------- 列車 3D 圖層：車廂、旅客的 3D 模型直接交給 WebGL 畫 ----------
   每節車廂、每位旅客都是 models.js 做好的網格（只上傳一次），加上一個位置矩陣。
   更新時只重算矩陣，不必重算三角形；鏡頭和車身一定是同一格的位置。 */
const TrainGL = {
  // 每組各自一份清單：背景車廂、跟拍的列車、附近的列車、月台旅客
  groups: { cars: { minz: CAR_ZOOM }, focus: { minz: CAR_ZOOM }, near: { minz: CAR_ZOOM }, people: { minz: 16 } },
  gl: null, meshes: new Map(),
  set(name, list) {
    const g = this.groups[name];
    if (!list.length && !g.f) return; // 已經是空的：不用重畫
    g.f = list.length ? list : null;
    if (map) map.triggerRepaint();
  },
  has(name) { return !!this.groups[name].f; },
  /* 不會動的場景（車站、城市）：整片合成一個網格，換新的時候把舊的從顯示卡刪掉 */
  statics: new Map(),
  setStatic(name, data, ll) {
    const old = this.statics.get(name);
    if (old && old.mesh && this.gl) old.mesh.bufs.forEach(b => this.gl.deleteBuffer(b));
    this.statics.delete(name);
    if (data && data.n && this.gl) this.statics.set(name, { mesh: GL3D.upload(this.gl, data), m: GL3D.local(ll) });
    if (map) map.triggerRepaint();
  },
  mesh(it) {
    let m = this.meshes.get(it.key);
    if (!m) { m = GL3D.upload(this.gl, it.make()); this.meshes.set(it.key, m); if (this.meshes.size > 400) this.trim(); }
    return m;
  },
  // 模型太多（換了很多種車、日夜切換）時，把目前沒在畫的刪掉
  trim() {
    const used = new Set(); for (const g of Object.values(this.groups)) for (const it of g.f || []) used.add(it.key);
    for (const [k, m] of this.meshes) if (!used.has(k)) { m.bufs.forEach(b => this.gl.deleteBuffer(b)); this.meshes.delete(k); }
  },
  // 點選：沿著畫出來的列車每節車廂取一點投到螢幕上，找最近的一列
  pick(pt) {
    if (!map || map.getZoom() < CAR_ZOOM) return null;
    const m = curMin(), list = [S.follow, ...(S.nearby || []), ...(this.bg || [])];
    let best = null, bd = 18;
    for (const t of list) {
      const pos = t && tripPos(t, m); if (!pos) continue;
      const L = liveryOf(t), step = (L.len + L.gap) / 1000;
      for (let i = 0; i < L.n; i++) {
        const p = trackPoint(t, pos.km - step * (i + 0.5)), q = map.project(unproj(p.x, p.y)), d = Math.hypot(q.x - pt.x, q.y - pt.y);
        if (d < bd) { bd = d; best = t; }
      }
    }
    return best;
  },
  layer: {
    id: 'trains3d', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) { TrainGL.gl = gl; TrainGL.meshes.clear(); TrainGL.statics.clear(); },
    onRemove() { TrainGL.gl = null; TrainGL.meshes.clear(); TrainGL.statics.clear(); },
    render(gl, matrix) {
      const T = TrainGL, z = map.getZoom();
      const live = Object.values(T.groups).filter(g => g.f && z >= g.minz), st = T.statics.get('stations'), tk = T.statics.get('track');
      if (!live.length && !st && !tk) return;
      const p = GL3D.begin(gl);
      if (z >= FACADE_ZOOM) for (const s of [st, tk]) if (s) GL3D.draw(gl, p, s.mesh, matrix, s.m);
      for (const g of live) for (const it of g.f) GL3D.draw(gl, p, T.mesh(it), matrix, it.m);
    },
  },
  // 城市建築、行道樹、路燈：畫在列車之後、半透明，隔著大樓也看得到列車
  cityLayer: {
    id: 'city3d', type: 'custom', renderingMode: '3d',
    render(gl, matrix) {
      const c = TrainGL.statics.get('city');
      if (!c || !S.buildings || map.getZoom() < FACADE_ZOOM) return;
      const p = GL3D.begin(gl);
      GL3D.xray(gl, p, GL3D.focusClip(matrix)); // 擋在列車前面的建築挖掉
      GL3D.draw(gl, p, c.mesh, matrix, c.m);
      gl.disable(gl.BLEND);
    },
  },
};
// Blender 模型下載好了：把用舊模型建的快取丟掉，下一格重建
Blend.onload(name => {
  const gl = TrainGL.gl;
  if (gl) for (const m of TrainGL.meshes.values()) m.bufs.forEach(b => gl.deleteBuffer(b));
  TrainGL.meshes.clear();
  if (name === 'props' || name === 'people') try { Facade.reset(); } catch {}
  if (map) map.triggerRepaint();
});
// 4x4 矩陣相乘（雙精度，避免墨卡托座標在單精度下抖動）
function PlaneGLmul(a, b) { const o = new Float64Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let v = 0; for (let k = 0; k < 4; k++) v += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = v; } return o; }
function initMap() {
  if (!window.maplibregl) { $('#intro p').textContent = '地圖元件載入失敗，請確認網路連線後重新整理。'; return; }
  map = new maplibregl.Map({
    container: 'map', style: STYLE, ...TAIWAN, maxPitch: 85, attributionControl: false,
    localIdeographFontFamily: "'Noto Sans TC','PingFang TC','Microsoft JhengHei',sans-serif",
    fadeDuration: 0,
    antialias: true, // 多重取樣抗鋸齒：3D 模型的邊緣（軌道、月台、車廂）移動時不會一直閃爍、看起來像在抖
    pixelRatio: Quality.pixelRatio, // 手機 3 倍像素太耗效能
  });
  /* 地圖自己的重繪也要限幀：主迴圈雖然只在限幀的格子送資料，但背景執行緒送回的列車圖磚、圖磚載入等
     會在被跳過的格子再觸發一次重畫，手機「每秒 30 格」實際上畫了 60 格。這裡太早的重畫一律延到下一個可以畫的格子。
     使用者拖曳、縮放、鏡頭飛行（isMoving）時放寬到每秒 60 格，手感不變 */
  {
    const draw = map._render;
    let at = -1e9;
    map._render = function (ts) {
      const now = ts || performance.now(), fps = Quality.fps && (this.isMoving() ? Math.max(Quality.fps, 60) : Quality.fps);
      if (ts && fps && now - at < 1000 / fps - 4) { this.triggerRepaint(); return this; } // ts 為 0 是 map.redraw()（主迴圈已限幀）
      at = now;
      return draw.call(this, ts);
    };
  }
  map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap 貢獻者 · OpenFreeMap · 地形 Mapzen／AWS · 天氣 Open-Meteo' }), 'bottom-right');
  // 用 style.load 而非 load：外部圖磚失敗時 load 不會觸發，仍要畫出鐵道與列車
  map.once('style.load', () => {
    // 手機上版權列預設收起（點 ⓘ 可展開）
    if (matchMedia('(max-width: 640px)').matches) setTimeout(() => { const el = document.querySelector('.maplibregl-ctrl-attrib'); if (el) el.classList.remove('maplibregl-compact-show'); }, 300);
    syncTerrain(true);
    map.addSource('rails', { type: 'geojson', data: railsGeoJSON() });
    map.addLayer({ id: 'rail-glow', type: 'line', source: 'rails', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': railColor(P0), 'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4, 12, 9, 16, 18], 'line-blur': ['interpolate', ['linear'], ['zoom'], 6, 3, 14, 8], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 13, P0.glow * 0.5, 16, 0] } });
    map.addLayer({ id: 'rail', type: 'line', source: 'rails', layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': railShade(P0), 'line-blur': ['interpolate', ['exponential', 2], ['zoom'], 15.5, 0, 17, 5, 20, 40],
        // 近看時畫成約 10 公尺寬的雙線道床（全線高架後就是橋下的影子，近看淡掉）
        'line-width': ['interpolate', ['exponential', 2], ['zoom'], 6, ['case', ['==', ['get', 'sys'], 'THSR'], 1.6, ['==', ['get', 'g'], 'mrt'], 1.1, 1], 12, 2.6, 15, 5, 16, 9, 22, 590],
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 15, 1, 16.5, 0.32, 19, 0.22] } });
    map.addSource('stations', { type: 'geojson', data: stationsGeoJSON() });
    map.addLayer({ id: 'st-dot', type: 'circle', source: 'stations',
      filter: ['any', ['<=', ['get', 'rank'], 1], ['all', ['<=', ['get', 'rank'], 2], ['>=', ['zoom'], 9]], ['>=', ['zoom'], 11.5]],
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, 2, 14, 5], 'circle-color': '#0B1118', 'circle-stroke-color': '#EEF3F6', 'circle-stroke-width': 1.3, 'circle-pitch-alignment': 'map', 'circle-opacity': ['interpolate', ['linear'], ['zoom'], 15, 1, 16, 0], 'circle-stroke-opacity': ['interpolate', ['linear'], ['zoom'], 15, 1, 16, 0] } });
    map.addLayer({ id: 'st-label', type: 'symbol', source: 'stations',
      filter: ['any', ['all', ['<=', ['get', 'rank'], 1], ['>=', ['zoom'], 7.2]], ['all', ['<=', ['get', 'rank'], 2], ['>=', ['zoom'], 10]], ['>=', ['zoom'], 12.5]],
      layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': ['interpolate', ['linear'], ['zoom'], 7, 12, 14, 15, 18, 20], 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-letter-spacing': 0.1, visibility: S.labels ? 'visible' : 'none' },
      paint: { 'text-color': '#EEF3F6', 'text-halo-color': 'rgba(5,10,18,.85)', 'text-halo-width': 1.6 } });
    map.addSource('trains', { type: 'geojson', data: EMPTY });
    map.addSource('lights', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'train-halo', type: 'circle', source: 'trains', maxzoom: 15,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, ['case', ['get', 'sel'], 14, 6], 13, ['case', ['get', 'sel'], 26, 14]], 'circle-color': ['get', 'color'], 'circle-blur': 1, 'circle-opacity': P0.glow + 0.15, 'circle-pitch-alignment': 'map' } });
    // 車廂（背景、跟拍、附近）與月台旅客：自訂 WebGL 圖層，見 TrainGL
    map.addLayer(TrainGL.layer);
    // 車頭燈（暖白）與尾燈（紅）：照在地上的光暈，放在車廂與建築這些 3D 圖層底下，
    // 被車身、建築擋住的部分就看不到，不會浮在整個畫面最上層
    map.addLayer({ id: 'light-glow', type: 'circle', source: 'lights', minzoom: 11,
      paint: { 'circle-color': ['get', 'c'], 'circle-blur': 1, 'circle-pitch-alignment': 'map',
        'circle-radius': ['interpolate', ['exponential', 1.6], ['zoom'], 11, ['*', 4, ['get', 'k']], 15, ['*', 12, ['get', 'k']], 19, ['*', 60, ['get', 'k']]],
        // 近看時淡掉：光暈貼在地面，列車在十幾公尺高的橋上，斜看會落在離車頭很遠的地方
        'circle-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0, 12, 0.9, 15.5, 0.9, 16.5, 0] } }, 'trains3d');
    // 亮點只在遠看（車廂還是圓點）時畫；近看時車頭本身就有燈
    map.addLayer({ id: 'light-core', type: 'circle', source: 'lights', minzoom: 12, maxzoom: CAR_ZOOM,
      paint: { 'circle-color': '#FFFFFF', 'circle-pitch-alignment': 'map', 'circle-blur': 0.4,
        'circle-radius': ['interpolate', ['exponential', 1.6], ['zoom'], 12, ['*', 1, ['get', 'k']], 16, ['*', 3, ['get', 'k']], 19, ['*', 10, ['get', 'k']]] } }, 'trains3d');
    // 半透明建築要畫在車廂之後：先畫的 3D 圖層會擋住後畫的，這樣隔著建築也看得到列車
    try { map.moveLayer('buildings'); } catch {}
    // 附近的大樓、行道樹、路燈（3D 模型，見 Facade 與 TrainGL.cityLayer）；車站月台、雨棚、高架橋畫在 trains3d 裡
    map.addLayer(TrainGL.cityLayer);
    // 真實建物輪廓、夜景窗燈、地標精模（src/city.js）
    try { City.init(); } catch (e) { console.warn(e); }
    map.addSource('lamps', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'lamp-glow', type: 'circle', source: 'lamps', minzoom: FACADE_ZOOM,
      paint: { 'circle-color': '#FFD48A', 'circle-blur': 1, 'circle-pitch-alignment': 'map', 'circle-opacity': 0,
        'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 16, 6, 20, 90] } }, 'buildings');
    map.on('moveend', () => Facade.soon());
    // 鏡頭不動時，有列車開進附近另一條線也要補畫那條線的高架橋（key 沒變就什麼都不做）
    Sched.every('facade', 4000, () => { if (map.getZoom() >= FACADE_ZOOM) Facade.soon(); });
    // 手機 GPU 撐不住時瀏覽器會收回 WebGL，畫面就停在最後一格；幾秒內沒恢復就重新載入頁面
    let glLost = null;
    map.on('webglcontextlost', () => { clearTimeout(glLost); glLost = setTimeout(() => location.reload(), 3000); });
    map.on('webglcontextrestored', () => { clearTimeout(glLost); glLost = null; });
    map.on('sourcedata', e => { if (e.sourceId === 'omt' && e.isSourceLoaded) { perfMark('底圖圖磚（OpenFreeMap）'); Facade.soon(true); } });
    map.once('idle', () => perfMark('地圖第一次全部畫完（idle）'));
    map.addLayer({ id: 'train', type: 'circle', source: 'trains', maxzoom: CAR_ZOOM + 0.5,
      paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 6, ['case', ['get', 'sel'], 6, ['==', ['get', 'g'], 'mrt'], 2.4 * DOT, 3 * DOT], 12, ['case', ['get', 'sel'], 9, 5.5]],
        'circle-color': ['get', 'color'], 'circle-stroke-color': '#FFFFFF', 'circle-stroke-width': ['case', ['get', 'sel'], 2, 0.6], 'circle-pitch-alignment': 'map' } });
    map.setLayoutProperty('buildings', 'visibility', S.buildings ? 'visible' : 'none');
    map.setLayoutProperty('bld-edge', 'visibility', S.buildings ? 'visible' : 'none');
    for (const l of ['city3d', 'lamp-glow']) map.setLayoutProperty(l, 'visibility', S.buildings ? 'visible' : 'none');
    S.mapReady = true;
    perfMark('地圖樣式就緒');
    try { City.init(); } catch {}
    applyQuality();
    if (Basemap.pref !== 'art') Basemap.apply();
    applyLook(true); pushTrains(true);
    map.on('click', onMapClick);
    for (const l of ['train', 'train-halo', 'st-dot']) {
      map.on('mouseenter', l, () => map.getCanvas().style.cursor = 'pointer');
      map.on('mouseleave', l, () => map.getCanvas().style.cursor = '');
    }
    // 車廂畫在自訂圖層上，滑鼠游標改用 TrainGL.pick 判斷
    let pickAt = 0;
    if (!COARSE) map.on('mousemove', e => { if (map.getZoom() < CAR_ZOOM || performance.now() - pickAt < 100) return; pickAt = performance.now(); const hit = !!TrainGL.pick(e.point); if (hit !== TrainGL.hover) { TrainGL.hover = hit; map.getCanvas().style.cursor = hit ? 'pointer' : ''; } });
  });
  // 使用者自己拖曳、旋轉或縮放時，暫停跟車
  for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) {
    map.on(ev, e => { if (e.originalEvent && S.follow && !S.followPaused) unlockView(); });
  }
  map.on('zoomend', () => syncTerrain());
  map.on('pitchend', () => syncTerrain());
  // 手指一碰地圖就切到自由視角：跟拍時每一格的 jumpTo 會中斷 MapLibre 的手勢，必須在手勢開始前就停下鏡頭
  const box = map.getCanvasContainer();
  // 只是點一下（沒有拖）不算：鏡頭先停住等這一下結束，拖超過 8 像素或第二根手指放上來才切到自由視角。
  // 以前一碰就離開跟拍，手機上想叫出按鈕或不小心碰到畫面，鏡頭就停在原地、列車開走了
  const down = e => {
    if (e.type === 'pointerdown' && e.button > 0 && e.pointerType === 'mouse') return;
    S.touching = true;
    if (!S.follow || S.followPaused) return;
    if (S.hold) { S.hold = null; unlockView(); return; }
    S.hold = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const moved = e => { const h = S.hold; if (h && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 8) { S.hold = null; if (S.follow && !S.followPaused) unlockView(); } };
  const up = () => { S.touching = false; S.hold = null; };
  box.addEventListener('pointerdown', down, true);
  box.addEventListener('pointermove', moved, true);
  box.addEventListener('wheel', e => { if (S.follow && !S.followPaused) unlockView(); }, { capture: true, passive: true });
  addEventListener('pointerup', up); addEventListener('pointercancel', up);
  // 國土測繪中心影像：一張都還沒成功就連續失敗（多半是跨網域被擋）才改用 Esri；外海沒有影像的圖磚失敗不算
  let satErr = 0, satOk = false;
  map.on('sourcedata', e => { if (e.sourceId === 'sat' && e.tile && e.tile.state === 'loaded') satOk = true; });
  map.on('error', e => {
    if (e && e.sourceId === 'sat' && Basemap.src === 'nlsc' && !satOk && ++satErr >= 4) Basemap.fail();
    if (e && e.sourceId === 'trains') { const t = map.getSource('trains'); if (t) t.sent = null; } // 差異更新失敗：下次整份重送
    console.warn('地圖資源載入失敗', e && e.error && e.error.message);
  });
}

/* 3D 地形只用在大範圍視野：近看與跟車時攤平，車廂才會整齊、鏡頭不會被地形推開，也省效能 */
let terrainOn = false;
function syncTerrain(force) {
  if (!map) return;
  const z = map.getZoom();
  // 手機上只要還在跟車（就算手動拉遠）就不開地形：地形加上斜角大範圍視野會把手機 GPU 拖垮
  // 手機的地形只留給看全台、看整個縣市的大範圍：拉近到十多公里寬時，斜看的山區要把很多地形圖磚畫到離屏畫面，
  // 加上進出地形時重新編譯著色器，手機 GPU 會整個卡住（電腦可以放寬到更近）
  // 地景模式：電腦在省電畫質也開地形，而且可以拉得更近看山（手機仍要「高」畫質才開）
  const land = typeof Basemap !== 'undefined' && Basemap.land;
  // 手機在山區拉近、又斜看時（一次要畫幾十張地形加衛星圖磚）會整個卡住：手機門檻再拉遠一點，斜角太大也先關地形
  const [zOn, zOff] = COARSE ? [8.8, 9.4] : land ? [13, 14] : [11.5, 12.5];
  const steep = COARSE && map.getPitch() > (terrainOn ? 58 : 52);
  const want = S.terrain && S.started && (!Quality.low || (land && !COARSE)) && !(S.follow && (COARSE || !S.followPaused)) && !steep && (terrainOn ? z < zOff : z < zOn);
  if (want === terrainOn && !force) return;
  terrainOn = want;
  try { map.setTerrain(want ? { source: 'dem', exaggeration: 1.5 } : null); } catch {}
  try { City.sync(); } catch {}
}
/* 套用畫質：像素比、山影、建築立面與月台旅客、地形 */
function applyQuality() {
  if (!map || !S.mapReady) return;
  const low = Quality.low, vis = on => on ? 'visible' : 'none';
  try { if (map.getPixelRatio() !== Quality.pixelRatio) map.setPixelRatio(Quality.pixelRatio); } catch {}
  try { map.setLayoutProperty('hills', 'visibility', vis((!low || Basemap.land) && !Basemap.real)); } catch {}
  for (const l of ['city3d', 'lamp-glow']) try { map.setLayoutProperty(l, 'visibility', vis(S.buildings && !low)); } catch {}
  syncTerrain(true); Facade.soon(true); pushTrains(true);
}
function renderQualityBtns() {
  for (const b of document.querySelectorAll('#qualityrow button')) b.setAttribute('aria-pressed', String(b.dataset.v === Quality.pref));
}
function setQuality(v) { Quality.pref = v === 'high' ? 'high' : 'low'; store.set('quality', Quality.pref); renderQualityBtns(); applyQuality(); }

/* ---------- 建築立面：近看時在附近建築外面貼上一層層窗帶與屋頂邊緣 ----------
   向量圖磚的建築只有外框與高度，這裡把鏡頭附近的建築外框往外推一點點，
   每層樓做一圈薄薄的窗帶（夜裡隨機亮燈），屋頂再加一圈收邊，城市才看得出樓層與細節 */
const FACADE_ZOOM = 15.5;
const Facade = (() => {
  let timer = 0, last = null;
  const R = COARSE ? 0.3 : 0.45, MAX_VERT = COARSE ? 350e3 : 900e3, DETAIL_N = COARSE ? 25 : 60, MAX_TREES = COARSE ? 300 : 700;
  // 把外框往外推 d 公里（每個頂點沿兩條邊的外法線平均方向）
  function outset(pts, d) {
    let a = 0;
    for (let i = 0; i < pts.length - 1; i++) a += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
    const sgn = a > 0 ? 1 : -1, n = pts.length - 1, out = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i], q0 = pts[(i - 1 + n) % n], q1 = pts[i + 1];
      const e0 = Math.hypot(p[0] - q0[0], p[1] - q0[1]) || 1, e1 = Math.hypot(q1[0] - p[0], q1[1] - p[1]) || 1;
      let nx = (p[1] - q0[1]) / e0 + (q1[1] - p[1]) / e1, ny = -(p[0] - q0[0]) / e0 - (q1[0] - p[0]) / e1;
      const l = Math.hypot(nx, ny) || 1;
      const k = Math.min(3, 2 / l); // 尖角不要推太遠
      out.push(unproj(p[0] + sgn * nx / l * d * k, p[1] + sgn * ny / l * d * k));
    }
    out.push(out[0]);
    return out;
  }
  const poly = (ring, b, t, c) => ({ type: 'Feature', properties: { b, t, c }, geometry: { type: 'Polygon', coordinates: [ring] } });
  // 以 (x, y) 為中心的正多邊形（公里座標，半徑 r 公尺），用來做水塔、樹冠、樹幹、燈桿
  const ngon = (x, y, r, n, rot = 0) => { const out = []; for (let i = 0; i <= n; i++) { const a = rot + i / n * Math.PI * 2; out.push(unproj(x + Math.cos(a) * r / 1000, y + Math.sin(a) * r / 1000)); } return out; };
  // 以 (x, y) 為中心、沿 (ux, uy) 方向的長方形（公尺）
  const rect = (x, y, ux, uy, a, b) => { const vx = -uy, vy = ux, A = a / 2000, B = b / 2000; return [[1, 1], [-1, 1], [-1, -1], [1, -1], [1, 1]].map(([i, j]) => unproj(x + ux * A * i + vx * B * j, y + uy * A * i + vy * B * j)); };
  const SHEET = ['#4F7FA8', '#5E8F86', '#A8674A', '#C5CBD0', '#6E8FB0'];
  /* 台灣街景的屋頂：不鏽鋼水塔、頂樓鐵皮加蓋，外牆掛冷氣室外機 */
  function roofs(cand, mb, P, L) {
    const steel = mcol(mixHex('#D9DEE3', P.bld, 0.25)), legs = mcol('#5A6068'), acc = mcol(mixHex('#E4E6E8', P.bld, 0.2));
    for (const B of cand) {
      if (mb.P.length > MAX_VERT * 3 * 1.3) break;
      const seed = hash(B.key + 'r'), pts = B.pts, n = pts.length - 1;
      let gx = 0, gy = 0; for (let i = 0; i < n; i++) { gx += pts[i][0]; gy += pts[i][1]; } gx /= n; gy /= n;
      const top = B.h;
      // 鐵皮加蓋：中低樓層的建築才有，把外框往中心縮成一圈較小的棚子
      const shed = B.h < 40 && seed < 0.55;
      if (shed) {
        const k = 0.55 + seed * 0.4, ring = pts.slice(0, n).map(([x, y]) => L(gx + (x - gx) * k, gy + (y - gy) * k));
        shedMesh(mb, ring, top, mcol(mixHex(SHEET[Math.floor(seed * 100) % SHEET.length], P.bld, P.lit ? 0.5 : 0.15)), mcol(mixHex('#C9CCCF', P.bld, 0.3)));
      }
      // 水塔：架高的圓桶，靠在屋頂的一角
      if (B.h < 70) {
        const v = pts[Math.floor(seed * n)], tx = gx + (v[0] - gx) * 0.55, ty = gy + (v[1] - gy) * 0.55, h0 = top + (shed ? 2.9 : 0);
        const [x, y] = L(tx, ty); tankMesh(mb, x, y, h0, steel, legs);
        if (seed > 0.7) { const [x2, y2] = L(tx + 0.0024, ty); tankMesh(mb, x2, y2, h0, steel, legs); }
      }
      // 冷氣室外機：隨機掛在幾面外牆的幾層樓
      const nF = Math.floor((B.h - B.b0) / 3.4);
      for (let j = 0; j < Math.min(6, nF); j++) {
        const r = hash(B.key + 'ac' + j), e = Math.floor(r * n), a = pts[e], b = pts[e + 1];
        const Ln = Math.hypot(b[0] - a[0], b[1] - a[1]); if (Ln < 0.003) continue;
        const ux = (b[0] - a[0]) / Ln, uy = (b[1] - a[1]) / Ln, t = 0.2 + hash(B.key + 'at' + j) * 0.6;
        let nx = -uy, ny = ux; const mx = a[0] + (b[0] - a[0]) * t, my = a[1] + (b[1] - a[1]) * t;
        if ((mx - gx) * nx + (my - gy) * ny < 0) { nx = -nx; ny = -ny; }
        const fl = 1 + Math.floor(hash(B.key + 'af' + j) * Math.max(1, nF - 1)), z = B.b0 + fl * 3.4 + 0.2;
        const [x, y] = L(mx + nx * 0.0006, my + ny * 0.0006);
        if (!blendProp(mb, 'acunit', x, y, z, Math.atan2(ny, nx), 1, role => role === 'acc' ? acc : role === 'grille' ? mcol('#3A3F45') : legs)) ellipsoid(mb, [x, y, z + 0.33], 0.45, 0.45, 0.33, acc, 6, 3, 6);
      }
    }
  }
  /* 只取畫面中心附近已載入的圖磚裡的要素。querySourceFeatures 會把所有載入的圖磚都轉成 GeoJSON，
     鏡頭壓低、轉向時遠方圖磚一多，手機上會整個卡住好幾秒 */
  function nearTiles(c, r) {
    const sc = map.style && map.style.sourceCaches && map.style.sourceCaches.omt;
    if (!sc || !sc.getRenderableIds) return null;
    const dLat = r / 110.57, dLon = r / (111.32 * Math.cos(c.lat * Math.PI / 180));
    const W = c.lng - dLon, E = c.lng + dLon, Sb = c.lat - dLat, N = c.lat + dLat, seen = new Set(), out = [];
    for (const id of sc.getRenderableIds()) {
      const tile = sc.getTileByID(id); if (!tile || !tile.querySourceFeatures) continue;
      const { x, y, z, key } = tile.tileID.canonical, n = 2 ** z;
      if (seen.has(key)) continue;
      const lon0 = x / n * 360 - 180, lon1 = (x + 1) / n * 360 - 180, lat = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / n))) * 180 / Math.PI;
      if (lon1 < W || lon0 > E || lat(y) < Sb || lat(y + 1) > N) continue;
      seen.add(key); out.push(tile);
    }
    return out;
  }
  function nearFeatures(tiles, sourceLayer, filter) {
    if (!tiles) return map.querySourceFeatures('omt', { sourceLayer, filter });
    const out = []; for (const t of tiles) t.querySourceFeatures(out, filter ? { sourceLayer, filter } : { sourceLayer }); return out;
  }
  /* 沿著街道種行道樹、立路燈；夜裡路燈在地面打出一圈暖光 */
  const ROAD_W = { primary: 11, secondary: 9, tertiary: 7, minor: 5 };
  function streets(cx, cy, mb, P, tiles, L) {
    let roads;
    try { roads = nearFeatures(tiles, 'transportation', ['in', ['get', 'class'], ['literal', Object.keys(ROAD_W)]]); } catch { return []; }
    const lamps = [], seen = new Set(), RR = R * 0.8;
    // 軌道（含月台）兩側 14 公尺內不種樹、不立路燈
    const rails = [];
    for (const L of LINES) {
      if (!L.nodes || L.nodes.length < 2) continue;
      const pp = L._pp || (L._pp = lineCoords(L).map(([lon, lat]) => proj(lat, lon)));
      for (let i = 1; i < pp.length; i++) {
        const [ax, ay] = pp[i - 1], [bx, by] = pp[i];
        if (Math.min(ax, bx) > cx + RR + 0.02 || Math.max(ax, bx) < cx - RR - 0.02 || Math.min(ay, by) > cy + RR + 0.02 || Math.max(ay, by) < cy - RR - 0.02) continue;
        rails.push([ax, ay, bx, by]);
      }
    }
    const onRail = (x, y) => rails.some(([ax, ay, bx, by]) => {
      const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(ax + dx * t - x, ay + dy * t - y) < 0.014;
    });
    const trunk = mcol(mixHex('#5B4636', P.land, 0.2)), pole = mcol(mixHex('#7B838C', P.bld, 0.3));
    const leaf = ['#4E7D4A', '#5F8F4E', '#3F6E47', '#6E9A55'].map(c => mcol(mixHex(c, P.wood, P.lit ? 0.35 : 0.2)));
    // 行道樹、路燈的位置對齊一張固定的世界格線（沿路的主軸每 10 m 一格），不從圖磚切開的線段起點量。
    // 以前從線段起點每 12 m 一棵，同一條路在不同圖磚被切在不同地方，鏡頭一移、換了圖磚，樹就整排挪位置。
    const S = 0.010, cands = [];
    for (const f of roads) {
      const w = ROAD_W[f.properties.class], g = f.geometry;
      const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
      for (const line of lines) {
        const pts = line.map(([lon, lat]) => proj(lat, lon));
        for (let i = 1; i < pts.length; i++) {
          const [x1, y1] = pts[i - 1], [x2, y2] = pts[i], sl = Math.hypot(x2 - x1, y2 - y1);
          if (sl < 1e-6) continue;
          const ux = (x2 - x1) / sl, uy = (y2 - y1) / sl, nx = -uy, ny = ux;
          const ax = Math.abs(ux) >= Math.abs(uy) ? 0 : 1, c1 = ax ? y1 : x1, c2 = ax ? y2 : x2;
          const lo = Math.min(c1, c2), hi = Math.max(c1, c2);
          for (let k = Math.ceil(lo / S); k * S < hi; k++) {
            const t = (k * S - c1) / (c2 - c1), x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
            const dc = Math.hypot(x - cx, y - cy); if (dc > RR) continue;
            // 同一條路可能出現在相鄰兩塊圖磚裡（端點量化有幾十公分誤差），用 4 m 的格子去重
            const o = Math.round((ax ? x : y) * 250), key = ax + ':' + k + ':' + o;
            if (seen.has(key) || seen.has(ax + ':' + k + ':' + (o - 1)) || seen.has(ax + ':' + k + ':' + (o + 1))) continue;
            seen.add(key);
            const hs = hash(key);
            for (const side of [-1, 1]) {
              const off = (w / 2 + 1.2) / 1000 * side, tx = x + nx * off, ty = y + ny * off;
              if (onRail(tx, ty)) continue;
              if (((k % 3) + 3) % 3 === 1 && side > 0) {
                // 路燈：燈桿＋燈頭，夜裡地上一圈光
                { const [lx, ly] = L(tx, ty); lampMesh(mb, lx, ly, -nx * side, -ny * side, P.lit, pole); }
                lamps.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: unproj(tx - nx * 0.0012 * side, ty - ny * 0.0012 * side) } });
                continue;
              }
              if (hash(key + side) < 0.25) continue;
              cands.push({ tx, ty, d: dc, key, side, hs });
            }
          }
        }
      }
    }
    // 樹太多時留最靠近畫面中心的，跟圖磚、道路的讀取順序無關
    cands.sort((a, b) => a.d - b.d);
    for (const t of cands.slice(0, MAX_TREES)) {
      const r = 1.5 + hash(t.key + 's' + t.side) * 1.0, h = 4 + t.hs * 2.5, [lx, ly] = L(t.tx, t.ty);
      treeMesh(mb, lx, ly, h + 0.8, r, leaf[Math.floor(t.hs * 97) % leaf.length], trunk, t.hs);
    }
    return lamps;
  }
  // 鏡頭附近車站的月台、雨棚與候車旅客（尖峰時段人多、深夜人少）
  let lastPf = '', lastBase = { key: null, grid: new Map() };
  function platforms() {
    if (!map.getLayer('trains3d')) return;
    const z = map.getZoom(), c = map.getCenter(), [cx, cy] = proj(c.lat, c.lng);
    const near = z < FACADE_ZOOM ? [] : NODES.filter(n => Math.hypot(n.x - cx, n.y - cy) < 0.8);
    // 跟拍的列車在高架上時，車子前後也要有橋（站與站中間的高架段不在任何車站附近）
    const f = z < FACADE_ZOOM ? null : S.follow, fq = f && tripPos(f, curMin()), fp = f && elevProfile(f) && fq;
    // 全線高架：鏡頭附近有列車經過的每一條線，都在鏡頭前後畫一段橋（離車站遠、也沒在跟車時，列車才不會浮在半空）。
    // 每條線取最近的一班車，把鏡頭中心投影到它的路線上；鏡頭每移動約 500 m 或附近多了一條線才重建
    const lines = new Map();
    if (z >= FACADE_ZOOM) {
      const now = curMin();
      for (const t of TRIPS) {
        const q = tripPos(t, now); if (!q) continue;
        const d = Math.hypot(q.x - cx, q.y - cy); if (d > 1.5) continue;
        const lk = levelKey(t), o = lines.get(lk);
        if (!o || d < o.d) lines.set(lk, { t, q, d });
      }
    }
    const lineKey = [...lines.keys()].sort().join(',') + '@' + Math.round(cx * 2) + ',' + Math.round(cy * 2);
    const base = near.map(n => n.id).join() + '|' + S.P.lit + '|' + TRIPS.length + '|' + (fp ? (f.idx ?? f.id) + ':' + Math.round(fp.km * 2) : '') + '|' + lineKey;
    const key = base + '|' + (fq ? (f.idx ?? f.id) + ':' + Math.round(fq.km * 4) : '');
    if (key === lastPf) return; lastPf = key;
    // 分兩個網格：車站與高架橋（換站或每 500 m 才重建），跟拍列車附近的軌道（每 250 m 重建）。
    // 以前兩者合在一起每 250 m 全部重算，手機上會卡一下。
    const O = { x: cx, y: cy };
    if (base !== lastBase.key) {
      const mb = MB(), seen = new Set();
      // 跟拍那條線的枕木和電車線桿跟著鏡頭走，不放進快取的網格，交給下面的軌道網格畫
      seen._noDetail = fq ? levelKey(f) : null;
      for (const n of near) for (const [trip, idx] of stationReps(n)) stationFeatures(n, trip, idx, S.P, mb, seen, O);
      for (const n of near) for (const [trip, idx] of stationReps(n)) stationViaduct(n, trip, idx, S.P, mb, seen, O);
      if (fp) viaductFeatures(f, fp.km - 1.5, fp.km + 1.5, S.P, mb, seen, O);
      for (const { t, q } of lines.values()) {
        const fr = railFrame(t, q.km), kc = q.km + (cx - fr.x) * fr.ux + (cy - fr.y) * fr.uy, total = t.cum[t.cum.length - 1];
        viaductFeatures(t, Math.max(0, kc - 1.5), Math.min(total, kc + 1.5), S.P, mb, seen, O);
      }
      TrainGL.setStatic('stations', mb.P.length ? mbDone(mb) : null, unproj(cx, cy));
      lastBase = { key: base, grid: seen._track || new Map() };
    }
    // 軌道避開車站已經畫過的股道（複製一份佔用表，不污染下次用）
    const mb = MB(), seen = new Set();
    seen._track = new Map([...lastBase.grid].map(([k, a]) => [k, a.slice()]));
    seen._detailTaken = true;
    if (fq) trackFeatures(f, fq.km - 0.8, fq.km + 0.8, S.P, mb, seen, O, 0.35);
    TrainGL.setStatic('track', mb.P.length ? mbDone(mb) : null, unproj(cx, cy));
  }
  function build(force) {
    timer = 0;
    if (!map || !S.mapReady || !map.getLayer('city3d')) return;
    platforms();
    if (!S.buildings || Quality.low || map.getZoom() < FACADE_ZOOM) { if (last) { TrainGL.setStatic('city', null); last = null; } return; }
    const c = map.getCenter(), [cx, cy] = proj(c.lat, c.lng);
    let tiles = null; try { tiles = nearTiles(c, R); } catch {}
    // 只有附近的圖磚有變（新載入）或移動夠遠才重建；遠方圖磚載入不用重算
    const tkey = tiles ? tiles.map(t => t.tileID.canonical.key).sort().join() : '';
    if (last && Math.hypot(cx - last.x, cy - last.y) < R * 0.3 && last.lit === S.P.lit && (tiles ? tkey === last.tkey : !force)) return;
    let feats;
    try { feats = nearFeatures(tiles, 'building'); } catch { return; }
    const P = S.P, seen = new Set(), cand = [];
    for (const f of feats) {
      const h = +f.properties.render_height || 0, b0 = +f.properties.render_min_height || 0;
      if (h - b0 < 6 || f.properties.hide_3d) continue;
      const g = f.geometry, ring = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
      if (!ring || ring.length < 4 || ring.length > 80) continue;
      const pts = ring.map(([lon, lat]) => proj(lat, lon));
      const d = Math.hypot(pts[0][0] - cx, pts[0][1] - cy);
      // 地標（101、85 大樓…）另有精細模型
      { let lo = 0, la = 0; for (let i = 0; i < ring.length - 1; i++) { lo += ring[i][0]; la += ring[i][1]; } if (City.hidden(lo / (ring.length - 1), la / (ring.length - 1))) continue; }
      if (d > R) continue;
      if (City.onRailRing(ring)) continue; // 軌道穿過的建物不畫（跟城市圖層一致）
      const key = Math.round(pts[0][0] * 1e5) + ',' + Math.round(pts[0][1] * 1e5) + ',' + h;
      if (seen.has(key)) continue; seen.add(key);
      cand.push({ pts, h, b0, d, key });
    }
    cand.sort((a, b) => a.d - b.d);
    // 附近的建築、行道樹、路燈全部合成一個網格（以畫面中心為原點，單位公尺）
    const mb = MB(), L = (x, y) => [(x - cx) * 1000, (y - cy) * 1000];
    const glass = P.lit ? '#1A2330' : mixHex(P.bld, '#24384E', 0.65), shop = P.lit ? '#3A3226' : mixHex(P.bld, '#2C4258', 0.55);
    const rim = mixHex(P.bldEdge, '#FFFFFF', P.lit ? 0 : 0.3), band = mixHex(P.bld, P.land, 0.4);
    const WALLS = ['#D8D3C8', '#C9CDD1', '#BFB6A8', '#E2DED6', '#A9B0B7', '#CFC6B6'];
    cand.forEach((B, i) => {
      if (mb.P.length > MAX_VERT * 3) return;
      const seed = hash(B.key);
      const pts = outset(B.pts, 0.00025).slice(0, -1).map(([lon, lat]) => L(...proj(lat, lon)));
      buildingMesh(mb, pts, B.h, B.b0, { detail: i < DETAIL_N, lit: P.lit, on: 0.32 + seed * 0.25, hash: k => hash(B.key + k),
        wall: mixHex(WALLS[Math.floor(seed * 60) % WALLS.length], P.bld, P.lit ? 0.6 : 0.35), band, rim, glass, shop, roof: P.lit ? '#2C3138' : mixHex('#8E9296', P.bld, 0.4) });
    });
    roofs(cand, mb, P, L);
    const lamps = streets(cx, cy, mb, P, tiles, L);
    TrainGL.setStatic('city', mb.P.length ? mbDone(mb) : null, unproj(cx, cy));
    const ls = map.getSource('lamps'); if (ls) ls.setData({ type: 'FeatureCollection', features: lamps });
    last = { x: cx, y: cy, lit: P.lit, tkey };
  }
  return {
    soon(force) { if (!timer) timer = setTimeout(() => build(force), 350); },
    // Blender 的街景模型下載好了：車站、城市網格全部重建
    reset() { last = null; lastPf = ''; lastBase = { key: null, grid: new Map() }; this.soon(true); },
  };
})();

/* ---------- 光線與天氣 ---------- */
function applyLook(force) {
  if (!map || !S.mapReady) return;
  const hour = lookHour(), wx = lookWx();
  const key = Math.round(hour * 30) + wx;
  if (key === S.lookKey && !force) return;
  S.lookKey = key;
  const P = S.P = paletteAt(hour, wx), W = WEATHER[wx];
  const set = (l, k, v) => { try { map.setPaintProperty(l, k, v); } catch {} };
  set('bg', 'background-color', P.sea); set('land', 'fill-color', P.land); set('wood', 'fill-color', P.wood);
  set('water', 'fill-color', P.water); set('bld-edge', 'line-color', P.bldEdge); set('county', 'line-color', P.edge); set('roads', 'line-color', P.road); set('road-case', 'line-color', mixHex(P.road, P.edge, 0.6)); set('road-mark', 'line-color', P.lit ? '#8A8F96' : '#FFFFFF'); set('buildings', 'fill-extrusion-opacity', P.bldOp);
  set('hills', 'hillshade-shadow-color', P.hsShadow); set('hills', 'hillshade-highlight-color', P.hsHigh); set('hills', 'hillshade-accent-color', P.hsAccent);
  // 真實地圖：照片顏色很雜，地名一律白字深色外框才看得清楚
  const lab = Basemap.real ? (P.lit ? '#E8EEF2' : '#FFFFFF') : P.label, halo = Basemap.real ? '#10161C' : P.halo;
  for (const l of ['places', 'poi']) { set(l, 'text-color', lab); set(l, 'text-halo-color', halo); }
  if (Basemap.real) { const sp = Basemap.paint(P, W); for (const l of ['sat', 'sat-world']) for (const k in sp) set(l, k, sp[k]); }
  set('park', 'fill-color', P.wood); set('grass', 'fill-color', P.wood);
  // 海岸的浪花與淺水：入夜後跟著水面暗下來
  set('shore-foam', 'line-color', mixHex('#F4F8F6', P.water, P.lit ? 0.75 : 0.1)); set('shore-shallow', 'line-color', mixHex('#6FC2C8', P.water, P.lit ? 0.7 : 0.15));
  if (Basemap.land) Basemap.look(P, W, set);
  // 高樓顏色亮一點、矮房暗一點，整片街區才有層次
  set('buildings', 'fill-extrusion-color', ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8], 4, mixHex(P.bld, P.land, 0.25), 30, P.bld, 120, mixHex(P.bld, P.bldEdge, 0.35)]);
  set('lamp-glow', 'circle-opacity', P.lit ? 0.55 : 0);
  Facade.soon(true);
  // 真實地圖上台鐵的灰線改成淺色，才不會跟照片裡的道路混在一起
  const RP = Basemap.real ? { ...P, tra: P.lit ? '#C9D6E0' : '#F2F4F5' } : P;
  set('rail', 'line-color', railShade(RP)); set('rail-glow', 'line-color', railColor(RP));
  set('rail-glow', 'line-opacity', ['interpolate', ['linear'], ['zoom'], 13, P.glow * 0.5, 16, 0]);
  set('train-halo', 'circle-opacity', P.glow + 0.15);
  try { map.setSky({ 'sky-color': P.sky, 'horizon-color': P.horizon, 'fog-color': P.fog, 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.4 + W.fog, 'fog-ground-blend': P.fogBlend, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 12, 0.6, 16, 0.3] }); } catch {}
  try { map.setLight({ anchor: 'map', color: P.light, intensity: P.lightI, position: [1.2, hour * 15 + 90, 50] }); } catch {}
  Precip.set(W.rain, P.lit, !!W.flash);
  const fog = $('#fogveil'); fog.style.background = `radial-gradient(ellipse at 50% 70%, transparent 10%, ${P.fog} 95%)`; fog.style.opacity = W.fog;
  Sound.setRain(W.rain, !!W.flash);
  renderSkyPanel();
  pushTrains(true);
}
let wxBusy = false;
async function updateRealWeather(force) {
  if (wxBusy || S.wx !== 'auto' && !force) return;
  const pos = S.follow && tripPos(S.follow, curMin());
  const ll = pos ? unproj(pos.x, pos.y) : map ? map.getCenter().toArray() : TAIWAN.center;
  const moved = !S.realWxPos || Math.hypot((ll[0] - S.realWxPos[0]) * 102, (ll[1] - S.realWxPos[1]) * 111) > 25;
  if (!force && !moved && Date.now() - S.realWxAt < 10 * 60e3) return;
  wxBusy = true; S.realWxAt = Date.now(); S.realWxPos = ll;
  try { S.realWx = await RealWeather.at(ll[0], ll[1]); applyLook(); renderSkyPanel(); }
  catch (e) { console.warn('天氣資料載入失敗', e); }
  finally { wxBusy = false; }
}

/* ---------- 列車位置 ---------- */
/* 一秒重算一次全部班次與股道，中間內插（見 motion.js 的 PosWindow）。force：班次換過，一定要重算 */
let posWin = null, posKeep = null, posAt0 = 0, posGen = -1;
function updatePositions(force) {
  const m = curMin(), now = performance.now();
  const fresh = !force && posWin && posGen === TRIP_GEN && posWin.covers(m) && now - posAt0 < 1500;
  // 窗內有列車出現或消失就開新的窗，剛發車的列車才會馬上分到月台股道
  if (fresh && !posWin.step(m)) {
    S.positions = posWin.list.filter(e => e.pos && posKeep.has(e));
    placeOnTracks(S.positions);
    return;
  }
  posWin = new PosWindow(TRIPS, m, Math.max(1, S.speed) / 60, tripPos, t => DELAY_RAMP.has(t));
  posAt0 = now; posGen = TRIP_GEN;
  S.positions = untangle(posWin.list.filter(e => e.pos), S.follow);
  posKeep = new Set(S.positions);
}
let lastCars = 0, lastDots = 0, bgLights = [];
function pushTrains(force) {
  if (!S.mapReady) return;
  const sel = S.follow, z = map.getZoom();
  const pts = [], cars = [];
  const doLights = z >= 10.5;
  const doCars = z >= CAR_ZOOM - 0.3 && (force || performance.now() - lastCars > 90);
  // 只處理畫面附近的列車；車廂模型再限制為離畫面中心最近的幾列，手機上特別省
  const b = map.getBounds(), mx = (b.getEast() - b.getWest()) * 0.15, my = (b.getNorth() - b.getSouth()) * 0.15;
  const W = b.getWest() - mx, E = b.getEast() + mx, Sb = b.getSouth() - my, N = b.getNorth() + my;
  const c = map.getCenter(), near = [];
  bgLights = [];
  // 跟拍列車附近（會車、並排）的列車改成每一格更新，才不會一頓一頓
  const fp = sel && tripPos(sel, curMin()), fll = fp && unproj(fp.x, fp.y);
  S.nearby = [];
  for (const { trip, pos } of S.positions) {
    const isSel = trip === sel;
    const ll = unproj(pos.x, pos.y);
    pts.push({ id: trip.idx, ll, color: trip.color, sel: isSel, g: sysGroup(trip.sys) });
    if (isSel || ll[0] < W || ll[0] > E || ll[1] < Sb || ll[1] > N) continue;
    if (fll && S.nearby.length < 6 && Math.abs(ll[0] - fll[0]) < 0.008 && Math.abs(ll[1] - fll[1]) < 0.007) { S.nearby.push(trip); continue; }
    near.push({ trip, pos, d: (ll[0] - c.lng) ** 2 + (ll[1] - c.lat) ** 2 });
  }
  near.sort((p, q) => p.d - q.d);
  // 沒在跟車時，近看畫面中央最近的幾列每一格更新（自由瀏覽時才不會一頓一頓）
  if (!sel && z >= CAR_ZOOM - 0.3) S.nearby = near.splice(0, liveTrains()).map(n => n.trip);
  if (doLights) for (const { trip, pos } of near) trainLights(trip, pos, bgLights);
  if (doCars) {
    lastCars = performance.now();
    const bg = near.slice(0, maxCarTrains());
    // 背景車廂沒動（停站、暫停）就不重送，地圖也不必重畫
    const ck = S.lookKey + '|' + bg.map(({ trip, pos }) => trip.idx + ':' + pos.km.toFixed(6) + (pos.atStation ? ':' + doorPhase(pos.dwell) : '')).join(',');
    if (force || ck !== S.carsKey) {
      S.carsKey = ck;
      for (const { trip, pos } of bg) carFeatures(trip, pos, S.P, cars, false); // 窗格細節只畫在跟拍的列車上
      TrainGL.set('cars', cars);
    }
    TrainGL.bg = bg.map(n => n.trip);
  } else if (z < CAR_ZOOM - 0.3 && lastCars) { TrainGL.set('cars', []); TrainGL.bg = []; lastCars = 0; S.carsKey = ''; }
  // 圓點圖層近看時不顯示，降低更新頻率
  if (force || z < CAR_ZOOM + 0.6 || performance.now() - lastDots > 1000) { pushDots(pts, z); lastDots = performance.now(); }
  if (!doLights) bgLights = [];
  if (doLights || S.hadLights) pushLights();
  S.hadLights = doLights;
  pushFocusIfChanged(force);
}
// 列車圓點：只送有變的（新出現、開走、移動超過四分之一個像素、換選取），都沒變就不送，地圖也不必重畫
function pushDots(dots, z) {
  const src = map.getSource('trains');
  if (!src.sent) { src.sent = new Map(); src.setData({ type: 'FeatureCollection', features: dots.map(dotFeature) }); diffDots(src.sent, dots); return; }
  const diff = diffDots(src.sent, dots, 360 / (512 * 2 ** z) / 4);
  if (diff) src.updateData(diff);
}
function pushLights() {
  const out = bgLights.slice();
  if (map.getZoom() >= 10.5) for (const t of [S.follow, ...(S.nearby || [])]) { const pos = t && tripPos(t, curMin()); if (pos) trainLights(t, pos, out); }
  // 燈光位置和上次一樣就不重送：每送一次，背景執行緒要重切整片圖磚、地圖也跟著重畫好幾次
  const key = out.map(f => f.properties.c + f.geometry.coordinates[0].toFixed(7) + ',' + f.geometry.coordinates[1].toFixed(7)).join(';');
  if (key === S.lightsKey) return;
  S.lightsKey = key;
  map.getSource('lights').setData({ type: 'FeatureCollection', features: out });
}
function pushFocus() {
  if (!S.mapReady) return;
  const t = S.follow, m = curMin();
  // 跟拍的列車：每一格重算車身，當格畫出（車廂離得夠近才畫，遠看時是圓點）
  const zf = map.getZoom() >= CAR_ZOOM - 0.3, out = [];
  const pos = zf && t && tripPos(t, m);
  if (pos) carFeatures(t, pos, S.P, out, true);
  TrainGL.set('focus', out);
  // 跟拍列車附近（或自由瀏覽時畫面中央）的列車，每一格更新
  const near = [];
  if (zf) for (const n of S.nearby || []) { const np = tripPos(n, m); if (np) carFeatures(n, np, S.P, near, false); }
  TrainGL.set('near', near);
  // 畫面附近車站月台上的旅客：候車、上車、下車
  const ppl = [];
  if (map.getZoom() >= 16 && !Quality.low) { // 省電畫質不畫旅客，也不計算（切到省電時下面送一次空資料清掉）
    const now = performance.now();
    if (!S.pplSt || now - S.pplSt.at > 1000) { const c = map.getCenter(), [cx, cy] = proj(c.lat, c.lng); S.pplSt = { at: now, list: NODES.filter(n => Math.hypot(n.x - cx, n.y - cy) < 0.5).sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy)) }; }
    const cap = COARSE ? 140 : 260; // 最多畫幾位旅客
    for (const n of S.pplSt.list) for (const [R, idx] of stationReps(n)) stationPeople(n, R, idx, m, ppl, cap);
  }
  TrainGL.set('people', ppl);
}
function pushFocusFrame() { if (pushFocusIfChanged() && S.hadLights) pushLights(); }
function pushFocusIfChanged(force) {
  const k = S.mapReady ? focusKey() : null;
  if (!force && k !== null && k === S.stillKey) return false;
  S.stillKey = k; pushFocus(); S.focusMoved = true; return true;
}
/* 靜止畫面不重畫：列車停站（門已開好）或暫停時，車身、燈光、鏡頭都沒變，就不必每秒重算、重畫 30～60 次。
   畫面上看起來完全一樣，但手機和電腦的顯示晶片可以休息，比較不會燙。
   回傳 null 表示畫面裡有一直在動的東西（月台旅客），每一格都要畫 */
const doorPhase = d => d < 0.11 || d > 0.89 ? d.toFixed(3) : 'o'; // 門正在開關時每格不同，開好之後不再變
function focusKey() {
  if (!Quality.low && map.getZoom() >= 16) return null;
  const m = curMin(), parts = [Math.round(map.getZoom() * 20), S.lookKey, S.hadLights ? 1 : 0, S.nearby ? S.nearby.length : 0];
  for (const t of [S.follow, ...(S.nearby || [])]) {
    const p = t && tripPos(t, m);
    parts.push(p ? t.idx + ':' + p.km.toFixed(6) + (p.atStation ? ':' + doorPhase(p.dwell) : '') : '-');
  }
  return parts.join('|');
}
// 鏡頭和地圖現在的位置一樣（差不到一個像素的零頭）就不必 jumpTo；jumpTo 本身就會讓地圖重畫一次
function camSame(cam) {
  const c = map.getCenter(), cl = cam.center.lng != null ? cam.center : { lng: cam.center[0], lat: cam.center[1] };
  return Math.abs(c.lng - cl.lng) < 1e-9 && Math.abs(c.lat - cl.lat) < 1e-9 &&
    (cam.zoom == null || Math.abs(map.getZoom() - cam.zoom) < 1e-6) &&
    (cam.pitch == null || Math.abs(map.getPitch() - cam.pitch) < 1e-4) &&
    (cam.bearing == null || Math.abs(angDiff(map.getBearing(), cam.bearing)) < 1e-4);
}

/* ---------- 跟車鏡頭 ---------- */
let flightId = 0;
const ground = ll => { if (!terrainOn) return 0; try { return map.queryTerrainElevation(ll) || 0; } catch { return 0; } };
const viewName = () => (VIEWS.find(v => v.id === S.view) || VIEWS[0]).name;
// 依視角算出攝影機位置（from）與注視點（to），回傳 MapLibre 的鏡頭參數
// 每個視角的鏡頭都放在夠高的地方斜看下來（仰角大約 40～50 度）：沿線四、五層樓的建築就擋不到列車，鏡頭也不必閃來閃去
const tallScreen = () => innerHeight > innerWidth * 1.25;
function viewCamera(trip, pos, now, dt) {
  const L = liveryOf(trip), H = L.h * EX, len = trainLength(trip);
  const near = Math.min(len, 0.12);
  if (S.view === 'window') return windowCamera(trip, pos, L, H, len, dt);
  if (S.view === 'cab') return cabCamera(trip, pos, H, dt);
  let from, to, fa, ta, anchor = 'to';
  switch (S.view) {
    case 'persp': {
      // 斜上方透視：看得到整列車與周圍街區
      // 直式螢幕（手機）橫向很窄：鏡頭拉近、多繞到車尾方向，讓列車沿著螢幕長邊斜斜往上開
      if (tallScreen()) { to = trackPoint(trip, pos.km - Math.min(len * 0.3, 0.045)); ta = H * 0.5; from = offsetPt(to, -125 * M, 62 * M); fa = 120; break; }
      to = trackPoint(trip, pos.km - Math.min(len * 0.45, 0.12)); ta = 0;
      from = offsetPt(to, -190 * M, 150 * M); fa = 250; break;
    }
    case 'orbit': {
      // 高處繞著車頭轉
      const head = trackPoint(trip, pos.km - 2 * M), a = now * 0.00011;
      from = { x: head.x + Math.cos(a) * 55 * M, y: head.y + Math.sin(a) * 55 * M }; fa = 60; to = head; ta = H * 0.5; break;
    }
    case 'bridge': case 'platform': case 'rooftop': {
      // 固定機位：在列車前方架一個點，列車經過（或開走）後再換下一個點。換點就像電視轉播切鏡頭，中間不移動
      const V = S.ts && S.ts.trip === trip && S.ts.view === S.view ? S.ts : null;
      if (!V || pos.km - V.km > V.pass || V.km - pos.km > 1.5) S.ts = fixedShot(trip, pos, len, H);
      const F = S.ts, el0 = elevAt(trip, pos.km);
      from = F.pt; fa = F.z - el0; // 下面會再加上列車所在的高架高度，這裡先扣掉，機位高度才是自己的
      to = trackPoint(trip, pos.km - Math.min(len * 0.35, 0.05)); ta = H * 0.5; anchor = null; break;
    }
    case 'cab': {
      // 司機視野：車頭前方、比車頂高一點，沿著軌道往前看（地圖的俯仰角有上限，實際會稍微往下看）
      from = trackPoint(trip, pos.km + 1 * M); fa = H + 1.5;
      to = trackPoint(trip, pos.km + 0.06); ta = elevAt(trip, pos.km + 0.06) - elevAt(trip, pos.km); anchor = null; break;
    }
    case 'aerial': {
      to = trackPoint(trip, pos.km - near * 0.5); from = offsetPt(to, -110 * M, 0); fa = tallScreen() ? 230 : 340; ta = 0; break;
    }
    default: { // chase：從列車後上方往前看，車頭落在畫面中間
      to = trackPoint(trip, pos.km + 12 * M); ta = H * 0.5;
      from = offsetPt(trackPoint(trip, pos.km - Math.min(80 * M, len * 0.9 + 25 * M)), 0, 4 * M); fa = H + 60;
    }
  }
  // 讓攝影機相對注視點的位置平滑變化（彎道時鏡頭慢慢轉，不會跳）
  if (anchor) {
    const rel = { x: from.x - to.x, y: from.y - to.y, z: fa - ta };
    if (!S.rel) S.rel = rel;
    else { const k = 1 - Math.exp(-dt / 450); for (const c of ['x', 'y', 'z']) S.rel[c] += (rel[c] - S.rel[c]) * k; }
    if (anchor === 'to') { from = { x: to.x + S.rel.x, y: to.y + S.rel.y }; fa = ta + S.rel.z; }
    else { to = { x: from.x - S.rel.x, y: from.y - S.rel.y }; ta = fa - S.rel.z; }
  }
  const fl = unproj(from.x, from.y), tl = unproj(to.x, to.y);
  // 地形圖磚換解析度時高度會跳一下，鏡頭的地面高度也做平滑
  const gf = ground(fl), gt = ground(tl);
  if (!S.gnd || dt > 900) S.gnd = { f: gf, t: gt };
  else { const k = 1 - Math.exp(-dt / 350); S.gnd.f += (gf - S.gnd.f) * k; S.gnd.t += (gt - S.gnd.t) * k; }
  // 高架段：MapLibre 的注視點只能在地面上，所以鏡頭升高後，把視線延長到碰到地面的那一點當作注視點，
  // 視線仍然穿過高架上的列車
  const el = elevAt(trip, pos.km);
  if (el > 0.01) {
    const dh = Math.hypot(to.x - from.x, to.y - from.y) * 1000, drop = Math.max(fa - ta, dh * 0.27, 1), k = (drop + el) / drop;
    const tl2 = unproj(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k);
    return camFromTo(fl, drop + el + S.gnd.f, tl2, S.gnd.t);
  }
  return camFromTo(fl, fa + S.gnd.f, tl, ta + S.gnd.t);
}
/* 車頭：司機的眼睛。鏡頭在車頭前緣、駕駛座的高度，沿著軌道往前看（慢電視的火車前方展望就是這個角度）。
   和車窗一樣把注視點放在遠處的地面上，俯仰角被限制後視線微微往下，看得到眼前的軌道一路延伸到遠方 */
function cabCamera(trip, pos, H, dt) {
  const from = trackPoint(trip, pos.km + 1.2 * M), to = trackPoint(trip, pos.km + 0.16);
  const fl = unproj(from.x, from.y), tl = unproj(to.x, to.y);
  const gf = ground(fl), gt = ground(tl);
  if (!S.gnd || dt > 900) S.gnd = { f: gf, t: gt };
  else { const k = 1 - Math.exp(-dt / 350); S.gnd.f += (gf - S.gnd.f) * k; S.gnd.t += (gt - S.gnd.t) * k; }
  // 方向用平滑過的值：彎道上 160 公尺外的點左右擺動，直接拿來當注視點鏡頭會抖
  const cam = camFromTo(fl, elevAt(trip, pos.km) + H * 0.66 + S.gnd.f, tl, S.gnd.t);
  if (S.cabB == null || dt > 900) S.cabB = cam.bearing; else S.cabB += angDiff(S.cabB, cam.bearing) * (1 - Math.exp(-dt / 500));
  if (Math.abs(angDiff(S.cabB, cam.bearing)) > 0.01) {
    const r = (cam.bearing - S.cabB) / DEG, c = Math.cos(r), sn = Math.sin(r), lat = fl[1] / DEG, mx = 111320 * Math.cos(lat), my = 110570;
    const dx = (cam.center.lng - fl[0]) * mx, dy = (cam.center.lat - fl[1]) * my;
    cam.center = { lng: fl[0] + (dx * c - dy * sn) / mx, lat: fl[1] + (dx * sn + dy * c) / my };
    cam.bearing = S.cabB;
  }
  return cam;
}
/* 車窗：鏡頭在中間那節車廂外側、窗戶的高度，朝車外、稍微往前看。
   MapLibre 的俯仰角有上限（約 76～80 度），所以視線會微微往下，看得到近處的地面與遠方的天際線 */
function windowCamera(trip, pos, L, H, len, dt) {
  const kc = pos.km - len * 0.45, p = trackPoint(trip, kc), out = Math.sign(sideOffset(trip)) || 1;
  const from = offsetPt(p, 0, out * (L.w * EX / 2 + 0.3) * M), to = offsetPt(p, 30 * M, out * 120 * M);
  const fl = unproj(from.x, from.y), tl = unproj(to.x, to.y);
  const gf = ground(fl), gt = ground(tl);
  if (!S.gnd || dt > 900) S.gnd = { f: gf, t: gt };
  else { const k = 1 - Math.exp(-dt / 350); S.gnd.f += (gf - S.gnd.f) * k; S.gnd.t += (gt - S.gnd.t) * k; }
  return camFromTo(fl, elevAt(trip, kc) + H * 0.62 + S.gnd.f, tl, S.gnd.t);
}
/* 固定機位（天橋、月台、頂樓）：位置與高度（公尺，含高架）、列車開過多遠之後換下一個點 */
function fixedShot(trip, pos, len, H) {
  const total = trip.cum[trip.cum.length - 1], side = Math.sign(sideOffset(trip)) || 1;
  const at = (km, off) => { const p = trackPoint(trip, Math.min(total, km)); return offsetPt(p, 0, off); };
  if (S.view === 'platform') {
    // 下一個停靠站（停站中就是這一站）；太遠就在前方 500 公尺的路邊
    let j = pos.atStation ? pos.seg : pos.seg + 1;
    while (j < trip.nodes.length - 1 && !(trip.times[j] && trip.times[j].stop)) j++;
    let km = trip.cum[Math.min(j, trip.cum.length - 1)];
    if (km - pos.km > 1.2) km = pos.km + 0.5;
    // 站在月台上、車頭停的地方再往前一點，往列車來的方向看
    // 位置：這列車會停的那座月台中間（車站配置見 stationLayout；離站太遠時退回路邊 6.5 m）
    const k = km + 0.02, node = trip.nodes[Math.min(j, trip.nodes.length - 1)];
    let pt = at(k, side * 6.5 * M);
    if (km - pos.km <= 1.2 && node) {
      const Lay = stationLayout(node, trip), q = Lay.P[Math.max(0, Math.min(Lay.P.length, trip._slot || 1) - 1)], f = railFrame(trip, k), mid = (q[0] + q[1]) / 2 * side;
      pt = { x: f.x + f.nx * mid, y: f.y + f.ny * mid };
    }
    return { trip, view: S.view, km: k, pass: len + 0.08, pt, z: elevAt(trip, k) + 2.6 };
  }
  if (S.view === 'rooftop') {
    // 前方 250 公尺附近，軌道兩側 25～70 公尺內最高的屋頂；沒有樓就站在 35 公尺高的地方
    const k = pos.km + 0.25; let best = null;
    if (typeof City !== 'undefined' && City.active()) for (const d of [-0.04, 0, 0.04, 0.08]) for (const s of [-1, 1]) for (const o of [25, 40, 55, 70]) {
      const p = at(k + d, s * o * M), ll = unproj(p.x, p.y), h = City.heightAt(ll[0], ll[1]);
      if (h > 8 && (!best || h > best.h)) best = { p, h, k: k + d };
    }
    if (best) return { trip, view: S.view, km: best.k, pass: len + 0.06, pt: best.p, z: best.h + 3 };
    return { trip, view: S.view, km: k, pass: len + 0.06, pt: at(k, side * 40 * M), z: 35 };
  }
  // 天橋：前方 220 公尺、軌道正上方 13 公尺（高架段再加上高架高度）
  const k = pos.km + 0.22;
  return { trip, view: S.view, km: k, pass: 0.005, pt: at(k, side * -2 * M), z: elevAt(trip, k) + 13 };
}
/* 由攝影機位置與注視點（經緯度＋高度公尺）換算 MapLibre 的 center/zoom/pitch/bearing */
function camFromTo(fl, fa, tl, ta, maxPitch) {
  const lat = tl[1] * Math.PI / 180, mx = 111320 * Math.cos(lat), my = 110570;
  let dx = (tl[0] - fl[0]) * mx, dy = (tl[1] - fl[1]) * my;
  const dz = fa - ta, dh = Math.hypot(dx, dy);
  const cap = maxPitch || (COARSE ? 76 : 80); // 壓低最大俯仰角，遠方少載入很多圖磚
  let pitch = Math.atan2(dh, Math.max(0.5, dz)) * DEG, center = tl, D = Math.hypot(dh, dz);
  if (pitch > cap && dh > 0.5) {
    // 俯仰角被限制時，保住鏡頭位置不動、改把注視點往鏡頭拉近（月台、車頭這種低機位才不會被抬到半空中）
    const h = Math.max(1.5, dz), r = h * Math.tan(cap / DEG);
    dx *= r / dh; dy *= r / dh; pitch = cap; D = Math.hypot(r, h);
    center = [fl[0] + dx / mx, fl[1] + dy / my];
  }
  D = Math.max(8, D);
  const fov = (map.transform && map.transform.fov) || 36.87;
  const ctcd = 0.5 / Math.tan(fov / 2 * Math.PI / 180) * map.getCanvas().clientHeight;
  return {
    center: { lng: center[0], lat: center[1] },
    bearing: dh > 0.5 ? Math.atan2(dx, dy) * DEG : map.getBearing(),
    pitch: Math.min(cap, pitch),
    zoom: Math.min(21, Math.log2(40075016.686 * Math.cos(lat) * ctcd / (512 * D))),
  };
}
function follow(trip, { fly = true, cut = false } = {}) {
  const changed = trip !== S.follow;
  S.cut = cut;
  S.follow = trip; S.followPaused = false; S.rel = null; S.ts = null; S.gnd = null; S.cabB = null;
  closePicker();
  if (changed && S.wx === 'auto') S.realWxAt = 0;
  startCamera(fly);
  pushTrains(true); renderCaption(true); renderViewBtn();
}
function startCamera(fly) {
  const trip = S.follow; if (!trip || !map) return;
  syncTerrain();
  const pos = tripPos(trip, curMin()); if (!pos) return;
  const c = map.getCenter(), [lon, lat] = unproj(pos.x, pos.y);
  const far = map.getZoom() < 12 || Math.hypot((c.lng - lon) * 102, (c.lat - lat) * 111) > 4;
  map.stop();
  if (fly && far) {
    // 遠距離先用 flyTo 飛過去（目標是列車 3.5 秒後的位置），抵達後再接上即時跟拍
    const id = ++flightId, dur = 3500;
    const ahead = tripPos(trip, curMin() + dur * S.speed / 60000 * (S.playing ? 1 : 0)) || pos;
    S.flying = true; S.trans = null;
    const target = viewCamera(trip, ahead, performance.now(), 1e6);
    S.rel = null;
    map.once('moveend', () => { if (id === flightId) { S.flying = false; blendCamera(900); } });
    map.flyTo({ ...target, duration: dur, curve: 1.5, essential: true });
  } else if (S.cut) {
    // 淡出後換車：直接跳到新機位，不從舊的位置滑過去
    ++flightId; S.flying = false; S.trans = null; S.cut = false;
  } else {
    ++flightId; S.flying = false; blendCamera(1600);
  }
}
function blendCamera(dur) {
  S.trans = { c: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing(), t0: performance.now(), dur };
}
const angDiff = (a, b) => ((b - a + 540) % 360) - 180;
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function unfollow() { S.follow = null; S.followPaused = false; S.flying = false; S.trans = null; pushTrains(true); renderCaption(); renderViewBtn(); }
function stepCamera(now, dt) {
  if (!S.follow || S.flying || !map || !S.mapReady) return;
  if (S.hold && !S.followPaused) return; // 手指按著還沒決定是點還是拖：鏡頭先不動，不然會打斷地圖的手勢
  S.camT = curMin();
  const pos = tripPos(S.follow, S.camT);
  if (!pos) return;
  if (S.followPaused) {
    // 自由視角：使用者自己控制角度與遠近，畫面只跟著列車平移，車子不會跑出畫面
    const ll = unproj(pos.x, pos.y), prev = S.freeLast; S.freeLast = ll;
    if (prev && !S.touching && !map.isMoving()) {
      const c = map.getCenter(), cam = { center: [c.lng + ll[0] - prev[0], c.lat + ll[1] - prev[1]] };
      // 傾斜按鈕：每一格往目標俯仰角靠近一點，跟平移一起做，車子不會在動畫中跑掉
      if (S.tiltTo != null) { const p0 = map.getPitch(); cam.pitch = p0 + (S.tiltTo - p0) * (1 - Math.exp(-dt / 110)); if (Math.abs(S.tiltTo - cam.pitch) < 0.2) { cam.pitch = S.tiltTo; S.tiltTo = null; } }
      if (!camSame(cam)) { map.jumpTo(cam); S.camMoved = true; }
    }
    return;
  }
  const cam = viewCamera(S.follow, pos, now, dt);
  if (S.trans) {
    const T = S.trans, k = ease(Math.min(1, (now - T.t0) / T.dur));
    cam.center = [T.c.lng + (cam.center.lng - T.c.lng) * k, T.c.lat + (cam.center.lat - T.c.lat) * k];
    cam.zoom = T.zoom + (cam.zoom - T.zoom) * k;
    cam.pitch = T.pitch + (cam.pitch - T.pitch) * k;
    cam.bearing = T.bearing + angDiff(T.bearing, cam.bearing) * k;
    if (k >= 1) S.trans = null;
  }
  if (!camSame(cam)) { map.jumpTo(cam); S.camMoved = true; }
}
function unlockView() {
  if (!S.follow) return;
  if (S.flying) {
    // 飛行途中被手指打斷：直接落到列車旁邊再交給使用者，不要停在半空中看不到車
    map.stop(); S.flying = false; ++flightId;
    const pos = tripPos(S.follow, curMin());
    if (pos) { S.rel = null; try { map.jumpTo(viewCamera(S.follow, pos, performance.now(), 1e6)); } catch {} }
  }
  S.followPaused = true; S.trans = null; S.freeLast = null; S.tiltTo = null;
  renderCaption(true); renderViewBtn();
}
function setView(id) {
  S.view = id; store.set('view2', id); S.rel = null; S.ts = null; S.cabB = null;
  if (S.follow) { S.followPaused = false; startCamera(false); }
  renderViewBtn(); renderCaption(true);
}
function cycleView() { if (S.follow && S.followPaused) return setView(S.view); /* 自由視角時先鎖回原視角 */ const i = VIEWS.findIndex(v => v.id === S.view); setView(VIEWS[(i + 1) % VIEWS.length].id); }
// 自由視角時右側的傾斜按鈕（手機上也可以兩指上下滑動，電腦可按住右鍵拖曳）
function tilt(d) { if (!S.follow || !S.followPaused) return; const base = S.tiltTo != null ? S.tiltTo : map.getPitch(); S.tiltTo = Math.max(0, Math.min(COARSE ? 76 : 80, base + d)); }
$('#tiltup').addEventListener('click', () => tilt(-12));
$('#tiltdown').addEventListener('click', () => tilt(12));
function renderViewBtn() {
  document.body.classList.toggle('free', !!(S.follow && S.followPaused));
  document.body.classList.toggle('v-window', !!(S.follow && !S.followPaused && S.view === 'window'));
  const b = $('#viewbtn'); b.textContent = S.follow && S.followPaused ? '◉ 回到' + viewName() : '視角・' + viewName(); b.disabled = !S.follow;
}

/* 漫遊：每隔一段時間換一列車（偶爾換成機場起降的飛機），偏好行駛中、不同系統的列車，並換個視角 */
// 漫遊節奏（⚙ 看車節奏）：坐到終點、慢 5 分鐘、中 3 分鐘、快 1 分鐘換一列車
const ROAM_PACE = { ride: Infinity, slow: 300, mid: 180, fast: 60 }; // ride：整趟坐到終點才換車
S.pace = ROAM_PACE[store.get('pace', 'slow')] ? store.get('pace', 'slow') : 'slow';
const roamSec = () => ROAM_PACE[S.pace];
function pickRoamTrip() {
  const pool = S.positions.filter(p => !p.pos.atStation && p.trip !== S.follow);
  if (!pool.length) return null;
  const lastG = S.follow ? sysGroup(S.follow.sys) : null;
  // 風景好的路段（海線、南迴、花東⋯）與這個時間適合看的地方（黃昏西海岸、清晨東海岸、夜裡的城市）加重，見 relax.js 的 scenicOf
  const scen = p => typeof scenicOf === 'function' ? scenicOf(p.trip, p.pos).w : 1;
  // 坐到終點：挑還有一大段路要走的車（剩不到 10 分鐘的幾乎不挑）
  const m = curMin(), left = p => { const n = p.trip.times.length - 1; let e = effTime(p.trip, n, 'arr') - m; if (e < -720) e += 1440; return Math.max(0, e); };
  const far = p => S.pace === 'ride' ? Math.min(3, Math.max(0.02, (left(p) - 8) / 30)) : 1;
  const weight = p => (p.trip.sys === 'TRA' ? (p.trip.type === '區間' ? 2 : 5) : p.trip.sys === 'THSR' ? 4 : 2) * (sysGroup(p.trip.sys) === lastG ? 0.4 : 1) * scen(p) * far(p);
  const total = pool.reduce((a, p) => a + weight(p), 0);
  let r = Math.random() * total;
  for (const p of pool) { r -= weight(p); if (r <= 0) return p.trip; }
  return pool[0].trip;
}
// 漫遊也會去機場看飛機起降：大約每四、五次換一次飛機，剛看完飛機就換回列車。
// 只挑一分鐘左右就要起飛離地或落地的航班（不挑停在地上滑行等待的），看完那一刻就換下一個
function pickRoamFlight() {
  if (typeof AIR === 'undefined' || !AIR.on || AIR.watch || !S.mapReady || Math.random() > 0.5) return null;
  const m = curMin(), c = [];
  for (const f of AIR.flights) for (const ap of WATCH_APS) {
    const ev = eventTime(f, ap); if (!ev) continue;
    let dt = ev.t - m; if (dt < -720) dt += 1440; if (dt > 720) dt -= 1440;
    if (dt > 0.1 && dt < 1.2 && watchPhase(f, ap, m)) c.push({ f, ap, t: m + dt });
  }
  return c.length ? c[Math.floor(Math.random() * c.length)] : null;
}
// 漫遊中的飛機：離地或落地後約 25 秒就換下一個
function roamFlightDone() {
  const R = S.roamFlight; if (!R) return false;
  if (!AIR.watch || !AIR.watch.f) return true;
  // 自己按了「換一架」：交給一般的漫遊計時
  if (AIR.watch.f.id !== R.f.id) { S.roamFlight = null; return false; }
  return curMin() > R.t + 0.4;
}
function roamNext() {
  S.roamFlight = null;
  const F = S.pace === 'ride' ? null : pickRoamFlight(); // 坐到終點的節奏不插播飛機
  // 看飛機會先關掉漫遊，這裡要讓漫遊繼續計時
  if (F) { AIR.view = 'auto'; S.roamKeep = true; try { watchFlight(F.f); } finally { S.roamKeep = false; }
    // 等起飛或落地之後再換（roamFlightDone），一般計時只當保險
    S.roamFlight = F; S.roamAt = performance.now() + 120000; return; }
  const t = pickRoamTrip(); if (!t) return;
  const views = VIEWS.map(v => v.id).filter(v => v !== S.view);
  // 車窗視角最像坐在車上發呆，漫遊時多給一點機會
  const pick = Math.random() < 0.25 && S.view !== 'window' ? 'window' : views[Math.floor(Math.random() * views.length)];
  // 換車時畫面先淡出，在黑幕後直接跳到下一列車，等圖磚載入一下再淡入（不在全台上空飛來飛去）
  const go = cut => { S.view = pick; follow(t, { fly: !S.follow, cut }); };
  if (S.follow && !S.followPaused && typeof fadeSwap === 'function') fadeSwap(() => go(true)); else go(false);
}
function setRoam(on) {
  if (!on && S.roamKeep) return;
  S.roam = on; const rb = $('#roambtn'); rb.setAttribute('aria-pressed', String(on)); rb.textContent = on ? '換下一個 ›' : '漫遊';
  rb.title = on ? '漫遊中：按一下換下一列車或飛機' : '每隔一段時間自動換一列車，偶爾去機場看飛機起降';
  if (on) { S.roamAt = performance.now() + roamSec() * 1000; if (!S.follow || S.followPaused) roamNext(); }
}

/* ---------- 字卡 ---------- */
const cap = $('#caption');
function nextStopIdx(trip, m) {
  for (let i = 0; i < trip.nodes.length; i++) if (trip.times[i].stop && effTime(trip, i, 'dep') >= m) return i;
  return -1;
}
// 跨午夜的班次以前一營運日的分鐘數計
function tripMinute(trip) {
  const m = curMin();
  return m < 240 && !tripPosAt(trip, m) && tripPosAt(trip, m + 1440) ? m + 1440 : m;
}
function trainTitle(t) {
  if (t.sys === 'THSR') return `高鐵 ${t.no} 次`;
  if (t.no) return `${t.type} ${t.no} 次`;
  return t.type;
}
/* 月台編號：依網站 3D 車站的配置（scene.js 的 stationLayout），和畫面上列車停的那一條對得上。
   順行（台鐵、高鐵單號車次／捷運往路線終點方向）從第 1 月台起編，逆行接在後面；大站每個方向兩條月台股道。
   TDX 沒有逐車的月台資料，所以這是網站自己的編號，不是車站實際的月台號碼 */
function platformNo(t, i) {
  const node = t.nodes[i]; if (!node || !t.times[i] || !t.times[i].stop) return 0;
  let fwd;
  if ((t.sys === 'TRA' || t.sys === 'THSR' || t.sys === 'AFR') && /^\d+/.test(t.no)) fwd = parseInt(t.no, 10) % 2 === 1;
  else {
    // 用下一站判斷方向；終點站沒有下一站，改用前一站（以前終點站會被算成反方向的月台）
    const L = t.line, at = k => L ? L.nodes.indexOf(t.nodes[k]) : -1, a = at(i);
    if (L && L.loop) fwd = t.dest === '環狀順行';
    else if (i < t.nodes.length - 1) fwd = at(i + 1) > a;
    else fwd = i > 0 ? at(i - 1) < a : true;
  }
  const n = Math.max(1, stationTracks(node, t));
  let slot = 1;
  if (t._stopAt && t._stopAt.node === node && t._slot) slot = Math.min(t._slot, n);
  else { const m = SLOT_MEM.get(t.idx + '|' + node.id); if (m) slot = Math.min(m, n); }
  return fwd ? slot : n + slot;
}
// 轉乘：同一座車站（同名或 300 公尺內）其他路線、系統
function transfersAt(t, node) {
  const own = t.line ? (t.line.label || t.line.name) : null, out = new Map();
  for (const n of NODES) {
    if (Math.abs(n.x - node.x) > 0.3 || Math.abs(n.y - node.y) > 0.3 || Math.hypot(n.x - node.x, n.y - node.y) > 0.3) continue;
    if (n.sys === 'TRA' || n.sys === 'THSR' || n.sys === 'AFR') { if (n.sys !== t.sys && n.lines.size) out.set(SYSTEMS[n.sys].name, n.sys === 'THSR' ? '#F07F1F' : n.sys === 'AFR' ? '#B8322A' : '#9DB0C2'); continue; }
    for (const nm of n.lines) {
      if (nm === own) continue;
      const L = LINES.find(L => (L.label || L.name) === nm);
      out.set(nm, L ? L.color : '#9DB0C2');
    }
  }
  return [...out].slice(0, 5);
}
/* ---------- 到站播報：跟拍的列車快進站時，畫面上方打出「下一站」字卡，響一聲提示音 ---------- */
const Arrive = { key: '', el: null, timer: 0 };
function arriveCheck(t, m, ni, pos) {
  if (!t || !pos || pos.atStation || ni < 1 || S.followPaused) return;
  const left = effTime(t, ni, 'arr') - m;
  const key = t.idx + '|' + ni;
  // 進站前約 50 秒；剛開始跟車時離站還很遠就不打，等快到的時候再打
  if (left > 0.85 || left < 0.05 || Arrive.key === key) return;
  Arrive.key = key;
  const node = t.nodes[ni], last = ni === t.nodes.length - 1, plat = platformNo(t, ni), xs = transfersAt(t, node);
  if (!Arrive.el) { Arrive.el = document.createElement('div'); Arrive.el.id = 'arrive'; Arrive.el.setAttribute('aria-live', 'polite'); document.body.append(Arrive.el); }
  const el = Arrive.el;
  el.style.setProperty('--tone', t.color || 'var(--accent)');
  el.innerHTML = `<div class="k"><span>${last ? '終點站' : '下一站'}</span><span class="en">${last ? 'TERMINAL' : 'NEXT STATION'}</span></div>
    <div class="nm">${esc(stName(node))}</div>
    <div class="sub"><span>${esc(trainTitle(t))}</span>${plat ? `<span class="pl">第 ${plat} 月台</span>` : ''}${last ? '<span>感謝您的搭乘</span>' : ''}</div>
    ${xs.length ? `<div class="xf"><span class="lab">轉乘</span>${xs.map(([n, c]) => `<span class="chip" style="--c:${c}">${esc(n)}</span>`).join('')}</div>` : ''}
    <div class="bar"><i></i></div>`;
  el.classList.remove('on'); void el.offsetWidth; el.classList.add('on');
  const bar = el.querySelector('.bar i'); bar.style.transition = 'none'; bar.style.transform = 'scaleX(1)'; void bar.offsetWidth;
  bar.style.transition = 'transform 8s linear'; bar.style.transform = 'scaleX(0)';
  clearTimeout(Arrive.timer); Arrive.timer = setTimeout(() => el.classList.remove('on'), 8000);
  Sound.chime();
}
function arriveHide() { if (Arrive.el) Arrive.el.classList.remove('on'); clearTimeout(Arrive.timer); Arrive.key = ''; }
let capKey = '', capTimer = 0;
function renderCaption(force) {
  const t = S.follow;
  if (!t) { cap.classList.add('fade'); clearTimeout(capTimer); capTimer = setTimeout(() => { if (!S.follow) cap.hidden = true; }, 600); capKey = ''; if (Arrive.key) arriveHide(); return; }
  clearTimeout(capTimer);
  if (cap.hidden) { cap.hidden = false; requestAnimationFrame(() => cap.classList.remove('fade')); } else cap.classList.remove('fade');
  const m = tripMinute(t), pos = tripPos(t, curMin());
  const ni = nextStopIdx(t, m);
  const stops = t.times.filter(x => x.stop).length;
  const done = t.times.filter((x, i) => x.stop && effTime(t, i, 'dep') < m).length;
  let next = '', eta = '';
  if (!pos) next = effTime(t, 0, 'dep') > m ? '尚未發車' : '已抵達終點';
  else if (ni >= 0) {
    const at = pos.atStation && pos.seg === ni;
    next = (at ? '停靠 ' : '') + t.nodes[ni].name;
    const mins = Math.max(0, Math.round(effTime(t, ni, at ? 'dep' : 'arr') - m));
    eta = at ? (mins ? `${mins} 分後開車` : '即將開車') : (mins ? `${mins} 分後到站` : '即將到站');
  }
  if (Arrive.key && !Arrive.key.startsWith(t.idx + '|')) arriveHide();
  arriveCheck(t, m, ni, pos);
  const plat = ni >= 0 && next && next !== '已抵達終點' && next !== '尚未發車' ? platformNo(t, ni) : 0;
  const total = t.cum[t.cum.length - 1] || 1;
  const progress = pos ? Math.min(1, pos.km / total) : (next === '已抵達終點' ? 1 : 0);
  const dl = Math.round(t.liveDelay != null ? t.liveDelay : t.delay || 0);
  const delay = t.sys === 'TRA' ? (dl ? `<span class="late">晚 ${dl} 分</span>` : '<span class="ok">準點</span>') : '';
  const speed = pos && !pos.atStation ? Math.round((t.cum[pos.seg + 1] - t.cum[pos.seg]) / Math.max(0.1, effTime(t, pos.seg + 1, 'arr') - effTime(t, pos.seg, 'dep')) * 60) : 0;
  const key = [t.idx, next, eta, Math.round(progress * 200), S.followPaused, speed, dl, plat].join('|');
  if (key === capKey && !force) return;
  capKey = key;
  cap.classList.toggle('mini', !S.capOpen);
  cap.setAttribute('role', 'button'); cap.tabIndex = 0; cap.setAttribute('aria-expanded', String(!!S.capOpen)); cap.setAttribute('aria-label', '列車資訊，按下可' + (S.capOpen ? '收起' : '展開'));
  cap.innerHTML = `
    <div class="strip"><span class="dot" style="background:${t.color};color:${t.color}"></span><b class="nm">${esc(trainTitle(t))}</b><span class="nx">${esc(next)}</span><span class="eta">${esc(eta.replace('分後到站', '分').replace('分後開車', '分開車'))}</span><button class="x" id="leave" aria-label="離開"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="kicker"><span class="dot" style="background:${t.color};color:${t.color}"></span>${esc(SYSTEMS[t.sys].name)}${t.car ? ' · ' + esc(t.car) : ''}${delay ? ' · ' + delay : ''}</div>
    <h2>${esc(trainTitle(t))}</h2>
    <div class="route">${esc(t.origin)} → ${esc(t.dest)}</div>
    <div class="next"><div><div class="lab">${pos && pos.atStation ? '此刻' : '下一站'}${plat ? `<span class="plat" title="依網站 3D 車站配置編號">第 ${plat} 月台</span>` : ''}</div><b>${esc(next)}</b></div><span class="eta">${esc(eta)}</span></div>
    <div class="bar"><i style="width:${(progress * 100).toFixed(1)}%"></i></div>
    <div class="meta"><span>已過 ${done} / ${stops} 站</span><span>${speed ? '約 ' + speed + ' km/h' : ''}</span></div>
    <div class="caprow"><button class="pillbtn small" id="leave2">離開</button><button class="pillbtn small" id="capshare" title="複製直接開到這班車的連結">分享這班車</button></div>`;
}
// 字卡預設是一條細長的列，點一下展開完整資訊，再點一下收起
cap.addEventListener('click', e => {
  const lv = e.target.closest && e.target.closest('#leave, #leave2'); if (lv) { setRoam(false); unfollow(); return; }
  if (e.target.closest && e.target.closest('#capshare')) { Share.share(); return; }
  S.capOpen = !S.capOpen; store.set('capOpen', S.capOpen); renderCaption(true);
});
cap.addEventListener('keydown', e => {
  if (e.target !== cap || (e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault(); e.stopPropagation(); // 空白鍵不要再觸發全域的播放／暫停
  S.capOpen = !S.capOpen; store.set('capOpen', S.capOpen); renderCaption(true);
});

/* ---------- 選車 ---------- */
const picker = $('#picker'), scrim = $('#scrim'), pq = $('#pq'), plist = $('#plist'), settings = $('#settings');
const TYPE_ORDER = { '普悠瑪': 0, '太魯閣': 1, '自強': 2, '莒光': 3, '區間快': 4, '區間': 5 };
function openPicker() { settings.hidden = true; sky.hidden = true; musicPanel.hidden = true; picker.hidden = false; scrim.hidden = false; renderPicker(); setTimeout(() => pq.focus({ preventScroll: true }), 50); }
function closePicker() { picker.hidden = true; scrim.hidden = true; }
function renderPicker() {
  if (S.pickGroup === 'air' && typeof renderAirPick === 'function') return renderAirPick(); // 飛機分頁在 air.js
  const q = normName(pq.value.trim());
  let rows = S.positions.filter(p => S.pickGroup === 'all' || sysGroup(p.trip.sys) === S.pickGroup);
  if (q) {
    const qn = q.replace(/^0+/, '');
    rows = rows.filter(({ trip: t }) => (t.no && (t.no.replace(/^0+/, '') === qn || t.no.startsWith(q))) || t.type.includes(q)
      || (t.car && t.car.toUpperCase().includes(q.toUpperCase())) || t.dest.includes(q) || t.origin.includes(q)
      || t.nodes.some((n, i) => t.times[i].stop && n.name === q) || (q === '高鐵' && t.sys === 'THSR'));
  }
  const grp = t => t.sys === 'TRA' ? 0 : t.sys === 'THSR' ? 1 : 2;
  rows.sort((a, b) => grp(a.trip) - grp(b.trip) || (TYPE_ORDER[a.trip.type] ?? 9) - (TYPE_ORDER[b.trip.type] ?? 9)
    || (+a.trip.no || 0) - (+b.trip.no || 0) || a.trip.type.localeCompare(b.trip.type));
  const shown = rows.slice(0, 160);
  const rowHtml = ({ trip: t, pos }, tag) => {
    const ni = nextStopIdx(t, tripMinute(t));
    const where = ni >= 0 ? (pos.atStation && pos.seg === ni ? '停靠 ' : '往 ') + t.nodes[ni].name : '';
    return `<button data-i="${t.idx}"><span class="c" style="background:${t.color}"></span><span class="n">${esc(trainTitle(t))}</span><span class="d">${esc(t.origin)} → ${esc(t.dest)}</span>${tag ? `<span class="tag">${esc(tag)}</span>` : `<span class="s">${esc(where)}</span>`}</button>`;
  };
  // 沒有搜尋時，最上面列出幾列正在風景好的路段（或這個時間適合看的地方）行駛的車
  let top = '';
  if (!q && typeof scenicOf === 'function') {
    const best = rows.filter(r => !r.pos.atStation).map(r => ({ r, sc: scenicOf(r.trip, r.pos) })).filter(x => x.sc.w >= 3).sort((a, b) => b.sc.w - a.sc.w);
    const seen = new Set(), pick = [];
    for (const x of best) { if (seen.has(x.sc.name)) continue; seen.add(x.sc.name); pick.push(x); if (pick.length >= 4) break; }
    if (pick.length) top = `<div class="pick-h">現在適合看</div>` + pick.map(x => rowHtml(x.r, x.sc.label)).join('') + `<div class="pick-h">全部列車</div>`;
  }
  plist.innerHTML = shown.length ? top + shown.map(r => rowHtml(r)).join('') + (rows.length > shown.length ? `<div class="empty">另有 ${rows.length - shown.length} 列，請用搜尋縮小範圍</div>` : '')
    : `<div class="empty">${q ? '目前沒有符合的行駛中列車' : '這個時間沒有行駛中的列車'}</div>`;
}
$('#pickbtn').addEventListener('click', openPicker);
$('#pclose').addEventListener('click', closePicker);
scrim.addEventListener('click', closePicker);
pq.addEventListener('input', renderPicker);
pq.addEventListener('keydown', e => { if (e.key === 'Enter') { const b = plist.querySelector('button[data-i]'); if (b) b.click(); } if (e.key === 'Escape') closePicker(); e.stopPropagation(); });
$('#ptabs').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  S.pickGroup = b.dataset.g;
  document.querySelectorAll('#ptabs button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  renderPicker();
});
plist.addEventListener('click', e => {
  const b = e.target.closest('button[data-i]'); if (!b) return;
  setRoam(false); follow(TRIPS[+b.dataset.i]);
});

/* ---------- 點地圖 ---------- */
let popup = null;
function onMapClick(e) {
  const box = [[e.point.x - 10, e.point.y - 10], [e.point.x + 10, e.point.y + 10]];
  const hit = map.queryRenderedFeatures(box, { layers: ['train', 'train-halo', 'st-dot'] });
  const tr = hit.find(f => f.layer.id !== 'st-dot'), t = tr ? TRIPS[tr.properties.idx] : TrainGL.pick(e.point);
  if (t) { if (t !== S.follow || S.followPaused) { setRoam(false); follow(t); } return; }
  const st = hit.find(f => f.layer.id === 'st-dot');
  if (st) showStation(NODES[st.properties.id]);
}
function showStation(n) {
  const m = curMin(), rows = [];
  for (const [trip, i] of (NODE_TRIPS.get(n.id) || [])) {
    if (i === trip.nodes.length - 1) continue;
    for (const off of [0, 1440]) {
      const dep = effTime(trip, i, 'dep') - off;
      if (dep >= m - 0.5 && dep <= m + 120) rows.push({ trip, dep, sched: trip.times[i].dep - off });
    }
  }
  rows.sort((a, b) => a.dep - b.dep);
  const html = `<div class="pop"><h5>${esc(n.sys === 'THSR' ? '高鐵' + n.name + '站' : n.name)}</h5><div class="sys">${esc(SYSTEMS[n.sys].name)} · ${esc([...n.lines].join('、'))}</div>
    ${rows.slice(0, 6).map(r => { const cd = Math.round(r.dep - m); return `<button data-i="${r.trip.idx}"><span class="c" style="background:${r.trip.color}"></span><span class="t">${fmtHM(r.sched)}</span><span>${esc(r.trip.no ? (r.trip.sys === 'THSR' ? '高鐵 ' : r.trip.type + ' ') + r.trip.no : r.trip.type)} 往${esc(r.trip.dest)}</span><span class="cd">${cd > 0 ? cd + ' 分' : '進站'}</span></button>`; }).join('') || '<div class="sys">接下來 2 小時沒有班次</div>'}</div>`;
  if (popup) popup.remove();
  popup = new maplibregl.Popup({ offset: 12, maxWidth: '300px' }).setLngLat([n.lon, n.lat]).setHTML(html).addTo(map);
  popup.getElement().addEventListener('click', e => {
    const b = e.target.closest('button[data-i]'); if (!b) return;
    const t = TRIPS[+b.dataset.i]; popup.remove();
    if (tripPos(t, curMin())) { setRoam(false); follow(t); }
  });
}

/* ---------- 時間 ---------- */
// 平常是現在的時間。深夜沒有車的時候可以「重播」今天稍早的時段（S.shift：畫面時間比現在早多少毫秒），
// 列車、光線、航班都照那個時間走，時鐘旁邊標「重播」
function renderClock() {
  const d = new Date(S.simMs + TW);
  $('#clock').textContent = [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(x => String(x).padStart(2, '0')).join(':');
  const tag = $('#replaytag'); if (tag) tag.hidden = !S.shift;
}
// 把畫面時間設成今天（還沒到就用昨天）的 hour 點；hour 為 null 回到現在
function setReplay(hour) {
  if (hour == null) S.shift = 0;
  else { const now = Date.now(); let t = dayStart(now) + hour * 3600e3; if (t > now - 60e3) t -= 864e5; S.shift = now - t; }
  S.replayHour = hour == null ? null : hour;
  S.simMs = Date.now() - S.shift;
  // 換了時間：原本跟拍的車多半不在路上了，重新算位置；漫遊中就換一列
  updatePositions(true); pushTrains(true); renderClock(); applyLook(true);
  if (S.follow && !tripPos(S.follow, curMin())) { if (S.roam) roamNext(); else unfollow(); }
  renderCaption(true);
  if (typeof renderReplayBtns === 'function') renderReplayBtns();
}

/* ---------- 工具列 ---------- */
// 漫遊中再按一下就直接換下一列車；按「離開」或自己選車才會停止漫遊
$('#roambtn').addEventListener('click', () => { if (S.roam) { S.roamAt = performance.now() + roamSec() * 1000; roamNext(); } else setRoam(true); });
// 漫遊時正在看飛機：按飛機字卡的「離開」或 Esc 也一併停止漫遊
window.addEventListener('click', e => { if (S.roam && e.target.closest && e.target.closest('#airexit, #airexit2')) setRoam(false); }, true);
window.addEventListener('keydown', e => { if (S.roam && e.key === 'Escape' && typeof AIR !== 'undefined' && AIR.watch && !e.target.matches('input, textarea')) setRoam(false); }, true);
$('#overview').addEventListener('click', () => { setRoam(false); unfollow(); if (map) map.flyTo({ ...TAIWAN, duration: 2500 }); });
// 隱藏介面：手機瀏覽器多半不支援全螢幕 API，改成把畫面上的按鈕全部收起來；支援的瀏覽器順便進入全螢幕
function toggleClean(on = !document.body.classList.contains('clean')) {
  document.body.classList.toggle('clean', on); $('#cleanbtn').setAttribute('aria-pressed', String(on));
  // 地圖上的文字（站名、地名、路名、店家）也一起收起來
  if (map && S.mapReady) for (const l of map.getStyle().layers) if (l.type === 'symbol') map.setLayoutProperty(l.id, 'visibility', on || (l.id === 'st-label' && !S.labels) ? 'none' : 'visible');
  try { if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {}); else if (!on && document.fullscreenElement) document.exitFullscreen(); } catch {}
}
$('#cleanbtn').addEventListener('click', () => toggleClean(true));
$('#unclean').addEventListener('click', () => toggleClean(false));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('clean')) toggleClean(false); });
const musicBtn = $('#musicbtn'), musicPanel = $('#music');
/* 台灣電台：右上角的收音機按鈕打開面板，挑一台收聽；上次聽的電台下次按開始時會接著播 */
let rq = '';
function playRadio(st) { if (!st) return; store.set('radio', true); Radio.play(st); }
function stopRadio() { store.set('radio', false); Radio.stop(); }
function toggleRadio() { if (Radio.on) stopRadio(); else { const st = Radio.current || Radio.last(); if (st) playRadio(st); else radioStep(0); } }
function radioStep(d) {
  const go = () => {
    const L = (Radio.list || []).filter(x => !Radio.isBad(x.id)); if (!L.length) return;
    const i = L.findIndex(x => Radio.current && x.id === Radio.current.id);
    playRadio(L[((i < 0 ? 0 : i + d) % L.length + L.length) % L.length]);
  };
  if (Radio.list) go(); else Radio.load().then(go, () => {});
}
const PLAY_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M8.5 5.5v13M15.5 5.5v13"/></svg>';
function renderMusic() {
  musicBtn.setAttribute('aria-pressed', String(Radio.on));
  $('#ambbtn').setAttribute('aria-pressed', String(Sound.ambient));
  $('#sfxbtn').setAttribute('aria-pressed', String(Sound.sfx));
  if (musicPanel.hidden) return;
  const st = Radio.current || Radio.last(), s = Radio.state, box = $('#rstate');
  $('#mtitle').textContent = st ? st.name : '台灣電台'; $('#mmood').textContent = st ? '直播' : '';
  box.className = s;
  box.innerHTML = '<span class="dot"></span>' + esc(s === 'playing' ? '直播中' : s === 'loading' ? '連線中…' : s === 'error' ? Radio.error : st ? '按播放收聽' : '從下面挑一個電台');
  const on = Radio.on, pb = $('#mplay'); pb.innerHTML = on ? PAUSE_SVG : PLAY_SVG; pb.setAttribute('aria-label', on ? '停止' : '播放');
  const L = Radio.list, el = $('#rlist');
  if (!L) {
    el.innerHTML = '<div class="empty">正在載入電台清單…</div>';
    Radio.load().then(() => renderMusic(), () => { el.innerHTML = '<div class="empty">電台目錄暫時連不上。<button id="rretry">再試一次</button></div>'; });
    return;
  }
  const q = rq.trim().toLowerCase(), shown = q ? L.filter(x => (x.name + ' ' + x.tags).toLowerCase().includes(q)) : L;
  el.innerHTML = shown.length ? shown.slice(0, 120).map(x => `<button data-id="${esc(x.id)}" aria-current="${!!(Radio.current && Radio.current.id === x.id)}" class="${Radio.isBad(x.id) ? 'bad' : ''}"><span class="t">${esc(x.name)}</span><span class="s">${Radio.isBad(x.id) ? '暫時連不上' : x.kbps ? x.kbps + 'k' : ''}</span><span class="m">${esc(x.tags || x.codec || '')}</span></button>`).join('')
    : '<div class="empty">找不到符合的電台</div>';
}
Radio.onChange(renderMusic);
Sound.onChange(renderMusic);
$('#rlist').addEventListener('click', e => {
  if (e.target.id === 'rretry') { Radio.load(true).catch(() => {}); return; }
  const b = e.target.closest('button[data-id]'); if (!b) return;
  const st = (Radio.list || []).find(x => x.id === b.dataset.id);
  if (st && Radio.current && Radio.current.id === st.id && Radio.on) return;
  playRadio(st);
});
$('#rq').addEventListener('input', e => { rq = e.target.value; renderMusic(); });
$('#rvol').value = String(Math.round(Radio.volume * 100));
$('#rvol').addEventListener('input', e => Radio.setVolume(e.target.value / 100));
Precip.onFlash = () => Sound.thunder();
$('#ambbtn').addEventListener('click', () => Sound.setAmbient(!Sound.ambient));
$('#sfxbtn').addEventListener('click', () => { Sound.setSfx(!Sound.sfx); if (Sound.sfx) Sound.chime(); });
document.addEventListener('pointerdown', () => Sound.unlock(), { once: true, capture: true });
musicBtn.addEventListener('click', () => {
  musicPanel.hidden = !musicPanel.hidden;
  if (!musicPanel.hidden) { settings.hidden = true; sky.hidden = true; closePicker(); renderMusic(); }
});
$('#mplay').addEventListener('click', toggleRadio);
$('#mprev').addEventListener('click', () => radioStep(-1));
$('#mnext').addEventListener('click', () => radioStep(1));
$('#setbtn').addEventListener('click', () => {
  settings.hidden = !settings.hidden;
  if (!settings.hidden) { closePicker(); sky.hidden = true; musicPanel.hidden = true; }
});
function toggleBtn(id, key, apply) {
  const b = $(id); b.setAttribute('aria-pressed', String(S[key]));
  b.addEventListener('click', () => { S[key] = !S[key]; store.set(key, S[key]); b.setAttribute('aria-pressed', String(S[key])); if (S.mapReady) apply(S[key]); });
}
toggleBtn('#terrainbtn', 'terrain', () => syncTerrain(true));
$('#qualityrow').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) setQuality(b.dataset.v); });
renderQualityBtns();
toggleBtn('#buildbtn', 'buildings', on => { for (const l of ['buildings', 'bld-edge', 'city3d', 'lamp-glow']) map.setLayoutProperty(l, 'visibility', on && !(Basemap.real && /^b/.test(l)) ? 'visible' : 'none'); try { City.sync(); } catch {} });
$('#baserow').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) Basemap.set(b.dataset.v); });
Basemap.render();
toggleBtn('#labelbtn', 'labels', on => map.setLayoutProperty('st-label', 'visibility', on ? 'visible' : 'none'));

$('#viewbtn').addEventListener('click', cycleView);

/* ---------- 光線與天氣面板 ---------- */
const sky = $('#sky');
$('#skybtn').addEventListener('click', () => { sky.hidden = !sky.hidden; if (!sky.hidden) { settings.hidden = true; musicPanel.hidden = true; closePicker(); renderSkyPanel(); } });
$('#todrow').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  S.tod = b.dataset.v; store.set('tod', S.tod); applyLook(true);
});
$('#wxrow').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  S.wx = b.dataset.v; store.set('wx', S.wx);
  if (S.wx === 'auto') updateRealWeather(true);
  applyLook(true);
});
// 天氣圖示用內嵌 SVG：手機上部分天氣 emoji（如霧）會顯示成方塊
const WX_SVG = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const CLOUD = '<path d="M7 17h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 10 3.5 3.5 0 0 0 7 17z"/>';
const WX_ICON = {
  clear: WX_SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  cloudy: WX_SVG(CLOUD.replace('17h', '18h').replace('0 0 7 17z', '0 0 7 18z')),
  rain: WX_SVG('<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 7 3.5 3.5 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>'),
  storm: WX_SVG('<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 7 3.5 3.5 0 0 0 7 14z"/><path d="M12.5 15l-2 3.5h3l-2 3.5"/>'),
  fog: WX_SVG('<path d="M4 8h16M3 12h18M5 16h14M8 20h8"/>'),
};
function renderSkyPanel() {
  document.querySelectorAll('#todrow button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === S.tod)));
  document.querySelectorAll('#wxrow button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === S.wx)));
  const W = WEATHER[lookWx()];
  $('#skybtn').innerHTML = (WX_ICON[lookWx()] || WX_ICON.clear) + '<span>光線與天氣</span>';
  const r = S.realWx;
  $('#wxnote').textContent = r ? `所在位置即時天氣：${WEATHER[r.wx].name} ${r.temp}°C（Open-Meteo，每 10 分鐘更新）` : '即時天氣讀取中，或目前無法取得（先顯示晴天）。';
}

/* ---------- TDX ---------- */
const tdxStatus = msg => { $('#tdxstatus').innerHTML = msg; };
let tdxGen = 0, tdxFails = 0;
const twDate = ms => new Date(ms + TW).toISOString().slice(0, 10);
function afterTripsChanged() {
  // 班次重建後 TRIPS 內的物件已換新，跟車對象要找回同一車次
  if (S.follow) {
    const f = S.follow;
    let same = TRIPS.includes(f) ? f : TRIPS.find(t => t.sys === f.sys && t.no && t.no === f.no && t.origin === f.origin);
    // 捷運沒有車次號：改找同一路線、同方向、此刻離原本位置最近的一班，鏡頭才不會被丟回全台
    if (!same && !f.no) {
      const m = curMin(), p0 = tripPos(f, m);
      if (p0) {
        let bd = 2;
        for (const t of TRIPS) {
          if (t.sys !== f.sys || t.dest !== f.dest) continue;
          const p = tripPos(t, m); if (!p) continue;
          const dd = Math.hypot(p.x - p0.x, p.y - p0.y);
          if (dd < bd) { bd = dd; same = t; }
        }
      }
    }
    if (same) S.follow = same; else unfollow();
  }
  updatePositions(true); pushTrains(); renderClock(); renderCaption(true);
}
async function connectTDX(cred, quiet) {
  const gen = ++tdxGen, isCurrent = () => gen === tdxGen;
  Sched.cancel('delays'); Sched.cancel('tdx-retry');
  tdxStatus('連線中…');
  try {
    // 時刻表先排進 TDX 佇列，捷運資料緊接著排（以前要等時刻表、誤點都讀完才開始讀捷運）
    const ttP = TDX.loadTimetables(cred);
    const delayP = TDX.get('v2/Rail/TRA/LiveTrainDelay', cred, 4); delayP.catch(() => {});
    const metroP = TDX.loadMetro(cred).catch(e => { console.warn(e); return null; });
    const trips = await ttP;
    if (!isCurrent()) return;
    TDX.applyTimetables(trips);
    TDX.ok = true; TDX.date = twDate(Date.now()); tdxFails = 0;
    perfMark('台鐵高鐵當日時刻表套用');
    afterTripsChanged(); // 官方時刻表一到就換上，不等捷運
    tdxStatus(`已載入 ${trips.length} 班台鐵與高鐵當日時刻，正在讀即時誤點與捷運資料…`);
    let d = 0; try { d = await TDX.loadDelays(cred, isCurrent, delayP); } catch {}
    if (!isCurrent()) return;
    perfMark('台鐵即時誤點套用');
    const metro = await metroP;
    if (!isCurrent()) return;
    if (metro && metro.trips.length) TDX.applyMetro(metro);
    perfMark('捷運官方資料套用');
    const ml = metro ? metro.covered.size : 0;
    let upd = '';
    try {
      const mt = await loadTdxMeta();
      if (mt && mt.updated) {
        const ageH = (Date.now() / 1000 - mt.updated) / 3600, when = new Date(mt.updated * 1000 + TW).toISOString();
        upd = ageH > 20 ? `（TDX 資料停在 ${when.slice(5, 10).replace('-', '/')} ${when.slice(11, 16)}，目前用那天的時刻表；誤點與營運快訊太舊，先不顯示）` : `（TDX 資料更新於 ${when.slice(11, 16)}，約每 10 分鐘更新）`;
        const stale = staleDelayMin(mt, Date.now());
        if (stale && ageH <= 20) upd += stale > 180 ? `<br>⚠ 台鐵即時誤點已經 ${stale} 分鐘沒有更新，先不套用誤點。` : `<br>⚠ 台鐵即時誤點已經 ${stale} 分鐘沒有更新，畫面上的誤點可能不準。`;
      }
    } catch {}
    if (!isCurrent()) return;
    tdxStatus(`已載入 ${trips.length} 班台鐵與高鐵當日時刻，${d} 列台鐵即時誤點` + (ml ? `；${ml} 條捷運／輕軌改用官方行駛時間與班距（${metro.trips.length} 班）。` : metro && metro.trips.length ? `；捷運依官方資料加開 ${metro.trips.length} 班區間車，全線仍用班表推估。` : '；捷運與輕軌沿用班表推估。') + upd);
    // 每分鐘讀一次誤點，跨日就重新載入當日時刻；分頁在背景時暫停、回到前景立刻補讀，讀取失敗逐次拉長間隔（見 sched.js）
    Sched.every('delays', 60e3, () => {
      const now = Date.now();
      if (twDate(now) !== TDX.date && minOfDay(now) >= 240) { connectTDX(cred, true); return; }
      return TDX.loadDelays(cred, isCurrent);
    }, { retry: 60e3, maxRetry: 10 * 60e3 });
    afterTripsChanged();
  } catch (err) {
    if (!isCurrent()) return;
    TDX.ok = false;
    tdxStatus(err instanceof TypeError ? '讀不到 TDX 資料，請確認網路連線。目前繼續使用班表推估。' : esc(err.message) + '。目前改用班表推估，稍後會自動重試。');
    if (!quiet) console.warn(err);
    // 資料暫時讀不到：3 分鐘後再試，還是不行就 6、12、24 分鐘，最長 30 分鐘
    Sched.after('tdx-retry', backoff(++tdxFails, 3 * 60e3, 30 * 60e3), () => { if (isCurrent() && !TDX.ok) connectTDX(cred, true); });
  }
}

/* ---------- 開場 ---------- */
function closeIntro(then) {
  const intro = $('#intro');
  intro.classList.add('out');
  S.started = true; document.body.classList.add('started'); syncTerrain(true); // 開場畫面後面只畫平面，按下開始才開 3D 地形
  setTimeout(() => { intro.hidden = true; }, 1300);
  // 上次離開時電台開著：按開始（使用者點擊，瀏覽器才肯出聲）就接著播上次那台
  if (store.get('radio', false) && Radio.last()) playRadio(Radio.last());
  then();
}
// 班次與軌道載入完成前先停用開場按鈕，避免漫遊或選車時還沒有列車
const startBtns = [$('#startroam'), $('#startpick')].filter(Boolean);
startBtns.forEach(b => { b.disabled = true; });
$('#startroam').addEventListener('click', () => closeIntro(() => setRoam(true)));
$('#startpick').addEventListener('click', () => closeIntro(openPicker));

/* ---------- 分享連結 ----------
   ?train=TRA-152        跟拍這一班（台鐵、高鐵、林鐵用車次）
   ?line=R&to=象山&at=緯度,經度   捷運沒有車次：同一路線、同方向、離這個位置最近的一班
   ?at=緯度,經度,縮放,方位,俯仰  自由瀏覽的畫面
   &v=視角 */
const Share = {
  q: new URLSearchParams(location.search),
  get wanted() { return this.q.has('train') || this.q.has('line') || this.q.has('at'); },
  url() {
    const u = new URL(location.href); for (const k of ['train', 'line', 'to', 'at', 'v']) u.searchParams.delete(k);
    const t = S.follow, f = (v, d) => (+v).toFixed(d);
    if (t) {
      const pos = tripPos(t, curMin()), ll = pos ? unproj(pos.x, pos.y) : null;
      if (t.no && t.sys !== 'TRTC') u.searchParams.set('train', t.sys + '-' + t.no);
      else if (t.line) { u.searchParams.set('line', t.line.id); u.searchParams.set('to', t.dest); }
      if (ll && !u.searchParams.has('train')) u.searchParams.set('at', f(ll[1], 5) + ',' + f(ll[0], 5));
      u.searchParams.set('v', S.view);
    } else if (map) {
      const c = map.getCenter();
      u.searchParams.set('at', [f(c.lat, 5), f(c.lng, 5), f(map.getZoom(), 2), f(map.getBearing(), 0), f(map.getPitch(), 0)].join(','));
    }
    return u.toString();
  },
  title() { const t = S.follow; return t ? `候車室：${trainTitle(t)}（${t.origin} → ${t.dest}）` : '候車室：全台交通即時動態'; },
  async share() {
    const url = this.url();
    try {
      if (navigator.share && COARSE) { await navigator.share({ title: this.title(), url }); return; }
      await navigator.clipboard.writeText(url); this.toast('已複製連結，貼給朋友就能直接開到' + (S.follow ? '這班車' : '這個畫面'));
    } catch (e) { if (e && e.name === 'AbortError') return; prompt('複製這個連結：', url); }
  },
  toast(msg) {
    let el = $('#sharetoast'); if (!el) { el = document.createElement('div'); el.id = 'sharetoast'; el.className = 'glass'; document.body.append(el); }
    el.textContent = msg; el.classList.add('on'); clearTimeout(this.tt); this.tt = setTimeout(() => el.classList.remove('on'), 2600);
  },
  label() {
    const tr = this.q.get('train'), ln = this.q.get('line');
    if (tr) { const [sys, no] = tr.split('-'); return `跟著${SYSTEMS[sys] ? SYSTEMS[sys].name : ''} ${no} 次`; }
    if (ln) { const L = LINES.find(L => L.id === ln); return L ? `跟著${L.label || L.name}（往${this.q.get('to') || ''}）` : '前往分享的畫面'; }
    return '前往分享的畫面';
  },
  find() {
    const m = curMin(), at = (this.q.get('at') || '').split(',').map(Number);
    const tr = this.q.get('train');
    if (tr) { const i = tr.indexOf('-'), sys = tr.slice(0, i), no = tr.slice(i + 1); return TRIPS.find(t => t.sys === sys && t.no === no && tripPos(t, m)) || null; }
    const ln = this.q.get('line'), to = this.q.get('to');
    if (!ln) return null;
    let best = null, bd = Infinity;
    const [px, py] = at.length >= 2 && isFinite(at[0]) ? proj(at[0], at[1]) : [NaN, NaN];
    for (const t of TRIPS) {
      if (!t.line || t.line.id !== ln || (to && t.dest !== to)) continue;
      const p = tripPos(t, m); if (!p) continue;
      const d = isFinite(px) ? Math.hypot(p.x - px, p.y - py) : 0;
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  },
  async open() {
    const v = this.q.get('v'); if (v && VIEWS.some(x => x.id === v)) setView(v);
    // 台鐵、高鐵的真實車次要等 TDX 時刻表載入（最多等 8 秒）；推估班表裡沒有同一個車次
    let t = this.find();
    for (let k = 0; !t && this.q.has('train') && !TDX.ok && k < 16; k++) { await new Promise(r => setTimeout(r, 500)); t = this.find(); }
    if (t) { follow(t); return; }
    const at = (this.q.get('at') || '').split(',').map(Number);
    if (at.length >= 2 && isFinite(at[0]) && isFinite(at[1]) && map) map.flyTo({ center: [at[1], at[0]], zoom: isFinite(at[2]) ? at[2] : 15.5, bearing: isFinite(at[3]) ? at[3] : map.getBearing(), pitch: isFinite(at[4]) ? at[4] : 60, duration: 2500, essential: true });
    if (this.q.has('train') || this.q.has('line')) this.toast('這班車現在不在路上（可能已經抵達終點），先帶你到附近看看');
  },
};
$('#sharebtn').addEventListener('click', () => Share.share());
if (Share.wanted) {
  // 從分享連結開啟：開場畫面多一顆主要按鈕，按下去直接跟拍那班車（按鈕本身也讓瀏覽器允許播放音樂）
  const b = document.createElement('button'); b.className = 'pillbtn primary'; b.id = 'startshare'; b.textContent = Share.label(); b.disabled = true;
  const box = $('#intro .btns'); box.prepend(b); $('#startroam').classList.remove('primary');
  startBtns.push(b);
  b.addEventListener('click', () => closeIntro(() => Share.open()));
}

/* ---------- 鍵盤 ---------- */
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea') || !$('#intro').hidden && !$('#intro').classList.contains('out')) return;
  if (e.key === 'r' || e.key === 'R') setRoam(!S.roam);
  else if (e.key === 'm' || e.key === 'M') toggleRadio();
  else if ((e.key === 'v' || e.key === 'V') && S.follow) cycleView();
  else if (e.key === 'f' || e.key === 'F') toggleClean();
  else if (e.key === 'Escape' && document.body.classList.contains('clean')) toggleClean(false);
  else if (e.key === 'Escape') { if (!picker.hidden) closePicker(); else if (!settings.hidden) settings.hidden = true; else if (!sky.hidden) sky.hidden = true; else if (!musicPanel.hidden) musicPanel.hidden = true; else { setRoam(false); unfollow(); } }
});

/* ---------- 主迴圈 ---------- */
let last = performance.now(), lastPush = 0, lastUi = 0;
// 整個網站只有這一個 requestAnimationFrame 迴圈；順序固定：飛機 → 指揮台 → 列車與鏡頭
function frame(now) {
  // 先排下一格：要排在地圖自己的重繪之前，下一格才會先輪到這裡
  requestAnimationFrame(frame);
  const ok = paceOk(now); // 畫質限幀：false 表示這一格跳過
  if (ok) runStep(stepPlanes, now);
  runStep(hudFrame, now); // 跑馬燈要每一格捲，不受限幀影響；裡面各項有自己的更新間隔
  if (ok) runStep(stepTrains, now);
}
// 其中一步出錯不能讓其他步驟跟著停；同一個錯誤只印一次，不會每秒洗 60 行
const stepErrs = new Set();
function runStep(fn, now) {
  try { fn(now); } catch (e) { const k = fn.name + e; if (!stepErrs.has(k)) { stepErrs.add(k); console.error(e); } }
}
function stepTrains(now) {
  const dt = Math.min(1000, now - last); last = now;
  if (S.playing) { if (S.live && S.speed === 1) S.simMs = Date.now() - (S.shift || 0); else S.simMs += dt * S.speed; }
  // 拉遠時列車一秒只移動不到一個像素：每 0.1 秒重送一次列車資料，整張地圖就得一直重畫，手機很吃力。
  // 依縮放放慢更新頻率；跟車時維持每 0.1 秒
  const zNow = S.mapReady ? map.getZoom() : 0;
  const pushGap = S.follow ? 100 : zNow < 9 ? 1000 : zNow < 12 ? 500 : zNow < 13.5 ? 200 : 100;
  S.camMoved = false; S.focusMoved = false;
  stepDelays(now); // 先推進誤點的漸變，這一格後面算的位置才會一致
  if (now - lastPush > pushGap) {
    updatePositions(); pushTrains(); lastPush = now;
    // 列車抵達終點：漫遊時換下一列
    if (S.roam && S.follow && !S.flying && !tripPos(S.follow, curMin())) roamNext();
  } else if (S.follow || (S.nearby && S.nearby.length)) pushFocusFrame();
  stepCamera(now, dt);
  Precip.step(dt, now);
  if (S.roam && !S.flying && (now > S.roamAt || roamFlightDone())) { S.roamAt = now + roamSec() * 1000; roamNext(); }
  if (now - lastUi > 500) {
    lastUi = now; renderClock(); renderCaption(); applyLook();
    if (!picker.hidden && document.activeElement !== pq) renderPicker();
    if (S.mapReady) updateRealWeather();
  }
  // 跟車時當格同步重繪：鏡頭、車身平移和背景執行緒剛送回的列車圖磚一起畫，
  // 不讓地圖自己排的重繪拿到「新車身＋舊平移」而前後跳一下
  const draw = S.mapReady && S.follow && !S.followPaused && !S.flying && (S.camMoved || S.focusMoved);
  if (draw) map.redraw();
  AutoQ.tick(now, draw);
}

/* ---------- ?perf：載入計時面板 ----------
   列出開頁後每個東西在第幾秒就緒，以及每個 TDX 請求的排隊、下載時間，方便在自己的手機或電腦上找出哪裡慢 */
if (PERF) {
  // 精簡摘要：連線狀態一行、各項就緒秒數、TDX 請求只列沒完成、失敗與最慢的幾個；「複製」可把完整紀錄貼給別人
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:99;max-width:min(420px,calc(100% - 16px));border-radius:10px;background:rgba(0,0,0,.8);color:#E8F0F2;font:11px/1.45 ui-monospace,Menlo,monospace;opacity:.94';
  box.innerHTML = '<div style="display:flex;gap:6px;padding:6px 8px 0"><b style="flex:1">載入計時</b><button data-a="copy">複製</button><button data-a="fold">收合</button></div><pre style="margin:0;padding:4px 10px 8px;white-space:pre-wrap;max-height:40vh;overflow:auto"></pre>';
  for (const b of box.querySelectorAll('button')) b.style.cssText = 'font:inherit;color:inherit;background:rgba(255,255,255,.15);border:0;border-radius:6px;padding:2px 8px;cursor:pointer';
  document.body.appendChild(box);
  const el = box.querySelector('pre');
  if (document.fonts) document.fonts.ready.then(() => perfMark('字型載入完成'));
  const sec = ms => (ms / 1000).toFixed(1) + 's';
  const name = j => j.path.replace(/^v\d\//, '').replace(/^(Rail|Bus|Air)\//, '');
  const line = j => (j.done ? sec(j.done - j.q) : j.sent ? '下載中 ' + sec(performance.now() - j.sent) : '排隊 ' + sec(performance.now() - j.q)) + '  ' + name(j) + (j.n !== undefined && j.n !== '' ? ' ×' + j.n : '') + (j.err ? ' ✗' + j.err : '');
  const text = full => {
    const rows = ['TDX 狀態：' + ($('#tdxstatus') ? $('#tdxstatus').textContent.trim().slice(0, 60) : '')];
    for (const [n, t] of PERF.marks.slice().sort((a, b) => a[1] - b[1])) rows.push(sec(t).padStart(6) + '  ' + n);
    const T = PERF.tdx;
    if (T.length) {
      const wait = T.filter(j => !j.sent && !j.done), dl = T.filter(j => j.sent && !j.done), err = T.filter(j => j.err), ok = T.filter(j => j.done && !j.err);
      rows.push('', `TDX 請求 ${T.length} 個：完成 ${ok.length}、下載中 ${dl.length}、排隊 ${wait.length}、失敗 ${err.length}`);
      const pick = full ? T : [...dl, ...err, ...wait.slice(0, 3), ...ok.slice().sort((a, b) => (b.done - b.q) - (a.done - a.q)).slice(0, 5)];
      for (const j of pick) rows.push('  ' + line(j));
    }
    return rows.join('\n');
  };
  let fold = false;
  box.addEventListener('click', e => {
    const a = e.target.dataset && e.target.dataset.a; if (!a) return;
    if (a === 'fold') { fold = !fold; el.hidden = fold; e.target.textContent = fold ? '展開' : '收合'; }
    if (a === 'copy') {
      const t = text(true), done = () => { e.target.textContent = '已複製'; setTimeout(() => { e.target.textContent = '複製'; }, 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(t).then(done, () => prompt('請手動複製', t)); else prompt('請手動複製', t);
    }
  });
  const draw = () => { if (!fold) el.textContent = text(false); };
  Sched.every('perf', 1000, draw); draw();
}

/* ---------- 啟動 ---------- */
async function boot() {
  perfMark('程式開始執行（地圖元件已下載）');
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 15000);
    const r = await fetch('data/rail.json', { signal: ctl.signal });
    clearTimeout(tm);
    if (r.ok) { const rd = await r.json(); applyRailData(rd); S.railData = rd; }
  } catch (e) { console.warn('軌道線形載入失敗，改用站間直線', e); }
  perfMark('軌道線形 rail.json');
  generateAll();
  Precip.init();
  initMap();
  renderViewBtn(); renderSkyPanel();
  updatePositions(); renderClock();
  startBtns.forEach(b => { b.disabled = false; });
  perfMark('開場按鈕可按');
  requestAnimationFrame(t => { last = t; frame(t); });
  store.set('tdx', {}); // 以前存在瀏覽器裡的個人金鑰不再使用，清掉
  connectTDX(TDX_CRED, true);
}
// 等後面的程式（城市、飛機、指揮台）都執行過再開始：軌道資料如果先到，地圖就緒時 City 可能還不存在，建築會整個不畫
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
