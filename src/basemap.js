import L from 'leaflet';
import { setStatus, toast } from './status.js';

// 历史栅格底图：谭其骧《中国历史地图集》分幅图瓦片，按朝代切换。
//
// 【跨语言契约】key 必须与 timeline.js eraFor() 返回值、polygon 脚本 dynasty 分组、
//   public/regions/<era>.geojson 文件名逐字一致：先秦/秦/汉/三国/晋/南北朝/隋/唐/
//   五代/北宋/南宋/元/明/清。
//
// 【数据现状】真实瓦片 URL 需替换。可选来源：
//   - history-map.osgeo.cn（F12 抓 XYZ 模板）
//   - cadicex/history_map 谭图扫描图 → gdal2tiles -z 4-9 自切入 public/tiles/<era>/
//   - 某朝代无图则值填 null，setBasemapForEra 会移除历史底图、仅留高德今图。
const BASEMAP_FOR_DYNASTY = {
  '先秦': null,
  '秦':   null,
  '汉':   null,
  '三国': null,
  '晋':   null,
  '南北朝': null,
  '隋':   null,
  '唐':   null,
  '五代': null,
  '北宋': null,
  '南宋': null,
  '元':   null,
  '明':   null,
  '清':   null,
};

let map;
let currentBase = null;   // 当前激活的历史栅格底图 tileLayer
let lastEra = null;       // 最近一次请求的朝代，便于总开关恢复
let enabled = false;      // 总开关（受 sidebar checkbox 控制；默认与未勾选 UI 一致）

export function initBasemap(mapInstance) {
  map = mapInstance;
  // 历史底图专用 pane：z-index 350，在矢量(regions 380 / 点 400)之下。
  if (!map.getPane('histbase')) {
    map.createPane('histbase');
    map.getPane('histbase').style.zIndex = 350;
  }
}

/** 按朝代切换历史栅格底图。era 为朝代名（来自 timeline.eraFor）。 */
export function setBasemapForEra(era) {
  lastEra = era;
  const url = BASEMAP_FOR_DYNASTY[era] ?? null;
  const currentUrl = currentBase ? currentBase._url : null;
  if (url === currentUrl) return; // 未变跳过

  if (currentBase) { map.removeLayer(currentBase); currentBase = null; }
  if (!url || !enabled) return;   // 无该朝代瓦片或总开关关 → 不叠加历史底图

  currentBase = L.tileLayer(url, {
    pane: 'histbase',
    minZoom: 4,
    maxZoom: 9, // 谭图分幅图清晰度有限，不宜过深
    opacity: 0.85,
    attribution: '谭其骧《中国历史地图集》',
  }).addTo(map);

  // A load event also fires after tile errors; report failure separately.
  setStatus('加载历史底图…');
  const requested = currentBase;
  requested.once('tileerror', () => {
    if (currentBase !== requested) return;
    setStatus(null);
    toast('历史底图未能完整加载，请检查网络或关闭该图层');
  });
  requested.once('load', () => { if (currentBase === requested) setStatus(null); });
  setTimeout(() => { if (currentBase === requested) setStatus(null); }, 8000);
}

/** 总开关：关时移除并隐藏历史底图；开时按当前朝代重建。 */
export function setBasemapEnabled(on) {
  enabled = on;
  if (!on && currentBase) { map.removeLayer(currentBase); currentBase = null; }
  else if (on && lastEra) setBasemapForEra(lastEra); // 重新打开：按当前朝代重建
}

/** 当前朝代是否有可用的历史栅格底图（供 UI 显示禁用态）。 */
export function hasBasemap(era) {
  return !!(BASEMAP_FOR_DYNASTY[era] ?? null);
}
