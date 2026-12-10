/* ===== 列車動態的純計算：不碰 DOM、地圖與現在時間，可以在 Node 裡測試（tests/） ===== */

/* ---------- 列車圓點的差異更新 ----------
   sent：上次送給地圖的內容 Map(id -> {lon, lat, k})，會就地改成新的；dots：[{id, ll, color, sel, g}]；
   tol：移動不到這麼多度就不算動（由呼叫端依縮放換算成不到一個像素）。比較的是「上次送出的位置」，誤差不會累積。
   回傳 MapLibre updateData 用的 {remove, add, update}；完全沒變回傳 null */
const dotFeature = d => ({ type: 'Feature', id: d.id, properties: { idx: d.id, color: d.color, sel: d.sel, g: d.g }, geometry: { type: 'Point', coordinates: d.ll } });
const dotKey = d => d.color + '|' + d.sel + '|' + d.g;
function diffDots(sent, dots, tol = 0) {
  const add = [], update = [], remove = [], seen = new Set();
  for (const d of dots) {
    seen.add(d.id);
    const o = sent.get(d.id), k = dotKey(d);
    if (!o || o.k !== k) add.push(dotFeature(d)); // 新的列車，或顏色、選取狀態變了：整個換掉
    else if (Math.abs(o.lon - d.ll[0]) > tol || Math.abs(o.lat - d.ll[1]) > tol) update.push({ id: d.id, newGeometry: { type: 'Point', coordinates: d.ll } });
    else continue;
    sent.set(d.id, { lon: d.ll[0], lat: d.ll[1], k });
  }
  for (const id of sent.keys()) if (!seen.has(id)) { remove.push(id); sent.delete(id); }
  return add.length || update.length || remove.length ? { add, update, remove } : null;
}

/* ---------- 列車位置：一秒算一次，中間內插 ----------
   每一秒（一個「時間窗」）才對全部班次重算一次位置與股道，窗內的每一次更新用頭尾兩個位置線性內插。
   列車在窗內到站、離站、換區間、出現或消失，以及誤點正在漸變（DELAY_RAMP）時不內插，改算精確值，
   停站的車門與轉轍才不會跳。跟拍的列車和鏡頭本來就每格各自用 tripPos 算，不走這裡。 */
const canLerp = (a, b) => !!a && !!b && a.seg === b.seg && a.atStation === b.atStation;
function lerpPos(a, b, k) {
  let dh = (b.heading - a.heading) % (2 * Math.PI); // 走角度差小的那一邊
  if (dh > Math.PI) dh -= 2 * Math.PI; else if (dh < -Math.PI) dh += 2 * Math.PI;
  const p = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, heading: a.heading + dh * k, seg: a.seg, atStation: a.atStation, km: a.km + (b.km - a.km) * k };
  if (a.dwell != null) p.dwell = a.dwell + (b.dwell - a.dwell) * k;
  if (a.f != null) p.f = a.f + (b.f - a.f) * k;
  return p;
}
class PosWindow {
  // posAt(trip, m) 回傳位置或 null；isExact(trip) 為真的列車一律不內插
  constructor(trips, m, dm, posAt, isExact = () => false) {
    this.m0 = m; this.m1 = m + dm; this.posAt = posAt; this.isExact = isExact; this.list = [];
    for (const trip of trips) {
      const a = posAt(trip, m);
      // 窗內才會出現的班次也先放進來
      if (a || posAt(trip, this.m1)) this.list.push({ trip, a, b: undefined, pos: a });
    }
  }
  covers(m) { return m >= this.m0 && m < this.m1; }
  // 更新每一筆的 pos；回傳窗內有沒有列車出現或消失（有的話呼叫端應該開新的窗）
  step(m) {
    let changed = false;
    const k = (m - this.m0) / (this.m1 - this.m0);
    for (const e of this.list) {
      const had = !!e.pos;
      if (k <= 0) e.pos = e.a;
      else {
        if (e.b === undefined) e.b = this.posAt(e.trip, this.m1); // 用到才算：拉遠時一秒只更新一次，不必白算
        e.pos = canLerp(e.a, e.b) && !this.isExact(e.trip) ? lerpPos(e.a, e.b, k) : this.posAt(e.trip, m);
      }
      if (had !== !!e.pos) changed = true;
    }
    return changed;
  }
}

/* ---------- 同一股道上不能有兩列車疊在一起 ----------
   - 同方向、幾乎同一個位置（或兩列都在跑卻不到一個車長）：時刻表裡重複的班次（例如捷運主線與區間車排在同一分鐘、
     台鐵換車次直通），只留一列（優先留跟拍中的、即時資料的）：dropTwins
   - 台鐵、高鐵在站內各分一條月台股道：assignTracks */
