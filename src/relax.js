/* ===== 放鬆看車：讓畫面安靜、放著也舒服 =====
   - 右上角「更多」選單（其餘按鈕收進去）
   - 一陣子沒碰畫面，介面自動淡出（body.idle）；淡出時第一下點擊只把介面叫回來，不會誤觸地圖
   - 看車時螢幕保持亮著（Wake Lock）
   - 漫遊換車時畫面淡出淡入（fadeSwap）
   - 風景路線與時段加權（scenicOf）：漫遊挑車、選車清單的「現在適合看」
   - 車窗視角的雨滴、火車聲、睡前計時 */

/* ---------- 更多選單 ---------- */
const moreBtn = $('#morebtn'), moreMenu = $('#moremenu');
function setMenu(open) { moreMenu.hidden = !open; moreBtn.setAttribute('aria-expanded', String(open)); }
moreBtn.addEventListener('click', e => {
  e.stopPropagation();
  const open = moreMenu.hidden;
  // 選單和面板在同一個角落：打開選單時先把面板收起來
  if (open) { settings.hidden = true; sky.hidden = true; musicPanel.hidden = true; $('#journal').hidden = true; }
  setMenu(open);
});
// 選單裡的按鈕各自處理完之後（冒泡到這裡）收起選單
// （按鈕自己的處理可能已經重畫內容，e.target 會脫離文件，所以不用 closest 判斷）
moreMenu.addEventListener('click', e => { if (e.target !== moreMenu) setMenu(false); });
document.addEventListener('pointerdown', e => { if (!moreMenu.hidden && !e.target.closest('#tools')) setMenu(false); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !moreMenu.hidden) setMenu(false); });
// 打開其他面板時選單一定收起來
musicBtn.addEventListener('click', () => setMenu(false));

/* ---------- 介面自動淡出 ---------- */
const Relax = {
  idleOn: store.get('idleUi', true), wakeOn: store.get('wakeLock', true),
  idleMs: 6000, lastAct: performance.now(), lock: null,
};
const journalPanel = $('#journal');
const anyPanelOpen = () => !picker.hidden || !settings.hidden || !sky.hidden || !musicPanel.hidden || !moreMenu.hidden || !journalPanel.hidden
  || (typeof popup !== 'undefined' && popup && popup.isOpen && popup.isOpen());
function wakeUi() { Relax.lastAct = performance.now(); if (document.body.classList.contains('idle')) document.body.classList.remove('idle'); }
function idleTick() {
  const b = document.body;
  const can = Relax.idleOn && S.started && !anyPanelOpen() && !b.classList.contains('clean') && document.activeElement !== pq;
  if (!can) { if (b.classList.contains('idle')) b.classList.remove('idle'); Relax.lastAct = performance.now(); return; }
  if (!b.classList.contains('idle') && performance.now() - Relax.lastAct > Relax.idleMs) b.classList.add('idle');
}
Sched.every('idle-ui', 1000, idleTick);
// 淡出時的第一下觸碰：只叫回介面。吃掉這一下，不然一碰地圖就會變成自由視角、離開跟拍
function swallowIfIdle(e) {
  if (document.body.classList.contains('idle')) { wakeUi(); Relax.swallowUntil = performance.now() + 700; }
  // 同一下觸碰後面跟著的事件（touchstart 之後的 mousedown、放開、click）也一起吃掉
  if (!Relax.swallowUntil || performance.now() > Relax.swallowUntil) return;
  e.stopPropagation(); if (e.cancelable) e.preventDefault();
  if (e.type === 'click') Relax.swallowUntil = 0;
}
for (const t of ['pointerdown', 'touchstart', 'mousedown', 'pointerup', 'touchend', 'mouseup', 'click']) window.addEventListener(t, swallowIfIdle, { capture: true, passive: false });
// 一般的操作：重新計時
for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(t, () => { Relax.lastAct = performance.now(); Sound.wake(); }, { passive: true });
// 電腦上動一下滑鼠就叫回介面（手機的觸控不會觸發 mousemove 之外的移動）
let lastMove = null;
window.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse') return;
  if (lastMove && Math.hypot(e.clientX - lastMove[0], e.clientY - lastMove[1]) < 6) return;
  lastMove = [e.clientX, e.clientY]; wakeUi();
}, { passive: true });

