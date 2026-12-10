// 把 src/ 的瀏覽器程式放進 Node 的 vm 裡執行。那些檔案共用全域變數、沒有 export，
// 所以補上它們需要的最少全域（車站、路線、location、時鐘），再用 ev('名字') 取出要測的函式。
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

/* 測試用的小路網（台鐵）：甲─乙─丙─丁 由北往南一直線，每站相距 0.1 度（約 11 公里）；
   戊 在 乙 的東邊，路線 甲 乙 戊，給最短路徑用。高鐵兩站：北、南 */
const FIXTURE = `
const STATION_TEXT = {
  TRA: '甲,24.0,121.0\\n乙,23.9,121.0\\n丙,23.8,121.0\\n丁,23.7,121.0\\n戊,23.9,121.1',
  THSR: '北,24.0,120.5\\n南,23.0,120.5',
};
const LINES = [
  { id: 'a', sys: 'TRA', name: '縱貫', st: '甲 乙 丙 丁' },
  { id: 'b', sys: 'TRA', name: '支線', st: '乙 戊' },
  { id: 'h', sys: 'THSR', name: '高鐵', st: '北 南' },
];
const TZE_STOPS = new Set(), CK_STOPS = new Set(), QK_STOPS = new Set(), TRA_TYPES = {};
// scene.js 的替身：車長 200 公尺；台鐵每方向 2 條月台股道、高鐵 1 條；股道離中線 2、7、15 公尺
const trainLength = () => 0.2;
const stationTracks = (node, t) => t.sys === 'TRA' ? 2 : 1;
const stationLayout = (node, t) => ({ n: stationTracks(node, t), T: [0.002, 0.007, 0.015], P: [] });
const SLOT_MEM = new Map();
`;

function load() {
  const clock = { now: 0 };
  const ctx = vm.createContext({
    console, URLSearchParams, setTimeout, clearTimeout, AbortController, clock,
    location: { search: '', hostname: 'localhost', pathname: '/' },
    performance: { now: () => clock.now },
  });
  vm.runInContext(FIXTURE, ctx, { filename: 'fixture.js' });
  for (const f of ['engine.js', 'motion.js']) vm.runInContext(read(f), ctx, { filename: f });
  const ev = code => vm.runInContext(code, ctx);
  // 建一班車。stops：[站名, 到, 開, 是否停靠（預設停）]
  const trip = (stops, extra = {}) => {
    const t = { sys: 'TRA', no: '1', type: '區間', delay: 0, live: false, ...extra,
      nodes: stops.map(s => ev('NODE_BY').get((extra.sys || 'TRA') + ':' + s[0])),
      times: stops.map(([, arr, dep, stop = true]) => ({ arr, dep, stop })) };
    ev('registerTrip')(t);
    return t;
  };
  return { ev, clock, trip };
}
const plain = o => JSON.parse(JSON.stringify(o)); // vm 裡的物件原型不同，比較前先轉成一般物件
const near = (a, b, eps = 1e-9) => { if (!(Math.abs(a - b) <= eps)) throw new Error(`${a} 與 ${b} 相差超過 ${eps}`); };
module.exports = { load, plain, near };
