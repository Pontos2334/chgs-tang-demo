import '@geoman-io/leaflet-geoman-free';
import { getMap, addCustomPoint, exportGeoJSON } from './map.js';
import { customPoints } from './api.js';
import { openPointForm } from './pointForm.js';
import { toast } from './status.js';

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

  // 新建图层后弹属性表单：点 → 创建自定义点（进 pointLayers，参与时间过滤/搜索）；
  // 面 → MVP 暂不支持，提示。
  map.on('pm:create', (e) => {
    const layer = e.layer;
    const isPoint = !!layer.getLatLng;
    const latlng = isPoint ? layer.getLatLng() : null;
    map.removeLayer(layer); // 丢弃 Geoman 图层，改用 circleMarker 统一样式
    if (!isPoint) {
      toast('当前仅支持自定义「点」，面暂未开放');
      return;
    }
    openPointForm({
      map,
      latlng,
      onSubmit: async (props) => {
        const feat = await customPoints.create({ ...props, lng: latlng.lng, lat: latlng.lat });
        addCustomPoint(feat);
        toast('已保存自定义点');
      },
    });
  });

  // 侧栏导出按钮（导出当前全部历史点/面/自定义点为 GeoJSON）—— 挂到「编辑」Tab panel
  const panel = document.getElementById('tab-panel-editor');
  const sec = document.createElement('div');
  sec.innerHTML = `<div class="panel-sub">编辑与导出</div>
    <button id="export-btn" class="export-btn">导出 GeoJSON</button>
    <p class="basemap-hint">右上角工具画点 → 填属性 → 自动存入本地数据库，刷新不丢。</p>`;
  panel.appendChild(sec);
  document.getElementById('export-btn').addEventListener('click', exportGeoJSON);
}
