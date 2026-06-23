import L from 'leaflet';
import 'leaflet-side-by-side';
import tangData from './data/tang.geojson';

// 高德公开栅格瓦片（无需 key）。矢量(街道) 用于左半今图，影像 用于右半。
const GAODE_VEC = 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}';
const GAODE_IMG = 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}';
const GAODE_OPT = { subdomains: '1234', maxZoom: 18, attribution: '© 高德地图' };

let map;
let geoLayer;        // 历史点/面的 FeatureGroup（参与时间过滤）
let editLayer;       // 用户用编辑器新建的图层
let allLayers = [];  // geoLayer 内所有子 layer 的引用，便于过滤

export function initMap() {
  map = L.map('map', { center: [36, 110], zoom: 4, zoomControl: true });
  const left = L.tileLayer(GAODE_VEC, GAODE_OPT).addTo(map);
  const right = L.tileLayer(GAODE_IMG, GAODE_OPT).addTo(map);

  editLayer = L.layerGroup().addTo(map);
  geoLayer = L.geoJSON(tangData, {
    style: (f) => styleFor(f.properties),
    pointToLayer: (f, ll) => L.circleMarker(ll, { ...styleFor(f.properties), radius: radiusFor(f.properties) }),
    onEachFeature: (f, layer) => {
      allLayers.push(layer);
      layer.bindPopup(popupHtml(f.properties));
    },
  }).addTo(map);

  // 分屏对比：左=高德矢量街道(今)，右=高德影像(卫星)。历史地名标注层全图叠加，
  // 与底图今名共同构成「古今对照」。
  L.control.sideBySide([left], [right]).addTo(map);

  return map;
}

function styleFor(p) {
  switch (p.type) {
    case 'capital':
      return { color: '#5a0d0d', fillColor: '#e63946', fillOpacity: 0.95, weight: 2 };
    case 'prefecture':
      return { color: '#5a0d0d', fillColor: '#c0563a', fillOpacity: 0.85, weight: 1.5 };
    case 'region':
      return { color: '#7a1f1f', fillColor: '#c0563a', fillOpacity: 0.18, weight: 1.5, dashArray: '4 3' };
    default:
      return { color: '#7a1f1f', fillColor: '#c0563a', fillOpacity: 0.6, weight: 1.5 };
  }
}
function radiusFor(p) {
  return p.type === 'capital' ? 7 : 5;
}

function popupHtml(p) {
  return `
    <div class="popup-title">${p.name}${p.type === 'capital' ? ' ★都城' : ''}</div>
    <table class="prop-table">
      <tr><td>今地</td><td>${p.modern_name || '—'}</td></tr>
      <tr><td>起止</td><td>${p.start_year} – ${p.end_year}</td></tr>
      <tr><td>类型</td><td>${p.type}</td></tr>
      ${p.note ? `<tr><td valign="top">注</td><td>${p.note}</td></tr>` : ''}
    </table>`;
}

/** 按年份过滤：只显示 start_year ≤ year ≤ end_year 的 feature */
export function applyYear(year) {
  allLayers.forEach((layer) => {
    const p = layer.feature.properties;
    const show = p.start_year <= year && year <= p.end_year;
    if (show && !geoLayer.hasLayer(layer)) geoLayer.addLayer(layer);
    else if (!show && geoLayer.hasLayer(layer)) geoLayer.removeLayer(layer);
  });
}

/** 模糊搜索：返回命中（古地名/今名） */
export function searchPlaces(query) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return allLayers
    .map((l) => l.feature.properties)
    .filter((p) =>
      String(p.name).toLowerCase().includes(q) ||
      String(p.modern_name || '').toLowerCase().includes(q)
    )
    .slice(0, 12);
}

/** 定位并高亮某个地名 */
export function focusPlace(name) {
  const layer = allLayers.find((l) => l.feature.properties.name === name);
  if (!layer) return;
  const latlng = layer.getLatLng ? layer.getLatLng() : layer.getBounds().getCenter();
  map.flyTo(latlng, Math.max(map.getZoom(), 7), { duration: 0.6 });
  // 确保该年份下可见
  const p = layer.feature.properties;
  layer.openPopup();
  // 短暂高亮
  const orig = styleFor(p);
  if (layer.setStyle) layer.setStyle({ color: '#ffd700', weight: 4 });
  setTimeout(() => { if (layer.setStyle) layer.setStyle(orig); }, 1500);
}

/** 编辑器：把用户新建的图层加入编辑层 */
export function addEditedLayer(layer) {
  editLayer.addLayer(layer);
}

/** 导出当前全部数据（历史 + 用户新建）为 GeoJSON */
export function exportGeoJSON() {
  const feats = [];
  geoLayer.eachLayer((l) => feats.push(l.toGeoJSON()));
  editLayer.eachLayer((l) => feats.push(l.toGeoJSON()));
  const fc = { type: 'FeatureCollection', features: feats };
  const blob = new Blob([JSON.stringify(fc, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'my-tang.geojson';
  a.click();
  URL.revokeObjectURL(a.href);
}

export function getMap() { return map; }
