import L from 'leaflet';
import { createPointFactory } from './mapPoints.js';
import 'leaflet-side-by-side';
import { placeNotes } from './data/learning.js';
import { setStatus, toast } from './status.js';
import { customPoints } from './api.js';
import { fingerprintOf } from './fingerprint.js';
import { indexPointYears, selectMapPoints, cleanExportProperties, existsInYear, normalizeHistoricalYear, placeKey, prepareTrajectory, rankPlaceRecords } from './mapUx.js';
// 运行期才调用 setYear（用户点 popup 里的「跳转到存在时间」按钮时），
// 故与 timeline.js 的循环 import 在求值期无副作用，安全。
import { setYear as jumpToYear, getCurrentYear } from './timeline.js';

// 高德公开栅格瓦片（无需 key）。矢量(街道)/影像 用于今底图。
const GAODE_VEC = 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
const GAODE_IMG = 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}';
const GAODE_OPT = { subdomains: '1234', updateWhenZooming: false, maxZoom: 18, attribution: '© 高德地图' };

// Esri World Hillshade：纯山体阴影晕渲，地势起伏最直观，无地名干扰（衬托历史地名标注）。
// 注意路径含 Elevation/ 父目录（漏掉会 404）；tile 坐标顺序 {z}/{y}/{x}（Esri REST 行/列）。
const ESRI_HILLSHADE = 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}';
const ESRI_OPT = { maxZoom: 16, maxNativeZoom: 13, attribution: '© Esri, Earthstar Geographics' };

// 左右半屏各自独立选底图风格（街道/卫星/地势）做对比。默认「街道｜卫星」= 经典古今对照。
const BASEMAP_STYLES = {
  streets:   { url: GAODE_VEC,       opt: { ...GAODE_OPT, className: 'street-base' } },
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
let createPoint;
let zooming = false;
let editLayer;      // 用户用编辑器新建的图层
let sourceFeatures;
const historical = new Map();
const historicalRecords = [];
let centuries;
let displayed = new Set();
const customLayers = [];
let regionLayers = [];
const regionData = new Map();
const regionRequests = new Map();
const regionFailures = new Map();
const builtRegionEras = new Set();
const regionLayerKeys = new Set();
let currentYear = 741;
// 图层可见性开关（受 sidebar checkbox 控制）。applyYear/applyRecords 增删子 layer 前都会检查，
// 避免取消勾选后拖动时间轴又把点/面加回。
let pointsVisible = true;
let regionsVisible = false;
const placeFocusListeners = new Set();
const VIEW_STORAGE_KEY = 'history-map:view:v1';
let initialState;
let comparisonEnabled = false;
let selectedPlaceKey = null;
let stateTimer = null;
let mapResizeObserver;

function readInitialState() {
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(VIEW_STORAGE_KEY) || '{}') || {}; } catch { /* storage may be unavailable */ }
  const params = new URLSearchParams(window.location.search);
  const value = (key, fallback) => params.has(key) ? params.get(key) : stored[key] ?? fallback;
  const number = (key, fallback, min, max) => {
    const n = Number(value(key, fallback));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    year: normalizeHistoricalYear(value('year', 741)) || 741,
    lat: number('lat', 34, -85, 85), lng: number('lng', window.innerWidth >= 1200 ? 115 : 110, -180, 180), zoom: number('zoom', window.innerWidth >= 1200 ? 5 : 4, 2, 18),
    left: Object.hasOwn(BASEMAP_STYLES, value('left', 'streets')) ? value('left', 'streets') : 'streets',
    right: Object.hasOwn(BASEMAP_STYLES, value('right', 'satellite')) ? value('right', 'satellite') : 'satellite',
    points: !['0', false].includes(value('points', true)), regions: ['1', true].includes(value('regions', false)),
    split: ['1', true].includes(value('split', false)), place: value('place', null), restoreSelection: params.has('place'),
  };
}

