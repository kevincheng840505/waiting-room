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
