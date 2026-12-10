/* ===== 排程：全站的定時工作共用一個計時器 =====
   分頁切到背景時全部暫停，回到前景立刻補做到期的；讀取失敗的工作依「退避」拉長間隔重試。 */
// 連續失敗 n 次後等多久再試：base、2 倍、4 倍…，最多 max
const backoff = (n, base, max) => Math.min(max, base * 2 ** Math.max(0, n - 1));

function makeSched({ now = () => Date.now(), hidden = () => false } = {}) {
  const tasks = new Map();
  const TICK = 1000;
  function done(T, ok) {
    T.busy = false;
    T.fails = ok ? 0 : T.fails + 1;
    if (!ok && T.retry) T.at = now() + backoff(T.fails, T.retry, T.maxRetry);
  }
  function run(T) {
    T.at = now() + T.ms;
    if (T.once) tasks.delete(T.name); // 先拿掉，fn 裡可以再排同名的工作
    let r;
    try { r = T.fn(); } catch (e) { console.error(T.name, e); return done(T, false); }
    if (r && r.then) { T.busy = true; r.then(() => done(T, true), () => done(T, false)); } // 還沒做完不會重複開始
    else done(T, true);
  }
  return {
    /* 每 ms 毫秒執行一次。first：第一次多久後執行；fn 可以回傳 Promise，失敗（拒絕）時
       retry 毫秒後重試、之後每次加倍到 maxRetry（沒給 retry 就照原本的間隔）。同名的會取代舊的 */
    every(name, ms, fn, { first = ms, retry = 0, maxRetry = 30 * 60e3 } = {}) { tasks.set(name, { name, ms, fn, retry, maxRetry, at: now() + first, fails: 0, busy: false }); },
    after(name, ms, fn) { tasks.set(name, { name, ms, fn, at: now() + ms, fails: 0, busy: false, once: true }); },
    cancel(name) { tasks.delete(name); },
    // 到期的執行一次。容許提早四分之一格：計時器每次差幾毫秒，不然每秒一次的工作會變成兩秒一次
    tick() {
      if (hidden()) return;
      for (const T of [...tasks.values()]) if (!T.busy && tasks.get(T.name) === T && now() >= T.at - TICK / 4) run(T);
    },
    TICK,
  };
}
const Sched = makeSched({ hidden: () => document.hidden });
if (typeof document !== 'undefined') {
  setInterval(Sched.tick, Sched.TICK);
  document.addEventListener('visibilitychange', Sched.tick);
}
