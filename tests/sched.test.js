const { test } = require('node:test'), assert = require('node:assert');
const vm = require('node:vm'), fs = require('node:fs'), path = require('node:path');
const { load } = require('./helper');

function setup() {
  const W = { now: 0, hidden: false, errors: 0 };
  const ctx = vm.createContext({ console: { error: () => { W.errors++; } }, W });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/sched.js'), 'utf8'), ctx);
  const S = vm.runInContext('makeSched({ now: () => W.now, hidden: () => W.hidden })', ctx);
  // 過 sec 秒，每秒一格；jitter：計時器提早幾毫秒
  const run = async (sec, jitter = 0) => { for (let i = 0; i < sec; i++) { W.now += 1000 - jitter; S.tick(); await null; await null; } };
  return { W, S, run, backoff: vm.runInContext('backoff', ctx) };
}

test('every：照間隔執行，first 決定第一次', async () => {
  const { S, run } = setup(); let a = 0, b = 0;
  S.every('a', 5000, () => { a++; }); S.every('b', 60e3, () => { b++; }, { first: 2000 });
  await run(20); assert.equal(a, 4); assert.equal(b, 1);
  await run(60); assert.equal(b, 2);
});
test('every：計時器略早到，每秒一次的工作不會變成兩秒一次', async () => {
  const { S, run } = setup(); let n = 0;
  S.every('a', 1000, () => { n++; }); await run(20, 5);
  assert.equal(n, 20);
});
test('分頁在背景時全部暫停，回到前景補做一次', async () => {
  const { W, S, run } = setup(); let n = 0;
  S.every('a', 5000, () => { n++; }); S.after('b', 3000, () => { n += 100; });
  W.hidden = true; await run(100); assert.equal(n, 0);
  W.hidden = false; S.tick(); assert.equal(n, 101);
});
test('失敗退避：60、120、240…秒後重試，成功後恢復原本間隔', async () => {
  const { W, S, run } = setup(); const at = []; let ok = false;
  S.every('a', 60e3, () => { at.push(W.now / 1000); return ok ? Promise.resolve() : Promise.reject(new Error('x')); }, { retry: 60e3, maxRetry: 200e3 });
  await run(700); assert.deepEqual(at, [60, 120, 240, 440, 640]); // 上限 200 秒
  ok = true; at.length = 0; await run(300); assert.deepEqual(at, [840, 900, 960]);
});
test('還沒做完的工作不會重複開始', async () => {
  const { S, run } = setup(); let n = 0, done;
  S.every('a', 1000, () => { n++; return new Promise(r => { done = r; }); });
  await run(10); assert.equal(n, 1);
  done(); await run(3); assert.equal(n, 2);
});
test('工作丟出錯誤不影響其他工作', async () => {
  const { W, S, run } = setup(); let n = 0;
  S.every('a', 1000, () => { throw new Error('x'); }); S.every('b', 1000, () => { n++; });
  await run(3); assert.equal(n, 3); assert.equal(W.errors, 3);
});
test('after 只做一次，可以在裡面再排同名的；cancel 取消', async () => {
  const { S, run } = setup(); let n = 0;
  const go = () => { if (++n < 3) S.after('a', 2000, go); }; S.after('a', 2000, go);
  await run(20); assert.equal(n, 3);
  S.every('c', 1000, () => { n++; }); S.cancel('c'); await run(5); assert.equal(n, 3);
});
test('TDX 重試間隔：3、6、12、24、30 分鐘', () => {
  const { backoff } = setup();
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(n => backoff(n, 3, 30)), [3, 6, 12, 24, 30, 30]);
});
test('staleDelayMin：誤點超過 45 分鐘沒更新才算，看誤點檔案不看 updated，夜間不算', () => {
  const f = load().ev('staleDelayMin'), tw = h => Date.UTC(2026, 11, 10, 0) + (h - 8) * 3600e3;
  const meta = (now, min) => ({ updated: now / 1000, files: { 'v2_Rail_TRA_LiveTrainDelay.json': now / 1000 - min * 60 } });
  assert.equal(f(meta(tw(12), 45), tw(12)), 0); assert.equal(f(meta(tw(12), 50), tw(12)), 50);
  assert.equal(f(meta(tw(3), 300), tw(3)), 0); assert.equal(f(meta(tw(5.4), 300), tw(5.4)), 0); assert.equal(f(meta(tw(6), 300), tw(6)), 300);
  assert.equal(f({}, tw(12)), 0); assert.equal(f(null, tw(12)), 0);
});
