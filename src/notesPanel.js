import { notes as notesApi, images as imagesApi, validateImage } from './api.js';
import { loadDraft, saveDraft, clearDraft, getDraftVersion, clearDraftIfUnchanged } from './drafts.js';
import { toast } from './status.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fy = (y) => Number(y) < 0 ? '前' + -y : String(y);
const targetOf = (p) => p?._custom && p._id != null ? { custom_point_id: p._id } : p?._fingerprint ? { point_key: p._fingerprint } : null;
const targetKey = (target) => target.custom_point_id != null ? 'custom:' + target.custom_point_id : 'place:' + target.point_key;
const draftKey = (target, id = 'new') => 'note:' + targetKey(target) + ':' + id;
const pendingSaves = new Set();

function inlineError(host, message, retry) {
  host.querySelector(':scope > .inline-error')?.remove();
  if (!message) return;
  const el = document.createElement('div');
  el.className = 'inline-error';
  el.setAttribute('role', 'alert');
  const span = document.createElement('span'); span.textContent = message; el.appendChild(span);
  if (retry) {
    const btn = document.createElement('button'); btn.type = 'button'; btn.textContent = '重试';
    btn.addEventListener('click', retry); el.appendChild(btn);
  }
  host.appendChild(el);
}

async function perform(host, button, label, action) {
  const section = host.closest('.notes-section');
  if (host.dataset.pending === 'true' || section?._busy) return;
  if (section) { section._busy = true; section._version++; }
  host.dataset.pending = 'true'; host.setAttribute('aria-busy', 'true');
  inlineError(host, '');
  const controls = [...(section || host).querySelectorAll('button,input,textarea,select')];
  const disabled = controls.map(el => el.disabled);
  controls.forEach(el => { el.disabled = true; });
  const previous = button?.textContent;
  if (button) button.textContent = label;
  try { await action(); }
  catch (e) {
    inlineError(host, e.message || '操作失败，内容已保留。', () => perform(host, button, label, action));
    const draftState = host.querySelector('.draft-state');
    if (draftState) draftState.textContent = '未能保存到数据库，草稿已保留，可重试。';
  }
  finally {
    controls.forEach((el, i) => { el.disabled = disabled[i]; });
    if (button) button.textContent = previous;
    host.dataset.pending = 'false'; host.removeAttribute('aria-busy');
    if (section) {
      section._busy = false;
      if (!section._loaded && section._loadingVersion !== section._version && section.isConnected) {
        const state = section.querySelector('.notes-state');
        if (state) {
          state.textContent = '笔记列表尚未加载。';
          const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重新加载';
          retry.addEventListener('click', () => loadAndRender(section)); state.appendChild(retry);
        }
      }
    }
  }
}

export function mountNotesSection(bodyEl, properties) {
  bodyEl.querySelector('.notes-section')?.remove();
  const sec = document.createElement('section'); sec.className = 'notes-section learn-block';
  sec._target = targetOf(properties); sec._notes = []; sec._version = 0; sec._loaded = false; sec._collapsed = new Set();
  bodyEl.appendChild(sec);
  if (!sec._target) { sec.textContent = '这个地点暂不能关联笔记。'; return; }
  render(sec);
  loadAndRender(sec);
}

async function loadAndRender(sec) {
  const version = ++sec._version;
  sec._loadingVersion = version;
  const state = sec.querySelector('.notes-state');
  if (state) state.textContent = '正在加载笔记…';
  try {
    const target = sec._target;
    const list = target.custom_point_id != null
      ? await notesApi.listByCustomPoint(target.custom_point_id, { silent: true })
      : await notesApi.listByPointKey(target.point_key, { silent: true });
    if (version !== sec._version || !sec.isConnected) return;
    sec._loadingVersion = null;
    sec._notes = list; sec._loaded = true; render(sec);
  } catch (e) {
    if (!sec.isConnected || version !== sec._version) return;
    sec._loadingVersion = null;
    if (state) state.textContent = '笔记未能加载；仍可输入并保存本地草稿。';
    inlineError(sec, e.message, () => loadAndRender(sec));
  }
}

