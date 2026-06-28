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

  // 侧栏导出按钮（导出当前全部历史点/面/自定义点为 GeoJSON）
  const sidebar = document.getElementById('sidebar');
  const sec = document.createElement('section');
  sec.innerHTML = `<h3>编辑</h3>
    <button id="export-btn" style="width:100%;padding:8px;background:#7a1f1f;color:#fff;border:none;border-radius:4px;cursor:pointer;font-size:13px;">导出 GeoJSON</button>
    <p style="font-size:12px;color:#888;margin-top:6px;">右上角工具画点 → 填属性 → 自动存入本地数据库，刷新不丢。</p>`;
  sidebar.appendChild(sec);
  document.getElementById('export-btn').addEventListener('click', exportGeoJSON);
}
