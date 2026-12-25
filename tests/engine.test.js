const { test } = require('node:test'), assert = require('node:assert');
const { load, near } = require('./helper');

// 甲 10:00 開 → 乙 10:10 到、10:12 開 → 丙（不停，10:20 通過）→ 丁 10:30 到
const STOPS = [['甲', 600, 600], ['乙', 610, 612], ['丙', 620, 620, false], ['丁', 630, 630]];
// 轉直角的軌道：甲 → 中間點 → 乙
const BENT = { segments: { 'TRA:甲|乙': [[121.0, 24.0], [121.05, 24.0], [121.05, 23.9]] }, stations: { 'TRA:乙': [121.05, 23.9] } };

/* ---------- tripPos：邊界與停站 ---------- */
test('tripPos：發車前、抵達後沒有位置，頭尾剛好那一刻有', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt');
  assert.equal(pos(t, 599.99), null);
  assert.equal(pos(t, 630.01), null);
  const a = pos(t, 600), z = pos(t, 630);
  assert.ok(a.atStation && a.seg === 0 && a.km === 0);
  assert.ok(z.atStation && z.seg === 3);
  near(z.km, t.cum[3]);
});
test('tripPos：停站期間不動，dwell 從 0 走到 1', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt');
  for (const [m, d] of [[610, 0], [610.5, 0.25], [611, 0.5], [612, 1]]) {
    const p = pos(t, m);
    assert.ok(p.atStation); assert.equal(p.seg, 1); near(p.dwell, d); near(p.km, t.cum[1]);
  }
  assert.equal(pos(t, 612.01).atStation, false);
  assert.equal(pos(t, 609.99).atStation, false);
});
test('tripPos：通過不停的車站時照速度開過去', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt');
  const b = pos(t, 619.9), a = pos(t, 620.1);
  assert.ok(b.seg === 1 && a.seg === 2 && !a.atStation);
  assert.ok(a.km - b.km > 0.15); // 0.2 分鐘至少開 150 公尺，沒有減速停下
});
test('tripPos：全程里程不倒退、不跳躍', () => {
  const { ev, trip } = load(), t = trip(STOPS), pos = ev('tripPosAt');
  let last = pos(t, 600).km;
  for (let m = 600; m <= 630; m += 1 / 120) { const k = pos(t, m).km; assert.ok(k >= last - 1e-9 && k - last < 0.03, `m=${m}`); last = k; }
});
test('tripPos：誤點時起點只晚一半，其他站全晚', () => {
  const { ev, trip } = load(), t = trip(STOPS, { delay: 4 }), pos = ev('tripPosAt');
  assert.equal(pos(t, 601.9), null);
  assert.ok(pos(t, 602));
  assert.ok(pos(t, 614).atStation && pos(t, 614).seg === 1);
  assert.equal(pos(t, 634).seg, 3);
});
test('tripPos：凌晨接得上前一天的班次', () => {
  const { ev, trip } = load(), t = trip([['甲', 1430, 1430], ['乙', 1460, 1460]]), p = ev('tripPos');
  assert.ok(p(t, 1439)); // 23:59
  assert.ok(p(t, 10));   // 00:10
  assert.equal(p(t, 30), null);
  assert.equal(p(t, 700), null);
});
test('tripPos：不看現在時間、不改誤點，結果只由班次與分鐘決定', () => {
  const { ev, trip, clock } = load(), t = trip(STOPS, { live: true, liveDelay: 10, delay: 2 }), p = ev('tripPos');
  const a = p(t, 606); clock.now += 60e3; const b = p(t, 606);
  assert.equal(a.km, b.km);
  assert.equal(t.delay, 2);
});