function formHtml(initial = {}) {
  return '<div class="note-form">'
    + '<label>标题<input class="nf-title" maxlength="200" required placeholder="为这条笔记起个标题" value="' + esc(initial.title) + '"></label>'
    + '<label>正文<textarea class="nf-body" maxlength="100000" placeholder="记下观察、资料或疑问…">' + esc(initial.body) + '</textarea></label>'
    + '<div class="nf-sup"><label>补充起始年<input class="nf-ssy" type="number" step="1" value="' + esc(initial.supplement_start_year) + '"></label>'
    + '<label>补充终止年<input class="nf-sey" type="number" step="1" value="' + esc(initial.supplement_end_year) + '"></label></div>'
    + '<p class="learn-muted">年份可留空，公元前用负数，例如 -221。</p>'
    + '<p class="draft-state" aria-live="polite">输入会自动保存为本地草稿。</p>'
    + '<div class="nf-buttons"><button type="button" class="nf-save">保存笔记</button><button type="button" class="nf-cancel">收起</button><button type="button" class="nf-discard">丢弃草稿</button></div></div>';
}

function readForm(form, trim = false) {
  const value = (sel) => { const v = form.querySelector(sel).value; return trim && sel !== '.nf-body' ? v.trim() : v; };
  return { title: value('.nf-title'), body: value('.nf-body'), supplement_start_year: value('.nf-ssy'), supplement_end_year: value('.nf-sey') };
}
function validateForm(data) {
  if (!data.title) return '请填写笔记标题。';
  if (data.title.length > 200 || data.body.length > 100000) return '标题最多 200 字，正文最多 100000 字。';
  for (const key of ['supplement_start_year', 'supplement_end_year']) {
    if (data[key] === '') data[key] = null;
    else { data[key] = Number(data[key]); if (!Number.isInteger(data[key]) || Math.abs(data[key]) > 9999) return '年份请输入 -9999 到 9999 之间的整数。'; }
  }
  if (data.supplement_start_year != null && data.supplement_end_year != null && data.supplement_start_year > data.supplement_end_year) return '补充起始年不能晚于终止年。';
  return '';
}
function cardHtml(n) {
  const range = n.supplement_start_year != null || n.supplement_end_year != null
    ? '<div class="note-sup">补充时间：' + (n.supplement_start_year != null ? fy(n.supplement_start_year) : '?') + ' – ' + (n.supplement_end_year != null ? fy(n.supplement_end_year) : '?') + '</div>' : '';
  return '<article class="note-card" data-id="' + n.id + '"><div class="note-title">' + esc(n.title) + '</div>' + range
    + '<div class="note-body">' + esc(n.body).split(String.fromCharCode(10)).join('<br>') + '</div>'
    + '<div class="note-images" aria-label="笔记图片"></div><div class="note-actions">'
    + '<button type="button" data-act="edit">编辑</button><button type="button" data-act="del">删除笔记</button>'
    + '<label class="note-upload">添加图片<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-act="upload"></label></div>'
    + '<p class="learn-muted">图片支持 JPG / PNG / WebP / GIF，每张不超过 6 MB，点击可放大。</p></article>';
}