export function initBasePreviews() {
  for (const preview of document.querySelectorAll('#base-gallery [data-base]')) {
    const { url } = BASEMAP_STYLES[preview.dataset.base];
    const x = preview.dataset.base === 'terrain' ? 195 : 202;
    const tile = L.Util.template(url, { s: 1, x, y: 104, z: 8 });
    preview.querySelector('span').style.backgroundImage = `url("${tile}")`;
  }
}

export function getInitialYear() { return initialState?.year || 741; }

export function getMapViewState() {
  const center = map?.getCenter();
  return { year: currentYear, lat: center?.lat ?? 36, lng: center?.lng ?? 110, zoom: map?.getZoom() ?? 4, left: leftStyle, right: rightStyle, points: pointsVisible, regions: regionsVisible, split: comparisonEnabled, place: selectedPlaceKey };
}

function saveViewState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => { try { localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(getMapViewState())); } catch { /* browsing still works without storage */ } }, 250);
}

export function initMap(points) {
  sourceFeatures = points;
  initialState = readInitialState();
  currentYear = initialState.year;
  pointsVisible = initialState.points;
  regionsVisible = initialState.regions;
  leftStyle = initialState.left;
  rightStyle = initialState.right;
  selectedPlaceKey = initialState.place;
  map = L.map('map', { center: [initialState.lat, initialState.lng], zoom: initialState.zoom, zoomControl: true, minZoom: 2 });
  createPoint = createPointFactory(map);
  // 左右半屏各自按所选风格创建底图（默认街道｜卫星）。任一侧可由 sidebar 切换器独立更换。
  leftLayer = L.tileLayer(BASEMAP_STYLES[leftStyle].url, BASEMAP_STYLES[leftStyle].opt).addTo(map);
  rightLayer = L.tileLayer(BASEMAP_STYLES[rightStyle].url, BASEMAP_STYLES[rightStyle].opt);

  editLayer = L.layerGroup().addTo(map);

  // 面放专用 pane，z-index 380：在历史栅格底图(histbase 350)之上、点(默认 overlayPane 400)之下，
  // 半透明面不压住点。
  map.createPane('regions');
  map.getPane('regions').style.zIndex = 380;

  const featuredNames = new Set(Object.values(placeNotes).flatMap(note => note.matchNames));
  for (const feature of sourceFeatures) {
    if (feature.geometry?.type !== 'Point') continue;
    const [lng, lat] = feature.geometry.coordinates;
    const p = feature.properties;
    p._fingerprint = fingerprintOf(feature);
    const key = placeKey(p);
    const priority = p.type === 'capital' ? 3 : featuredNames.has(p.name) ? 2 : COUNTY_TYPES.has(p.type) ? 0 : 1;
    const record = { feature, key, latlng: L.latLng(lat, lng), priority };
    historicalRecords.push(record);
    if (!historical.has(key)) historical.set(key, record);
  }
  centuries = indexPointYears(historicalRecords);

  // 分屏对比控件：左｜右各自所选底图（默认街道｜卫星）。历史地名标注全图叠加其上。
  setComparisonEnabled(initialState.split);

  // 缩放过渡中 getZoom() 可能已是目标级别。此时新建的标签会先于点到达终点。
  map.on('zoomstart', () => {
    zooming = true;
    clearTimeout(_labelTimer);
  });
  // 拖动打断 flyTo 时 Leaflet 不一定会发送 zoomend。
  map.on('zoomend dragstart', () => { zooming = false; });
  map.on('moveend', () => {
    if (zooming) return;
    renderPoints();
    refreshLabels();
    saveViewState();
  });
  applyYear(currentYear);
  for (const [id, value] of [['chk-points', pointsVisible], ['chk-regions', regionsVisible], ['basemap-left', leftStyle], ['basemap-right', rightStyle], ['map-compare', comparisonEnabled]]) {
    const control = document.getElementById(id);
    if (control) { if (typeof value === 'boolean') control.checked = value; else control.value = value; }
  }
  if (typeof ResizeObserver !== 'undefined') {
    mapResizeObserver = new ResizeObserver(() => requestAnimationFrame(() => map.invalidateSize({ pan: false })));
    mapResizeObserver.observe(document.getElementById('map'));
  }
  document.getElementById('map-compare')?.addEventListener('change', (event) => setComparisonEnabled(event.target.checked));
  document.getElementById('map-reset-view')?.addEventListener('click', resetMapView);
  document.getElementById('map-focus-selected').disabled = !selectedPlaceKey;
  document.getElementById('map-focus-selected')?.addEventListener('click', focusSelectedPlace);
  document.getElementById('map-share-view')?.addEventListener('click', shareMapView);
  window.addEventListener('pagehide', () => { try { localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(getMapViewState())); } catch { /* optional persistence */ } });
  if (initialState.restoreSelection && initialState.place?.startsWith('history:')) setTimeout(() => focusPlace(initialState.place, { source: 'restore' }), 0);
  if (initialState.restoreSelection && initialState.place?.startsWith('region:')) setTimeout(() => restoreRegionSelection(initialState.place), 0);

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
      return { color: '#fff9ec', fillColor: '#a54528', fillOpacity: 0.95, weight: 1.2 };
    case '羁縻州':
      return { color: '#fff', fillColor: '#52447e', fillOpacity: 1, weight: 1.5 };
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

