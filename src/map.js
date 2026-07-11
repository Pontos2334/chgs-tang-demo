import L from 'leaflet';
import 'leaflet-side-by-side';
import tangData from './data/tang.geojson';
import { setStatus, toast } from './status.js';
import { customPoints } from './api.js';
import { fingerprintOf } from './fingerprint.js';
// 运行期才调用 setYear（用户点 popup 里的「跳转到存在时间」按钮时），
// 故与 timeline.js 的循环 import 在求值期无副作用，安全。
import { setYear as jumpToYear, getCurrentYear } from './timeline.js';

// 高德公开栅格瓦片（无需 key）。矢量(街道)/影像 用于今底图。
const GAODE_VEC = 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
const GAODE_IMG = 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}';
const GAODE_OPT = { subdomains: '1234', maxZoom: 18, attribution: '© 高德地图' };

// Esri World Hillshade：纯山体阴影晕渲，地势起伏最直观，无地名干扰（衬托历史地名标注）。
// 注意路径含 Elevation/ 父目录（漏掉会 404）；tile 坐标顺序 {z}/{y}/{x}（Esri REST 行/列）。
const ESRI_HILLSHADE = 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}';
const ESRI_OPT = { maxZoom: 16, maxNativeZoom: 13, attribution: '© Esri, Earthstar Geographics' };

// 左右半屏各自独立选底图风格（街道/卫星/地势）做对比。默认「街道｜卫星」= 经典古今对照。
const BASEMAP_STYLES = {
  streets:   { url: GAODE_VEC,       opt: GAODE_OPT },
  satellite: { url: GAODE_IMG,       opt: GAODE_OPT },
  terrain:   { url: ESRI_HILLSHADE,  opt: ESRI_OPT },
};
let leftStyle = 'streets';     // 左半屏所选底图
let rightStyle = 'satellite';  // 右半屏所选底图
let leftLayer, rightLayer, sideBySideCtrl;

// 矢量政区面运行时加载目录（public/regions，不打包），按朝代分文件。
// 命名须与 timeline.js 的 eraFor 返回值、polygon 脚本的 dynasty 分组一致。
const REGIONS_DIR = '/regions';

let map;
let pointLayer;     // 历史政区点（静态 import，参与时间过滤）
let regionLayer;    // 历史疆域/政区面（按朝代 fetch，参与时间过滤）
let editLayer;      // 用户用编辑器新建的图层
let pointLayers = [];   // pointLayer 内子 layer 引用，便于过滤
let regionLayers = [];  // regionLayer 内子 layer 引用
let loadedEras = new Set();  // 已 fetch 的朝代，防重复加载
let currentYear = 741;
// 图层可见性开关（受 sidebar checkbox 控制）。applyYear/applyRecords 增删子 layer 前都会检查，
// 避免取消勾选后拖动时间轴又把点/面加回。
let pointsVisible = true;
let regionsVisible = false;
const placeFocusListeners = new Set();

export function initMap() {
  map = L.map('map', { center: [36, 110], zoom: 4, zoomControl: true });
  // 左右半屏各自按所选风格创建底图（默认街道｜卫星）。任一侧可由 sidebar 切换器独立更换。
  leftLayer = L.tileLayer(BASEMAP_STYLES[leftStyle].url, BASEMAP_STYLES[leftStyle].opt).addTo(map);
  rightLayer = L.tileLayer(BASEMAP_STYLES[rightStyle].url, BASEMAP_STYLES[rightStyle].opt).addTo(map);

  editLayer = L.layerGroup().addTo(map);

  // 面放专用 pane，z-index 380：在历史栅格底图(histbase 350)之上、点(默认 overlayPane 400)之下，
  // 半透明面不压住点。
  map.createPane('regions');
  map.getPane('regions').style.zIndex = 380;

  regionLayer = L.layerGroup({ pane: 'regions' }).addTo(map);

  pointLayer = L.geoJSON(tangData, {
    // 只渲染点；面（如有混入）交给 regionLayer。
    filter: (f) => f.geometry && f.geometry.type === 'Point',
    pointToLayer: (f, ll) => L.circleMarker(ll, { ...styleFor(f.properties), radius: radiusFor(f.properties) }),
    onEachFeature: (f, layer) => {
      pointLayers.push(layer);
      // 历史点无 id，运行时派生属性指纹供笔记关联（不改 tang.geojson 源数据）
      layer.feature.properties._fingerprint = fingerprintOf(f);
      layer.bindPopup(popupHtml(f.properties));
      layer.on('click', () => notifyPlaceFocus(layer.feature.properties, { source: 'map' }));
    },
  }).addTo(map);

  // 分屏对比控件：左｜右各自所选底图（默认街道｜卫星）。历史地名标注全图叠加其上。
  sideBySideCtrl = L.control.sideBySide([leftLayer], [rightLayer]).addTo(map);

  // 缩放/平移停止后按视口刷新 permanent 标签（moveend 天然低频）
  map.on('zoomend moveend', refreshLabels);

  return map;
}

