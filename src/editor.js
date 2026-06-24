import '@geoman-io/leaflet-geoman-free';
import { getMap, addEditedLayer, exportGeoJSON } from './map.js';

export function initEditor() {
  const map = getMap();

  map.pm.addControls({
    position: 'topright',
    drawCircle: false,
    drawCircleMarker: false,
    drawText: false,
    cutPolygon: false,
    rotateLayer: false,
  });
  map.pm.setLang('zh');

  // 新建图层后弹属性表单
  map.on('pm:create', (e) => {
    const layer = e.layer;
    openAttrForm(layer);
  });

  function openAttrForm(layer) {
    const center = layer.getLatLng ? layer.getLatLng() : layer.getBounds().getCenter();
    const html = `
      <div class="editor-form">
        <label>古地名</label><input id="ef-name" />
        <label>今地</label><input id="ef-modern" />
        <label>朝代</label><input id="ef-dynasty" placeholder="如 唐、宋、明（可留空）" />
        <label>起始年</label><input id="ef-start" type="number" placeholder="如 618（留空则不限）" />
        <label>终止年</label><input id="ef-end" type="number" placeholder="如 907（留空则不限）" />
        <label>类型</label><input id="ef-type" value="prefecture" />
        <label>备注</label><input id="ef-note" />
        <button id="ef-save">保存</button>
      </div>`;
    const popup = L.popup().setLatLng(center).setContent(html).openOn(map);

    document.getElementById('ef-save').addEventListener('click', () => {
      const get = (id) => document.getElementById(id).value.trim();
      const props = {
        name: get('ef-name') || '未命名',
        modern_name: get('ef-modern'),
        dynasty: get('ef-dynasty') || '',
        start_year: get('ef-start') ? Number(get('ef-start')) : -763,
        end_year: get('ef-end') ? Number(get('ef-end')) : 1911,
        type: get('ef-type') || 'prefecture',
        note: get('ef-note'),
      };
      // 写入 feature 以便 toGeoJSON 导出
      const gj = layer.toGeoJSON();
      layer.feature = { type: 'Feature', geometry: gj.geometry, properties: props };
      layer.bindPopup(`<div class="popup-title">${props.name}</div><table class="prop-table">
        <tr><td>今地</td><td>${props.modern_name || '—'}</td></tr>
        <tr><td>起止</td><td>${props.start_year} – ${props.end_year}</td></tr>
        <tr><td>类型</td><td>${props.type}</td></tr></table>`);
      addEditedLayer(layer);
      map.closePopup();
    });
  }

  // 在侧栏加导出按钮
  const sidebar = document.getElementById('sidebar');
  const sec = document.createElement('section');
  sec.innerHTML = `<h3>编辑</h3>
    <button id="export-btn" style="width:100%;padding:8px;background:#7a1f1f;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:13px;">导出 GeoJSON</button>
    <p style="font-size:12px;color:#888;margin-top:6px;">用右上角工具画点/面 → 填属性 → 点此下载。</p>`;
  sidebar.appendChild(sec);
  document.getElementById('export-btn').addEventListener('click', exportGeoJSON);
}