function render(sec) {
  const target = sec._target;
  const fresh = loadDraft(draftKey(target));
  const active = document.activeElement;
  const focused = sec.contains(active) && active.matches('.nf-title,.nf-body,.nf-ssy,.nf-sey')
    ? { id: active.closest('.note-card')?.dataset.id, field: active.className, start: active.selectionStart, end: active.selectionEnd } : null;
  sec.innerHTML = '<div class="learn-block-title">我的笔记 <span class="notes-count">(' + sec._notes.length + ')</span></div>'
    + '<div class="notes-state learn-muted" aria-live="polite"></div><div class="notes-list">'
    + (sec._notes.map(cardHtml).join('') || '<p class="learn-muted">还没有笔记，记录第一条观察吧。</p>') + '</div>'
    + '<details class="notes-new"' + (fresh ? ' open' : '') + '><summary>＋ 新增笔记' + (fresh ? '（已恢复草稿）' : '') + '</summary>' + formHtml(fresh || {}) + '</details>';
  sec.querySelectorAll('.note-card').forEach(card => mountCard(sec, card, sec._notes.find(n => n.id === Number(card.dataset.id))));
  bindForm(sec, sec.querySelector('.notes-new .note-form'), null, fresh != null);
  if (focused) {
    const container = focused.id ? sec.querySelector('.note-card[data-id="' + focused.id + '"]') : sec.querySelector('.notes-new');
    const input = container?.querySelector('.' + focused.field);
    if (input) { input.focus({ preventScroll: true }); if (focused.start != null && input.setSelectionRange) input.setSelectionRange(focused.start, focused.end); }
  }
}

function mountCard(sec, card, note) {
  const target = sec._target, id = note.id;
  const draft = loadDraft(draftKey(target, id));
  if (draft && !sec._collapsed.has(id)) { openEditor(sec, card, note, draft); return; }
  const edit = card.querySelector('[data-act="edit"]');
  if (draft) edit.textContent = '继续编辑（有草稿）';
  edit.addEventListener('click', () => { sec._collapsed.delete(id); openEditor(sec, card, note, loadDraft(draftKey(target, id))); });
  const del = card.querySelector('[data-act="del"]');
  del.addEventListener('click', () => {
    if (!confirm('删除这条笔记及其图片？这个操作不能撤销。')) return;
    perform(card, del, '正在删除…', async () => {
      await notesApi.remove(id, { silent: true }); clearDraft(draftKey(target, id)); sec._collapsed.delete(id);
      sec._notes = sec._notes.filter(item => item.id !== id); render(sec); toast('笔记已删除'); void loadAndRender(sec);
    });
  });
  const upload = card.querySelector('[data-act="upload"]');
  upload.addEventListener('change', () => {
    const file = upload.files?.[0]; if (!file) return;
    const message = validateImage(file);
    if (message) { inlineError(card, message); upload.value = ''; return; }
    perform(card, null, '', async () => {
      const state = card.querySelector('.learn-muted');
      if (state) state.textContent = '图片上传中，请稍候…';
      try {
        await imagesApi.upload(file, { noteId: id }, { silent: true });
        upload.value = ''; toast('图片已上传'); await loadImages(card.querySelector('.note-images'), id);
      } finally {
        if (state) state.textContent = '图片支持 JPG / PNG / WebP / GIF，每张不超过 6 MB，点击可放大。';
      }
    });
  });
  loadImages(card.querySelector('.note-images'), id);
}