/* ---------- 螢幕保持亮著 ---------- */
async function wantLock() {
  if (!Relax.wakeOn || !S.started || document.hidden || Relax.lock || Sleep.done || !('wakeLock' in navigator)) return;
  try { Relax.lock = await navigator.wakeLock.request('screen'); Relax.lock.addEventListener('release', () => { Relax.lock = null; }); } catch { Relax.lock = null; }
}
function dropLock() { if (Relax.lock) { Relax.lock.release().catch(() => {}); Relax.lock = null; } }
document.addEventListener('visibilitychange', () => { if (!document.hidden) wantLock(); });
// 瀏覽器要在使用者點過之後才給：按下開場的按鈕時要一次
for (const b of startBtns) b.addEventListener('click', () => setTimeout(wantLock, 50));

/* ---------- 漫遊換車：淡出 → 換車 → 等一下圖磚 → 淡入 ---------- */
const fader = $('#fader');
let fading = false;
function fadeSwap(go) {
  if (fading) { try { go(); } catch (e) { console.error(e); } return; } // 已經在黑幕後面：直接換
  fading = true;
  fader.classList.add('on');
  setTimeout(() => {
    try { go(); } catch (e) { console.error(e); }
    const done = () => { fader.classList.remove('on'); fading = false; };
    // 等地圖畫完新的地方（最多 2.5 秒）再淡入
    let t = setTimeout(done, 2500);
    setTimeout(() => { if (map && map.loaded()) { clearTimeout(t); t = setTimeout(done, 300); } else if (map) map.once('idle', () => { clearTimeout(t); done(); }); }, 500);
  }, 850);
}

/* ---------- 風景路線與時段 ----------
   [名稱, 經度西, 緯度南, 經度東, 緯度北, 朝向, 必經車站]：west＝看得到夕陽的西海岸、east＝看得到日出的東海岸、city＝夜裡燈光多的城市。
   支線和海線的範圍會蓋到旁邊的幹線，所以另外要求這班車真的會經過那條線上的車站 */
const SCENIC = [
  ['海線', 120.50, 24.20, 120.70, 24.66, 'west', '大甲'],
  ['南迴・枋山', 120.55, 22.25, 120.80, 22.45, 'west'],
  ['南迴・太麻里', 120.85, 22.40, 121.06, 22.75, 'east'],
  ['花東縱谷', 121.10, 22.80, 121.45, 23.95, null],
  ['北迴・蘇花', 121.55, 23.95, 121.90, 24.58, 'east'],
  ['東北角海岸', 121.76, 24.82, 122.00, 25.05, 'east'],
  ['平溪線', 121.66, 24.98, 121.80, 25.06, null, '十分'],
  ['集集線', 120.60, 23.79, 120.90, 23.89, null, '集集'],
  ['內灣線', 121.00, 24.70, 121.20, 24.83, null, '竹東'],
  ['淡水河口', 121.40, 25.10, 121.48, 25.19, 'west'],
  ['蘭陽平原', 121.70, 24.56, 121.86, 24.82, 'east'],
  ['台北夜景', 121.45, 24.98, 121.62, 25.10, 'city'],
  ['台中夜景', 120.60, 24.10, 120.72, 24.20, 'city'],
  ['高雄夜景', 120.26, 22.58, 120.37, 22.70, 'city'],
];
const viaStation = (trip, name) => { const k = '_via' + name; if (trip[k] == null) trip[k] = trip.nodes.some(n => n.name === name); return trip[k]; };
// 回傳 { w 權重, name, label }：一般路段 w = 1
function scenicOf(trip, pos) {
  if (!pos) return { w: 1, name: '', label: '' };
  const [lon, lat] = unproj(pos.x, pos.y), h = lookHour();
  const dusk = h >= 16.3 && h < 18.6, dawn = h >= 5.2 && h < 7.2, night = h >= 18.8 || h < 4.8;
  let best = { w: 1, name: '', label: '' };
  if (trip.sys === 'AFR') best = { w: night ? 1.2 : 4, name: '阿里山', label: '阿里山林鐵' };
  for (const [name, w0, s0, e0, n0, face, via] of SCENIC) {
    if (lon < w0 || lon > e0 || lat < s0 || lat > n0) continue;
    if (via && !viaStation(trip, via)) continue;
    let w = face === 'city' ? 1 : 4, label = name;
    if (face === 'city') { if (night) { w = 4; label = name; } else continue; }
    else if (night) w = 1.3; // 夜裡看不太到風景
    if (dusk && face === 'west') { w = 9; label = name + '・夕陽'; }
    if (dawn && face === 'east') { w = 9; label = name + '・日出'; }
    if (w > best.w) best = { w, name, label };
  }
  return best;
}

