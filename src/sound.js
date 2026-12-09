/* ===== 環境音與列車音效：雨聲、雷聲、到站提示音（Web Audio 即時合成） =====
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
  function idleLater(ms) { clearTimeout(idleT); idleT = setTimeout(() => { if (ctx && !ambWanted() && ctx.state === 'running') ctx.suspend(); }, ms); }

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
    rainGain.gain.linearRampToValueAtTime(ambWanted() ? rainLevel * 0.08 : 0, now + 2);
    if (!ambWanted()) idleLater(2200);
  }
  // 雷聲：低頻的濾波噪音，先一聲裂響再拖長隆隆聲；閃電之後隔一下才傳到（光比聲音快）
  function thunder() {
    if (!ctx || !ambOn || !storm || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.4 + Math.random() * 1.6, len = 3 + Math.random() * 3, near = Math.random();
    const s = ctx.createBufferSource(); s.buffer = noise; s.loop = true; s.playbackRate.value = 0.5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(400 + near * 900, t); lp.frequency.exponentialRampToValueAtTime(90, t + len);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.3 + near * 0.35, t + 0.06 + (1 - near) * 0.4);
    for (let k = 1; k <= 3; k++) { const tk = t + len * k / 4.5; g.gain.linearRampToValueAtTime((0.15 + Math.random() * 0.25) * (1 - k / 5), tk); }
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
    if (!sfxReady()) return;
    const t = ctx.currentTime + 0.05;
    [[783.99, 0], [987.77, 0.26], [1174.66, 0.52]].forEach(([f, d], i) => bellTone(t + d, f, i === 2 ? 0.07 : 0.06, 1.6));
  }

  return {
    onChange(f) { listeners.add(f); },
    setRain(level, isStorm) { rainLevel = level; storm = !!isStorm; applyRain(); },
    get ambient() { return ambOn; },
    setAmbient(on) { ambOn = !!on; save('amb', ambOn); if (ambOn && !ctx) init(); applyRain(); emit(); },
    // 瀏覽器要在使用者點過畫面之後才能出聲：第一次點擊時建立音訊環境
    unlock() { if (!ambOn) return; if (!ctx) init(); if (ctx.state === 'suspended' && ambWanted()) ctx.resume().catch(() => {}); applyRain(); },
    thunder, chime,
    get sfx() { return sfxOn; },
    setSfx(on) { sfxOn = !!on; save('sfx', sfxOn); emit(); },
  };
})();
