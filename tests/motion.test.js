const { test } = require('node:test'), assert = require('node:assert');
const { load, plain, near } = require('./helper');

const STOPS = [['甲', 600, 600], ['乙', 610, 612], ['丙', 620, 620, false], ['丁', 630, 630]];
// 放在指定位置的假列車（只測 untangle，不經過時刻表）
let idx = 0;
const at = (x, y, o = {}) => ({ trip: { idx: idx++, sys: o.sys || 'TRTC', live: !!o.live, nodes: [], times: [], cum: [] }, pos: { x, y, heading: o.heading || 0, atStation: !!o.atStation, km: 0, seg: 0 } });

/* ---------- 去重複 ---------- */
test('dropTwins：同方向疊在一起只留一列，班次編號小的優先', () => {
  const { ev } = load(), a = at(0, 0), b = at(0.05, 0);
  assert.deepEqual([...ev('dropTwins')([a, b])], [a]);
  assert.deepEqual([...ev('dropTwins')([b, a])], [a]); // 跟順序無關
});
test('dropTwins：優先留即時資料的，再優先留跟拍中的', () => {
  const { ev } = load(), a = at(0, 0, { live: true }), b = at(0.05, 0);
  assert.deepEqual([...ev('dropTwins')([a, b])], [a]);
  assert.deepEqual([...ev('dropTwins')([a, b], b.trip)], [b]);
});
test('dropTwins：對向會車、不同系統、離得夠遠都留著', () => {
  const { ev } = load();
  for (const b of [at(0.01, 0, { heading: Math.PI }), at(0.01, 0, { sys: 'KRTC' }), at(0.24, 0)]) assert.equal(ev('dropTwins')([at(0, 0), b]).length, 2);
});
test('dropTwins：方向在 ±π 交界也認得是同方向', () => {
  const { ev } = load();
  assert.equal(ev('dropTwins')([at(0, 0, { heading: 3.1 }), at(0.05, 0, { heading: -3.1 })]).length, 1);
});
test('dropTwins：一列停站、一列通過（待避）兩列都留；都停在同一點只留一列', () => {
  const { ev } = load();
  assert.equal(ev('dropTwins')([at(0, 0, { atStation: true }), at(0.001, 0)]).length, 2);
  assert.equal(ev('dropTwins')([at(0, 0, { atStation: true }), at(0.001, 0, { atStation: true })]).length, 1);
});
test('dropTwins：跨過分格的邊界也找得到', () => {
  const { ev } = load();
  assert.equal(ev('dropTwins')([at(0.499, 0.499), at(0.501, 0.501)]).length, 1);
});

/* ---------- 股道分配 ---------- */
// 停在乙站的列車
const stopped = (L, extra) => { const t = L.trip(STOPS, extra); return { trip: t, pos: L.ev('tripPosAt')(t, 611) }; };
test('assignTracks：同站同方向依序分到不同股道，分到了就不換', () => {
  const L = load(), assign = L.ev('assignTracks'), a = stopped(L), b = stopped(L);
  assert.equal(assign([a]), true); assert.equal(a.trip._slot, 1);
  assign([b, a]); assert.equal(a.trip._slot, 1); assert.equal(b.trip._slot, 2); // b 排在前面也不會搶走 a 的
  assert.equal(L.ev('SLOT_MEM').get(b.trip.idx + '|' + b.trip.nodes[1].id), 2);
  near(b.trip._turn.d, 0.013); // 第 2 股道離本線 15 - 2 公尺
});
test('assignTracks：沒有列車進出站就不重算', () => {
  const L = load(), assign = L.ev('assignTracks'), a = stopped(L);
  assign([a]); const turn = a.trip._turn;
  assert.equal(assign([a]), false); assert.equal(a.trip._turn, turn);
});
test('assignTracks：離站後清掉，空出來的股道給下一列', () => {
  const L = load(), assign = L.ev('assignTracks'), pos = L.ev('tripPosAt'), a = stopped(L), b = stopped(L), c = stopped(L);
  assign([a, b]);
  a.pos = pos(a.trip, 615); // a 已經開走
  assert.equal(assign([a, b, c]), true);
  assert.equal(a.trip._stopAt, null); assert.equal(a.trip._turn, null); assert.equal(a.trip._sid, 0);
  assert.equal(b.trip._slot, 2); assert.equal(c.trip._slot, 1);
});
test('assignTracks：上下行分開算；車比股道多時共用最後一條', () => {
  const L = load(), assign = L.ev('assignTracks'), up = [stopped(L), stopped(L), stopped(L)];
  const t = L.trip([['丁', 600, 600], ['乙', 610, 612], ['甲', 620, 620]]), down = { trip: t, pos: L.ev('tripPosAt')(t, 611) };
  assign([...up, down]);
  assert.deepEqual(up.map(p => p.trip._slot), [1, 2, 2]); assert.equal(down.trip._slot, 1);
});
test('assignTracks：捷運不分股道', () => {
  const { ev } = load(), m = at(0, 0, { atStation: true });
  ev('assignTracks')([m]); assert.equal(m.trip._stopAt, null);
});
test('untangle：被藏起來的列車再出現時，不會跟別人搶同一條股道', () => {
  const L = load(), un = L.ev('untangle'), a = stopped(L), b = stopped(L), far = (p, x) => ({ trip: p.trip, pos: { ...p.pos, x: p.pos.x + x } });
  un([a, far(b, 0.02)]); assert.deepEqual([a, b].map(p => p.trip._slot), [1, 2]);
  assert.deepEqual([...un([a, b], b.trip)], [b]); // 疊在同一點、正在跟拍 b：a 被藏起來，讓出第 1 股道
  const c = stopped(L); un([far(b, 0.02), far(c, 0.04)]); assert.equal(c.trip._slot, 1);
  un([a, far(b, 0.02), far(c, 0.04)]);
  assert.deepEqual([a, b, c].map(p => p.trip._slot), [2, 2, 1]); // a 不會再占著 c 的股道
});
test('untangle：車頭依轉轍曲線平順移到月台股道', () => {
  const L = load(), a = stopped(L), T = [];
  L.ev('untangle')([a]); near(a.trip._sid, 0.005, 1e-9);
  for (let d = 0; d <= 0.14; d += 0.01) { a.pos = { ...a.pos, km: a.trip.cum[1] + d }; L.ev('placeOnTracks')([a]); T.push(a.trip._sid); }
  for (let i = 1; i < T.length; i++) assert.ok(T[i] <= T[i - 1] + 1e-12);
  near(T.at(-1), 0);
});