/* ---------- 車窗：玻璃上的雨滴（下雨、雷雨時） ---------- */
const dropCv = $('#windrops'), dropCx = dropCv.getContext('2d');
const Drops = { list: [], last: 0, dir: 1 };
function stepDrops(now) {
  const on = document.body.classList.contains('v-window');
  const wx = on ? lookWx() : 'clear', rain = wx === 'rain' ? 1 : wx === 'storm' ? 1.6 : 0;
  if (!on || (!rain && !Drops.list.length)) { if (Drops.drawn) { dropCx.clearRect(0, 0, dropCv.width, dropCv.height); Drops.drawn = false; } return; }
  const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(dropCv.clientWidth * dpr), H = Math.round(dropCv.clientHeight * dpr);
  if (!W || !H) return;
  if (dropCv.width !== W || dropCv.height !== H) { dropCv.width = W; dropCv.height = H; }
  const dt = Math.min(100, now - (Drops.last || now)) / 1000; Drops.last = now;
  // 列車往前開，車外在右邊時雨滴往左邊（車尾）流
  const out = S.follow ? Math.sign(sideOffset(S.follow)) || 1 : 1, v = Train.v || 0;
  const flow = -out * Math.min(1, v / 25);
  if (rain && Drops.list.length < 90 * rain && Math.random() < 0.6 * rain) Drops.list.push({ x: Math.random() * W, y: Math.random() * H, r: (1.2 + Math.random() * 2.8) * dpr, life: 0, run: Math.random() < 0.35 });
  dropCx.clearRect(0, 0, W, H);
  const keep = [];
  for (const d of Drops.list) {
    d.life += dt;
    if (d.run || v > 6) { d.x += flow * (60 + d.r * 30) * dt * dpr; d.y += (12 + d.r * 6) * dt * dpr * (v > 6 ? 0.4 : 1); }
    if (d.life > 9 || d.x < -20 || d.x > W + 20 || d.y > H + 20) continue;
    keep.push(d);
    const a = Math.min(1, d.life * 3) * Math.min(1, (9 - d.life) / 2);
    const g = dropCx.createRadialGradient(d.x - d.r * 0.3, d.y - d.r * 0.4, d.r * 0.1, d.x, d.y, d.r);
    g.addColorStop(0, `rgba(255,255,255,${0.55 * a})`); g.addColorStop(0.6, `rgba(200,215,230,${0.18 * a})`); g.addColorStop(1, `rgba(20,30,40,${0.25 * a})`);
    dropCx.fillStyle = g; dropCx.beginPath(); dropCx.ellipse(d.x, d.y, d.r * (d.run || v > 6 ? 1.25 : 1), d.r, 0, 0, Math.PI * 2); dropCx.fill();
    if (d.run || v > 6) { dropCx.strokeStyle = `rgba(210,225,240,${0.12 * a})`; dropCx.lineWidth = d.r * 0.5; dropCx.beginPath(); dropCx.moveTo(d.x, d.y); dropCx.lineTo(d.x - flow * d.r * 8, d.y - d.r * 3); dropCx.stroke(); }
  }
  Drops.list = keep; Drops.drawn = true;
}

