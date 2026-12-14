import { initBasePreviews, initMap, getMap, setPointsVisible, setRegionsVisible, setBasemapSide, loadCustomPoints, onPlaceFocus } from './map.js';
import { initBasemap, setBasemapEnabled } from './basemap.js';
import { initTimeline } from './timeline.js';
import { initSearch } from './search.js';
import { initEditor } from './editor.js';
import { initLearningPanel } from './learningPanel.js';
import { initLegend } from './legend.js';
import { initFigures } from './figuresPanel.js';
import { initTabs } from './tabs.js';
import { initShutdown } from './shutdown.js';
import { initMapWorkspace } from './workspace.js';

export function start(points) {
  initMap(points);
  initBasemap(getMap());
  initTimeline();
  initLearningPanel();
  initSearch();
  initEditor();
  initFigures();
  initLayerControl();
  initLegend();
  initTabs();
  initMapWorkspace({ onPlaceFocus });
  loadCustomPoints(); // 从后端恢复自定义点（刷新不丢）
  initShutdown(); // 顶栏「停止服务」按钮
  document.getElementById('app-loading')?.remove();
}

/** sidebar 图层开关：绑定三个 checkbox（点 / 疆域面 / 历史栅格底图）。 */
function initLayerControl() {
  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => fn(el.checked));
  };
  bind('chk-points', setPointsVisible);
  bind('chk-regions', setRegionsVisible);
  bind('chk-histbase', setBasemapEnabled);

  // 左右半屏各自独立选底图（街道/卫星/地势），任意组合对比
  const bindSide = (id, side) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => setBasemapSide(side, el.value));
  };
  bindSide('basemap-left', 'left');
  bindSide('basemap-right', 'right');

  initBasePreviews();
  const picker = document.getElementById('basemap-left');
  const previews = document.querySelectorAll('#base-gallery button');
  const updatePreview = () => {
    for (const button of previews) button.setAttribute('aria-pressed', String(button.dataset.base === picker.value));
  };
  for (const button of previews) {
    button.addEventListener('click', () => {
      picker.value = button.dataset.base;
      picker.dispatchEvent(new Event('change'));
    });
  }
  picker.addEventListener('change', updatePreview);
  updatePreview();
}
