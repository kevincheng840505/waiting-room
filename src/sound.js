/* ===== 環境音與列車音效：火車聲、雨聲、雷聲、到站提示音（Web Audio 即時合成） =====
   背景音樂改用台灣電台（src/radio.js），這裡只剩跟著畫面出聲的環境音。 */
const Sound = (() => {
  let ctx = null, noise = null;
  const listeners = new Set();
  const emit = () => listeners.forEach(f => { try { f(); } catch {} });
  const save = (k, v) => { try { localStorage.setItem('rp.music.' + k, JSON.stringify(v)); } catch {} };
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem('rp.music.' + k)); return typeof v === 'boolean' ? v : d; } catch { return d; } };

  function init() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  // 沒有聲音要出時讓音訊環境休息（省電）
  let idleT = 0;
  function idleLater(ms) { clearTimeout(idleT); idleT = setTimeout(() => { if (ctx && !ambWanted() && !trainWanted() && ctx.state === 'running') ctx.suspend(); }, ms); }
  let master = 1; // 睡前計時用：所有環境音一起慢慢變小（0～1）

  /* ---------- 雨聲與雷聲：跟著天氣出聲，有自己的開關 ---------- */
  let rainGain = null, rainLevel = 0, storm = false, ambOn = load('amb', true);
  const ambWanted = () => ambOn && rainLevel > 0;
  function applyRain() {
    if (!ctx) return;
    if (!rainGain) {
      const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.4;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5000;
      rainGain = ctx.createGain(); rainGain.gain.value = 0;
      s.connect(bp); bp.connect(lp); lp.connect(rainGain); rainGain.connect(ctx.destination); s.start();
    }
    if (ambWanted() && ctx.state === 'suspended') ctx.resume().catch(() => {});
    const now = ctx.currentTime;
    rainGain.gain.cancelScheduledValues(now); rainGain.gain.setValueAtTime(rainGain.gain.value, now);
    rainGain.gain.linearRampToValueAtTime(ambWanted() ? rainLevel * 0.08 * master : 0, now + 2);
    if (!ambWanted()) idleLater(2200);
  }
  // 雷聲：低頻的濾波噪音，先一聲裂響再拖長隆隆聲；閃電之後隔一下才傳到（光比聲音快）
  function thunder() {
    if (!ctx || !ambOn || !storm || ctx.state !== 'running' || master <= 0) return; // 睡前計時到了之後不再打雷
    const t = ctx.currentTime + 0.4 + Math.random() * 1.6, len = 3 + Math.random() * 3, near = Math.random();
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.playbackRate.value = 0.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(400 + near * 900, t); lp.frequency.exponentialRampToValueAtTime(90, t + len);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime((0.3 + near * 0.35) * master, t + 0.06 + (1 - near) * 0.4);
    for (let k = 1; k <= 3; k++) { const tk = t + len * k / 4.5; g.gain.linearRampToValueAtTime((0.15 + Math.random() * 0.25) * (1 - k / 5) * master, tk); }
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(lp); lp.connect(g); g.connect(ctx.destination); s.start(t); s.stop(t + len + 0.1);
  }

  /* ---------- 列車音效：到站提示音（rp.music.sfx） ---------- */
  let sfxOn = load('sfx', true), sfxOut = null;
  function sfxReady() {
    if (!sfxOn) return false;
    if (!ctx) init();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    if (!sfxOut) { sfxOut = ctx.createGain(); sfxOut.gain.value = 0.9; sfxOut.connect(ctx.destination); }
    idleLater(4000);
    return ctx.state !== 'closed';
  }
  // 柔和的鐘聲：正弦波基音加一點非整數倍泛音，慢慢衰減
  function bellTone(t, f, vol, len) {
    for (const [k, a] of [[1, 1], [2.76, 0.18], [5.4, 0.05]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = f * k;
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol * a, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len / k ** 0.5);
      o.connect(g); g.connect(sfxOut); o.start(t); o.stop(t + len + 0.05);
    }
  }
  // 到站提示音：三個音往上（Sol–Si–Re），輕輕的，不蓋過電台
  function chime() {
    if (master <= 0 || !sfxReady()) return;
    sfxOut.gain.value = 0.9 * master; // 睡前計時漸小聲時，提示音也跟著小
    const t = ctx.currentTime + 0.05;
    [[783.99, 0], [987.77, 0.26], [1174.66, 0.52]].forEach(([f, d], i) => bellTone(t + d, f, i === 2 ? 0.07 : 0.06, 1.6));
  }


  /* ---------- 火車聲：跟拍的列車（rp.music.train） ----------
     喀噠聲：每 25 m 一個鋼軌接縫，車廂前後兩個轉向架各兩根車軸壓過去，「喀噠⋯喀噠」；
     車廂低鳴：濾波噪音，速度越快越亮越大聲；電聯車加一點跟著速度升高的馬達聲。
     在車窗、車頭視角（inside）聽起來像坐在車上：比較大聲、高頻被車廂擋掉一些。
     高鐵是長焊鋼軌，沒有喀噠聲，只有風切聲。 */
  const loadNum = (k, d) => { try { const v = JSON.parse(localStorage.getItem('rp.music.' + k)); return typeof v === 'number' ? v : d; } catch { return d; } };
  let trainOn = load('train', true), trainVol = loadNum('trainVol', 0.6), T = null, trainLive = false;
  const trainWanted = () => trainOn && trainLive;
  function trainNodes() {
    if (T) return T;
    const out = ctx.createGain(); out.gain.value = 0;
    const tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = 3000; tone.Q.value = 0.5;
    tone.connect(out); out.connect(ctx.destination);
    const rs = ctx.createBufferSource(); rs.buffer = noise; rs.loop = true; rs.playbackRate.value = 0.6;
    const rlp = ctx.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 200; rlp.Q.value = 0.7;
    const rg = ctx.createGain(); rg.gain.value = 0;
    rs.connect(rlp); rlp.connect(rg); rg.connect(tone); rs.start();
    const ws = ctx.createBufferSource(); ws.buffer = noise; ws.loop = true; ws.loopStart = 0.7; ws.playbackRate.value = 1;
    const wbp = ctx.createBiquadFilter(); wbp.type = 'bandpass'; wbp.frequency.value = 900; wbp.Q.value = 0.6;
    const wg = ctx.createGain(); wg.gain.value = 0;
    ws.connect(wbp); wbp.connect(wg); wg.connect(tone); ws.start();
    const mo = ctx.createOscillator(); mo.type = 'triangle'; mo.frequency.value = 90;
    const mg = ctx.createGain(); mg.gain.value = 0;
    mo.connect(mg); mg.connect(tone); mo.start();
    T = { out, tone, rlp, rg, wbp, wg, mo, mg, next: 0 };
    return T;
  }
  // 一根車軸壓過接縫：短促的高頻「喀」加一點低頻的「咚」
  function clack(t, amp) {
    const s = ctx.createBufferSource(); s.buffer = noise; s.playbackRate.value = 0.8 + Math.random() * 0.3;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1500 + Math.random() * 500; bp.Q.value = 1.2;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(amp, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(bp); bp.connect(g); g.connect(T.tone); s.start(t, Math.random()); s.stop(t + 0.07);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.09);
    const g2 = ctx.createGain(); g2.gain.setValueAtTime(0.0001, t); g2.gain.linearRampToValueAtTime(amp * 1.6, t + 0.004); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    o.connect(g2); g2.connect(T.tone); o.start(t); o.stop(t + 0.13);
  }
  // 停車後放氣：「噗嘶——」
  function hiss(vol) {
    const t = ctx.currentTime + 0.05, s = ctx.createBufferSource(); s.buffer = noise; s.loop = true;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2600;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.07 * vol, t + 0.06); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    s.connect(hp); hp.connect(g); g.connect(T.tone); s.start(t); s.stop(t + 1.5);
  }
  // 台鐵開車前的汽笛：兩個音同時響，短短一聲，遠一點、柔一點
  function horn(vol) {
    const t = ctx.currentTime + 0.1, len = 0.7 + Math.random() * 0.4;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1100;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.035 * vol, t + 0.06); g.gain.setValueAtTime(0.035 * vol, t + len - 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    for (const f of [349, 440]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(lp); o.start(t); o.stop(t + len + 0.05); }
    lp.connect(g); g.connect(T.tone);
  }
  // 每 0.1 秒左右呼叫一次。st：{ v 公尺/秒, inside, sys, carLen 公尺, stopped（剛停妥）, depart（剛起步）}，null 表示沒有跟拍
  function train(st) {
    trainLive = !!(st && trainOn);
    if (!ctx) { if (!trainLive) return; init(); }
    if (!T && !trainLive) return;
    trainNodes();
    const now = ctx.currentTime;
    if (trainLive && ctx.state === 'suspended') ctx.resume().catch(() => {});
    const vol = trainLive ? trainVol * master * (st.inside ? 1 : 0.55) : 0;
    T.out.gain.setTargetAtTime(vol, now, 0.4);
    if (!trainLive) { T.next = 0; idleLater(3000); return; }
    const v = Math.max(0, st.v), hsr = st.sys === 'THSR', metro = !['TRA', 'THSR', 'AFR'].includes(st.sys);
    const k = Math.min(1, v / (hsr ? 80 : 35));
    T.tone.frequency.setTargetAtTime(st.inside ? 1700 : 4200, now, 0.3);
    T.rlp.frequency.setTargetAtTime(140 + k * 380, now, 0.3);
    T.rg.gain.setTargetAtTime(v > 0.3 ? 0.10 + k * 0.30 : 0.03, now, 0.5);
    T.wbp.frequency.setTargetAtTime(500 + k * 900, now, 0.3);
    T.wg.gain.setTargetAtTime(hsr ? k * 0.22 : k * 0.07, now, 0.5);
    T.mo.frequency.setTargetAtTime(70 + v * (metro ? 14 : 9), now, 0.3);
    T.mg.gain.setTargetAtTime(v > 0.5 && v < 30 && st.sys !== 'AFR' ? 0.012 * (1 - v / 30) + 0.004 : 0, now, 0.4);
    // 接縫的喀噠聲：先排好接下來 0.35 秒內的
    if (!hsr && v > 1.2) {
      const gap = 25 / v, L = st.carLen || 20, amp = (metro ? 0.05 : 0.09) * (0.5 + k * 0.8);
      if (!T.next || T.next < now) T.next = now + 0.05;
      while (T.next < now + 0.35) {
        const t0 = T.next;
        for (const d of [0, 2.4, L - 4.8, L - 2.4]) { const t = t0 + d / v; if (t < now + 1.5) clack(t, amp * (0.8 + Math.random() * 0.35)); }
        T.next += gap * (0.97 + Math.random() * 0.06);
      }
    } else T.next = 0;
    if (st.stopped) hiss(st.inside ? 1 : 0.6);
    if (st.depart && st.sys === 'TRA' && Math.random() < 0.6) horn(st.inside ? 0.8 : 1);
  }
  return {
    onChange(f) { listeners.add(f); },
    train,
    get trainOn() { return trainOn; },
    setTrain(on) { trainOn = !!on; save('train', trainOn); if (!trainOn && T && ctx) T.out.gain.setTargetAtTime(0, ctx.currentTime, 0.2); emit(); },
    get trainVol() { return trainVol; },
    setTrainVol(v) { trainVol = Math.max(0, Math.min(1, v)); save('trainVol', trainVol); },
    setMaster(v) { master = Math.max(0, Math.min(1, v)); applyRain(); },
    // 每次點畫面都試著喚醒（iPhone 的音訊環境要在點擊當下才肯恢復）
    wake() { if (ctx && ctx.state === 'suspended' && (ambWanted() || trainWanted())) ctx.resume().catch(() => {}); },
    setRain(level, isStorm) { rainLevel = level; storm = !!isStorm; applyRain(); },
    get ambient() { return ambOn; },
    setAmbient(on) { ambOn = !!on; save('amb', ambOn); if (ambOn && !ctx) init(); applyRain(); emit(); },
    // 瀏覽器要在使用者點過畫面之後才能出聲：第一次點擊時建立音訊環境
    unlock() { if (!ambOn && !trainOn) return; if (!ctx) init(); if (ctx.state === 'suspended' && (ambWanted() || trainOn)) ctx.resume().catch(() => {}); applyRain(); },
    thunder, chime,
    get sfx() { return sfxOn; },
    setSfx(on) { sfxOn = !!on; save('sfx', sfxOn); emit(); },
  };
})();