/* ---------- 火車聲：算出跟拍列車的速度、剛停妥、剛起步，交給 Sound.train ---------- */
const Train = { v: 0, trip: null, atSt: null };
function stepTrainSound() {
  const t = S.follow;
  document.body.classList.toggle('night-in', lookHour() >= 18.6 || lookHour() < 5.4);
  if (!t || !S.started || (typeof AIR !== 'undefined' && AIR.watch)) { Train.trip = null; Train.v = 0; Sound.train(null); journalStep(null); return; }
  const m = curMin(), p = tripPos(t, m), p0 = tripPos(t, m - 1 / 60);
  if (!p) { Sound.train(null); return; }
  const v = p0 ? Math.max(0, (p.km - p0.km) * 1000) : 0;
  if (Train.trip !== t) { Train.trip = t; Train.v = v; Train.atSt = p.atStation; }
  Train.v += (v - Train.v) * 0.3;
  const stopped = p.atStation && Train.atSt === false, depart = !p.atStation && Train.atSt === true;
  Train.atSt = p.atStation;
  journalStep(t, p, stopped);
  const L = liveryOf(t);
  Sound.train({ v: Train.v, sys: t.sys, carLen: L.len, inside: S.view === 'window' || S.view === 'cab', stopped, depart });
}

/* ---------- 睡前計時 ---------- */
const Sleep = { end: 0, min: 0, done: false, radioVol: null };
const dimEl = $('#dim'), sleepChip = $('#sleepchip');
function setSleep(min) {
  Sleep.min = min; Sleep.end = min ? Date.now() + min * 60e3 : 0;
  // 關掉，或在最後 5 分鐘漸暗時改選更長的時間：先把音量與亮度還原，再重新倒數
  endSleepFade();
  renderSleep(); sleepTick();
}
function endSleepFade() {
  Sleep.done = false; dimEl.classList.remove('done'); dimEl.style.opacity = '0';
  Sound.setMaster(1);
  if (Sleep.radioVol != null) { Radio.setVolume(Sleep.radioVol); Sleep.radioVol = null; }
  sleepChip.hidden = true;
}
function renderSleep() {
  document.querySelectorAll('#sleeprow button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.v === Sleep.min)));
}
function sleepTick() {
  if (!Sleep.end) return;
  const left = Sleep.end - Date.now();
  sleepChip.hidden = false;
  sleepChip.textContent = left > 0 ? '睡前計時 ' + Math.ceil(left / 60e3) + ' 分' : '';
  if (left <= 0) {
    // 時間到：電台停、聲音關、畫面停在暗暗的樣子；點一下畫面就回來
    Sleep.end = 0; Sleep.min = 0; Sleep.done = true; renderSleep();
    if (Radio.on) stopRadio();
    if (S.roam) setRoam(false);
    Sound.setMaster(0);
    dimEl.style.opacity = '0.88'; dimEl.classList.add('done');
    sleepChip.hidden = true; dropLock();
    return;
  }
  // 最後 5 分鐘慢慢變小、變暗（iPhone 的網頁不能調電台音量，時間到時會直接停）
  const k = Math.max(0, Math.min(1, left / (5 * 60e3)));
  if (k < 1) {
    if (Sleep.radioVol == null) Sleep.radioVol = Radio.volume;
    Radio.setVolume(Sleep.radioVol * k);
    Sound.setMaster(k);
    dimEl.style.opacity = String(0.88 * (1 - k));
  }
}
// 不用 Sched：它在分頁切到背景時整個暫停，鎖螢幕或切分頁聽電台時計時就不會到。這裡用自己的計時器，回到前景也立刻補算
setInterval(sleepTick, 5000);
document.addEventListener('visibilitychange', sleepTick);
$('#sleeprow').addEventListener('click', e => { const b = e.target.closest('button[data-v]'); if (b) setSleep(+b.dataset.v); });
dimEl.addEventListener('click', () => { if (Sleep.done) { endSleepFade(); wantLock(); } });

/* ---------- 設定按鈕 ---------- */
function renderRelaxBtns() {
  document.querySelectorAll('#pacerow button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === S.pace)));
  $('#idlebtn').setAttribute('aria-pressed', String(Relax.idleOn));
  $('#wakebtn').setAttribute('aria-pressed', String(Relax.wakeOn));
  $('#trainsndbtn').setAttribute('aria-pressed', String(Sound.trainOn));
}
$('#pacerow').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  S.pace = b.dataset.v; store.set('pace', S.pace);
  const at = performance.now() + roamSec() * 1000; // 坐到終點是 Infinity：不再排換車
  if (S.roam) S.roamAt = S.pace === 'ride' ? at : Math.min(S.roamAt, at);
  renderRelaxBtns();
});
$('#idlebtn').addEventListener('click', () => { Relax.idleOn = !Relax.idleOn; store.set('idleUi', Relax.idleOn); wakeUi(); renderRelaxBtns(); });
$('#wakebtn').addEventListener('click', () => { Relax.wakeOn = !Relax.wakeOn; store.set('wakeLock', Relax.wakeOn); if (Relax.wakeOn) wantLock(); else dropLock(); renderRelaxBtns(); });
$('#trainsndbtn').addEventListener('click', () => { Sound.setTrain(!Sound.trainOn); renderRelaxBtns(); });
$('#trainvol').value = String(Math.round(Sound.trainVol * 100));
$('#trainvol').addEventListener('input', e => Sound.setTrainVol(e.target.value / 100));
renderRelaxBtns(); renderSleep();