// 離最近的停靠站多遠（公里）：前一個停靠站（剛開出）或下一個停靠站（快進站），超過 r 就回傳 null
function stopNear(t, pos, r) {
  if (pos.atStation) return { i: pos.seg, d: 0 };
  let best = null;
  for (let j = pos.seg; j >= 0; j--) { if (t.times[j].stop) { const d = pos.km - t.cum[j]; if (d < r) best = { i: j, d }; break; } if (pos.km - t.cum[j] > r) break; }
  for (let j = pos.seg + 1; j < t.nodes.length; j++) { if (t.times[j].stop) { const d = t.cum[j] - pos.km; if (d < r && (!best || d < best.d)) best = { i: j, d }; break; } if (t.cum[j] - pos.km > r) break; }
  return best;
}
// 兩個方向差多少（0～π）
const headingGap = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
// list：[{trip, pos}]；followed：跟拍中的班次。回傳去掉重複後的清單
function dropTwins(list, followed) {
  const cell = new Map(), C = 0.5;
  for (const p of list) { const k = Math.floor(p.pos.x / C) + ',' + Math.floor(p.pos.y / C); let a = cell.get(k); if (!a) cell.set(k, a = []); a.push(p); }
  const drop = new Set();
  const score = t => (t === followed ? 4 : 0) + (t.live ? 2 : 0);
  for (const p of list) {
    if (drop.has(p)) continue;
    const cx = Math.floor(p.pos.x / C), cy = Math.floor(p.pos.y / C);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of cell.get((cx + i) + ',' + (cy + j)) || []) {
      if (q === p || drop.has(p) || drop.has(q) || q.trip.sys !== p.trip.sys || headingGap(p.pos.heading, q.pos.heading) >= 1.2) continue;
      const d = Math.hypot(p.pos.x - q.pos.x, p.pos.y - q.pos.y), len = Math.max(trainLength(p.trip), trainLength(q.trip)) + 0.03;
      if ((d < 0.008 && p.pos.atStation === q.pos.atStation) || (!p.pos.atStation && !q.pos.atStation && d < len)) {
        drop.add(score(q.trip) > score(p.trip) || (score(q.trip) === score(p.trip) && q.trip.idx < p.trip.idx) ? p : q);
      }
    }
  }
  return drop.size ? list.filter(p => !drop.has(p)) : list;
}
/* 台鐵、高鐵：進站前從本線轉進月台股道，開出後再轉回本線（車站配置見 scene.js 的 stationLayout）。
   同一站、同方向同時有好幾列在站內時各分一條月台股道；已經分到的不換，新進站的拿最小的空股道。
   有列車進站、離站（或同班次換了站）時才重新分配 */
const NODE_REF = new Map(); // 每個車站第一次看到的列車方向，用來分上下行
const NEAR_STOP = 0.6;      // 離停靠站多近（公里）開始算在站內
function assignTracks(live) {
  let changed = false;
  for (const { trip: t, pos } of live) {
    const st = t.sys === 'TRA' || t.sys === 'THSR' ? stopNear(t, pos, NEAR_STOP) : null;
    const was = t._stopAt ? t._stopAt.key : null;
    if (!st) t._stopAt = null;
    else {
      const node = t.nodes[st.i];
      if (!NODE_REF.has(node.id)) NODE_REF.set(node.id, pos.heading);
      const key = node.id + '|' + t.sys + '|' + (headingGap(pos.heading, NODE_REF.get(node.id)) < Math.PI / 2 ? 1 : 0);
      t._stopAt = { node, key, kS: t.cum[st.i] };
    }
    if ((t._stopAt ? t._stopAt.key : null) !== was || (t._stopAt && t._slotKey !== t._stopAt.key)) changed = true;
  }
  if (!changed) return false;
  const groups = new Map();
  for (const { trip: t } of live) {
    if (!t._stopAt) { t._sid = 0; t._turn = null; t._slot = 0; t._slotKey = null; continue; }
    let g = groups.get(t._stopAt.key); if (!g) groups.set(t._stopAt.key, g = []); g.push(t);
  }
  for (const g of groups.values()) {
    const n = Math.max(1, stationTracks(g[0]._stopAt.node, g[0])), used = new Set();
    // 先保留已經分到股道的（車站相同才算），再分給新來的
    for (const t of g) if (t._slotKey === t._stopAt.key && t._slot && !used.has(t._slot) && t._slot <= n) used.add(t._slot); else t._slotKey = null;
    for (const t of g) {
      if (t._slotKey !== t._stopAt.key) {
        let sl = 1; while (used.has(sl) && sl < n) sl++;
        used.add(sl); t._slot = sl; t._slotKey = t._stopAt.key;
      }
      // 跟 scene.js 的 platformTrack 同一條轉轍曲線：月台前後 120 m 從本線轉過去；每節車廂在 sideOffset 依 _turn 各自算
      const Lay = stationLayout(t._stopAt.node, t), kS = t._stopAt.kS;
      t._turn = { k0: kS - trainLength(t) - 0.136, k1: kS + 0.136, r: 0.12, d: Lay.T[Math.min(t._slot, Lay.n)] - Lay.T[0] };
      if (SLOT_MEM.size > 3000) SLOT_MEM.clear();
      SLOT_MEM.set(t.idx + '|' + t._stopAt.node.id, Math.min(t._slot, Lay.n));
    }
  }
  return true;
}
// 停站列車的車頭現在偏離本線多少（每次更新位置都要算）
function placeOnTracks(live) {
  for (const { trip: t, pos } of live) {
    const T = t._stopAt && t._turn; if (!T) continue;
    const u = Math.min(1, Math.max(0, Math.min((pos.km - T.k0) / T.r, (T.k1 - pos.km) / T.r)));
    t._sid = T.d * u * u * (3 - 2 * u);
  }
}
function untangle(list, followed) {
  const live = dropTwins(list, followed);
  // 這次被藏起來的讓出股道；之後再出現時當作新進站的重新分配
  if (live.length < list.length) { const keep = new Set(live); for (const p of list) if (!keep.has(p)) p.trip._stopAt = p.trip._slotKey = null; }
  assignTracks(live); placeOnTracks(live);
  return live;
}
