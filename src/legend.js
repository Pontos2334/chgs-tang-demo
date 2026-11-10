import { mapLegends } from './data/learning.js';
import { hasBasemap, setBasemapEnabled } from './basemap.js';
import { getCurrentEra, onYearChange } from './timeline.js';

function renderLegend() {
  const target = document.getElementById('legend-list');
  if (!target) return;
  target.innerHTML = mapLegends.map((item) => `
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
    : `当前「${era}」尚未安装历史栅格底图，因此此项不可选；政区点、疆域/政区面仍可使用。`;
}

export function initLegend() {
  renderLegend();
  updateBasemapHint();
  onYearChange(({ era }) => updateBasemapHint(era));
}
