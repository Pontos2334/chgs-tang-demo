import '@geoman-io/leaflet-geoman-free';
import L from 'leaflet';
import markerIconUrl from 'leaflet/dist/images/marker-icon.png';
import markerRetinaUrl from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadowUrl from 'leaflet/dist/images/marker-shadow.png';
import { getMap, addCustomPoint, exportGeoJSON } from './map.js';
import { customPoints } from './api.js';
import { openPointForm } from './pointForm.js';
import { loadDraft } from './drafts.js';
import { toast } from './status.js';

export function initEditor() {
  // Bundlers fingerprint or inline these images, so Leaflet cannot infer their path.
  L.Icon.Default.imagePath = '';
  L.Icon.Default.mergeOptions({ iconUrl: markerIconUrl, iconRetinaUrl: markerRetinaUrl, shadowUrl: markerShadowUrl });
  const map = getMap();
  map.pm.addControls({ position: 'bottomright', drawMarker: true, drawPolyline: false, drawRectangle: false, drawPolygon: false,
    drawCircle: false, drawCircleMarker: false, drawText: false, cutPolygon: false, rotateMode: false, editMode: false, dragMode: false, removalMode: false });
  map.pm.setLang('zh');
  const createAt = (latlng) => openPointForm({ map, latlng, onSubmit: async (props, location) => {
    const feature = await customPoints.create({ ...props, lng: location.lng, lat: location.lat }, { silent: true });
    addCustomPoint(feature); toast('自定义地点已保存');
  } });
  map.on('pm:create', e => {
    const latlng = e.layer.getLatLng?.(); map.pm.disableDraw('Marker'); map.removeLayer(e.layer);
    if (latlng) createAt(latlng);
  });
  const panel = document.getElementById('tab-panel-editor');
  if (!panel) return;
  const sec = document.createElement('div');
  sec.innerHTML = '<div class="panel-sub">我的标注</div><p class="basemap-hint">点击右下角标记工具，再在地图上选择位置。地点属性保存到本机数据库。</p>'
    + '<button type="button" id="restore-point-draft">恢复地点草稿</button>'
    + '<div class="panel-sub">导出地图数据</div><label for="export-scope">导出范围</label>'
    + '<select id="export-scope"><option value="mine">仅我的标注</option><option value="year">当前年份</option><option value="all">全部历史点与疆域</option></select>'
    + '<button type="button" id="export-btn" class="export-btn">导出 GeoJSON</button>'
    + '<p class="basemap-hint">GeoJSON 包含所选范围的地点和疆域几何，不含笔记与图片；全部范围会自动加载各朝代疆域。</p>'
    + '<div class="panel-sub">备份我的资料</div><a class="backup-link" href="/api/backup" download>下载完整资料备份</a>'
    + '<p class="basemap-hint">ZIP 备份包含已保存的自定义地点、笔记和图片原文件，不包含浏览器草稿或公开历史数据库。</p>';
  panel.appendChild(sec);
  sec.querySelector('#restore-point-draft').addEventListener('click', () => {
    const draft = loadDraft('point:new');
    if (draft?.latlng) createAt(draft.latlng);
    else toast('暂时没有未完成的地点草稿');
  });
  const button = sec.querySelector('#export-btn');
  const scopeSelect = sec.querySelector('#export-scope');
  button.addEventListener('click', async () => {
    if (button.disabled) return; button.disabled = true; scopeSelect.disabled = true; button.textContent = '正在导出…'; button.setAttribute('aria-busy', 'true');
    try {
      const result = await exportGeoJSON({ scope: scopeSelect.value, onProgress: ({ loaded, total }) => { button.textContent = '正在加载疆域 ' + (loaded + 1) + ' / ' + total + '…'; } });
      toast('已导出 ' + result.count + ' 条地图记录');
    }
    catch (err) { toast(err.message || '导出失败，请重试'); }
    finally { button.disabled = false; scopeSelect.disabled = false; button.textContent = '导出 GeoJSON'; button.removeAttribute('aria-busy'); }
  });
}