function openEditor(sec, card, note, draft) {
  card.innerHTML = formHtml(draft || loadDraft(draftKey(sec._target, note.id)) || note);
  bindForm(sec, card.querySelector('.note-form'), note, Boolean(draft));
}
function bindForm(sec, form, note, restored) {
  const key = draftKey(sec._target, note?.id);
  const status = form.querySelector('.draft-state');
  if (restored) status.textContent = '已恢复本地草稿，尚未提交到数据库。';
  form.addEventListener('input', () => {
    const durable = saveDraft(key, readForm(form));
    status.textContent = durable ? '草稿已自动保存在本机，切换地点或刷新后可恢复。' : '草稿暂存于本页；浏览器存储不可用，刷新前请保存。';
    inlineError(form, '');
  });
  const save = form.querySelector('.nf-save');
  save.title = '保存笔记（Ctrl / ⌘ + Enter）';
  form.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); save.click(); } });
  save.addEventListener('click', () => {
    if (pendingSaves.has(key)) { inlineError(form, '这条笔记正在保存，请完成后再试；继续输入仍会保留草稿。'); return; }
    const invalidYear = [...form.querySelectorAll('input[type=number]')].find(input => input.validity.badInput);
    if (invalidYear) { inlineError(form, '年份请输入完整的整数，或留空。'); invalidYear.focus(); return; }
    const data = readForm(form, true); const error = validateForm(data);
    if (error) { inlineError(form, error); return; }
    perform(form, save, '正在保存…', async () => {
      if (pendingSaves.has(key)) throw new Error('这条笔记正在保存，请完成后再试。');
      pendingSaves.add(key);
      try {
        saveDraft(key, readForm(form)); status.textContent = '正在保存到数据库…';
        const submittedVersion = getDraftVersion(key);
        const saved = note ? await notesApi.update(note.id, data, { silent: true }) : await notesApi.create({ ...sec._target, ...data }, { silent: true });
        clearDraftIfUnchanged(key, submittedVersion); if (note) sec._collapsed.delete(note.id);
        sec._notes = note ? sec._notes.map(item => item.id === note.id ? saved : item) : [...sec._notes, saved];
        status.textContent = '已保存到数据库。'; render(sec); toast('笔记已保存'); void loadAndRender(sec);
      } finally { pendingSaves.delete(key); }
    });
  });
  form.querySelector('.nf-cancel').addEventListener('click', () => {
    if (note) {
      saveDraft(key, readForm(form)); sec._collapsed.add(note.id);
      const card = form.closest('.note-card'); card.outerHTML = cardHtml(note);
      const restored = sec.querySelector('.note-card[data-id="' + note.id + '"]'); mountCard(sec, restored, note);
    }
    else sec.querySelector('.notes-new').open = false;
  });
  form.querySelector('.nf-discard').addEventListener('click', () => {
    if (!confirm('丢弃这个本地草稿？已保存的笔记不会改变。')) return;
    clearDraft(key); if (note) sec._collapsed.delete(note.id); render(sec);
  });
}

function previewImage(im) {
  const dialog = document.createElement('dialog'); dialog.className = 'image-preview'; dialog.setAttribute('aria-label', '笔记图片预览');
  dialog.innerHTML = '<button type="button" class="image-preview-close" aria-label="关闭图片预览">关闭 ×</button><img src="' + esc(im.url) + '" alt="笔记图片原图">';
  document.body.appendChild(dialog);
  dialog.querySelector('button').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  if (dialog.showModal) dialog.showModal();
  else { dialog.remove(); window.open(im.url, '_blank', 'noopener'); }
}
async function loadImages(container, noteId) {
  if (!container) return;
  const version = container._imageVersion = (container._imageVersion || 0) + 1;
  container.setAttribute('aria-busy', 'true');
  try {
    const imgs = await imagesApi.listByNote(noteId, { silent: true });
    if (!container.isConnected || version !== container._imageVersion) return;
    container.innerHTML = imgs.map(im => '<div class="note-img" data-id="' + im.id + '"><button type="button" class="note-img-preview" aria-label="放大图片"><img src="' + esc(im.url) + '" alt="笔记图片" loading="lazy"></button><button type="button" class="note-img-del" aria-label="删除图片" title="删除图片">×</button></div>').join('');
    container.querySelectorAll('.note-img').forEach(el => {
      const im = imgs.find(item => item.id === Number(el.dataset.id));
      el.querySelector('.note-img-preview').addEventListener('click', () => previewImage(im));
      const del = el.querySelector('.note-img-del');
      del.addEventListener('click', () => {
        if (!confirm('删除这张图片？这个操作不能撤销。')) return;
        perform(el, del, '…', async () => { await imagesApi.remove(im.id, { silent: true }); el.remove(); await loadImages(container, noteId); toast('图片已删除'); });
      });
    });
  } catch (e) { if (container.isConnected && version === container._imageVersion) inlineError(container, '图片加载失败：' + e.message, () => loadImages(container, noteId)); }
  finally { if (version === container._imageVersion) container.removeAttribute('aria-busy'); }
}