// type 分级（兼容中文 CHGS 值与旧英文值）：
//   州/郡(prefecture) > 县/城/羁縻县(county) ；羁縻州单独虚线；
//   赕/部/诏/国 为西南及边疆部族政区，另色区分。
// 面语义按 properties.kind 区分（避免与点的 type 混淆）：
//   territory 朝代疆域面(虚线半透明) / prefecture_polygon 政区面 / jimi 羁縻面。
function styleFor(p) {
  switch (p && p.kind) {
    case 'territory':
      return { color: '#5a0d0d', fillColor: '#c0563a', fillOpacity: 0.12, weight: 1.5, dashArray: '6 4' };
    case 'province':
      // 省级面（方镇/行省/省/布政司/京師）：范围大，极淡填充作背景，不压住府级面与点
      return { color: '#3d2b1f', fillColor: '#8a4b3a', fillOpacity: 0.08, weight: 1.2 };
    case 'prefecture_polygon':
      return { color: '#7a1f1f', fillColor: '#c0563a', fillOpacity: 0.22, weight: 1 };
    case 'regime':
      // 割据政权面：青绿系强对比 + 虚线，区别于红色系正规政区
      return { color: '#1f5a4a', fillColor: '#2a9d8f', fillOpacity: 0.28, weight: 1.3, dashArray: '5 3' };
    case 'jimi':
      return { color: '#4a3b6b', fillColor: '#7d5ba6', fillOpacity: 0.15, weight: 0.8, dashArray: '3 4' };
    default:
      break;
  }
  switch (p.type) {
    case 'capital':
      return { color: '#5a0d0d', fillColor: '#e63946', fillOpacity: 0.95, weight: 2 };
    case '州':
    case '郡':
    case 'prefecture':
      return { color: '#5a0d0d', fillColor: '#c0563a', fillOpacity: 0.9, weight: 1.5 };
    case '县':
    case '城':
    case '羁縻县':
    case 'county':
      return { color: '#9c6b4a', fillColor: '#e8a87c', fillOpacity: 0.6, weight: 1 };
    case '羁縻州':
      return { color: '#7a1f1f', fillColor: '#c0563a', fillOpacity: 0.25, weight: 1.2, dashArray: '4 3' };
    case '赕':
    case '部':
    case '诏':
    case '国':
      return { color: '#4a3b6b', fillColor: '#7d5ba6', fillOpacity: 0.75, weight: 1.2 };
    case 'region':
      return { color: '#7a1f1f', fillColor: '#c0563a', fillOpacity: 0.18, weight: 1.5, dashArray: '4 3' };
    default:
      return { color: '#7a1f1f', fillColor: '#c0563a', fillOpacity: 0.6, weight: 1.5 };
  }
}
function radiusFor(p) {
  switch (p.type) {
    case 'capital':
      return 7;
    case '州':
    case '郡':
    case 'prefecture':
      return 6;
    case '县':
    case '城':
    case '羁縻县':
    case 'county':
      return 3.5;
    case '羁縻州':
    case '赕':
    case '部':
    case '诏':
    case '国':
      return 4.5;
    default:
      return 5;
  }
}