function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]); }

function popupHtml(properties) {
  const p = Object.fromEntries(Object.entries(properties).map(([key, value]) => [key, esc(value)]));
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
      <tr><td>起止</td><td>${formatJumpYear(properties.start_year)} – ${formatJumpYear(properties.end_year)}</td></tr>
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
    const layer = customLayers.find((l) => l.feature?.properties?._id === p._id);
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
    delBtn.disabled = true;
    try {
      await customPoints.remove(p._id);
      removeCustomPoint(p._id);
      map.closePopup();
      toast('已删除');
    } catch (error) {
      delBtn.disabled = false;
      toast(error.message || '删除失败，请检查连接后重试');
    }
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
  wrap.appendChild(btn);
  return wrap;
}

function formatJumpYear(y) {
  if (y == null || String(y).trim() === '' || !Number.isFinite(Number(y))) return '年代未详';
  return y < 0 ? `前${-y}年` : `${y}年`;
}

// 放大后提高地名密度。
const COUNTY_ZOOM = 8;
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
  if (zooming || layer.getTooltip()) return;
  layer.bindTooltip(esc(layer.feature.properties.name), {
    permanent: true, interactive: true, direction: 'top',
    className: `map-label map-label-${labelLevelOf(layer)}${layer.labelPriority >= 2 ? ' featured' : ''}`, opacity: 1,
  });
}
/** 只检查已绘制的点。缩小时也保留少量地名供定位。 */
function refreshLabels() {
  if (zooming) return;
  clearTimeout(_labelTimer);
  const z = map.getZoom();
  const bounds = map.getBounds();
  const candidates = [];
  for (const layer of displayed) {
    if (bounds.contains(layer.getLatLng())) candidates.push(layer);
    else if (layer.getTooltip()) layer.unbindTooltip();
  }
  const priority = layer => placeKey(layer.feature.properties) === selectedPlaceKey ? 10 : (layer.labelPriority ?? 4);
  candidates.sort((a, b) => priority(b) - priority(a));
  const occupied = [];
  const sparse = z < COUNTY_ZOOM;
  const gap = z < 5 ? 25 : z < 7 ? 28 : 6;
  candidates.forEach((layer) => {
    const position = map.latLngToContainerPoint(layer.getLatLng());
    const width = Math.max(30, String(layer.feature.properties.name).length * 12 + 12);
    const box = { left: position.x - width / 2 - gap, right: position.x + width / 2 + gap, top: position.y - 30 - gap / 2, bottom: position.y - 6 + gap / 2 };
    const overlaps = occupied.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top);
    if (!overlaps && occupied.length < (sparse ? 65 : 180)) { occupied.push(box); bindLabel(layer); }
    else if (layer.getTooltip()) layer.unbindTooltip();
  });
}
let _labelTimer = null;
function scheduleLabelRefresh() {
  clearTimeout(_labelTimer);
  _labelTimer = setTimeout(refreshLabels, 150);
}