/* ---------- 重播：深夜沒有車的時候看今天稍早的時段（app.js 的 setReplay） ---------- */
function renderReplayBtns() {
  document.querySelectorAll('#replayrow button').forEach(b => b.setAttribute('aria-pressed', String(S.shift ? +b.dataset.v === S.replayHour : b.dataset.v === 'now')));
}
$('#replayrow').addEventListener('click', e => {
  const b = e.target.closest('button[data-v]'); if (!b) return;
  const go = () => setReplay(b.dataset.v === 'now' ? null : +b.dataset.v);
  if (S.follow && !S.followPaused) fadeSwap(go); else go();
});
renderReplayBtns();
// 凌晨 0:30～5:30 幾乎沒有列車：開場直接提議看黃昏的重播
(function lateNightIntro() {
  const h = minOfDay(Date.now()) / 60;
  if (h < 0.5 || h >= 5.5) return;
  $('#introtext').innerHTML = '現在是深夜，列車都回車庫休息了。<br>不如看看今天黃昏的列車，陪你到睡前。';
  const roam = $('#startroam');
  roam.textContent = '看黃昏的重播';
  // 比 app.js 的處理先執行：先把時間調到黃昏，漫遊才挑得到車
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#startroam') && !S.shift) setReplay(17); }, true);
  const live = document.createElement('button');
  live.className = 'pillbtn'; live.textContent = '看現在'; live.disabled = roam.disabled;
  live.addEventListener('click', () => closeIntro(() => {}));
  $('#startpick').replaceWith(live);
  const t = setInterval(() => { if (!roam.disabled) { live.disabled = false; clearInterval(t); } }, 300);
})();

/* ---------- 坐到終點：不換車，但每隔幾分鐘換個視角（淡出淡入） ---------- */
const RIDE_VIEWS = ['window', 'cab', 'persp', 'chase', 'window', 'orbit', 'cab', 'aerial'];
let rideAt = 0, rideIdx = 0, rideTrip = null;
Sched.every('ride-view', 5000, () => {
  if (!S.roam || S.pace !== 'ride' || !S.follow || S.followPaused || S.flying || anyPanelOpen()) { rideAt = 0; return; }
  const now = performance.now();
  if (S.follow !== rideTrip || !rideAt) { rideTrip = S.follow; rideAt = now + 240e3; return; }
  if (now < rideAt) return;
  rideAt = now + 240e3;
  let v = RIDE_VIEWS[rideIdx++ % RIDE_VIEWS.length]; if (v === S.view) v = RIDE_VIEWS[rideIdx++ % RIDE_VIEWS.length];
  fadeSwap(() => { S.cut = true; setView(v); });
});