function popupHtml(p) {
  const label = p.kind === 'territory' ? '疆域面'
    : p.kind === 'province' ? '省级面'
    : p.kind === 'prefecture_polygon' ? '府州郡面'
    : p.kind === 'regime' ? '政权面'
    : p.kind === 'jimi' ? '羁縻面'
    : (p.type === 'capital' ? '★都城' : p.type);
  return `
    <div class="popup-title">${p.name}${label && p.type ? ` · ${p.type}` : (label ? ` · ${label}` : '')}</div>
    <table class="prop-table">
      <tr><td>今地</td><td>${p.modern_name || '—'}</td></tr>
      <tr><td>起止</td><td>${p.start_year} – ${p.end_year}</td></tr>
      <tr><td>类型</td><td>${p.kind || p.type || '—'}</td></tr>
      ${p.dynasty ? `<tr><td>朝代</td><td>${p.dynasty}</td></tr>` : ''}
      ${p.note ? `<tr><td valign="top">注</td><td>${p.note}</td></tr>` : ''}
    </table>`;
}

/** 自定义点 popup：属性表 + 编辑/删除按钮。每次打开重建（bindPopup 传函数），
 *  以便事件监听绑定到最新 DOM。编辑/删除直接联动后端。 */
function buildCustomPopup(p) {
  const wrap = document.createElement('div');
  wrap.innerHTML = popupHtml(p);
  const bar = document.createElement('div');
  bar.className = 'popup-actions';

  const editBtn = document.createElement('button');
  editBtn.className = 'popup-edit-btn';
  editBtn.textContent = '编辑';
  editBtn.addEventListener('click', async () => {
    const layer = pointLayers.find((l) => l.feature?.properties?._id === p._id);
    if (!layer) return;
    const { openPointForm } = await import('./pointForm.js');
    openPointForm({
      map,
      latlng: layer.getLatLng(),
      initial: p,
      onSubmit: async (props) => {
        const feat = await customPoints.update(p._id, props);
        removeCustomPoint(p._id);
        addCustomPoint(feat);
        toast('已更新');
      },
    });
  });

  const delBtn = document.createElement('button');
  delBtn.className = 'popup-del-btn';
  delBtn.textContent = '删除';
  delBtn.addEventListener('click', async () => {
    if (!confirm(`删除「${p.name}」及其所有笔记/图片？`)) return;
    await customPoints.remove(p._id);
    removeCustomPoint(p._id);
    map.closePopup();
    toast('已删除');
  });

  bar.append(editBtn, delBtn);
  wrap.appendChild(bar);
  return wrap;
}

/** 搜索定位 popup：在属性表下追加「跳转到存在时间」按钮。
 *  搜到的地点常不在当前年份范围内（图层未渲染），按钮可把时间轴跳到该地点存在区间内。 */
function buildFocusPopup(p) {
  const wrap = document.createElement('div');
  wrap.innerHTML = popupHtml(p);
  const now = getCurrentYear();
  const inRange = p.start_year <= now && now <= p.end_year;
  const btn = document.createElement('button');
  btn.className = 'popup-jump-btn';
  // 跳到存在区间内：优先起始年（落点即设治）；setYear 内部会 clamp 到全局范围
  btn.addEventListener('click', () => jumpToYear(p.start_year));
  btn.textContent = inRange
    ? `跳转到 ${formatJumpYear(p.start_year)}（设治）`
    : `跳转到存在时间 ${formatJumpYear(p.start_year)} – ${formatJumpYear(p.end_year)}`;
  btn.addEventListener('click', () => jumpToYear(target));
  wrap.appendChild(btn);
  return wrap;
}

function formatJumpYear(y) {
  return y < 0 ? `前${-y}年` : `${y}年`;
}

// 县级地名标签出现的缩放阈值；州郡都城等高级政区按视口显示，县类放大到此级 + 视口内才显示。
const COUNTY_ZOOM = 8;
// 视口内县类点超过此数则整体不显县名（避免拥挤与按遍历顺序的南北偏向）。
const LOW_LABEL_MAX = 120;
// 县类 type（数量大，按缩放+视口控制）；其余点 type（州/郡/府/都城/羁縻州/赕/部/诏/国…）算高级。
const COUNTY_TYPES = new Set(['县', '城', '羁縻县', 'county', '侯国', '厅']);