/* ---------- segPoint、軌道圓滑 ---------- */
test('segPoint：沒有軌道資料時走直線', () => {
  const { ev } = load(), [a, b] = ['甲', '乙'].map(n => ev('NODE_BY').get('TRA:' + n)), p = ev('segPoint')(a, b, 0.25);
  near(p.x, a.x + (b.x - a.x) * 0.25); near(p.y, a.y + (b.y - a.y) * 0.25);
});
test('segPoint：正向走 p 和反向走 1-p 是同一點，方向相反', () => {
  const { ev } = load(); ev('applyRailData')(BENT);
  const [a, b] = ['甲', '乙'].map(n => ev('NODE_BY').get('TRA:' + n)), sp = ev('segPoint');
  for (const p of [0, 0.1, 0.25, 0.5, 0.77, 1]) {
    const f = sp(a, b, p), r = sp(b, a, 1 - p);
    near(f.x, r.x, 1e-9); near(f.y, r.y, 1e-9);
    near(Math.cos(f.heading - r.heading), -1, 1e-9);
  }
  near(sp(a, b, 1).x, b.x, 1e-6); near(sp(a, b, 1).y, b.y, 1e-6);
});
test('applyRailData：圓滑後頭尾不動，長度介於直線與原折線之間', () => {
  const { ev } = load(); ev('applyRailData')(BENT);
  const g = ev('SEG').get('TRA:甲|乙'), proj = ev('proj'), P = BENT.segments['TRA:甲|乙'].map(([lo, la]) => proj(la, lo));
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  near(d(g.pts[0], P[0]), 0); near(d(g.pts.at(-1), P[2]), 0);
  assert.equal(g.pts.length, 6); // 3 點切角兩次：3 → 4 → 6
  assert.ok(g.len < d(P[0], P[1]) + d(P[1], P[2]) && g.len > d(P[0], P[2]));
  near(g.len, g.cum.at(-1));
  for (let i = 1; i < g.cum.length; i++) assert.ok(g.cum[i] > g.cum[i - 1]);
  // 原本 90 度的轉角，圓滑後每個轉折都不超過 45 度
  const dir = g.pts.slice(1).map((p, i) => Math.atan2(p[1] - g.pts[i][1], p[0] - g.pts[i][0]));
  for (let i = 1; i < dir.length; i++) assert.ok(Math.abs(dir[i] - dir[i - 1]) < Math.PI / 4, `第 ${i} 個轉折`);
  // 路網的距離跟著換成軌道長度，兩個方向一樣
  const [a, b] = ['甲', '乙'].map(n => ev('NODE_BY').get('TRA:' + n));
  near(ev('segLen')(a, b), g.len); near(ev('segLen')(b, a), g.len);
  near(ev('ADJ').get(a.id).find(e => e.to === b.id).d, g.len);
});
test('applyRailData：只有兩點的線形不變', () => {
  const { ev } = load(); ev('applyRailData')({ segments: { 'TRA:甲|乙': [[121.0, 24.0], [121.0, 23.9]] } });
  const g = ev('SEG').get('TRA:甲|乙');
  assert.equal(g.pts.length, 2); near(g.len, 0.1 * 110.57, 1e-6);
});

/* ---------- 誤點漸變 ---------- */
test('rampDelay：變多每分鐘追 0.75、變少每分鐘追 1.5，不超過目標', () => {
  const r = load().ev('rampDelay');
  near(r(0, 10, 2), 1.5); near(r(10, 0, 2), 7);
  assert.equal(r(0, 1, 60), 1); assert.equal(r(5, 1, 60), 1);
  assert.equal(r(3, 3, 9), 3);
  assert.equal(r(0, 21, 0), 21); assert.equal(r(30, 0, 0), 0); // 差超過 20 分：直接套用
});
test('誤點漸變：第一次直接套用，之後慢慢收斂到目標就停', () => {
  const { ev, trip } = load(), t = trip(STOPS, { live: true, liveDelay: null }), set = ev('setLiveDelay'), step = ev('stepDelays'), ramp = ev('DELAY_RAMP');
  set(t, 3, 0); assert.equal(t.delay, 3); assert.equal(ramp.size, 0);
  set(t, 6, 0); assert.equal(t.delay, 3); assert.equal(t.liveDelay, 6);
  let last = 3;
  for (let s = 1; s <= 240; s++) { step(s * 1000); assert.ok(t.delay >= last && t.delay - last <= 0.75 / 60 + 1e-9); last = t.delay; }
  assert.equal(t.delay, 6); assert.equal(ramp.size, 0);
});
test('誤點漸變：結果只看經過多久，跟每秒呼叫幾次無關', () => {
  const run = gap => { const { ev, trip } = load(), t = trip(STOPS, { live: true, liveDelay: null }); ev('setLiveDelay')(t, 0, 0); ev('setLiveDelay')(t, 8, 0); for (let ms = gap; ms <= 120e3; ms += gap) ev('stepDelays')(ms); return t.delay; };
  near(run(16), 1.5, 0.001); near(run(1000), run(120e3));
});
test('誤點漸變：途中換目標，從目前的值接著走', () => {
  const { ev, trip } = load(), t = trip(STOPS, { live: true, liveDelay: null }), set = ev('setLiveDelay'), step = ev('stepDelays');
  set(t, 0, 0); set(t, 8, 0); step(120e3); near(t.delay, 1.5);
  set(t, 0, 120e3); near(t.delay, 1.5); step(150e3); near(t.delay, 0.75); step(999e3); assert.equal(t.delay, 0);
});
test('誤點變多時列車只會放慢，不會倒退', () => {
  const { ev, trip } = load(), t = trip(STOPS, { live: true, liveDelay: null });
  ev('setLiveDelay')(t, 0, 0); ev('setLiveDelay')(t, 5, 0);
  let last = -1;
  for (let s = 0; s < 400; s++) { ev('stepDelays')(s * 1000); const p = ev('tripPosAt')(t, 603 + s / 60); assert.ok(p.km >= last, `s=${s}`); last = p.km; }
});
test('換班表：漸變到一半的班次繼續漸變，被換掉的不留', () => {
  const { ev, trip } = load(), a = trip(STOPS, { live: true, liveDelay: null }), b = trip(STOPS, { live: true, liveDelay: null });
  for (const t of [a, b]) { ev('setLiveDelay')(t, 0, 0); ev('setLiveDelay')(t, 5, 0); }
  const gen = ev('TRIP_GEN');
  ev('resetTrips')(t => t === a);
  assert.deepEqual([...ev('DELAY_RAMP')], [a]); assert.equal(ev('TRIP_GEN'), gen + 1); assert.equal(ev('TRIPS').length, 1);
  ev('stepDelays')(60e3); near(a.delay, 0.75); assert.equal(b.delay, 0);
});

