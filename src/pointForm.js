// 自定义点属性表单（创建 / 编辑共用）。弹 Leaflet popup，
// 保存时回调 onSubmit(props)。被 editor.js（创建）与 map.js（编辑）共用，避免循环依赖。
import L from 'leaflet';
import { toast } from './status.js';

// 类型枚举：值须命中 map.js 的 styleFor/radiusFor 分支，否则走 default 样式。
const TYPES = [
  ['prefecture', '州 / 府'], ['州', '州'], ['郡', '郡'], ['县', '县'], ['城', '城'],
  ['羁縻州', '羁縻州'], ['羁縻县', '羁縻县'], ['赕', '赕'], ['部', '部'], ['诏', '诏'], ['国', '国'],
  ['capital', '都城'],
];
// 朝代：留空表示不限（跨朝代点）。须与 timeline.js DYNASTIES 逐字一致。
const DYNASTIES = ['', '先秦', '秦', '汉', '三国', '晋', '南北朝', '隋', '唐', '五代', '北宋', '南宋', '元', '明', '清'];

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** 打开属性表单 popup。
 * @param {object} opts { map, latlng, initial, onSubmit(props)->Promise|void } */
export function openPointForm({ map, latlng, initial = {}, onSubmit }) {
  const html = `
    <div class="editor-form">
      <label>古地名</label><input id="ef-name" value="${esc(initial.name)}" />
      <label>今地</label><input id="ef-modern" value="${esc(initial.modern_name)}" />
      <div class="ef-row">
        <div class="ef-cell"><label>起始年</label><input id="ef-start" type="number" value="${esc(initial.start_year)}" placeholder="如 618（留空=-763）"/></div>
        <div class="ef-cell"><label>终止年</label><input id="ef-end" type="number" value="${esc(initial.end_year)}" placeholder="如 907（留空=1911）"/></div>
      </div>
      <div class="ef-row">
        <div class="ef-cell"><label>朝代</label><select id="ef-dynasty">${
          DYNASTIES.map((d) => `<option ${initial.dynasty === d ? 'selected' : ''}>${d || '（不限）'}</option>`).join('')
        }</select></div>
        <div class="ef-cell"><label>类型</label><select id="ef-type">${
          TYPES.map(([v, t]) => `<option value="${v}" ${initial.type === v ? 'selected' : ''}>${t}</option>`).join('')
        }</select></div>
      </div>
      <label>备注</label><input id="ef-note" value="${esc(initial.note)}" />
      <button id="ef-save">保存</button>
    </div>`;
  const popup = L.popup({ minWidth: 380, maxWidth: 480 }).setLatLng(latlng).setContent(html).openOn(map);

  document.getElementById('ef-save').addEventListener('click', () => {
    const get = (id) => document.getElementById(id).value.trim();
    const name = get('ef-name') || '未命名';
    const start_year = get('ef-start') ? Number(get('ef-start')) : -763;
    const end_year = get('ef-end') ? Number(get('ef-end')) : 1911;
    if (start_year > end_year) { toast('起始年不能晚于终止年'); return; }
    const props = {
      name,
      modern_name: get('ef-modern') || null,
      dynasty: get('ef-dynasty') || null,
      start_year,
      end_year,
      type: get('ef-type'),
      note: get('ef-note') || null,
    };
    Promise.resolve(onSubmit(props))
      .then(() => map.closePopup())
      .catch(() => { /* api.js 已 toast 错误 */ });
  });
}