// 朝代分界（半开 [s,e)），用于面按当前朝代过滤，避免跨朝代面叠加。
// 【跨语言契约】与 timeline.js DYNASTIES、Python 脚本 DYNASTY_BANDS 逐段一致。
const DYNASTY_BANDS = [
  [-763, -221, '先秦'], [-221, -206, '秦'], [-206, 220, '汉'], [220, 280, '三国'],
  [280, 420, '晋'], [420, 589, '南北朝'], [589, 618, '隋'], [618, 907, '唐'],
  [907, 960, '五代'], [960, 1127, '北宋'], [1127, 1271, '南宋'], [1271, 1368, '元'],
  [1368, 1644, '明'], [1644, 1912, '清'],
];
function eraFor(year) {
  for (const [s, e, n] of DYNASTY_BANDS) if (s <= year && year < e) return n;
  return year < DYNASTY_BANDS[0][0] ? DYNASTY_BANDS[0][2] : DYNASTY_BANDS[DYNASTY_BANDS.length - 1][2];
}

// permanent 标签只给「点」用；面用 hover tooltip（onEachFeature 绑），避免点面同名双标签。
function labelLevelOf(layer) {
  const p = layer.feature.properties;
  if (p.kind) return null;            // 面：不 permanent
  return COUNTY_TYPES.has(p.type) ? 'low' : 'high';
}
function bindLabel(layer) {
  if (layer.getTooltip()) return;
  layer.bindTooltip(String(layer.feature.properties.name), {
    permanent: true, direction: 'top',
    className: `map-label map-label-${labelLevelOf(layer)}`, opacity: 1,
  });
}
function inViewport(layer) {
  const ll = layer.getLatLng ? layer.getLatLng() : layer.getBounds().getCenter();
  return map.getBounds().pad(0.1).contains(ll);
}
/** 仅对当前可见 + 视口内 + 级别达标的「点」维护 permanent 标签。
 *  不再用全局计数顺序截断（会按 pointLayers 数据顺序偏袒北方点）；改为：
 *  high（州郡都城等，数量少）全部显示；low（县类）仅当视口内县点数 ≤ LOW_LABEL_MAX 时全部显示，
 *  否则整体隐藏——南北点同等对待。 */
function refreshLabels() {
  const z = map.getZoom();
  const inViewHigh = [];
  const inViewLow = [];
  for (const layer of pointLayers) {
    if (labelLevelOf(layer) === null) continue;            // 面跳过（hover tooltip 另管）
    const has = !!layer.getTooltip();
    // 不可见或不在视口内：清掉残留 permanent 标签
    if (!map.hasLayer(layer) || !inViewport(layer)) {
      if (has) layer.unbindTooltip();
      continue;
    }
    const level = labelLevelOf(layer);
    if (level === 'high') inViewHigh.push(layer);
    else if (z >= COUNTY_ZOOM) inViewLow.push(layer);
    else if (has) layer.unbindTooltip();                  // 缩放不够：县类不显
  }
  inViewHigh.forEach(bindLabel);
  const showLow = inViewLow.length <= LOW_LABEL_MAX;
  inViewLow.forEach((layer) => {
    if (showLow) bindLabel(layer);
    else if (layer.getTooltip()) layer.unbindTooltip();
  });
}
let _labelTimer = null;
function scheduleLabelRefresh() {
  clearTimeout(_labelTimer);
  _labelTimer = setTimeout(refreshLabels, 150);
}

/** 按年份过滤「点」（每帧实时，拖动时间轴时调用）：start_year ≤ year ≤ end_year 且 pointsVisible。
 *  只管 layer 增删，标签由 refreshLabels 独立维护（解耦性能）。
 *  面不在此时过滤（成本高），改由 scheduleRegionsUpdate 停留 1 秒后再过滤。 */
export function applyYear(year) {
  currentYear = year;
  for (const layer of pointLayers) {
    const p = layer.feature.properties;
    const show = pointsVisible && p.start_year <= year && year <= p.end_year;
    if (show && !map.hasLayer(layer)) layer.addTo(map);
    else if (!show && map.hasLayer(layer)) map.removeLayer(layer);
  }
  scheduleLabelRefresh(); // 拖动停止后补/清标签
}

/** 按年份过滤「面」（成本高，仅在时间停留后调用）：start/end_year + dynasty==当前朝代 + regionsVisible。
 *  跨朝代面只在起始朝代显示，避免跨时代叠加。 */