/* ---------- 最短路徑 ---------- */
test('shortestPath：走得到、走不到、起訖同站', () => {
  const { ev } = load(), id = n => ev('NODE_BY').get('TRA:' + n).id, sp = ev('shortestPath');
  assert.deepEqual([...sp(id('甲'), id('戊'))], ['甲', '乙', '戊'].map(id));
  assert.deepEqual([...sp(id('甲'), id('甲'))], [id('甲')]);
  assert.equal(sp(id('甲'), ev('NODE_BY').get('THSR:北').id), null);
});
test('shortestPath：隨機路網的距離和 Floyd–Warshall 一致', () => {
  const { ev } = load(), ADJ = ev('ADJ'), N = 40, base = 1000;
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const D = Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => i === j ? 0 : Infinity));
  for (let i = 0; i < N; i++) ADJ.set(base + i, []);
  for (let k = 0; k < 90; k++) { const a = Math.floor(rnd() * N), b = Math.floor(rnd() * N), d = 1 + rnd() * 20; if (a === b) continue; for (const [x, y] of [[a, b], [b, a]]) { ADJ.get(base + x).push({ to: base + y, d }); D[x][y] = Math.min(D[x][y], d); } }
  for (let k = 0; k < N; k++) for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) D[i][j] = Math.min(D[i][j], D[i][k] + D[k][j]);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const p = ev('shortestPath')(base + i, base + j);
    if (!p) { assert.equal(D[i][j], Infinity); continue; }
    let s = 0; for (let k = 1; k < p.length; k++) s += Math.min(...ADJ.get(p[k - 1]).filter(e => e.to === p[k]).map(e => e.d));
    near(s, D[i][j], 1e-9);
  }
});

test('tdxAgeH：資料分支裡這個檔案幾小時前抓的；沒有 meta 時當作是新的', () => {
  const { ev } = load();
  assert.equal(ev('tdxAgeH')('v2/Rail/TRA/LiveTrainDelay'), 0);
  const at = Math.floor(Date.now() / 1000) - 5 * 3600;
  ev(`TDX_META = { files: { 'v2_Rail_TRA_LiveTrainDelay.json': ${at}, 'v2_Rail_Metro_Alert_TMRT.json': ${at - 20 * 3600} } }`);
  near(ev('tdxAgeH')('v2/Rail/TRA/LiveTrainDelay'), 5, 0.01);
  near(ev('tdxAgeH')('v2/Rail/Metro/Alert/TMRT'), 25, 0.01);
  assert.equal(ev('tdxAgeH')('v3/Rail/TRA/Alert'), 0);
});
