import { mapLegends } from './data/learning.js';
import { hasBasemap, setBasemapEnabled } from './basemap.js';
import { getCurrentEra, onYearChange } from './timeline.js';

function renderLegend() {
  const target = document.getElementById('legend-list');
  if (!target) return;
  const points = document.getElementById('chk-points').checked;
  const regions = document.getElementById('chk-regions').checked;
  document.getElementById('map-legend').hidden = !points && !regions;
  document.getElementById('region-note').hidden = !regions;
  target.innerHTML = mapLegends.filter(item => item.layer === 'points' ? points : regions).map((item) => `
    <li>
      <span class="legend-swatch ${item.className}"></span>
      <span><strong>${item.label}</strong><em>${item.note}</em></span>
    </li>`).join('');
}

function updateBasemapHint(era = getCurrentEra()) {
  const checkbox = document.getElementById('chk-histbase');
  const hint = document.getElementById('histbase-hint');
  if (!checkbox || !hint) return;
  const available = hasBasemap(era);
  checkbox.disabled = !available;
  checkbox.setAttribute('aria-describedby', hint.id);
  if (!available) {
    checkbox.checked = false;
    setBasemapEnabled(false);
  }
  hint.textContent = available
    ? `当前「${era}」有历史栅格底图，可叠加查看。`
    : `「${era}」尚未安装栅格底图`;
}

export function initLegend() {
  for (const id of ['chk-points', 'chk-regions']) {
    document.getElementById(id).addEventListener('change', renderLegend);
  }
  renderLegend();
  let lastEra = getCurrentEra();
  updateBasemapHint(lastEra);
  onYearChange(({ era }) => {
    if (era !== lastEra) updateBasemapHint(era);
    lastEra = era;
  });
}