/* ---------- 一秒一算、中間內插 ---------- */
test('lerpPos：方向走角度差小的那一邊', () => {
  const p = load().ev('lerpPos'), b = { x: 0, y: 0, km: 0, seg: 0, atStation: false };
  near(Math.cos(p({ ...b, heading: 3.1 }, { ...b, heading: -3.1 }, 0.5).heading), -1, 1e-9);
});
test('PosWindow：內插和逐點精確計算差不到一公尺，停站與車門完全一樣', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt'), W = ev('PosWindow');
  for (let m0 = 600; m0 < 630; m0 += 1 / 60) {
    const w = new W([t], m0, 1 / 60, pos);
    for (const k of [0.25, 0.5, 0.75]) {
      const m = m0 + k / 60; w.step(m);
      const e = pos(t, m), p = w.list[0].pos;
      if (!e) { assert.equal(p, null); continue; }
      assert.ok(Math.hypot(p.x - e.x, p.y - e.y) < 0.001, `m=${m}`);
      assert.equal(p.atStation, e.atStation); assert.equal(p.seg, e.seg);
      if (e.atStation) near(p.dwell, e.dwell, 1e-6);
    }
  }
});
test('PosWindow：窗內到站、離站的那一列改算精確值', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt'), W = ev('PosWindow');
  for (const edge of [610, 612, 620]) {
    const w = new W([t], edge - 0.008, 1 / 60, pos);
    for (const dm of [0.004, 0.0079, 0.0081, 0.015]) { const m = edge - 0.008 + dm; w.step(m); assert.deepEqual(plain(w.list[0].pos), plain(pos(t, m))); }
  }
});
test('PosWindow：誤點漸變中的列車不內插', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt'), W = ev('PosWindow'), w = new W([t], 605, 1 / 60, pos, x => x === t);
  t.delay = 0.1; w.step(605.01);
  assert.equal(w.list[0].pos.km, pos(t, 605.01).km);
});
test('PosWindow：窗內有列車出現或消失時回報', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt'), W = ev('PosWindow');
  let w = new W([t], 600 - 0.01, 1 / 60, pos);
  assert.equal(w.list[0].pos, null); assert.equal(w.step(599.995), false); assert.equal(w.step(600.001), true);
  w = new W([t], 630 - 0.01, 1 / 60, pos);
  assert.equal(w.step(629.995), false); assert.equal(w.step(630.001), true);
  assert.equal(new W([t], 500, 1 / 60, pos).list.length, 0);
});
test('PosWindow：covers 只涵蓋 [m0, m1)', () => {
  const W = load().ev('PosWindow'), w = new W([], 10, 1, () => null);
  assert.deepEqual([9.99, 10, 10.99, 11].map(m => w.covers(m)), [false, true, true, false]);
});

/* ---------- 圓點差異更新 ---------- */
const dot = (id, lon, o = {}) => ({ id, ll: [lon, 24], color: '#fff', sel: false, g: 'tra', ...o });
test('diffDots：新增、移動、離開、完全沒變', () => {
  const diff = load().ev('diffDots'), sent = new Map();
  assert.equal(diff(sent, [dot(1, 121), dot(2, 122)]).add.length, 2);
  assert.equal(diff(sent, [dot(1, 121), dot(2, 122)]), null);
  const d = plain(diff(sent, [dot(1, 121.1), dot(3, 123)]));
  assert.deepEqual(d.update, [{ id: 1, newGeometry: { type: 'Point', coordinates: [121.1, 24] } }]);
  assert.deepEqual(d.remove, [2]); assert.deepEqual(d.add.map(f => [f.id, f.properties.idx]), [[3, 3]]);
});
test('diffDots：選取或顏色變了就整個換掉', () => {
  const diff = load().ev('diffDots'), sent = new Map();
  diff(sent, [dot(1, 121)]);
  assert.equal(diff(sent, [dot(1, 121, { sel: true })]).add[0].properties.sel, true);
  assert.equal(diff(sent, [dot(1, 121, { sel: true, color: '#000' })]).add.length, 1);
});
test('diffDots：小於門檻的移動先不送，但不會一直累積誤差', () => {
  const diff = load().ev('diffDots'), sent = new Map(); let n = 0;
  diff(sent, [dot(1, 121)]);
  for (let i = 1; i <= 100; i++) { const x = 121 + i * 0.001; if (diff(sent, [dot(1, x)], 0.0055)) n++; assert.ok(x - sent.get(1).lon <= 0.0055 + 1e-9); }
  assert.ok(n >= 16 && n <= 17, String(n));
});