function createHistoricalLayer(record) {
  const p = record.feature.properties;
  const layer = createPoint(record.latlng, {
    ...styleFor(p), radius: radiusFor(p), pmIgnore: true,
  });
  layer.feature = record.feature;
  layer.labelPriority = record.priority;
  layer.bindPopup(() => popupHtml(p));
  layer.on('click', () => notifyPlaceFocus(p, { source: 'map' }));
  layer.on('mouseover', () => bindLabel(layer));
  layer.on('mouseout', scheduleLabelRefresh);
  return layer;
}

function renderPoints() {
  if (zooming && pointsVisible) return;
  const next = new Set();
  if (pointsVisible) {
    const zoom = map.getZoom();
    const bucket = centuries.get(Math.floor(currentYear / 100)) || [];
    const visible = selectMapPoints(bucket, currentYear, map.getBounds().pad(0.2), zoom,
      (ll, z) => map.project(ll, z), selectedPlaceKey);
    for (const record of visible) {
      const layer = record.layer ||= createHistoricalLayer(record);
      const radius = zoom >= 7 ? radiusFor(record.feature.properties) : record.priority ? 4.5 : 3;
      if (layer.options.radius !== radius) layer.setRadius(radius);
      next.add(layer);
    }
    for (const layer of customLayers) {
      if (existsInYear(layer.feature.properties, currentYear)) next.add(layer);
    }
  }
  for (const layer of displayed) {
    if (next.has(layer)) continue;
    if (layer.getTooltip()) layer.unbindTooltip();
    map.removeLayer(layer);
  }
  for (const layer of next) if (!displayed.has(layer)) layer.addTo(map);
  displayed = next;
  const hint = document.getElementById('density-hint');
  if (hint) hint.hidden = !pointsVisible || map.getZoom() >= 7;
}

export function applyYear(year) {
  currentYear = year;
  renderPoints();
  scheduleLabelRefresh();
  saveViewState();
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
  if (!regionsVisible) return;
  _regionTimer = setTimeout(() => {
    applyRegions(year);
    ensureRegionsForEra(eraFor(year));
  }, 1000);
}

/** 立即刷新面（绕过 debounce）：供时间轴「播放」调用——持续播放时 scheduleRegionsUpdate 的
 *  1 秒 debounce 永远不会触发，故播放循环每步直接调用本函数让面跟上。 */
export function flushRegions() {
  clearTimeout(_regionTimer);
  if (!regionsVisible) return;
  applyRegions(currentYear);
  ensureRegionsForEra(eraFor(currentYear));
}

/** 按朝代懒加载矢量政区面。无数据(唐及以前常见)时静默降级，不报错。 */
export async function ensureRegionsForEra(era, options = {}) {
  if (!era || (!regionsVisible && !options.force)) return null;
  if (!options.force && Date.now() - (regionFailures.get(era) || 0) < 15000) return null;
  if (!regionData.has(era)) {
    if (!regionRequests.has(era)) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      const request = (async () => {
        setStatus(`加载「${era}」政区面…`);
        try {
          const response = await fetch(`${REGIONS_DIR}/${encodeURIComponent(era)}.geojson`, { signal: controller.signal });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const data = await response.json();
          if (!Array.isArray(data.features)) throw new Error('政区面格式无效');
          data.features.forEach((feature) => { feature.properties ||= {}; });
          data.features.forEach((feature, index) => { feature.properties._placeKey = `region:${era}:${index}`; });
          regionData.set(era, data);
          regionFailures.delete(era);
          return data;
        } finally { clearTimeout(timeout); regionRequests.delete(era); setStatus(null); }
      })();
      regionRequests.set(era, request);
    }
    try { await regionRequests.get(era); } catch (error) {
      regionFailures.set(era, Date.now());
      if (options.force) throw error;
      toast(`「${era}」政区面加载失败，可关闭再打开图层重试`);
      console.warn(`[regions] ${era}:`, error);
      return null;
    }
  }
  const data = regionData.get(era);
  if (regionsVisible && options.render !== false && era === eraFor(currentYear) && !builtRegionEras.has(era)) {
    L.geoJSON(data, {
      pane: 'regions', pmIgnore: true,
      style: (f) => styleFor(f.properties),
      onEachFeature: (f, layer) => {
        registerRegionLayer(f, layer);
      },
    });
    builtRegionEras.add(era);
    applyRegions(currentYear); // 用当前年份重新过滤面，让新加载的面也按时间显示/隐藏
  }
  return data;
}

