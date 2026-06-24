import { initMap, getMap, setPointsVisible, setRegionsVisible } from './map.js';
import { initBasemap, setBasemapEnabled } from './basemap.js';
import { initTimeline } from './timeline.js';
import { initSearch } from './search.js';
import { initEditor } from './editor.js';

initMap();
initBasemap(getMap());
initTimeline();
initSearch();
initEditor();
initLayerControl();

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
}