function applyRegions(year) {
  const era = eraFor(year);
  for (const layer of regionLayers) {
    const p = layer.feature.properties;
    let show = regionsVisible && p.start_year <= year && year <= p.end_year;
    if (show && p.dynasty && p.dynasty !== era) show = false;
    if (show && !map.hasLayer(layer)) layer.addTo(map);
    else if (!show && map.hasLayer(layer)) map.removeLayer(layer);
  }
}

let _regionTimer = null;
/** 面过滤的 debounce 入口：拖动时间轴时连续调用只会在停止移动满 1 秒后真正过滤面并懒加载新朝代面。
 *  拖动期间完全不碰面（addLayer/removeLayer 面 SVG 成本高，是卡顿主因）。 */
export function scheduleRegionsUpdate(year) {
  currentYear = year;
  clearTimeout(_regionTimer);
  _regionTimer = setTimeout(() => {
    applyRegions(year);
    ensureRegionsForEra(eraFor(year));
  }, 1000);
}

/** 立即刷新面（绕过 debounce）：供时间轴「播放」调用——持续播放时 scheduleRegionsUpdate 的
 *  1 秒 debounce 永远不会触发，故播放循环每步直接调用本函数让面跟上。 */
export function flushRegions() {
  clearTimeout(_regionTimer);
  applyRegions(currentYear);
  ensureRegionsForEra(eraFor(currentYear));
}

/** 按朝代懒加载矢量政区面。无数据(唐及以前常见)时静默降级，不报错。 */
export async function ensureRegionsForEra(era) {
  if (!era || loadedEras.has(era)) return;
  loadedEras.add(era);
  setStatus(`加载「${era}」政区面…`);
  try {
    const res = await fetch(`${REGIONS_DIR}/${era}.geojson`);
    if (!res.ok) {
      // 404 等：该朝代无面数据，属正常（早期朝代 polygon 稀疏）。
      loadedEras.delete(era);
      setStatus(null);
      return;
    }
    const data = await res.json();
    L.geoJSON(data, {
      pane: 'regions',
      style: (f) => styleFor(f.properties),
      onEachFeature: (f, layer) => {
        regionLayers.push(layer);
        layer.bindPopup(popupHtml(f.properties));
        layer.on('click', () => notifyPlaceFocus(layer.feature.properties, { source: 'map' }));
        // 面名 hover 显示（非 permanent），避免与点治所常驻名重叠
        layer.bindTooltip(String(f.properties.name), { direction: 'center', className: 'map-label' });
      },
    }).addTo(regionLayer);
    applyRegions(currentYear); // 用当前年份重新过滤面，让新加载的面也按时间显示/隐藏
    setStatus(null);
  } catch (e) {
    loadedEras.delete(era);
    setStatus(null);
    toast('政区面加载失败，请稍后重试');
    console.warn(`[regions] 加载 ${era} 面数据失败:`, e);
  }
}

/** 模糊搜索：返回命中（古地名/今名），含点与面。 */
export function searchPlaces(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return [...pointLayers, ...regionLayers]
    .map((l) => l.feature.properties)
    .filter((p) =>
      String(p.name).toLowerCase().includes(q) ||
      String(p.modern_name || '').toLowerCase().includes(q)
    )
    .slice(0, 12);
}

function visibleScore(layer, exactName) {
  const p = layer.feature.properties;
  let score = 0;
  if (p.name === exactName) score += 100;
  else if (String(p.name).includes(exactName)) score += 40;
  if (p.start_year <= currentYear && currentYear <= p.end_year) score += 30;
  if (map.hasLayer(layer)) score += 20;
  if (!p.kind) score += 8;
  return score;
}

function findBestLayerByName(name) {
  const layers = [...pointLayers, ...regionLayers].filter((l) => {
    const n = String(l.feature.properties.name || '');
    return n === name || n.includes(name);
  });
  if (!layers.length) return null;
  layers.sort((a, b) => visibleScore(b, name) - visibleScore(a, name));
  return layers[0];
}

let focusMarker = null;     // 搜索定位时独立放置的醒目标记（不依赖匹配图层是否在地图上）
let focusTimer = null;

/** 定位并高亮某个地名。
 *  注意：匹配到的图层可能不在当前年份范围内（未被 addTo(map)），直接对它 setStyle/openPopup 用户看不见。
 *  因此这里独立放一个脉冲标记到目标坐标，popup 也挂在它上面，与底层图层是否渲染无关。 */