function registerRegionLayer(feature, layer) {
  const key = placeKey(feature.properties);
  if (regionLayerKeys.has(key)) return;
  regionLayerKeys.add(key);
  regionLayers.push(layer);
  layer.bindPopup(() => popupHtml(feature.properties));
  layer.on('click', () => notifyPlaceFocus(layer.feature.properties, { source: 'map' }));
  layer.bindTooltip(esc(feature.properties.name), { direction: 'center', className: 'map-label' });
}

async function restoreRegionSelection(key) {
  const match = /^region:([^:]+):([0-9]+)$/.exec(key);
  if (!match || !DYNASTY_BANDS.some((band) => band[2] === match[1])) return;
  try {
    const data = await ensureRegionsForEra(match[1], { force: true });
    const feature = data?.features[Number(match[2])];
    if (!feature) throw new Error('分享的地点记录已不可用');
    if (!regionLayers.some((layer) => placeKey(layer.feature.properties) === key)) {
      L.geoJSON(feature, { pane: 'regions', style: (f) => styleFor(f.properties), onEachFeature: registerRegionLayer });
    }
    focusPlace(key, { source: 'restore' });
  } catch (error) { toast('分享地点未能恢复，请稍后重新打开链接'); console.warn('[restore]', error); }
}

/** 模糊搜索：返回命中（古地名/今名），含点与面。 */
function allPlaces() {
  return [...historicalRecords, ...customLayers, ...regionLayers];
}

export function searchPlaces(query) {
  return rankPlaceRecords(allPlaces().map((layer) => layer.feature.properties), query, currentYear);
}

function visibleScore(layer, exactName) {
  const p = layer.feature.properties;
  let score = 0;
  if (p.name === exactName) score += 100;
  else if (String(p.name).includes(exactName)) score += 40;
  if (p.start_year <= currentYear && currentYear <= p.end_year) score += 30;
  if (layer.key ? pointsVisible && existsInYear(p, currentYear) : map.hasLayer(layer)) score += 20;
  if (!p.kind) score += 8;
  return score;
}

function findBestLayerByName(name) {
  const layers = allPlaces().filter((l) => {
    const n = String(l.feature.properties.name || '');
    return n === name || n.includes(name);
  });
  if (!layers.length) return null;
  layers.sort((a, b) => visibleScore(b, name) - visibleScore(a, name));
  return layers[0];
}

let focusMarker = null;     // 搜索定位时独立放置的醒目标记（不依赖匹配图层是否在地图上）

/** 定位并高亮某个地名。
 *  注意：匹配到的图层可能不在当前年份范围内（未被 addTo(map)），直接对它 setStyle/openPopup 用户看不见。
 *  因此这里独立放一个脉冲标记到目标坐标，popup 也挂在它上面，与底层图层是否渲染无关。 */