/* ---------- 旅程手帳：陪過哪些車、走了多遠、到過哪些站（只存在這台裝置） ---------- */
const Journal = { data: store.get('journal', null) || { km: 0, min: 0, trips: [], st: {} }, cur: null, last: 0, dirty: false };
function journalCommit() {
  const c = Journal.cur; Journal.cur = null;
  if (!c) return;
  const D = Journal.data;
  // 列車剛到終點（tripPos 之後就是 null，取樣幾乎碰不到到站那一刻）：補記終點站
  const n = c.trip.times.length - 1; let ago = curMin() - effTime(c.trip, n, 'arr'); if (ago < -720) ago += 1440;
  if (ago >= 0 && ago < 3 && !tripPos(c.trip, curMin())) {
    const name = c.trip.nodes[n].name;
    if (c.to !== name) { c.to = name; D.st[name] = (D.st[name] || 0) + 1; Journal.dirty = true; }
  }
  if (c.min < 1) { if (Journal.dirty) journalSave(); return; }
  D.trips.unshift({ t: c.t0, n: c.title, a: c.from, b: c.to, min: Math.round(c.min), km: Math.round(c.km * 10) / 10 });
  D.trips.length = Math.min(D.trips.length, 30);
  journalSave();
}
function journalSave() { Journal.dirty = false; store.set('journal', Journal.data); if (!journalPanel.hidden) renderJournal(); }
function journalStep(trip, pos, stopped) {
  const now = performance.now(), dt = Journal.last ? Math.min(2, (now - Journal.last) / 1000) : 0; Journal.last = now;
  if (!trip || !pos || S.followPaused) { if (Journal.cur) journalCommit(); return; }
  let c = Journal.cur;
  if (!c || c.trip !== trip) {
    journalCommit();
    const st = trip.nodes[pos.seg];
    c = Journal.cur = { trip, title: trainTitle(trip), t0: Date.now(), from: st ? st.name : trip.origin, to: st ? st.name : trip.origin, km: 0, min: 0 };
  }
  const D = Journal.data, km = Train.v * dt / 1000;
  c.km += km; c.min += dt / 60; D.km += km; D.min += dt / 60; Journal.dirty = true;
  if (stopped && trip.times[pos.seg] && trip.times[pos.seg].stop) {
    const name = trip.nodes[pos.seg].name;
    c.to = name; D.st[name] = (D.st[name] || 0) + 1;
    journalSave();
  }
}
Sched.every('journal-save', 30e3, () => { if (Journal.dirty) journalSave(); });
addEventListener('pagehide', () => { journalCommit(); if (Journal.dirty) store.set('journal', Journal.data); });
function renderJournal() {
  const D = Journal.data, c = Journal.cur;
  const hrs = D.min >= 90 ? (D.min / 60).toFixed(1) + ' 小時' : Math.round(D.min) + ' 分鐘';
  $('#jstats').innerHTML = `<div><b>${Math.round(D.km).toLocaleString()}</b><span>公里</span></div><div><b>${Object.keys(D.st).length}</b><span>到過的車站</span></div><div><b>${esc(hrs.split(' ')[0])}</b><span>${esc(hrs.split(' ')[1])}看車</span></div>`;
  const rows = (c && c.min >= 1 ? [{ n: c.title, a: c.from, b: c.to, min: Math.round(c.min), km: c.km, now: true }] : []).concat(D.trips);
  $('#jlist').innerHTML = rows.length ? rows.slice(0, 12).map(r => `<div class="j"><b>${esc(r.n)}</b><span>${esc(r.a === r.b ? r.a + ' 附近' : r.a + ' → ' + r.b)}</span><i>${r.now ? '正在看 · ' : ''}${r.min} 分 · ${Math.round(r.km)} km</i></div>`).join('')
    : '<div class="empty">還沒有紀錄。跟著一班車坐一段，這裡就會記下來。</div>';
}
$('#journalbtn').addEventListener('click', () => {
  journalPanel.hidden = !journalPanel.hidden;
  if (!journalPanel.hidden) { settings.hidden = true; sky.hidden = true; musicPanel.hidden = true; closePicker(); renderJournal(); }
});
$('#jclear').addEventListener('click', () => { Journal.data = { km: 0, min: 0, trips: [], st: {} }; Journal.cur = null; journalSave(); renderJournal(); });
// 開其他面板時把手帳收起來
for (const id of ['#setbtn', '#skybtn', '#musicbtn', '#pickbtn']) $(id).addEventListener('click', () => { journalPanel.hidden = true; });

// 雨滴每一格畫（只有車窗視角下雨時才有東西畫），火車聲每 0.1 秒算一次
let lastSnd = 0;
(function relaxFrame(now) {
  requestAnimationFrame(relaxFrame);
  try { stepDrops(now); } catch (e) { console.error(e); }
  if (now - lastSnd > 100) { lastSnd = now; try { stepTrainSound(); } catch (e) { console.error(e); } }
})(performance.now());

