/* ===== 城市：真實建物輪廓、夜景窗燈、地標精模 =====
   一般建築：OpenStreetMap 的建物外框（OpenFreeMap 向量圖磚的 building 圖層）依高度拉成 3D，
   每張圖磚建一次網格、交給自己的 WebGL 著色器畫：外牆依建築給不同的磁磚、水泥、玻璃顏色，
   窗戶由著色器依「樓層 × 窗格」畫出來（不增加三角形），入夜後隨機亮燈，深夜慢慢熄掉一些，偶爾有幾扇開開關關。
   遠處的窗格小於一個像素時改畫平均顏色，不會閃爍成摩爾紋。
   OSM 沒有高度的建築（圖磚給預設 5 公尺）依面積推估樓層，整片街區才不會一樣高。
   跟拍列車時，畫面上擋在列車前面的大樓變半透明（像 X 光），整座城市仍然是實心的。
   地標：台北 101、高雄 85 大樓、淡江大橋、高雄流行音樂中心、大港橋，以及全台各地的紀念建築、車站、廟宇、燈塔，用 Blender 做的精細模型
   （tools/blender/landmarks.py、landmarks2.py），
   擺在真實位置上，並把同一位置的 OSM 建物藏起來。 */
const City = (() => {
  const MINZ = 13;                  // 這個縮放以上才畫建築（圖磚的建築從 z13 開始）
  const CW = 1000 / 300;            // 窗格寬（公尺）；1000 公尺剛好 300 格，跨圖磚的牆窗格才對得齊
  const tiles = new Map();          // 圖磚 key → { z, x, y, chunks: [{ vb, ib, n }], m, used }
  const queue = [];                 // 等著建網格的圖磚
  let gl = null, prog = null, timer = 0, frameNo = 0;
  const q = new URLSearchParams(location.search);
  const off = q.get('city') === '0';

  /* ---------- 地標 ---------- */
  // ll 參考點（模型原點）、hide 要藏起來的 OSM 建物（中心點與半徑，公尺）
  const LANDMARKS = [
    { id: 'lm-101', name: '台北 101', ll: [121.56481, 25.033668], hide: [[121.56481, 25.033668, 34]] },
    { id: 'lm-85', name: '高雄 85 大樓', ll: [120.30016, 22.611616], hide: [[120.30016, 22.611616, 62]] },
    { id: 'lm-danjiang', name: '淡江大橋', ll: [121.417844, 25.175536], hide: [[121.417844, 25.175536, 16]] },
    { id: 'lm-kpmc', name: '高雄流行音樂中心', ll: [120.288919, 22.61806], hide: [[120.288919, 22.61806, 30], [120.292007, 22.618573, 30]] },
    { id: 'lm-dagang', name: '大港橋', ll: [120.283726, 22.6176], hide: [] },
    { id: 'lm-shinkong', name: '新光摩天大樓', ll: [121.515312, 25.045964], hide: [[121.515312, 25.045964, 48]] },
    { id: 'lm-grand', name: '圓山大飯店', ll: [121.526278, 25.078592], hide: [[121.526278, 25.078592, 62]] },
    { id: 'lm-cks', name: '中正紀念堂', ll: [121.521781, 25.034655], hide: [[121.521781, 25.034655, 80]] },
    { id: 'lm-sys', name: '國父紀念館', ll: [121.560292, 25.04001], hide: [[121.560292, 25.04001, 72]] },
    { id: 'lm-pres', name: '總統府', ll: [121.511982, 25.039981], hide: [[121.511982, 25.039981, 72]] },
    { id: 'lm-arena', name: '台北小巨蛋', ll: [121.5501, 25.050721], hide: [[121.5501, 25.050721, 85]] },
    { id: 'lm-opera', name: '台中國家歌劇院', ll: [120.640517, 24.162926], hide: [[120.640517, 24.162926, 68]] },
    { id: 'lm-tcold', name: '台中舊火車站', ll: [120.685266, 24.136915], hide: [[120.685266, 24.136915, 30]] },
    { id: 'lm-roundhouse', name: '彰化扇形車庫', ll: [120.540099, 24.085886], hide: [[120.540099, 24.085886, 45]] },
    { id: 'lm-chihkan', name: '赤崁樓', ll: [120.202658, 22.997633], hide: [[120.202658, 22.997633, 13], [120.202567, 22.997477, 13]] },
    { id: 'lm-chimei', name: '奇美博物館', ll: [120.226294, 22.934395], hide: [[120.226294, 22.934395, 105]] },
    { id: 'lm-lianchi', name: '蓮池潭龍虎塔', ll: [120.292514, 22.680568], hide: [[120.292514, 22.680568, 10], [120.292444, 22.680385, 10]] },
    { id: 'lm-weiwuying', name: '衛武營', ll: [120.342396, 22.622918], hide: [[120.342396, 22.622918, 130]] },
    { id: 'lm-eluanbi', name: '鵝鑾鼻燈塔', ll: [120.852659, 21.902236], hide: [[120.852659, 21.902236, 7]] },
    // 第三批以後依地區分包（g：models/lm-n、lm-c、lm-s、lm-e、外島 lm-i），鏡頭靠近才下載
    { id: 'lm-tpe', name: '台北車站', ll: [121.517114, 25.047717], g: 'lm-n', hide: [[121.517114, 25.047717, 80]] },
    { id: 'lm-kuandu', name: '關渡大橋', ll: [121.45724, 25.125549], g: 'lm-n', hide: [] },
    { id: 'lm-tcg', name: '高鐵台中站', ll: [120.615812, 24.111489], g: 'lm-c', hide: [[120.615812, 24.111489, 150]] },
    { id: 'lm-longteng', name: '龍騰斷橋', ll: [120.773743, 24.359314], g: 'lm-c', hide: [] },
    { id: 'lm-tnn', name: '台南車站', ll: [120.212597, 22.997151], g: 'lm-s', hide: [[120.212597, 22.997151, 30]] },
    { id: 'lm-khh', name: '高雄車站', ll: [120.302604, 22.639514], g: 'lm-s', hide: [[120.302604, 22.639514, 30]] },
    { id: 'lm-hln', name: '花蓮車站', ll: [121.601248, 23.992445], g: 'lm-e', hide: [[121.601248, 23.992445, 45]] },
    { id: 'lm-ttt', name: '台東車站', ll: [121.123013, 22.793782], g: 'lm-e', hide: [[121.123013, 22.793782, 45]] },
    { id: 'lm-nanshan', name: '南山廣場', ll: [121.56739, 25.034402], g: 'lm-n', hide: [[121.56739, 25.034402, 60]] },
    { id: 'lm-klgport', name: '基隆港西岸旅運大樓', ll: [121.739318, 25.132753], g: 'lm-n', hide: [[121.739318, 25.132753, 90]] },
    { id: 'lm-klgtower', name: '基隆塔', ll: [121.74702, 25.13283], g: 'lm-n', hide: [] },
    { id: 'lm-tocjy', name: '北回歸線太陽館', ll: [120.41646, 23.453391], g: 'lm-s', hide: [[120.41646, 23.453391, 16]] },
    { id: 'lm-tochl', name: '北回歸線標誌（舞鶴）', ll: [121.357878, 23.465443], g: 'lm-e', hide: [[121.357878, 23.465443, 14]] },
    { id: 'lm-agora', name: '陶朱隱園', ll: [121.570361, 25.038539], g: 'lm-n', hide: [[121.570361, 25.038539, 40]] },
    { id: 'lm-dome', name: '台北大巨蛋', ll: [121.559552, 25.042375], g: 'lm-n', hide: [[121.559552, 25.042375, 125]] },
    { id: 'lm-tpac', name: '台北表演藝術中心', ll: [121.524209, 25.08511], g: 'lm-n', hide: [[121.524209, 25.08511, 70]] },
    { id: 'lm-npm', name: '國立故宮博物院', ll: [121.548553, 25.102211], g: 'lm-n', hide: [[121.548553, 25.102211, 80]] },
    { id: 'lm-miramar', name: '美麗華摩天輪', ll: [121.557472, 25.083269], g: 'lm-n', hide: [[121.557472, 25.083269, 90]] },
    { id: 'lm-lover', name: '淡水情人橋', ll: [121.410864, 25.183574], g: 'lm-n', hide: [] },
    { id: 'lm-bitan', name: '碧潭吊橋', ll: [121.5378, 24.9583], g: 'lm-n', hide: [] },
    { id: 'lm-banqiao', name: '板橋車站', ll: [121.463893, 25.014318], g: 'lm-n', hide: [[121.463893, 25.014318, 100]] },
    { id: 'lm-sandiao', name: '三貂角燈塔', ll: [122.001497, 25.007564], g: 'lm-n', hide: [[122.001497, 25.007564, 10]] },
    { id: 'lm-jiufen', name: '九份山城', ll: [121.8435, 25.109], g: 'lm-n', hide: [] },
    { id: 'lm-hsinchu', name: '新竹車站', ll: [120.971641, 24.801596], g: 'lm-n', hide: [[120.971641, 24.801596, 45]] },
    { id: 'lm-eastgate', name: '新竹東門城', ll: [120.96862, 24.80403], g: 'lm-n', hide: [[120.96862, 24.80403, 16]] },
    { id: 'lm-lanyang', name: '蘭陽博物館', ll: [121.832633, 24.868688], g: 'lm-n', hide: [[121.832633, 24.868688, 70]] },
    { id: 'lm-yilan', name: '宜蘭車站', ll: [121.758039, 24.754575], g: 'lm-n', hide: [[121.758039, 24.754575, 20]] },
    { id: 'lm-guishan', name: '龜山島', ll: [121.95, 24.843], g: 'lm-n', hide: [], noTerrain: true, far: 25 },
    { id: 'lm-nfa', name: '南方澳跨港大橋', ll: [121.86615, 24.5857], g: 'lm-e', hide: [] },
    { id: 'lm-tcnew', name: '台中車站新站', ll: [120.687128, 24.1372], g: 'lm-c', hide: [[120.686499, 24.13694, 45], [120.687128, 24.1372, 45], [120.687757, 24.13746, 45]] },
    { id: 'lm-cityhall', name: '台中市政府', ll: [120.646842, 24.161724], g: 'lm-c', hide: [[120.646084, 24.162146, 32], [120.646589, 24.161865, 32], [120.647095, 24.161583, 32], [120.6476, 24.161302, 32]] },
    { id: 'lm-luce', name: '路思義教堂', ll: [120.600546, 24.178893], g: 'lm-c', hide: [[120.600546, 24.178893, 15]] },
    { id: 'lm-ntmofa', name: '國立台灣美術館', ll: [120.663417, 24.141562], g: 'lm-c', hide: [[120.6641, 24.141646, 62], [120.663417, 24.141562, 62], [120.662734, 24.141478, 62]] },
    { id: 'lm-baseball', name: '台中洲際棒球場', ll: [120.684681, 24.199625], g: 'lm-c', hide: [[120.684681, 24.199625, 100]] },
    { id: 'lm-lihpao', name: '麗寶天空之夢摩天輪', ll: [120.700801, 24.325203], g: 'lm-c', hide: [[120.700801, 24.325203, 50]] },
    { id: 'lm-gaomei', name: '高美燈塔與風車', ll: [120.550081, 24.309494], g: 'lm-c', hide: [[120.550081, 24.309494, 8]], far: 8 },
    { id: 'lm-daan', name: '大安溪鐵橋（花樑鋼橋）', ll: [120.75679, 24.32829], g: 'lm-c', hide: [], far: 6 },
    { id: 'lm-shengxing', name: '勝興車站', ll: [120.78196, 24.38797], g: 'lm-c', hide: [[120.78196, 24.38797, 12]] },
    { id: 'lm-cape', name: '後龍好望角風車', ll: [120.7312, 24.6017], g: 'lm-c', hide: [], far: 8 },
    { id: 'lm-buddha', name: '八卦山大佛', ll: [120.548735, 24.078214], g: 'lm-c', hide: [[120.548735, 24.078214, 12]] },
    { id: 'lm-lukang', name: '鹿港天后宮', ll: [120.43118, 24.059389], g: 'lm-c', hide: [[120.43118, 24.059389, 32]] },
    { id: 'lm-jiji', name: '集集車站', ll: [120.784946, 23.826714], g: 'lm-c', hide: [[120.784946, 23.826714, 14]] },
    { id: 'lm-cien', name: '日月潭慈恩塔', ll: [120.9206, 23.8412], g: 'lm-c', hide: [[120.9206, 23.8412, 12]] },
    { id: 'lm-xiluo', name: '西螺大橋', ll: [120.46111, 23.813714], g: 'lm-c', hide: [], far: 6 },
    { id: 'lm-beigang', name: '北港朝天宮', ll: [120.30394, 23.567593], g: 'lm-c', hide: [[120.30394, 23.567593, 40]] },
    { id: 'lm-beimen', name: '阿里山林鐵北門車站', ll: [120.454663, 23.487623], g: 'lm-s', hide: [[120.454663, 23.487623, 13]] },
    { id: 'lm-npmsb', name: '故宮南院', ll: [120.292296, 23.473647], g: 'lm-s', hide: [[120.292748, 23.473056, 75], [120.292296, 23.473647, 75], [120.291844, 23.474238, 75]] },
    { id: 'lm-heels', name: '高跟鞋教堂', ll: [120.148773, 23.377807], g: 'lm-s', hide: [[120.148773, 23.377807, 14]] },
    { id: 'lm-tnam2', name: '台南市美術館二館', ll: [120.201545, 22.990479], g: 'lm-s', hide: [[120.201545, 22.990479, 72]] },
    { id: 'lm-hayashi', name: '林百貨', ll: [120.202529, 22.99173], g: 'lm-s', hide: [[120.202529, 22.99173, 15]] },
    { id: 'lm-anping', name: '安平古堡', ll: [120.160918, 23.001541], g: 'lm-s', hide: [[120.160918, 23.001541, 48], [120.160161, 23.001304, 14]] },
    { id: 'lm-eternal', name: '億載金城', ll: [120.158919, 22.987628], g: 'lm-s', hide: [[120.158919, 22.987628, 60]] },
    { id: 'lm-formosa', name: '美麗島站', ll: [120.302, 22.6314], g: 'lm-s', hide: [] },
    { id: 'lm-kec', name: '高雄展覽館', ll: [120.298403, 22.607822], g: 'lm-s', hide: [[120.297852, 22.607642, 75], [120.298403, 22.607822, 75], [120.298954, 22.608002, 75]] },
    { id: 'lm-pier2', name: '駁二藝術特區', ll: [120.2828, 22.6203], g: 'lm-s', hide: [[120.282441, 22.620157, 40], [120.284222, 22.620181, 36], [120.281881, 22.621023, 36], [120.284398, 22.620506, 34], [120.283389, 22.620266, 34], [120.283529, 22.620539, 34]] },
    { id: 'lm-dream', name: '夢時代摩天輪', ll: [120.307266, 22.594776], g: 'lm-s', hide: [] },
    { id: 'lm-csc', name: '中鋼集團總部大樓', ll: [120.301964, 22.604924], g: 'lm-s', hide: [[120.301964, 22.604924, 32]] },
    { id: 'lm-cijin', name: '旗津燈塔', ll: [120.26598, 22.61398], g: 'lm-s', hide: [[120.26598, 22.61398, 10]] },
    { id: 'lm-fgs', name: '佛光山佛陀紀念館', ll: [120.4423, 22.7565], g: 'lm-s', hide: [[120.440291, 22.757385, 70], [120.439222, 22.757789, 55], [120.445432, 22.755627, 50], [120.443193, 22.755888, 40], [120.443631, 22.756707, 40], [120.442, 22.756282, 40], [120.444386, 22.755494, 40], [120.442438, 22.757101, 40], [120.444824, 22.756313, 40]], far: 6 },
    { id: 'lm-xiadan', name: '下淡水溪舊鐵橋', ll: [120.434292, 22.66156], g: 'lm-s', hide: [], far: 6 },
    { id: 'lm-dapeng', name: '大鵬灣跨海大橋', ll: [120.455605, 22.448458], g: 'lm-s', hide: [], far: 6 },
    { id: 'lm-nmmba', name: '國立海洋生物博物館', ll: [120.696867, 22.045864], g: 'lm-s', hide: [[120.696508, 22.047992, 70], [120.696867, 22.045864, 58], [120.696506, 22.046887, 50]] },
    { id: 'lm-changchun', name: '太魯閣長春祠', ll: [121.602236, 24.161139], g: 'lm-e', hide: [[121.602236, 24.161139, 12]] },
    { id: 'lm-browntree', name: '伯朗大道金城武樹', ll: [121.2149, 23.1176], g: 'lm-e', hide: [] },
    { id: 'lm-duoliang', name: '多良車站', ll: [120.94827, 22.52732], g: 'lm-s', hide: [[120.94827, 22.52732, 30]] },
    { id: 'lm-tiehua', name: '台東鐵花村', ll: [121.146181, 22.753339], g: 'lm-e', hide: [[121.146181, 22.753339, 40]] },
    { id: 'lm-sanxian', name: '三仙台跨海步橋', ll: [121.412655, 23.123615], g: 'lm-e', hide: [], far: 5 },
    { id: 'lm-greenisl', name: '綠島燈塔', ll: [121.466, 22.6765], g: 'lm-e', hide: [[121.466, 22.6765, 8]] },
    { id: 'lm-penghu', name: '澎湖跨海大橋', ll: [119.546266, 23.647732], g: 'lm-i', hide: [], far: 8 },
    { id: 'lm-shuangxin', name: '七美雙心石滬', ll: [119.446161, 23.219455], g: 'lm-i', hide: [] },
    { id: 'lm-juguang', name: '金門莒光樓', ll: [118.319065, 24.425052], g: 'lm-i', hide: [[118.319065, 24.425052, 18]] },
    { id: 'lm-kmbridge', name: '金門大橋', ll: [118.281784, 24.448028], g: 'lm-i', hide: [], far: 10 },
    { id: 'lm-qinbi', name: '馬祖芹壁聚落', ll: [119.9833, 26.2247], g: 'lm-i', hide: [[119.9833, 26.2247, 80]] },
  ];
  const HIDE = LANDMARKS.flatMap(L => L.hide);
  function hidden(lon, lat) {
    for (const [x, y, r] of HIDE) {
      const dx = (lon - x) * 111320 * Math.cos(y * Math.PI / 180), dy = (lat - y) * 110574;
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }

  /* ---------- 著色器 ---------- */
  const VS = `
    uniform mat4 u_pm; uniform vec3 u_light; uniform vec3 u_lc; uniform float u_li; uniform vec2 u_fog;
    attribute vec3 a_pos; attribute vec2 a_uh; attribute vec4 a_n; attribute vec4 a_c;
    varying vec3 v_loc; varying float v_u; varying float v_h; varying vec4 v_c; varying float v_k; varying float v_sp; varying float v_fog; varying float v_roof; varying vec4 v_clip;
    void main() {
      vec3 n = normalize(a_n.xyz);
      float d = max(dot(n, u_light), 0.0);
      float sky = 0.5 + 0.5 * n.z;
      v_k = (mix(0.42, 0.66, sky) + 0.58 * d) * clamp(0.3 + u_li * 2.3, 0.4, 1.05);
      vec3 hv = normalize(u_light + vec3(0.0, 0.0, 1.0));
      v_sp = pow(max(dot(n, hv), 0.0), 18.0) * 0.18 * clamp(u_li * 3.0, 0.0, 1.0);
      v_loc = a_pos; v_u = a_uh.x; v_h = a_uh.y; v_c = a_c; v_roof = step(0.7, n.z);
      gl_Position = u_pm * vec4(a_pos, 1.0);
      v_clip = gl_Position;
      v_fog = smoothstep(u_fog.x, u_fog.y, gl_Position.w);
    }`;
  const FS = `
    uniform float u_size; uniform float u_night; uniform float u_lit; uniform float u_t; uniform vec3 u_lc; uniform vec3 u_fogc; uniform float u_alpha;
    uniform vec4 u_tc; uniform float u_xr; uniform float u_asp; uniform vec3 u_tint;
    varying vec3 v_loc; varying float v_u; varying float v_h; varying vec4 v_c; varying float v_k; varying float v_sp; varying float v_fog; varying float v_roof; varying vec4 v_clip;
    ${XRAY_GLSL}
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      if (v_loc.x < 0.0 || v_loc.y < 0.0 || v_loc.x >= u_size || v_loc.y >= u_size) discard;
      float seed = v_c.a;
      vec3 wall = v_c.rgb * u_tint;
      vec3 lc = mix(vec3(1.0), u_lc, 0.35);
      vec3 col;
      if (v_u < -1.5) {
        // 高架道路的橋面、護欄、橋墩：素面水泥
        col = wall * v_k * lc + v_sp * u_lc * 0.5;
      } else if (v_roof > 0.5) {
        col = mix(wall, vec3(0.55, 0.56, 0.57) * u_tint, 0.55) * v_k * lc * 0.92;
      } else {
        float tall = step(45.0, v_h);
        float fh = mix(3.2, 3.7, tall);
        vec2 g0 = vec2(v_u / ${CW.toFixed(6)}, v_loc.z / fh);
        // 遠處窗格太小：把 2×2、4×4… 扇窗併成一格，遠看還是點點燈光，不會糊成一片或閃爍
        vec2 fw0 = fwidth(g0);
        float k = exp2(clamp(ceil(log2(max(fw0.x, fw0.y) / 0.28)), 0.0, 4.0));
        vec2 g = g0 / k;
        vec2 cell = floor(g), f = fract(g);
        float wx = mix(0.2, 0.07, tall), y0 = mix(0.3, 0.12, tall), y1 = mix(0.82, 0.93, tall);
        float inwin = step(wx, f.x) * step(f.x, 1.0 - wx) * step(y0, f.y) * step(f.y, y1);
        float band = step(2.8, v_loc.z) * step(v_loc.z, v_h - 1.1 * k);
        inwin *= band;
        // 夜裡亮燈：每棟樓亮燈比例不同；每扇窗每隔幾分鐘有一小部分換狀態
        float r = hash(cell + seed * 97.0);
        float frac = clamp(u_lit * (0.45 + seed * 1.1), 0.0, 0.95);
        float on = step(r, frac);
        float r2 = hash(cell * 1.37 + vec2(floor(u_t + r * 9.0), seed * 13.0));
        if (r2 < 0.05) on = 1.0 - on;
        vec3 warm = mix(vec3(1.0, 0.74, 0.40), vec3(0.93, 0.96, 1.0), step(0.72, hash(cell + 3.1)));
        warm *= 0.8 + 0.4 * hash(cell + 7.7);
        vec3 wallLit = wall * v_k * lc + v_sp * u_lc;
        vec3 glass = mix(wall * 0.42, vec3(0.30, 0.40, 0.50) * u_tint, mix(0.45, 0.75, tall));
        vec3 winDay = glass * v_k * lc + v_sp * u_lc * 1.8 + vec3(0.05, 0.07, 0.09) * f.y * u_tint;
        vec3 win = mix(winDay, warm, on * u_night);
        vec3 patt = mix(wallLit, win, inwin);
        // 一樓店面：夜裡整排亮
        float shop = step(0.35, v_loc.z) * step(v_loc.z, 2.6) * step(0.1, f.x) * step(f.x, 0.9) * (1.0 - tall * 0.5);
        patt = mix(patt, mix(winDay, vec3(1.0, 0.82, 0.55), u_night * step(hash(cell + seed), 0.6)), shop);
        // 遠處窗格小於一像素：改用平均顏色
        vec2 fw = fwidth(g);
        float detail = 1.0 - smoothstep(0.3, 0.6, max(fw.x, fw.y));
        float area = (1.0 - 2.0 * wx) * (y1 - y0) * band;
        vec3 avg = mix(wallLit, mix(winDay, vec3(1.0, 0.78, 0.5), frac * u_night * 0.8), area);
        col = mix(avg, patt, detail);
      }
      col = mix(col, u_fogc, v_fog);
      // 跟拍：畫面上擋在列車前面的大樓變半透明
      float a = u_alpha;
      if (u_xr > 0.0 && xcut(v_clip, u_tc, u_xr, u_asp)) discard;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), a);
    }`;
  function compile(g) {
    const v2 = typeof WebGL2RenderingContext !== 'undefined' && g instanceof WebGL2RenderingContext;
    let vs = VS, fs = FS;
    if (v2) {
      vs = '#version 300 es\n#define attribute in\n#define varying out\n' + vs;
      fs = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\n#define varying in\n#define gl_FragColor fragColor\n' + fs;
    } else {
      g.getExtension('OES_standard_derivatives');
      fs = '#extension GL_OES_standard_derivatives : enable\nprecision highp float;\n' + fs;
    }
    const sh = (type, src) => { const o = g.createShader(type); g.shaderSource(o, src); g.compileShader(o); if (!g.getShaderParameter(o, g.COMPILE_STATUS)) console.warn('城市著色器', g.getShaderInfoLog(o)); return o; };
    const p = g.createProgram();
    g.attachShader(p, sh(g.VERTEX_SHADER, vs)); g.attachShader(p, sh(g.FRAGMENT_SHADER, fs));
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) { console.warn('城市著色器連結失敗', g.getProgramInfoLog(p)); return null; }
    const U = n => g.getUniformLocation(p, n);
    return { p, u: Object.fromEntries('pm light lc li fog size night lit t fogc alpha tc xr asp tint'.split(' ').map(n => [n, U('u_' + n)])),
      a: ['a_pos', 'a_uh', 'a_n', 'a_c'].map(n => g.getAttribLocation(p, n)) };
  }

  /* ---------- 網格 ---------- */
  // 可以長大的頂點緩衝：每個頂點 28 bytes（位置 3 float、u 與樓高 2 float、法向量 4 int8、顏色 4 uint8）
  const STRIDE = 28;
  function Chunk() { return { buf: new ArrayBuffer(STRIDE * 4096), nv: 0, idx: new Uint16Array(8192), ni: 0 }; }
  function growV(c, add) {
    if ((c.nv + add) * STRIDE <= c.buf.byteLength) return;
    const nb = new ArrayBuffer(Math.max(c.buf.byteLength * 2, (c.nv + add) * STRIDE)); new Uint8Array(nb).set(new Uint8Array(c.buf)); c.buf = nb;
  }
  function growI(c, add) {
    if (c.ni + add <= c.idx.length) return;
    const ni = new Uint16Array(Math.max(c.idx.length * 2, c.ni + add)); ni.set(c.idx); c.idx = ni;
  }
  function vert(c, x, y, z, u, h, nx, ny, nz, col) {
    const o = c.nv * STRIDE, f = new Float32Array(c.buf, o, 5), b = new Int8Array(c.buf, o + 20, 4), cb = new Uint8Array(c.buf, o + 24, 4);
    f[0] = x; f[1] = y; f[2] = z; f[3] = u; f[4] = h;
    b[0] = nx * 127; b[1] = ny * 127; b[2] = nz * 127; b[3] = 0;
    cb[0] = col[0]; cb[1] = col[1]; cb[2] = col[2]; cb[3] = col[3];
    return c.nv++;
  }
  // 外牆顏色：台灣常見的磁磚、洗石子、水泥；高樓多是玻璃帷幕
  const WALLS = ['#DAD4C6', '#C9CAC4', '#E7E3DA', '#B9AB9B', '#CDB9A6', '#B1B8BE', '#D4C8B1', '#C4BFB6', '#A99D92', '#E0D8C8'];
  const TALL = ['#8EA2B2', '#9BA8AF', '#B7C1C8', '#7F93A6', '#A3B1BA', '#C9C7BE'];
  const rgb = h => { const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const WALL_RGB = WALLS.map(rgb), TALL_RGB = TALL.map(rgb);
  function hash32(n) { n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); n = Math.imul(n ^ (n >>> 16), 0x45d9f3b); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }

  // 簡單的耳切法三角化（建築外框通常不到幾十個點）；失敗就退回扇形
  function triangulate(P) {
    const n = P.length; if (n < 3) return [];
    let area = 0; for (let i = 0; i < n; i++) { const a = P[i], b = P[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
    const V = []; for (let i = 0; i < n; i++) V.push(area > 0 ? i : n - 1 - i);
    const out = []; let guard = 0;
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    while (V.length > 3 && guard++ < n * n) {
      let found = false;
      for (let i = 0; i < V.length; i++) {
        const i0 = V[(i + V.length - 1) % V.length], i1 = V[i], i2 = V[(i + 1) % V.length];
        const a = P[i0], b = P[i1], c = P[i2];
        if (cross(a, b, c) <= 0) continue;
        let inside = false;
        for (const j of V) { if (j === i0 || j === i1 || j === i2) continue; const p = P[j]; if (cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0) { inside = true; break; } }
        if (inside) continue;
        out.push(i0, i1, i2); V.splice(i, 1); found = true; break;
      }
      if (!found) break;
    }
    if (V.length === 3) out.push(V[0], V[1], V[2]);
    else if (V.length > 3) for (let i = 1; i < V.length - 1; i++) out.push(V[0], V[i], V[i + 1]);
    return out;
  }

  // OSM 沒寫高度（圖磚給預設 5 公尺）：依佔地面積推估，數值每棟固定
  function guessHeight(area, r) {
    if (area < 30) return 3.5 + r * 2;
    if (area < 300) return 3.3 * (2 + Math.floor(r * 4)) + 0.8;   // 透天、公寓：2~5 層
    if (area < 3000) return 3.3 * (3 + Math.floor(r * 5)) + 0.8;  // 大樓：3~7 層
    return 8 + r * 6;                                              // 廠房、倉庫、賣場
  }

  /* ---------- OSM 沒畫到的建物 ----------
     鄉鎮的房子 OSM 常常只畫了一兩成；Overture Maps 的開放建物資料（ODbL，含衛星影像辨識的房屋外框）
     把不是 OSM 來源的那些另外存成 z13 圖磚（tools/buildings.py 產生 bld/13/x/y.bin），跟 OSM 的一起拉成 3D。
     圖磚約 18 MB，放在 bld-data 分支，不放 main；讀不到那個分支時改讀網站自己的 bld/（例如本機開發）。
     網址加 ?blddata=… 可以改讀別的位置（結尾要有 /） */
  const EX = { idx: null, z: 13, q: 16384, files: new Map(), base: '' };
  const EX_BASES = [q.get('blddata') || dataBranch('bld-data') + 'bld/', 'bld/'];
  async function exOpen() {
    for (const base of EX_BASES) {
      try { const r = await fetch(base + 'index.json', { cache: 'force-cache' }); if (r.ok) { const j = await r.json(); EX.base = base; return j; } } catch {}
    }
    return null;
  }
  function exIndex() {
    if (EX.idx || EX.loading || q.get('bld') === '0') return;
    EX.loading = exOpen().then(j => { EX.idx = new Set(((j && j.tiles) || []).map(([a, b]) => a + ',' + b)); if (j) { EX.z = j.z; EX.q = j.q; } })
      .catch(() => { EX.idx = new Set(); });
  }
  // 圖磚要用的補充資料：null 表示沒有，'wait' 表示還在下載
  function exFor(T) {
    if (q.get('bld') === '0') return null;
    if (!EX.idx) return 'wait';
    const sh = T.z - EX.z; if (sh < 0) return null;
    const ex = T.x >> sh, ey = T.y >> sh, key = ex + ',' + ey;
    if (!EX.idx.has(key)) return null;
    let F = EX.files.get(key);
    if (!F) {
      F = { state: 'wait', x: ex, y: ey, z: EX.z, q: EX.q, list: null, used: 0 }; EX.files.set(key, F);
      fetch(`${EX.base}${EX.z}/${ex}/${ey}.bin`, { cache: 'force-cache' }).then(r => { if (!r.ok) throw 0; return r.arrayBuffer(); })
        .then(async buf => {
          let u = new Uint8Array(buf);
          if (u[0] === 0x1f && u[1] === 0x8b) u = new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
          F.list = decodeEx(u, ex * 7919 + ey * 104729); F.state = 'ok';
        }).catch(() => { F.state = 'none'; });
    }
    F.used = frameNo;
    return F.state === 'wait' ? 'wait' : F.state === 'ok' ? F : null;
  }
  // 格式：varint 棟數；每棟 varint 點數、高度（公寸，0 = 沒寫）、zigzag 差分座標（圖磚寬 = q）
  function decodeEx(u, seed) {
    let p = 0;
    const uv = () => { let v = 0, m = 1, c; do { c = u[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return v; };
    const sv = () => { const v = uv(); return v & 1 ? -(v + 1) / 2 : v / 2; };
    const n = uv(), out = new Array(n);
    for (let i = 0; i < n; i++) {
      const k = uv(), h = uv() / 10, c = new Float32Array(k * 2);
      let x = 0, y = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let j = 0; j < k; j++) { x += sv(); y += sv(); c[j * 2] = x; c[j * 2 + 1] = y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      out[i] = { c, h, bb: [x0, y0, x1, y1], id: (seed + i * 2654435761) | 0 };
    }
    return out;
  }

  /* 建一張圖磚的網格（分段做，每段最多 budget 毫秒）。座標：圖磚西北角為原點，x 往東、y 往南，單位公尺 */
  /* ---------- 高架道路 ----------
     橋面寬度依道路等級（公尺）。高度：快速道路的高架多在 8～12 m，第二層再加 6 m；
     線段兩端（不是被圖磚切斷的那種端點）在 60 m 內降到地面，看起來像引道 */
  const DECK_W = { motorway: 24, trunk: 19, primary: 15, secondary: 11 };
  const DECK_RGB = [138, 141, 146, 0], SIDE_RGB = [150, 150, 146, 0], PIER_RGB = [160, 158, 152, 0], RAIL_RGB = [222, 222, 216, 0];
  function quad(c, a, b, cc, d, n, col) {
    growV(c, 4); growI(c, 6);
    const i0 = vert(c, a[0], a[1], a[2], -2, 0, n[0], n[1], n[2], col), i1 = vert(c, b[0], b[1], b[2], -2, 0, n[0], n[1], n[2], col);
    const i2 = vert(c, cc[0], cc[1], cc[2], -2, 0, n[0], n[1], n[2], col), i3 = vert(c, d[0], d[1], d[2], -2, 0, n[0], n[1], n[2], col);
    c.idx.set([i0, i1, i2, i0, i2, i3], c.ni); c.ni += 6;
  }
  function viaduct(P0, w, lay, size, c, out) {
    // 長線段切成 10 m 以內的小段，橋面高度才會跟引道坡度、橋墩一致（兩點的長橋不會整段貼地）
    const P = [P0[0]];
    for (let i = 1; i < P0.length; i++) {
      const a = P0[i - 1], b = P0[i], m = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10);
      for (let j = 1; j <= m; j++) P.push([a[0] + (b[0] - a[0]) * j / m, a[1] + (b[1] - a[1]) * j / m]);
    }
    const n = P.length, cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const len = cum[n - 1]; if (len < 15) return c;
    const H = (w >= 19 ? 10 : 8) + (lay - 1) * 6, ramp = Math.min(60, len * 0.45);
    const cut = q => q[0] < 2 || q[1] < 2 || q[0] > size - 2 || q[1] > size - 2; // 端點落在圖磚邊上：被切斷的，不是真的橋頭
    const r0 = cut(P[0]) ? 0 : ramp, r1 = cut(P[n - 1]) ? 0 : ramp;
    const zAt = d => { let k = 1; if (r0 && d < r0) k = Math.min(k, d / r0); if (r1 && len - d < r1) k = Math.min(k, (len - d) / r1); return Math.max(0.3, H * k * k * (3 - 2 * k)); };
    const half = w / 2, TH = 1.4, PH = 1.0;
    for (let i = 0; i < n - 1; i++) {
      if (c.nv > 60000) { out.push(c); c = Chunk(); }
      const a = P[i], b = P[i + 1], L = cum[i + 1] - cum[i]; if (L < 0.3) continue;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy, ny = ux;
      const za = zAt(cum[i]), zb = zAt(cum[i + 1]);
      const pa = s => [a[0] + nx * half * s, a[1] + ny * half * s], pb = s => [b[0] + nx * half * s, b[1] + ny * half * s];
      const [aL, aR, bL, bR] = [pa(1), pa(-1), pb(1), pb(-1)];
      quad(c, [...aR, za], [...bR, zb], [...bL, zb], [...aL, za], [0, 0, 1], DECK_RGB); // 橋面
      quad(c, [...aR, za - TH], [...bR, zb - TH], [...bR, zb], [...aR, za], [-nx, -ny, 0], SIDE_RGB); // 側面
      quad(c, [...bL, zb - TH], [...aL, za - TH], [...aL, za], [...bL, zb], [nx, ny, 0], SIDE_RGB);
      quad(c, [...aR, za - TH], [...aL, za - TH], [...bL, zb - TH], [...bR, zb - TH], [0, 0, -1], SIDE_RGB); // 底面
      quad(c, [...aR, za], [...bR, zb], [...bR, zb + PH], [...aR, za + PH], [-nx, -ny, 0], RAIL_RGB); // 護欄
      quad(c, [...bL, zb], [...aL, za], [...aL, za + PH], [...bL, zb + PH], [nx, ny, 0], RAIL_RGB);
      // 橋墩：每 32 m 一支（用世界位置對齊，相鄰圖磚不會重複），寬橋面用一排兩支
      for (let d = Math.ceil(cum[i] / 32) * 32; d < cum[i + 1]; d += 32) {
        const t = (d - cum[i]) / L, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, z = zAt(d) - TH;
        if (z < 2.5 || x < 0 || y < 0 || x >= size || y >= size) continue;
        const offs = w >= 15 ? [-half * 0.5, half * 0.5] : [0];
        for (const o of offs) {
          const px = x + nx * o, py = y + ny * o, r = 0.9;
          const C = [[r, r], [-r, r], [-r, -r], [r, -r]].map(([i2, j2]) => [px + ux * i2 + nx * j2, py + uy * i2 + ny * j2]);
          for (let e = 0; e < 4; e++) {
            const p = C[e], q = C[(e + 1) % 4], mx = (p[0] + q[0]) / 2 - px, my = (p[1] + q[1]) / 2 - py, ml = Math.hypot(mx, my);
            quad(c, [...p, 0], [...q, 0], [...q, z], [...p, z], [mx / ml, my / ml, 0], PIER_RGB);
          }
        }
      }
    }
    return c;
  }
  /* ---------- 平面的高速公路、快速道路 ----------
     路面本身是地圖上的線；這裡沿著兩側加紐澤西護欄（0.9 m 高的混凝土牆），雙向畫成一條線的再加中央分隔，
     中央（或靠中央那側）每 45 m 一支路燈。座標同 viaduct：圖磚西北角為原點，單位公尺 */
  const BARRIER_RGB = [196, 194, 188, 0], POLE_RGB = [120, 126, 132, 0];
  function box(c, x, y, ux, uy, l, w, z0, z1, col) {
    const nx = -uy, ny = ux, C = [[l, w], [-l, w], [-l, -w], [l, -w]].map(([i, j]) => [x + ux * i + nx * j, y + uy * i + ny * j]);
    for (let e = 0; e < 4; e++) {
      const p = C[e], q = C[(e + 1) % 4], mx = (p[0] + q[0]) / 2 - x, my = (p[1] + q[1]) / 2 - y, ml = Math.hypot(mx, my) || 1;
      quad(c, [...p, z0], [...q, z0], [...q, z1], [...p, z1], [mx / ml, my / ml, 0], col);
    }
    quad(c, [...C[0], z1], [...C[1], z1], [...C[2], z1], [...C[3], z1], [0, 0, 1], col);
  }
  function freeway(P, w, oneway, size, c, out) {
    const half = w / 2, offs = oneway ? [half, -half] : [half, -half, 0], BH = 0.9, BW = 0.25;
    let run = 0;
    for (let i = 0; i < P.length - 1; i++) {
      if (c.nv > 60000) { out.push(c); c = Chunk(); }
      const a = P[i], b = P[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.3) continue;
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L, nx = -uy, ny = ux;
      for (const o of offs) {
        const ax = a[0] + nx * o, ay = a[1] + ny * o, bx = b[0] + nx * o, by = b[1] + ny * o;
        const aL = [ax + nx * BW, ay + ny * BW], aR = [ax - nx * BW, ay - ny * BW], bL = [bx + nx * BW, by + ny * BW], bR = [bx - nx * BW, by - ny * BW];
        quad(c, [...aR, 0], [...bR, 0], [...bR, BH], [...aR, BH], [-nx, -ny, 0], BARRIER_RGB);
        quad(c, [...bL, 0], [...aL, 0], [...aL, BH], [...bL, BH], [nx, ny, 0], BARRIER_RGB);
        quad(c, [...aR, BH], [...bR, BH], [...bL, BH], [...aL, BH], [0, 0, 1], BARRIER_RGB);
      }
      // 路燈：雙向的在中央分隔，單向的在左側（靠中央那側），燈臂伸向車道
      const po = oneway ? half : 0;
      for (let d = Math.ceil(run / 45) * 45; d < run + L; d += 45) {
        const t = (d - run) / L, x = a[0] + (b[0] - a[0]) * t + nx * po, y = a[1] + (b[1] - a[1]) * t + ny * po;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        box(c, x, y, ux, uy, 0.12, 0.12, 0, 11, POLE_RGB);
        for (const sd of oneway ? [-1] : [-1, 1]) box(c, x + nx * sd * 1.6, y + ny * sd * 1.6, nx, ny, 1.6, 0.07, 10.8, 11, POLE_RGB);
      }
      run += L;
    }
    return c;
  }
  /* ---------- 森林 ----------
     每 GRID 公尺一格（對齊世界座標），格子落在林地裡就種一棵（位置、大小、顏色依格子亂數），
     手機每張圖磚最多 MAXT 棵。樹是低多邊形：一個六角錐樹冠，遠看就是一片顆粒感的林子 */
  const OFF_TREES = /[?&]trees=0/.test(location.search);
  const GRID = COARSE ? 22 : 18, MAXT = COARSE ? 2500 : 9000;
  const LEAF = [[62, 102, 58], [74, 116, 62], [52, 90, 56], [86, 124, 70], [66, 98, 50]];
  function* forest(woods, water, toLocal, T, gx, gy, RP, c, out) {
    const size = T.size, polys = [], wet = [];
    // 水面（河、湖、海）裡不種樹
    for (const f of water) {
      const g = f.geometry; if (!g) continue;
      const ps = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const pc of ps) {
        const ring = pc[0].map(toLocal);
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of ring) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
        wet.push({ ring, holes: pc.slice(1).map(r => r.map(toLocal)), x0, y0, x1, y1 });
      }
    }
    const inWater = (x, y) => wet.some(W => x >= W.x0 && x <= W.x1 && y >= W.y0 && y <= W.y1 && inPoly(x, y, W.ring) && !W.holes.some(h => inPoly(x, y, h)));
    for (const f of woods) {
      const g = f.geometry; if (!g) continue;
      const ps = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
      for (const pc of ps) {
        const rings = pc.map(r => r.map(toLocal));
        let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of rings[0]) { x0 = Math.min(x0, q[0]); y0 = Math.min(y0, q[1]); x1 = Math.max(x1, q[0]); y1 = Math.max(y1, q[1]); }
        polys.push({ park: f.properties.class === 'park', rings, x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(size, x1), y1: Math.min(size, y1) });
      }
    }
    const nearRail = (x, y) => {
      if (!RP) return false;
      const a = RP.cell.get(Math.floor(x / RP.C) + ',' + Math.floor(y / RP.C)); if (!a) return false;
      for (let i = 0; i < a.length; i += 2) if (Math.abs(a[i] - x) < 12 && Math.abs(a[i + 1] - y) < 12) return true;
      return false;
    };
    // 林地太大時平均疏化（不是種滿前面幾排就停），整張圖磚的密度一致
    let est = 0; for (const P of polys) est += Math.max(0, P.x1 - P.x0) * Math.max(0, P.y1 - P.y0) / (GRID * GRID) * (P.park ? 0.4 : 0.82);
    const keep = Math.min(1, MAXT / Math.max(1, est * 0.6 * 4)); // 每格一叢約 4 棵
    let n = 0, k = 0;
    for (const P of polys) {
      for (let wy = Math.ceil((P.y0 + gy) / GRID) * GRID; wy - gy < P.y1; wy += GRID) {
        if ((++k & 15) === 0) yield;
        for (let wx = Math.ceil((P.x0 + gx) / GRID) * GRID; wx - gx < P.x1; wx += GRID) {
          const id = (Math.round(wx / GRID) * 73856093) ^ (Math.round(wy / GRID) * 19349663), r = hash32(id);
          if (r < (P.park ? 0.6 : 0.18)) continue; // 林子裡留一點空隙；公園稀一點（多半是草地）
          if (keep < 1 && hash32(id ^ 0x51ed) > keep) continue;
          const x = wx - gx + (hash32(id ^ 0x9e37) - 0.5) * GRID * 0.8, y = wy - gy + (hash32(id ^ 0x85eb) - 0.5) * GRID * 0.8;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          if (!inPoly(x, y, P.rings[0])) continue;
          let hole = false; for (let h = 1; h < P.rings.length && !hole; h++) hole = inPoly(x, y, P.rings[h]);
          if (hole || nearRail(x, y)) continue;
          // 一叢：中間一棵大的，旁邊幾棵小一點
          const m = 3 + Math.floor(hash32(id ^ 0x1b87) * 3), leaf = LEAF[Math.floor(r * 50) % LEAF.length];
          for (let t = 0; t < m; t++) {
            const rt = hash32(id ^ (t * 0x2c1b + 7)), a = rt * 6.283, d = t ? 3 + hash32(id ^ (t * 0x3d4d + 3)) * 4 : 0;
            const tx = x + Math.cos(a) * d, ty = y + Math.sin(a) * d;
            if (tx < 0 || ty < 0 || tx >= size || ty >= size || inWater(tx, ty)) continue;
            if (c.nv > 64000) { out.push(c); c = Chunk(); }
            tree(c, tx, ty, (t ? 6 : 9) + rt * 6, (t ? 2.8 : 3.8) + hash32(id ^ 0x27d4 ^ t) * 2, leaf, rt);
            n++;
          }
          if (n >= MAXT) return c;
        }
      }
    }
    return c;
  }
  function tree(c, x, y, h, rad, base, r) {
    growV(c, 18); growI(c, 18);
    const j = (r - 0.5) * 22, col = [base[0] + j, base[1] + j, base[2] + j * 0.6, 0].map(v => Math.max(0, Math.min(255, v)));
    const dark = col.map((v, i) => i < 3 ? v * 0.72 : 0), z0 = h * 0.12, rot = r * 6.283;
    // 樹冠：六角錐，下緣一圈；每個面各自的法向量（平面著色，低多邊形的樣子）
    const ring = []; for (let i = 0; i < 6; i++) { const a = rot + i * Math.PI / 3; ring.push([x + Math.cos(a) * rad, y + Math.sin(a) * rad]); }
    for (let i = 0; i < 6; i++) {
      const p = ring[i], q = ring[(i + 1) % 6], mx = (p[0] + q[0]) / 2 - x, my = (p[1] + q[1]) / 2 - y, ml = Math.hypot(mx, my) || 1;
      const sl = rad / (h - z0), nl = Math.hypot(1, sl), nx = mx / ml / nl, ny = my / ml / nl, nz = sl / nl;
      const a = vert(c, p[0], p[1], z0, -2, 0, nx, ny, nz, dark), b = vert(c, q[0], q[1], z0, -2, 0, nx, ny, nz, dark), t = vert(c, x, y, h, -2, 0, nx, ny, nz, col);
      c.idx[c.ni++] = a; c.idx[c.ni++] = b; c.idx[c.ni++] = t;
    }
  }
  function* buildTile(T) {
    const { z, x, y } = T, n = 2 ** z;
    const mx0 = x / n, my0 = y / n, latC = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / n))) * 180 / Math.PI;
    const s = maplibregl.MercatorCoordinate.fromLngLat([0, latC]).meterInMercatorCoordinateUnits();
    T.s = s; T.size = 1 / n / s; T.m = [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, mx0, my0, 0, 1];
    // 世界座標的窗格起點：用圖磚原點的整公尺數（取 1000 的餘數），相鄰圖磚同一面牆的窗格對得齊
    const gx = (mx0 / s) % 1000, gy = (my0 / s) % 1000;
    const out = []; let c = Chunk();
    const feats = [];
    try { T.tile.querySourceFeatures(feats, { sourceLayer: 'building' }); } catch { return []; }
    yield;
    const toLocal = ([lon, lat]) => {
      const mxx = (lon + 180) / 360, sl = Math.sin(lat * Math.PI / 180), myy = 0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI);
      return [(mxx - mx0) / s, (myy - my0) / s];
    };
    // 每棟：P（圖磚內公尺座標的外框）、id、h（0 表示沒寫高度）、b0
    function* items() {
      let k = 0;
      for (const f of feats) {
        if ((++k & 63) === 0) yield null;
        const pr = f.properties || {};
        if (pr.hide_3d) continue;
        const g = f.geometry; if (!g) continue;
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
        for (const poly of polys) {
          const ring = poly[0]; if (!ring || ring.length < 4) continue;
          // 地標的位置：藏起來
          let clon = 0, clat = 0; for (let i = 0; i < ring.length - 1; i++) { clon += ring[i][0]; clat += ring[i][1]; } clon /= ring.length - 1; clat /= ring.length - 1;
          if (hidden(clon, clat)) continue;
          const P = []; for (let i = 0; i < ring.length - 1; i++) P.push(toLocal(ring[i]));
          const id = typeof f.id === 'number' ? f.id : Math.round(clon * 1e5) * 31 + Math.round(clat * 1e5);
          const h = +pr.render_height || 5, b0 = +pr.render_min_height || 0;
          yield { P, id, h: h === 5 && b0 === 0 ? 0 : h, b0 };
        }
      }
      // OSM 沒畫到的房子（Overture 開放建物資料補上，見 bld/）：只取外框碰到這張圖磚的
      const X = T.extra; if (!X) return;
      // 手機：遠處（z13）圖磚不補，近處也略過很小的棚子、鐵皮屋
      if (COARSE && T.z < 14) return;
      const minA = COARSE ? 60 : 0;
      // 這張圖磚裡有地標：補充的建物也要藏
      const near = HIDE.some(([lo, la]) => { const m = maplibregl.MercatorCoordinate.fromLngLat([lo, la]); return m.x > mx0 - 0.0001 && m.x < mx0 + 1 / n + 0.0001 && m.y > my0 - 0.0001 && m.y < my0 + 1 / n + 0.0001; });
      const sh = T.z - X.z, bx0 = (x - (X.x << sh)) * X.q / 2 ** sh, by0 = (y - (X.y << sh)) * X.q / 2 ** sh, bw = X.q / 2 ** sh;
      const k2m = 1 / (2 ** X.z) / X.q / s, ox = (X.x / 2 ** X.z - mx0) / s, oy = (X.y / 2 ** X.z - my0) / s;
      for (let i = 0; i < X.list.length; i++) {
        if ((i & 255) === 255) yield null;
        const B = X.list[i], bb = B.bb;
        if (minA && (bb[2] - bb[0]) * (bb[3] - bb[1]) * k2m * k2m < minA) continue;
        if (bb[2] < bx0 || bb[0] > bx0 + bw || bb[3] < by0 || bb[1] > by0 + bw) continue;
        const c = B.c, P = [];
        for (let j = 0; j < c.length; j += 2) P.push([ox + c[j] * k2m, oy + c[j + 1] * k2m]);
        if (near) {
          const mx = mx0 + P[0][0] * s, my = my0 + P[0][1] * s;
          if (hidden(mx * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180 / Math.PI)) continue;
        }
        yield { P, id: B.id, h: B.h, b0: 0 };
      }
    }
    const RP = railPts(T, mx0, my0, s, n); T.rp = RP; yield;
    const HB = []; // 每棟的外框範圍與高度（給跟車鏡頭判斷有沒有被擋）
    for (const it of items()) {
      if (!it) { yield; continue; }
      const { P, id, b0 } = it; let h = it.h;
      {
        let area = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; area += a[0] * b[1] - b[0] * a[1]; } area = Math.abs(area) / 2;
        if (area < 4) continue;
        // 軌道穿過的建物（車站本身、蓋在軌道上的樓）不畫：車站用自己的月台與雨棚表示，軌道不會被包在樓裡
        if (RP && onRail(P, RP)) continue;
        const r = hash32(id | 0), r2 = hash32((id | 0) ^ 0x5bd1e995);
        if (!h) h = guessHeight(area, r);
        if (h - b0 < 0.5) continue;
        { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of P) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; } HB.push(x0, y0, x1, y1, h); }
        const tall = h >= 45, pal = tall ? TALL_RGB : WALL_RGB;
        const base = pal[Math.floor(r2 * pal.length) % pal.length];
        const j = (r - 0.5) * 18, col = [Math.max(0, Math.min(255, base[0] + j)), Math.max(0, Math.min(255, base[1] + j)), Math.max(0, Math.min(255, base[2] + j * 0.8)), Math.floor(r * 255)];
        const nP = P.length, nvNeed = nP * 4 + nP;
        if (c.nv + nvNeed > 65000) { out.push(c); c = Chunk(); }
        growV(c, nvNeed); growI(c, nP * 6 + nP * 3);
        // 外框方向：逆時針（墨卡托 y 往下，所以面積的正負與一般相反）
        const sgn = (() => { let a = 0; for (let i = 0; i < nP; i++) { const p = P[i], q2 = P[(i + 1) % nP]; a += p[0] * q2[1] - q2[0] * p[1]; } return a > 0 ? 1 : -1; })();
        for (let i = 0; i < nP; i++) {
          const a = P[i], b = P[(i + 1) % nP], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
          if (L < 0.2) continue;
          const ex = dx / L, ey = dy / L, nx = ey * sgn, ny = -ex * sgn;
          // 沿牆座標：牆線在世界座標上的位置，取 1000 公尺的餘數（窗格寬剛好整除）
          let u0 = ((a[0] + gx) * ex + (a[1] + gy) * ey) % 1000; if (u0 < 0) u0 += 1000;
          const i0 = vert(c, a[0], a[1], b0, u0, h, nx, ny, 0, col), i1 = vert(c, b[0], b[1], b0, u0 + L, h, nx, ny, 0, col);
          const i2 = vert(c, b[0], b[1], h, u0 + L, h, nx, ny, 0, col), i3 = vert(c, a[0], a[1], h, u0, h, nx, ny, 0, col);
          c.idx.set([i0, i1, i2, i0, i2, i3], c.ni); c.ni += 6;
        }
        const tri = triangulate(P), first = c.nv;
        for (const p of P) vert(c, p[0], p[1], h, -1, h, 0, 0, 1, col);
        for (let t = 0; t < tri.length; t++) c.idx[c.ni++] = first + tri[t];
      }
    }
    // 高架道路：OSM 標成橋的快速道路、主要道路，畫成架在橋墩上的橋面與兩側護欄
    if (T.z >= 14) {
      const roads = [];
      try { T.tile.querySourceFeatures(roads, { sourceLayer: 'transportation', filter: ['all', ['==', ['get', 'brunnel'], 'bridge'], ['in', ['get', 'class'], ['literal', Object.keys(DECK_W)]]] }); } catch {}
      yield;
      const seenR = new Set();
      for (const f of roads) {
        const g = f.geometry; if (!g) continue;
        const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        const cls = f.properties.class, w = DECK_W[cls], lay = Math.max(1, Math.min(4, +f.properties.layer || 1));
        for (const line of lines) {
          if (line.length < 2) continue;
          const key = line.length + ':' + line[0][0].toFixed(6) + line[0][1].toFixed(6); if (seenR.has(key)) continue; seenR.add(key);
          const P = line.map(toLocal);
          c = viaduct(P, w, lay, T.size, c, out);
        }
      }
    }
    // 平面的高速公路、快速道路（OSM 的 motorway，或標了 expressway 的 trunk）：兩側護欄、中央分隔與路燈
    if (T.z >= 14) {
      const fw = [];
      try { T.tile.querySourceFeatures(fw, { sourceLayer: 'transportation', filter: ['all', ['!', ['in', ['get', 'brunnel'], ['literal', ['bridge', 'tunnel']]]],
        ['any', ['==', ['get', 'class'], 'motorway'], ['all', ['==', ['get', 'class'], 'trunk'], ['==', ['get', 'expressway'], 1]]]] }); } catch {}
      yield;
      const seenF = new Set();
      for (const f of fw) {
        const g = f.geometry; if (!g) continue;
        const lines = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
        const pr = f.properties, oneway = pr.oneway === 1 || pr.oneway === -1 || pr.ramp === 1;
        const w = pr.ramp === 1 ? 7 : (pr.class === 'motorway' ? 12 : 10) * (oneway ? 1 : 2);
        for (const line of lines) {
          if (line.length < 2) continue;
          const key = line.length + ':' + line[0][0].toFixed(6) + line[0][1].toFixed(6); if (seenF.has(key)) continue; seenF.add(key);
          c = freeway(line.map(toLocal), w, oneway, T.size, c, out);
        }
      }
    }
    // 森林：林地範圍裡一叢一叢的樹（世界格線對齊，相鄰圖磚不會重複或錯開）
    if (T.z >= 14 && !OFF_TREES) {
      const woods = [];
      try { T.tile.querySourceFeatures(woods, { sourceLayer: 'landcover', filter: ['in', ['get', 'class'], ['literal', ['wood', 'forest']]] }); } catch {}
      // 公園只取一般公園（國家公園、保護區範圍很大，會把城鎮、水面都種滿樹）
      try { T.tile.querySourceFeatures(woods, { sourceLayer: 'park', filter: ['==', ['get', 'class'], 'park'] }); } catch {}
      const water = [];
      if (woods.length) try { T.tile.querySourceFeatures(water, { sourceLayer: 'water' }); } catch {}
      yield;
      if (woods.length) c = yield* forest(woods, water, toLocal, T, gx, gy, RP, c, out);
    }
    if (c.ni) out.push(c);
    T.hb = hbIndex(HB, T.size);
    return out;
  }

  /* ---------- 軌道經過的地方 ----------
     列車路線一段一段（站到站）先記下大概範圍（z12 圖磚），建某張圖磚時再沿著路線每 5 公尺取點，
     點落在建物外框裡（或離外框不到 4 公尺）就表示軌道穿過那棟。 */
  let SEG = null;
  function segIndex() {
    if (SEG && SEG.n === TRIPS.length) return SEG.m;
    const m = new Map(), seen = new Set(), Z = 12, N = 2 ** Z;
    for (const t of TRIPS) for (let i = 0; i < t.nodes.length - 1; i++) {
      const a = t.nodes[i], b = t.nodes[i + 1], key = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
      if (seen.has(key)) continue; seen.add(key);
      const k0 = t.cum[i], k1 = t.cum[i + 1];
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let j = 0; j <= 10; j++) {
        const p = rawCenter(t, k0 + (k1 - k0) * j / 10), ll = unproj(p.x, p.y), mc = maplibregl.MercatorCoordinate.fromLngLat(ll);
        x0 = Math.min(x0, mc.x); x1 = Math.max(x1, mc.x); y0 = Math.min(y0, mc.y); y1 = Math.max(y1, mc.y);
      }
      const pad = 0.3 / 40075; // 約 300 公尺
      for (let tx = Math.floor((x0 - pad) * N); tx <= Math.floor((x1 + pad) * N); tx++) for (let ty = Math.floor((y0 - pad) * N); ty <= Math.floor((y1 + pad) * N); ty++) {
        const k = tx + ',' + ty; let L = m.get(k); if (!L) m.set(k, L = []); L.push([t, k0, k1]);
      }
    }
    SEG = { n: TRIPS.length, m };
    return m;
  }
  function railPts(T, mx0, my0, s, n) {
    if (typeof TRIPS === 'undefined' || !TRIPS.length || typeof rawCenter !== 'function') return null;
    const sh = T.z - 12, L = segIndex().get((T.x >> sh) + ',' + (T.y >> sh)); if (!L) return null;
    const size = 1 / n / s, pts = [], cell = new Map(), C = 50;
    for (const [t, k0, k1] of L) {
      const steps = Math.ceil((k1 - k0) / 0.005);
      for (let j = 0; j <= steps; j++) {
        const p = rawCenter(t, k0 + (k1 - k0) * j / steps), ll = unproj(p.x, p.y);
        const mxx = (ll[0] + 180) / 360, sl = Math.sin(ll[1] * Math.PI / 180), myy = 0.5 - Math.log((1 + sl) / (1 - sl)) / (4 * Math.PI);
        const x = (mxx - mx0) / s, y = (myy - my0) / s;
        if (x < -20 || y < -20 || x > size + 20 || y > size + 20) continue;
        const k = Math.floor(x / C) + ',' + Math.floor(y / C); let a = cell.get(k); if (!a) cell.set(k, a = []);
        a.push(x, y);
      }
    }
    return cell.size ? { cell, C } : null;
  }
  function onRail(P, R) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const q of P) { if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1]; }
    const B = 4, C = R.C;
    for (let cx = Math.floor((x0 - B) / C); cx <= Math.floor((x1 + B) / C); cx++) for (let cy = Math.floor((y0 - B) / C); cy <= Math.floor((y1 + B) / C); cy++) {
      const a = R.cell.get(cx + ',' + cy); if (!a) continue;
      for (let i = 0; i < a.length; i += 2) {
        const x = a[i], y = a[i + 1];
        if (x < x0 - B || x > x1 + B || y < y0 - B || y > y1 + B) continue;
        if (inPoly(x, y, P) || edgeDist(x, y, P) < B) return true;
      }
    }
    return false;
  }
  function inPoly(x, y, P) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; }
    return c;
  }
  function edgeDist(x, y, P) {
    let d = 1e9;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
      const a = P[j], b = P[i], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L));
      d = Math.min(d, Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y));
    }
    return d;
  }

  // 給立面建築（app.js 的 Facade）用：經緯度外框是不是被軌道穿過
  function onRailRing(ring) {
    const m0 = maplibregl.MercatorCoordinate.fromLngLat(ring[0]);
    for (const T of tiles.values()) {
      if (!T.rp || !T.m) continue;
      const x = (m0.x - T.m[12]) / T.s, y = (m0.y - T.m[13]) / T.s;
      if (x < 0 || y < 0 || x >= T.size || y >= T.size) continue;
      const P = [];
      for (let i = 0; i < ring.length - 1; i++) { const m = maplibregl.MercatorCoordinate.fromLngLat(ring[i]); P.push([(m.x - T.m[12]) / T.s, (m.y - T.m[13]) / T.s]); }
      return onRail(P, T.rp);
    }
    return false;
  }
  /* ---------- 建物高度查詢（跟車鏡頭判斷有沒有被擋） ---------- */
  function hbIndex(HB, size) {
    const G = 32, cs = size / G, grid = new Array(G * G);
    for (let i = 0; i < HB.length; i += 5) {
      const ax = Math.max(0, Math.floor(HB[i] / cs)), bx = Math.min(G - 1, Math.floor(HB[i + 2] / cs));
      const ay = Math.max(0, Math.floor(HB[i + 1] / cs)), by = Math.min(G - 1, Math.floor(HB[i + 3] / cs));
      for (let x = ax; x <= bx; x++) for (let y = ay; y <= by; y++) (grid[y * G + x] || (grid[y * G + x] = [])).push(i);
    }
    return { HB: new Float32Array(HB), grid, G, cs };
  }
  // 某個經緯度上最高的建物（公尺）；沒有載入的地方回傳 0
  function heightAt(lon, lat) {
    const mc = maplibregl.MercatorCoordinate.fromLngLat([lon, lat]);
    let best = null;
    for (const T of tiles.values()) {
      if (!T.hb || !T.m) continue;
      const x = (mc.x - T.m[12]) / T.s, y = (mc.y - T.m[13]) / T.s;
      if (x < 0 || y < 0 || x >= T.size || y >= T.size) continue;
      if (!best || T.z > best.T.z) best = { T, x, y };
    }
    if (!best) return 0;
    const { T, x, y } = best, H = T.hb, a = H.grid[Math.floor(y / H.cs) * H.G + Math.floor(x / H.cs)];
    let h = 0;
    if (a) for (const i of a) if (x >= H.HB[i] && x <= H.HB[i + 2] && y >= H.HB[i + 1] && y <= H.HB[i + 3] && H.HB[i + 4] > h) h = H.HB[i + 4];
    return h;
  }
  function upload(chunks) {
    return chunks.map(c => {
      const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(c.buf, 0, c.nv * STRIDE), gl.STATIC_DRAW);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, c.idx.subarray(0, c.ni), gl.STATIC_DRAW);
      return { vb, ib, n: c.ni };
    });
  }
  function drop(T) { T.extra = null; if (gl && T.chunks) for (const c of T.chunks) { gl.deleteBuffer(c.vb); gl.deleteBuffer(c.ib); } tiles.delete(T.key); }

  // 背景工作：一次做幾毫秒，把等待中的圖磚網格建好
  let job = null;
  function work() {
    timer = 0;
    // 平常每次只做幾毫秒；巡航換景（畫面全黑）時可以多做一點，淡入時建築才已經長好
    const t0 = performance.now(), budget = City.rush ? 60 : COARSE ? 5 : 8;
    let waits = 0;
    while (performance.now() - t0 < budget) {
      if (!job) {
        const T = queue.shift(); if (!T) return;
        if (!tiles.has(T.key) || T.chunks) continue;
        const X = exFor(T);
        // 補充建物還在下載：先排到後面；整個佇列都在等就晚點再來
        if (X === 'wait' && performance.now() - T.t0 < 8000) { queue.push(T); if (++waits >= queue.length) break; continue; }
        T.extra = X === 'wait' ? null : X;
        job = { T, it: buildTile(T), t: 0 };
      }
      const ts = performance.now(), r = job.it.next(); job.t += performance.now() - ts;
      if (r.done) { const T = job.T; T.ms = job.t; job = null; if (tiles.get(T.key) === T && gl) { T.chunks = upload(r.value || []); T.tile = null; T.extra = null; if (map) map.triggerRepaint(); } }
    }
    timer = setTimeout(work, waits ? 120 : 16);
  }
  function want(tile) {
    const { z, x, y, key } = tile.tileID.canonical;
    let T = tiles.get(key);
    if (!T) { T = { key, z, x, y, tile, chunks: null, used: frameNo, t0: performance.now() }; tiles.set(key, T); queue.push(T); if (!timer) timer = setTimeout(work, 0); }
    T.used = frameNo;
    return T;
  }
  // 圖磚太多時，把最久沒用到的刪掉（顯示卡記憶體）
  function trim() {
    if (tiles.size < (COARSE ? 40 : 90)) return;
    const list = [...tiles.values()].filter(T => T.used < frameNo - 30).sort((a, b) => a.used - b.used);
    for (const T of list.slice(0, tiles.size - (COARSE ? 30 : 70))) drop(T);
    if (EX.files.size > 16) for (const [k, F] of EX.files) if (F.state !== 'wait' && F.used < frameNo - 300) EX.files.delete(k);
  }

  /* ---------- 狀態 ---------- */
  const active = () => !off && map && S.buildings && !terrainOn && map.getZoom() >= MINZ;
  function sync() {
    if (!map || !S.mapReady) return;
    const on = active(), vis = v => v ? 'visible' : 'none';
    // 有自己的城市圖層時，原本半透明的建築與貼地輪廓線都不畫；開地形時（遠看）才退回原本的建築
    const fb = S.buildings && !Basemap.real && !on;
    try { map.setLayoutProperty('buildings', 'visibility', vis(fb)); map.setLayoutProperty('bld-edge', 'visibility', vis(fb)); } catch {}
  }
  // 夜的程度與亮燈比例：傍晚七點到十一點最多，深夜慢慢熄，清晨幾乎全暗
  function nightness() {
    const P = S.P || {}; const n = Math.max(0, Math.min(1, ((P.glow || 0) - 0.15) / 0.45));
    const h = lookHour(), hh = ((h % 24) + 24) % 24;
    const lit = hh >= 17 && hh < 23 ? 0.3 : hh >= 23 || hh < 1 ? 0.22 : hh < 4 ? 0.1 : hh < 7 ? 0.08 : 0.2;
    return { n, lit };
  }

  /* ---------- 地標模型 ---------- */
  const LM_MESH = new Map(); // id + 日夜 → 上傳好的網格
  const LM_FIXED = { frame: '#3C4650', spire: '#B9C1C8', beacon: '#FF3B30', ruyi: '#C9A14A', deck: '#8C9298', pier: '#B8BCC0', rail: '#D8DCDF', hexf: '#E9EDF0' };
  function lmColor(L, night) {
    const glassOf = { 'lm-heels': '#4E86B8', 'lm-formosa': '#6FA0B8', 'lm-npmsb': '#5E7487', 'lm-kec': '#5E7F96', 'lm-nmmba': '#6F8DA0', 'lm-tnam2': '#6E8FA6', 'lm-tcnew': '#6F8DA0', 'lm-cityhall': '#5E7F96', 'lm-ntmofa': '#6E8FA6', 'lm-lihpao': '#6F8DA0', 'lm-101': '#5D8A8C', 'lm-85': '#5B6F86', 'lm-kpmc': '#7FA2B8', 'lm-shinkong': '#7A6448', 'lm-arena': '#3D4B58', 'lm-weiwuying': '#34424F', 'lm-opera': '#262C33', 'lm-nanshan': '#7E95A6', 'lm-klgport': '#6E8FA6', 'lm-tcg': '#5E7487', 'lm-hln': '#6F8DA0', 'lm-agora': '#5C7A86', 'lm-dome': '#3E4C58', 'lm-tpac': '#4A5560', 'lm-miramar': '#4E6478', 'lm-banqiao': '#5E7C94' }[L.id] || '#6F8599';
    const tileOf = { 'lm-changchun': '#4F7D48', 'lm-browntree': '#4E7A3A', 'lm-juguang': '#C8642E', 'lm-eternal': '#5F8A55', 'lm-fgs': '#7A5A34', 'lm-nmmba': '#2E6E9E', 'lm-beimen': '#3A3A3C', 'lm-pier2': '#6A6E72', 'lm-hayashi': '#3A3A3C', 'lm-luce': '#C9A44A', 'lm-buddha': '#45413D', 'lm-lukang': '#B8562E', 'lm-beigang': '#B8562E', 'lm-cien': '#C08A35', 'lm-shengxing': '#3A3A3C', 'lm-jiji': '#33363A', 'lm-grand': '#D9A33A', 'lm-cks': '#2F5DA8', 'lm-sys': '#D8A132', 'lm-pres': '#5E8A86', 'lm-tcold': '#3C4650', 'lm-roundhouse': '#5A5E63', 'lm-chihkan': '#5A524B', 'lm-chimei': '#6E9C8C', 'lm-lianchi': '#B8432E', 'lm-tpe': '#7A5A3E', 'lm-ttt': '#4A4F55', 'lm-khh': '#5F9157', 'lm-agora': '#4F7D48', 'lm-npm': '#3F6B57', 'lm-hsinchu': '#4F6A6A', 'lm-eastgate': '#5A524B', 'lm-guishan': '#4C6E44', 'lm-jiufen': '#4A4440', 'lm-yilan': '#6A6E72' }[L.id] || '#6B6B6B';
    // 古蹟、紀念建築晚上打投射燈：牆面亮一點
    const flood = (hex, k) => night ? mcol(mixHex(hex, '#1A1E24', 0.45), k) : mcol(hex);
    return role => {
      switch (role) {
        case 'glass': return night ? mcol(mixHex(glassOf, '#0B141C', 0.65)) : mcol(glassOf);
        case 'slab': return night ? mcol(L.id === 'lm-101' ? '#EAF4F2' : '#FFE2B0', 1) : mcol(mixHex(glassOf, '#E8ECEE', 0.6));
        case 'pane': return night ? mcol('#FFD089', 0.9) : mcol(mixHex(glassOf, '#2A3A48', 0.4));
        case 'pylon': case 'shell': return night ? mcol('#C8D2DC', 0.45) : mcol('#EEF1F2');
        case 'cable': return night ? mcol('#DDE6EE', 0.75) : mcol('#E4E8EB');
        case 'lamp': return night ? mcol('#FFE6B0', 1) : mcol('#9AA1A8');
        case 'beacon': return mcol('#FF3B30', night ? 1 : 0.4);
        case 'ruyi': return night ? mcol('#E6C36A', 0.7) : mcol(LM_FIXED.ruyi);
        case 'tile': return flood(tileOf, 0.1);
        case 'red': return flood('#A8322A', 0.15);
        case 'white': return flood('#ECE9E2', 0.3);
        case 'brick': return flood('#9A4A36', 0.15);
        case 'gold': return flood('#E2B54A', 0.35);
        case 'stone': return flood('#8E8C86', 0.1);
      }
      return mcol(LM_FIXED[role] || '#9AA0A6');
    };
  }
  function lmMesh(L, night) {
    const key = L.id + (night ? 'n' : 'd');
    let m = LM_MESH.get(key); if (m) return m;
    const M = Blend.get(L.g || 'landmarks', L.id); if (!M) return null;
    m = GL3D.upload(gl, Blend.paint(M, lmColor(L, night)));
    LM_MESH.set(key, m);
    return m;
  }
  Blend.onload(name => { if ((name === 'landmarks' || name.startsWith('lm-')) && map) map.triggerRepaint(); });

  /* ---------- 繪製 ---------- */
  const layer = {
    id: 'city-bld', type: 'custom', renderingMode: '3d',
    onAdd(m, g) { gl = g; prog = compile(g); },
    onRemove() { for (const T of [...tiles.values()]) drop(T); queue.length = 0; job = null; LM_MESH.clear(); gl = null; },
    render(g, matrix) {
      frameNo++;
      const z = map.getZoom();
      const L = GL3D.light(), { n: night, lit } = nightness();
      const P = S.P || {};
      // 地標：遠一點也畫（101 有 500 公尺高）
      drawLandmarks(g, matrix, z, night > 0.45);
      syncPoi(matrix);
      if (!prog || !active()) return;
      const sc = map.style && map.style.sourceCaches && map.style.sourceCaches.omt;
      if (!sc || !sc.getRenderableIds) return;
      const list = [], seen = new Set();
      // 離鏡頭太遠的圖磚不建也不畫（斜看時遠處一大片低縮放圖磚最耗；反正有霧）
      let cam = null;
      try { cam = maplibregl.MercatorCoordinate.fromLngLat(map.transform.getCameraPosition().lngLat); } catch {}
      if (!cam || !isFinite(cam.x)) cam = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
      const far = (COARSE ? 2600 : 6000) * cam.meterInMercatorCoordinateUnits();
      for (const id of sc.getRenderableIds()) {
        const tile = sc.getTileByID(id); if (!tile || !tile.querySourceFeatures || tile.state !== 'loaded' && tile.state !== 'reloading') continue;
        const key = tile.tileID.canonical.key; if (seen.has(key)) continue; seen.add(key);
        if (tile.tileID.canonical.z < MINZ) continue;
        if (cam) {
          const c = tile.tileID.canonical, n = 2 ** c.z, x0 = c.x / n, y0 = c.y / n;
          const dx = Math.max(x0 - cam.x, 0, cam.x - x0 - 1 / n), dy = Math.max(y0 - cam.y, 0, cam.y - y0 - 1 / n);
          if (Math.hypot(dx, dy) > far) continue;
        }
        const T = want(tile); if (!T.tile) T.tile = tile;
        if (T.chunks) list.push(T);
      }
      trim();
      if (!list.length) return;
      g.useProgram(prog.p);
      const U = prog.u;
      g.uniform3fv(U.light, L.dir); g.uniform3fv(U.lc, L.lc); g.uniform1f(U.li, L.li);
      g.uniform1f(U.night, night); g.uniform1f(U.lit, lit); g.uniform1f(U.t, (S.simMs || Date.now()) / 60000 / 6);
      const ccd = map.transform.cameraToCenterDistance || 800;
      g.uniform2f(U.fog, ccd * 2.4, ccd * 9);
      const fc = mcol(P.fog || '#0B1320'); g.uniform3f(U.fogc, fc[0], fc[1], fc[2]);
      // 外牆顏色依光線變色：夜裡整體壓暗偏藍，黃昏偏暖
      const tint = night > 0 ? [1 - night * 0.72, 1 - night * 0.68, 1 - night * 0.58] : [1, 1, 1];
      g.uniform3f(U.tint, tint[0], tint[1], tint[2]);
      g.uniform1f(U.alpha, 1);
      const xr = GL3D.focusClip(matrix);
      if (xr) { g.uniform4f(U.tc, xr.tc[0], xr.tc[1], xr.tc[2], xr.tc[3]); g.uniform1f(U.xr, xr.r); g.uniform1f(U.asp, xr.asp); } else g.uniform1f(U.xr, 0);
      g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(true); g.disable(g.CULL_FACE);
      g.disable(g.BLEND); // 建築都是實心的，不必混色（手機上很耗）
      const [aP, aU, aN, aC] = prog.a;
      for (const a of prog.a) if (a >= 0) g.enableVertexAttribArray(a);
      for (const T of list) {
        g.uniformMatrix4fv(U.pm, false, new Float32Array(PlaneGLmul(matrix, T.m)));
        g.uniform1f(U.size, T.size);
        for (const c of T.chunks) {
          g.bindBuffer(g.ARRAY_BUFFER, c.vb);
          g.vertexAttribPointer(aP, 3, g.FLOAT, false, STRIDE, 0);
          if (aU >= 0) g.vertexAttribPointer(aU, 2, g.FLOAT, false, STRIDE, 12);
          if (aN >= 0) g.vertexAttribPointer(aN, 4, g.BYTE, true, STRIDE, 20);
          if (aC >= 0) g.vertexAttribPointer(aC, 4, g.UNSIGNED_BYTE, true, STRIDE, 24);
          g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, c.ib);
          g.drawElements(g.TRIANGLES, c.n, g.UNSIGNED_SHORT, 0);
        }
      }
      // 用完把頂點屬性關掉：其他 3D 圖層的程式屬性比較少，留著會指到這裡的緩衝而出錯
      for (const a of prog.a) if (a >= 0) g.disableVertexAttribArray(a);
      g.disable(g.BLEND);
    },
  };
  // 店家、地點標籤：隱藏介面（clean）或跟拍近看（建築會被挖洞，標籤浮在上面很亂）時收起來，其他時候顯示。
  // 每一格依狀態推出該有的樣子，跟 toggleClean 寫的不一致就改回來
  function syncPoi(matrix) {
    const want = document.body.classList.contains('clean') || GL3D.focusClip(matrix) ? 'none' : 'visible';
    try { if ((map.getLayoutProperty('poi', 'visibility') || 'visible') !== want) map.setLayoutProperty('poi', 'visibility', want); } catch {}
  }
  function drawLandmarks(g, matrix, z, night) {
    if (off || !S.buildings || z < 10.5) return;
    const c = map.getCenter(), far = 2 ** (16 - z) * 2.2; // 公里：畫面中心附近才畫
    let p = null;
    for (const L of LANDMARKS) {
      const dkm = Math.hypot((L.ll[0] - c.lng) * 102, (L.ll[1] - c.lat) * 110.6);
      if (dkm > Math.max(L.far || 4, far)) continue;
      if (L.noTerrain && terrainOn) continue; // 開地形時高程資料本身就有（龜山島）
      const mesh = lmMesh(L, night); if (!mesh) continue;
      if (!p) { p = GL3D.begin(g); GL3D.xray(g, p, GL3D.focusClip(matrix)); }
      let alt = 0;
      if (terrainOn) try { alt = map.queryTerrainElevation(L.ll) || 0; } catch {}
      GL3D.draw(g, p, mesh, matrix, GL3D.model(L.ll, alt, Math.PI / 2));
    }
  }

  function init() {
    if (!map || off) return;
    exIndex();
    const add = () => {
      if (map.getLayer('city-bld')) return;
      try { map.addLayer(layer, map.getLayer('city3d') ? 'city3d' : undefined); } catch (e) { console.warn('城市圖層加入失敗', e); return; }
      Blend.group('landmarks');
      // 站名、地名要蓋在不透明的建築上面
      for (const l of ['street-names', 'poi', 'places', 'st-label']) try { if (map.getLayer(l)) map.moveLayer(l); } catch {}
      sync();
      map.on('zoomend', sync);
    };
    if (S.mapReady) add(); else map.once('idle', add);
  }
  return { init, sync, hidden, heightAt, onRailRing, LANDMARKS, tiles, active, rush: false,
    // 還有圖磚的建築在排隊
    get busy() { return !!job || queue.some(T => tiles.get(T.key) === T && !T.chunks); } };
})();