export function focusPlace(record, options = {}) {
  const key = typeof record === 'object' ? placeKey(record) : record;
  const recordOrLayer = historical.get(key)
    || [...customLayers, ...regionLayers].find(item => placeKey(item.feature.properties) === key)
    || (typeof record === 'string' ? findBestLayerByName(record) : null);
  const layer = recordOrLayer?.layer || recordOrLayer;
  if (!layer) { toast('这个地点暂时不可用，请重新搜索'); return null; }
  selectedPlaceKey = placeKey(layer.feature.properties);
  const latlng = recordOrLayer.latlng ?? (layer.getLatLng ? layer.getLatLng() : layer.getBounds().getCenter());
  notifyPlaceFocus(layer.feature.properties, { source: options.source || 'focus' });
  // 先完成详情栏布局，飞行动画按最终视口计算中心。
  map.invalidateSize({ pan: false });

  // 清掉上一次的标记
  if (focusMarker) { map.removeLayer(focusMarker); focusMarker = null; }

  // 独立醒目标记：脉冲圆环 divIcon，确保即使底层图层不在当前年份也能看见落点
  const icon = L.divIcon({
    className: 'focus-marker',
    html: '<span class="focus-marker-ring"></span><span class="focus-marker-dot"></span>',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
  focusMarker = L.marker(latlng, { icon, zIndexOffset: 1000 }).addTo(map);
  focusMarker.bindPopup(buildFocusPopup(layer.feature.properties), { autoPan: false }).openPopup();

  // 同步给底层可见图层一个短暂金边（若它恰好在地图上）
  if (layer.setStyle && map.hasLayer(layer)) {
    const orig = styleFor(layer.feature.properties);
    layer.setStyle({ color: '#ffd700', weight: 4 });
    setTimeout(() => { if (layer.setStyle) layer.setStyle(orig); }, 2200);
  }

  map.flyTo(latlng, Math.max(map.getZoom(), options.zoom || 7), { duration: 0.6 });
  saveViewState();
  return layer.feature.properties;
}

export function focusFirstAvailable(names, options = {}) {
  for (const name of names.filter(Boolean)) {
    const layer = findBestLayerByName(name);
    if (!layer) continue;
    focusPlace(layer.feature.properties, options);
    return layer.feature.properties;
  }
  return null;
}

export function onPlaceFocus(listener) {
  placeFocusListeners.add(listener);
  return () => placeFocusListeners.delete(listener);
}

function notifyPlaceFocus(properties, meta = {}) {
  selectedPlaceKey = placeKey(properties);
  document.getElementById('map-focus-selected').disabled = !selectedPlaceKey;
  saveViewState();
  scheduleLabelRefresh();
  for (const listener of placeFocusListeners) listener(properties, meta);
}

/** 编辑器：把用户新建的图层加入编辑层 */
export function addEditedLayer(layer) {
  editLayer.addLayer(layer);
}

/** 新增自定义点到 customLayers（一等公民，自动参与时间过滤/搜索/渲染/标签）。
 *  feature 由后端返回（含 _id）。 */
export function addCustomPoint(feature) {
  const [lng, lat] = feature.geometry.coordinates;
  const p = feature.properties;
  const layer = createPoint(L.latLng(lat, lng), { ...styleFor(p), radius: radiusFor(p) });
  layer.feature = feature;
  layer.bindPopup(() => buildCustomPopup(layer.feature.properties));
  layer.on('click', () => notifyPlaceFocus(layer.feature.properties, { source: 'map' }));
  layer.on('mouseover', () => bindLabel(layer));
  layer.on('mouseout', scheduleLabelRefresh);
  customLayers.push(layer);
  if (!zooming && pointsVisible && existsInYear(p, currentYear)) {
    displayed.add(layer);
    layer.addTo(map);
  }
  scheduleLabelRefresh();
  return layer;
}

/** 删除自定义点：从 customLayers 移除并清出地图 */
export function removeCustomPoint(id) {
  const i = customLayers.findIndex((l) => l.feature?.properties?._id === id);
  if (i < 0) return;
  const [layer] = customLayers.splice(i, 1);
  displayed.delete(layer);
  if (map.hasLayer(layer)) map.removeLayer(layer);
  if (layer.getTooltip()) layer.unbindTooltip();
  if (selectedPlaceKey === placeKey(layer.feature.properties)) {
    selectedPlaceKey = null;
    document.getElementById('map-focus-selected').disabled = true;
    if (focusMarker) { map.removeLayer(focusMarker); focusMarker = null; }
    saveViewState();
  }
}

/** 启动时从后端加载全部自定义点（刷新不丢） */
export async function loadCustomPoints() {
  try {
    const fc = await customPoints.list();
    fc.features.forEach(addCustomPoint);
    applyYear(currentYear);
    if (initialState.restoreSelection && initialState.place?.startsWith('custom:')) focusPlace(initialState.place, { source: 'restore' });
  } catch (e) {
    toast('我的地点未能加载，请检查后端服务后刷新重试');
    console.warn('[custom] 加载自定义点失败:', e);
  }
}

/** Export a declared scope; full export fetches every era, independent of browsing history. */
export async function exportGeoJSON(options = {}) {
  const scope = options.scope || 'mine';
  if (!['mine', 'year', 'all'].includes(scope)) throw new Error('未知导出范围');
  const year = currentYear;
  // Preserve source records without coordinates in exports; GeoJSON permits null geometry.
  const features = scope === 'mine' ? [] : sourceFeatures.filter((feature) => scope !== 'year' || existsInYear(feature.properties, year));
  features.push(...customLayers.filter((layer) => layer.feature.properties._id != null)
    .filter((layer) => scope !== 'year' || existsInYear(layer.feature.properties, year))
    .map((layer) => layer.toGeoJSON()));
  if (scope !== 'mine') {
    const eras = scope === 'all' ? DYNASTY_BANDS.map((band) => band[2]) : [eraFor(year)];
    for (let index = 0; index < eras.length; index++) {
      options.onProgress?.({ loaded: index, total: eras.length, era: eras[index] });
      const data = await ensureRegionsForEra(eras[index], { force: true, render: false });
      if (!data) throw new Error(`未能完整加载「${eras[index]}」数据，已取消导出`);
      features.push(...data.features.filter((feature) => scope !== 'year' || (existsInYear(feature.properties, year) && (!feature.properties.dynasty || feature.properties.dynasty === eraFor(year)))));
    }
  }
  editLayer.eachLayer((layer) => features.push(layer.toGeoJSON()));
  const cleaned = features.map((feature) => ({ ...feature, properties: { ...cleanExportProperties(feature.properties), ...(feature.properties?._id != null ? { custom_id: feature.properties._id } : {}) } }));
  if (!cleaned.length) throw new Error(scope === 'mine' ? '还没有自定义地点，请先在地图上添加地点' : '当前范围没有可导出的数据');
  const fc = { type: 'FeatureCollection', scope, ...(scope === 'year' ? { year } : {}), features: cleaned };
  const blob = new Blob([JSON.stringify(fc)], { type: 'application/geo+json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const filename = scope === 'year' ? `history-${year}.geojson` : scope === 'mine' ? 'my-history.geojson' : 'history-all-eras.geojson';
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return { count: cleaned.length, filename, scope };
}

/** 图层开关（供 sidebar checkbox 调用）。
 *  可见性完全由 flag + 子 layer add/remove 控制；applyYear/applyRecords 都会检查 flag，
 *  这样取消勾选后拖动时间轴不会把点/面再加回。 */
export function setPointsVisible(on) { pointsVisible = on; applyYear(currentYear); saveViewState(); }
export function setRegionsVisible(on) {
  regionsVisible = on;
  clearTimeout(_regionTimer);
  applyRegions(currentYear);
  if (on) { regionFailures.delete(eraFor(currentYear)); ensureRegionsForEra(eraFor(currentYear)); }
  saveViewState();
}

export function getMap() { return map; }

// ============ 历史人物一生轨迹视图 ============
// 选中人物后，把其地址点按年份连成折线 + 序号 marker（出生→任职→…→终）。
// 独立于 customLayers（不参与时间过滤/搜索），切换人物时整体清空。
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
  const { points: pts, dated, undated } = prepareTrajectory(addresses);
  if (!pts.length) return 0;

  trajectoryLayer = L.layerGroup().addTo(map);
  const latlngs = pts.map((a) => [a.lat, a.lng]);

  // 只连接有年份记录，未定年地点独立展示，避免暗示不存在的先后顺序。
  if (dated.length > 1) L.polyline(dated.map((a) => [a.lat, a.lng]), {
    color: '#b45309',
    weight: 2.5,
    opacity: 0.85,
    dashArray: '6 5',
  }).addTo(trajectoryLayer);

  [...dated, ...undated].forEach((a, i) => {
    const isDated = i < dated.length;
    const m = createPoint([a.lat, a.lng], {
      radius: 9,
      color: '#7a1f1f',
      weight: 2,
      fillColor: !isDated ? '#64748b' : dated.length < 2 ? '#f59e0b' : i === 0 ? '#16a34a' : (i === dated.length - 1 ? '#7a1f1f' : '#f59e0b'),
      fillOpacity: 0.95,
    }).addTo(trajectoryLayer);
    const yearStr = isDated ? formatJumpYear(a.year) : '时间未详，不参与路线连线';
    m.bindPopup(
      `<div class="traj-popup">
         <div class="traj-popup-seq">${isDated ? '有年记录 ' + (i + 1) + ' / ' + dated.length : '未定年地点'}</div>
         <div class="traj-popup-name">${esc(name)}</div>
         <div class="traj-popup-addr">${esc(a.addr_name)}</div>
         <div class="traj-popup-meta">${esc(a.addr_type)} · ${esc(yearStr)}</div>
       </div>`
    );
    m.bindTooltip(esc(isDated ? (i + 1) + '. ' + (a.addr_name || '') : '未定年 · ' + (a.addr_name || '')), { direction: 'top' });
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
    sideBySideCtrl?.setLeftLayers([leftLayer]);
  } else {
    if (style === rightStyle) return;
    rightStyle = style;
    map.removeLayer(rightLayer);
    const { url, opt } = BASEMAP_STYLES[style];
    rightLayer = L.tileLayer(url, opt);
    if (comparisonEnabled) rightLayer.addTo(map);
    sideBySideCtrl?.setRightLayers([rightLayer]);
  }
  saveViewState();
}

export function setComparisonEnabled(enabled) {
  comparisonEnabled = Boolean(enabled);
  const checkbox = document.getElementById('map-compare');
  if (checkbox) checkbox.checked = comparisonEnabled;
  const rightPicker = document.getElementById('basemap-right');
  const label = document.getElementById('base-label');
  if (label) label.textContent = comparisonEnabled ? '左半屏' : '主底图';
  for (const id of ['compare-picker', 'compare-hint']) {
    const element = document.getElementById(id);
    if (element) element.hidden = !comparisonEnabled;
  }
  if (rightPicker) rightPicker.disabled = !comparisonEnabled;
  if (comparisonEnabled) {
    if (!map.hasLayer(rightLayer)) rightLayer.addTo(map);
    if (!sideBySideCtrl) sideBySideCtrl = L.control.sideBySide([leftLayer], [rightLayer]).addTo(map);
    const range = document.querySelector('.leaflet-sbs-range');
    range?.setAttribute('aria-label', '拖动分屏分界线，对比左右底图');
  } else {
    sideBySideCtrl?.remove();
    sideBySideCtrl = null;
    if (map.hasLayer(rightLayer)) map.removeLayer(rightLayer);
  }
  saveViewState();
  return comparisonEnabled;
}

export function resetMapView() { map.flyTo([36, 110], 4, { duration: 0.6 }); }

export function focusSelectedPlace() {
  if (!selectedPlaceKey) { toast('先点击地图上的地点或搜索选择地点'); return null; }
  return focusPlace(selectedPlaceKey, { source: 'selected' });
}

export async function shareMapView() {
  const url = new URL(window.location.pathname, window.location.origin);
  for (const [key, value] of Object.entries(getMapViewState())) {
    if (value === null || value === undefined) continue;
    url.searchParams.set(key, typeof value === 'boolean' ? (value ? '1' : '0') : typeof value === 'number' ? String(Math.round(value * 100000) / 100000) : value);
  }
  try { await navigator.clipboard.writeText(url.href); toast('当前视图链接已复制'); }
  catch { window.prompt('复制当前视图链接', url.href); }
  return url.href;
}
