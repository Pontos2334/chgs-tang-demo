import L from 'leaflet';
import { toast } from './status.js';
import { getCurrentYear, getCurrentEra, DYNASTIES } from './timeline.js';
import { loadDraft, saveDraft, clearDraft, getDraftVersion, clearDraftIfUnchanged } from './drafts.js';

const pendingSaves = new Set();

const TYPES = [['县', '县'], ['county', '县（旧标注）'], ['州', '州'], ['prefecture', '州 / 府'], ['郡', '郡'], ['城', '城'], ['羁縻州', '羁縻州'], ['羁縻县', '羁縻县'], ['赕', '赕'], ['部', '部'], ['诏', '诏'], ['国', '国'], ['capital', '都城']];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function openPointForm({ map, latlng, initial = {}, onSubmit }) {
  const key = initial._id != null ? 'point:' + initial._id : 'point:new';
  if (pendingSaves.has(key)) { toast('这个地点正在保存，请完成后再打开草稿。'); return null; }
  const draft = loadDraft(key);
  const year = getCurrentYear();
  const era = DYNASTIES.find(d => d.name === getCurrentEra());
  const p = draft?.props || (initial._id != null ? initial : { start_year: year, end_year: (era?.end || 1912) - 1, dynasty: era?.name || '', type: '县', ...initial });
  const location = draft?.latlng || { lat: latlng.lat, lng: latlng.lng };
  const form = document.createElement('form'); form.className = 'editor-form';
  form.innerHTML = '<label for="ef-name">古地名（必填）</label><input id="ef-name" maxlength="200" required value="' + esc(p.name) + '">'
    + '<label for="ef-modern">今地</label><input id="ef-modern" maxlength="500" value="' + esc(p.modern_name) + '">'
    + '<div class="ef-row"><div class="ef-cell"><label for="ef-start">起始年</label><input id="ef-start" type="number" required min="-763" max="1911" step="1" value="' + esc(p.start_year) + '"></div>'
    + '<div class="ef-cell"><label for="ef-end">终止年</label><input id="ef-end" type="number" required min="-763" max="1911" step="1" value="' + esc(p.end_year) + '"></div></div>'
    + '<p>公元前用负数；支持 -763 至 1911 年。</p>'
    + '<div class="ef-row"><div class="ef-cell"><label for="ef-dynasty">朝代</label><select id="ef-dynasty"><option value="">（不限）</option>'
    + DYNASTIES.map(d => '<option value="' + esc(d.name) + '"' + (p.dynasty === d.name ? ' selected' : '') + '>' + esc(d.name) + '</option>').join('') + '</select></div>'
    + '<div class="ef-cell"><label for="ef-type">类型</label><select id="ef-type">'
    + TYPES.map(([value, text]) => '<option value="' + esc(value) + '"' + (p.type === value ? ' selected' : '') + '>' + esc(text) + '</option>').join('') + '</select></div></div>'
    + '<label for="ef-note">备注</label><textarea id="ef-note" maxlength="10000">' + esc(p.note) + '</textarea>'
    + '<p class="draft-state" aria-live="polite">' + (draft ? '已恢复未保存的地点草稿。' : '新地点默认从当前年份开始，输入自动保存草稿。') + '</p>'
    + '<div class="inline-error" role="alert" hidden></div>'
    + '<div class="ef-buttons"><button id="ef-save" type="submit">保存地点</button><button type="button" id="ef-cancel">收起并保留草稿</button><button type="button" id="ef-discard">丢弃草稿</button></div>';
  const width = Math.max(180, Math.min(400, window.innerWidth - 80));
  const popup = L.popup({ minWidth: Math.min(280, width), maxWidth: width, closeOnClick: false }).setLatLng(location).setContent(form).openOn(map);
  window.dispatchEvent(new CustomEvent('point:form'));
  const get = id => form.querySelector('#' + id).value;
  const read = () => ({ name: get('ef-name'), modern_name: get('ef-modern'), start_year: get('ef-start'), end_year: get('ef-end'), dynasty: get('ef-dynasty'), type: get('ef-type'), note: get('ef-note') });
  const state = form.querySelector('.draft-state');
  const error = form.querySelector('.inline-error');
  const persist = () => {
    const durable = saveDraft(key, { props: read(), latlng: location });
    state.textContent = durable ? '地点草稿已自动保存在本机，可从编辑页恢复。' : '草稿暂存于本页，刷新前请保存。';
  };
  form.addEventListener('input', () => { persist(); error.hidden = true; });
  form.addEventListener('change', persist);
  form.querySelector('#ef-cancel').addEventListener('click', () => { persist(); map.closePopup(popup); toast('地点草稿已保留'); });
  form.querySelector('#ef-discard').addEventListener('click', () => {
    if (!confirm('丢弃尚未保存的地点草稿？')) return;
    clearDraft(key); map.closePopup(popup);
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (form.dataset.pending === 'true' || pendingSaves.has(key)) return;
    const props = read(); props.name = props.name.trim();
    props.start_year = Number(props.start_year); props.end_year = Number(props.end_year);
    let message = '';
    if (!props.name) message = '请填写古地名。';
    else if (!Number.isInteger(props.start_year) || !Number.isInteger(props.end_year) || props.start_year < -763 || props.end_year > 1911 || props.start_year > props.end_year) message = '起止年份须为 -763 至 1911 之间的整数，且起始不晚于终止。';
    if (message) { error.textContent = message; error.hidden = false; return; }
    props.modern_name = props.modern_name.trim() || null; props.note = props.note.trim() || null; props.dynasty ||= null;
    persist(); const submittedVersion = getDraftVersion(key); pendingSaves.add(key); form.dataset.pending = 'true'; form.setAttribute('aria-busy', 'true');
    const controls = [...form.querySelectorAll('button,input,textarea,select')]; controls.forEach(el => { el.disabled = true; });
    const save = form.querySelector('#ef-save'); save.textContent = '正在保存…'; error.hidden = true;
    try {
      await onSubmit(props, location); clearDraftIfUnchanged(key, submittedVersion); if (popup.isOpen()) map.closePopup(popup);
    } catch (err) {
      error.textContent = (err.message || '保存失败。') + ' 草稿仍保留，请重试。'; error.hidden = false; state.textContent = '未能保存到数据库，草稿已保留。';
    } finally {
      pendingSaves.delete(key); form.dataset.pending = 'false'; form.removeAttribute('aria-busy'); controls.forEach(el => { el.disabled = false; }); save.textContent = '保存地点';
    }
  });
  form.querySelector('#ef-name').focus();
  return popup;
}
