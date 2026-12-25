// build.py 產生的 index.html 有沒有組好（CI 會先執行 build.py）
const { test } = require('node:test'), assert = require('node:assert');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

test('index.html：版面裡的 /*KEY*/ 全部換成程式', () => {
  const slots = [...fs.readFileSync(path.join(root, 'src/template.html'), 'utf8').matchAll(/<script>(\/\*[A-Z]+\*\/)<\/script>/g)].map(m => m[1]);
  assert.ok(slots.length >= 14);
  for (const s of slots) assert.ok(!html.includes('<script>' + s + '</script>'), s + ' 沒有換掉');
  assert.equal(inline.filter(s => s.trim().length > 500).length, slots.length);
});
test('index.html：每段程式語法正確', () => {
  for (const [i, s] of inline.entries()) assert.doesNotThrow(() => new vm.Script(s, { filename: `inline-${i}` }));
});
test('index.html：各段程式互相用到的名字壓縮後還在，而且沒有重複宣告', () => {
  const all = inline.join('\n');
  for (const n of ['updatePositions', 'stepTrains', 'stepPlanes', 'hudFrame', 'tripPos', 'segPoint', 'untangle', 'trackPoint', 'connectTDX', 'scenicOf', 'fadeSwap', 'windowCamera', 'loadTdxMeta']) assert.match(all, new RegExp('function ' + n + '\\('), n);
  // 所有 <script> 共用同一個全域：接成一段，重複的 const／let／class 會是語法錯誤
  assert.doesNotThrow(() => new vm.Script(inline.join(';\n')));
});
test('index.html：是完整的網頁，本機的 MapLibre 備援檔案存在', () => {
  assert.match(html, /^<!doctype html>/); assert.match(html, /<\/html>\s*$/);
  assert.match(html, /<body>\s*<div id="map"/); assert.match(html, /<style>[^<]{5000,}<\/style>/);
  for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) { const p = 'vendor/maplibre-gl-4.7.1/' + f; assert.ok(html.includes(p)); assert.ok(fs.existsSync(path.join(root, p))); }
});
test('index.html：MapLibre 的 integrity 和 vendor/ 的內容相符', () => {
  for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) {
    const h = require('node:crypto').createHash('sha384').update(fs.readFileSync(path.join(root, 'vendor/maplibre-gl-4.7.1', f))).digest('base64');
    assert.match(html, new RegExp(f.replace('.', '\\.') + '" integrity="sha384-' + h.replace(/[+/]/g, '\\$&') + '"'));
  }
});
test('加到主畫面：manifest 與圖示都在，網頁有連到', () => {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  assert.equal(m.display, 'standalone');
  for (const i of m.icons) assert.ok(fs.existsSync(path.join(root, i.src)), i.src);
  assert.ok(html.includes('rel="manifest" href="manifest.webmanifest"'));
  assert.ok(fs.existsSync(path.join(root, 'icons/apple-touch-icon.png')) && html.includes('icons/apple-touch-icon.png'));
});

test('第二輪放鬆改版：重播、坐到終點、旅程手帳的介面與程式都在', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const id of ['replayrow', 'replaytag', 'journalbtn', 'jstats', 'jlist']) assert.ok(html.includes(`id="${id}"`), id);
  assert.ok(html.includes('data-v="ride"'));
  const app = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');
  assert.match(app, /function setReplay\(/);
  assert.match(app, /function cabCamera\(/);
  assert.match(app, /ride: Infinity/);
});