export function focusPlace(name, options = {}) {
  const layer = findBestLayerByName(name);
  if (!layer) return;
  const latlng = layer.getLatLng ? layer.getLatLng() : layer.getBounds().getCenter();
  map.flyTo(latlng, Math.max(map.getZoom(), options.zoom || 7), { duration: 0.6 });
  notifyPlaceFocus(layer.feature.properties, { source: options.source || 'focus' });

  // 清掉上一次的标记
  if (focusMarker) { map.removeLayer(focusMarker); focusMarker = null; }
  clearTimeout(focusTimer);

  // 独立醒目标记：脉冲圆环 divIcon，确保即使底层图层不在当前年份也能看见落点
  const icon = L.divIcon({
    className: 'focus-marker',
    html: '<span class="focus-marker-ring"></span><span class="focus-marker-dot"></span>',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
  focusMarker = L.marker(latlng, { icon, zIndexOffset: 1000 }).addTo(map);
  focusMarker.bindPopup(buildFocusPopup(layer.feature.properties)).openPopup();

  // 同步给底层可见图层一个短暂金边（若它恰好在地图上）
  if (map.hasLayer(layer) && layer.setStyle) {
    const orig = styleFor(layer.feature.properties);
    layer.setStyle({ color: '#ffd700', weight: 4 });
    setTimeout(() => { if (layer.setStyle) layer.setStyle(orig); }, 2200);
  }

  focusTimer = setTimeout(() => {
    if (focusMarker) { map.removeLayer(focusMarker); focusMarker = null; }
  }, 4500);
}

export function focusFirstAvailable(names, options = {}) {
  for (const name of names.filter(Boolean)) {
    const layer = findBestLayerByName(name);
    if (!layer) continue;
    focusPlace(layer.feature.properties.name, options);
    return layer.feature.properties;
  }
  return null;
}

export function onPlaceFocus(listener) {
  placeFocusListeners.add(listener);
  return () => placeFocusListeners.delete(listener);
}

function notifyPlaceFocus(properties, meta = {}) {
  for (const listener of placeFocusListeners) listener(properties, meta);
}

/** 编辑器：把用户新建的图层加入编辑层 */
export function addEditedLayer(layer) {
  editLayer.addLayer(layer);
}

/** 新增自定义点到 pointLayers（一等公民，自动参与时间过滤/搜索/渲染/标签）。
 *  feature 由后端返回（含 _id）。 */
export function addCustomPoint(feature) {
  const [lng, lat] = feature.geometry.coordinates;
  const p = feature.properties;
  const layer = L.circleMarker(L.latLng(lat, lng), { ...styleFor(p), radius: radiusFor(p) });
  layer.feature = feature;
  layer.bindPopup(() => buildCustomPopup(layer.feature.properties));
  layer.on('click', () => notifyPlaceFocus(layer.feature.properties, { source: 'map' }));
  pointLayers.push(layer);
  if (pointsVisible && p.start_year <= currentYear && currentYear <= p.end_year) layer.addTo(map);
  scheduleLabelRefresh();
  return layer;
}

/** 删除自定义点：从 pointLayers 移除并清出地图 */
export function removeCustomPoint(id) {
  const i = pointLayers.findIndex((l) => l.feature?.properties?._id === id);
  if (i < 0) return;
  const [layer] = pointLayers.splice(i, 1);
  if (map.hasLayer(layer)) map.removeLayer(layer);
  if (layer.getTooltip()) layer.unbindTooltip();
}

/** 启动时从后端加载全部自定义点（刷新不丢） */
export async function loadCustomPoints() {
  try {
    const fc = await customPoints.list();
    fc.features.forEach(addCustomPoint);
    applyYear(currentYear);
  } catch (e) {
    console.warn('[custom] 加载自定义点失败:', e);
  }
}

/** 导出当前全部数据（历史点 + 疆域面 + 用户新建）为 GeoJSON */
export function exportGeoJSON() {
  const feats = [];
  if (pointLayer) pointLayer.eachLayer((l) => feats.push(l.toGeoJSON()));
  if (regionLayer) regionLayer.eachLayer((l) => feats.push(l.toGeoJSON()));
  editLayer.eachLayer((l) => feats.push(l.toGeoJSON()));
  const fc = { type: 'FeatureCollection', features: feats };
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'my-history.geojson';
  a.click();
  URL.revokeObjectURL(a.href);
}

/** 图层开关（供 sidebar checkbox 调用）。
 *  可见性完全由 flag + 子 layer add/remove 控制；applyYear/applyRecords 都会检查 flag，
 *  这样取消勾选后拖动时间轴不会把点/面再加回。 */
export function setPointsVisible(on) { pointsVisible = on; applyYear(currentYear); }
export function setRegionsVisible(on) { regionsVisible = on; applyRegions(currentYear); }

export function getMap() { return map; }

// ============ 历史人物一生轨迹视图 ============
// 选中人物后，把其地址点按年份连成折线 + 序号 marker（出生→任职→…→终）。
// 独立于 pointLayers（不参与时间过滤/搜索），切换人物时整体清空。
let trajectoryLayer = null;

/** 清空当前轨迹（切换人物/关闭时调用）。 */
export function clearFigureTrajectory() {
  if (trajectoryLayer) { map.removeLayer(trajectoryLayer); trajectoryLayer = null; }
}

/** 绘制人物轨迹。
 *  addresses: [{ addr_name, lng, lat, addr_type, year, seq }]（后端已按 year/seq 排序）
 *  name: 人物名（用于 marker title / popup）。
 *  返回绘制的点数（0 表示无可绘坐标）。 */
export function showFigureTrajectory(addresses, name = '') {
  clearFigureTrajectory();
  const pts = (addresses || []).filter((a) => Number.isFinite(a.lng) && Number.isFinite(a.lat));
  if (!pts.length) return 0;

  trajectoryLayer = L.layerGroup().addTo(map);
  const latlngs = pts.map((a) => [a.lat, a.lng]);

  // 折线：金棕色虚线，串起一生轨迹
  L.polyline(latlngs, {
    color: '#b45309',
    weight: 2.5,
    opacity: 0.85,
    dashArray: '6 5',
  }).addTo(trajectoryLayer);

  // 序号 marker：出生=①…，含地址名/类型/年份 popup
  pts.forEach((a, i) => {
    const m = L.circleMarker([a.lat, a.lng], {
      radius: 9,
      color: '#7a1f1f',
      weight: 2,
      fillColor: i === 0 ? '#16a34a' : (i === pts.length - 1 ? '#7a1f1f' : '#f59e0b'),
      fillOpacity: 0.95,
    }).addTo(trajectoryLayer);
    const yearStr = a.year != null ? (a.year < 0 ? `前${-a.year}年` : `${a.year}年`) : '—';
    m.bindPopup(
      `<div class="traj-popup">
         <div class="traj-popup-seq">第 ${i + 1} / ${pts.length} 站</div>
         <div class="traj-popup-name">${name}</div>
         <div class="traj-popup-addr">${a.addr_name || ''}</div>
         <div class="traj-popup-meta">${a.addr_type || ''} · ${yearStr}</div>
       </div>`
    );
    m.bindTooltip(`${i + 1}. ${a.addr_name || ''}`, { direction: 'top' });
  });

  // 视野自适应到整条轨迹
  map.fitBounds(L.latLngBounds(latlngs).pad(0.2), { maxZoom: 8 });
  return pts.length;
}

/** 切换某一半屏的底图风格。side = 'left' | 'right'，style ∈ streets/satellite/terrain。
 *  左右各自独立，可任意组合对比（如「地势｜卫星」「街道｜地势」）。 */
export function setBasemapSide(side, style) {
  if (!BASEMAP_STYLES[style]) return;
  if (side === 'left') {
    if (style === leftStyle) return;
    leftStyle = style;
    map.removeLayer(leftLayer);
    const { url, opt } = BASEMAP_STYLES[style];
    leftLayer = L.tileLayer(url, opt).addTo(map);
    sideBySideCtrl.setLeftLayers([leftLayer]);
  } else {
    if (style === rightStyle) return;
    rightStyle = style;
    map.removeLayer(rightLayer);
    const { url, opt } = BASEMAP_STYLES[style];
    rightLayer = L.tileLayer(url, opt).addTo(map);
    sideBySideCtrl.setRightLayers([rightLayer]);
  }
}
