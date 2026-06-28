// 笔记 + 图片 UI：挂到 learning-panel 的 renderPlace 末尾。
// 按 properties._fingerprint（历史点）或 properties._id（自定义点）拉取/保存笔记；
// 每条笔记下可上传图片（挂 note_id）。纯文本正文（MVP）。
import { notes as notesApi, images as imagesApi } from './api.js';
import { toast } from './status.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}
function fy(y) { return Number(y) < 0 ? `前${-y}` : `${y}`; }

/** 由 properties 推断笔记挂载目标（历史点指纹 / 自定义点 id） */
function targetOf(p) {
  if (p && p._id != null && p._custom) return { custom_point_id: p._id };
  if (p && p._fingerprint) return { point_key: p._fingerprint };
  return null;
}

/** 在 learning-panel bodyEl 末尾挂载「我的笔记」区块 */
export function mountNotesSection(bodyEl, properties) {
  bodyEl.querySelector('.notes-section')?.remove();
  const sec = document.createElement('div');
  sec.className = 'notes-section learn-block';
  sec.innerHTML = `<div class="learn-block-title">📝 我的笔记</div><div class="notes-state learn-muted">加载中…</div>`;
  bodyEl.appendChild(sec);
  loadAndRender(sec, properties);
}

async function loadAndRender(sec, properties) {
  const target = targetOf(properties);
  const state = sec.querySelector('.notes-state');
  if (!target) { state.textContent = '该地点暂无法关联笔记。'; return; }
  let list = [];
  try {
    list = target.custom_point_id != null
      ? await notesApi.listByCustomPoint(target.custom_point_id)
      : await notesApi.listByPointKey(target.point_key);
  } catch (e) { state.textContent = '加载笔记失败'; return; }
  render(sec, properties, target, list);
}

function render(sec, properties, target, list) {
  const cards = list.map(noteCardHtml).join('');
  sec.innerHTML = `
    <div class="learn-block-title">📝 我的笔记 <span class="notes-count">(${list.length})</span></div>
    <div class="notes-list">${cards || '<p class="learn-muted">还没有笔记，新增第一条吧。</p>'}</div>
    <details class="notes-new"><summary>+ 新增笔记</summary>${noteFormHtml()}</details>`;
  bindCards(sec, properties, target, list);
  bindNewForm(sec, properties, target);
  // 每条笔记单独加载图片
  sec.querySelectorAll('.note-card').forEach((card) => {
    loadImages(card.querySelector('.note-images'), Number(card.dataset.id));
  });
}

function noteCardHtml(n) {
  const sup = (n.supplement_start_year != null || n.supplement_end_year != null)
    ? `<div class="note-sup">补充时间：${n.supplement_start_year != null ? fy(n.supplement_start_year) : '?'} – ${n.supplement_end_year != null ? fy(n.supplement_end_year) : '?'}</div>` : '';
  return `<div class="note-card" data-id="${n.id}">
    <div class="note-title">${esc(n.title)}</div>${sup}
    <div class="note-body">${esc(n.body).replace(/\n/g, '<br>')}</div>
    <div class="note-images" data-id="${n.id}"></div>
    <div class="note-actions">
      <button data-act="edit">编辑</button>
      <button data-act="del">删除</button>
      <label class="note-upload">＋图<input type="file" accept="image/*" data-act="upload" hidden></label>
    </div>
  </div>`;
}

function noteFormHtml(initial = {}) {
  return `<div class="note-form">
    <input class="nf-title" placeholder="标题" value="${esc(initial.title)}">
    <textarea class="nf-body" placeholder="正文（支持换行）">${esc(initial.body)}</textarea>
    <div class="nf-sup">
      <input class="nf-ssy" type="number" placeholder="补充起始年" value="${initial.supplement_start_year ?? ''}">
      <span>–</span>
      <input class="nf-sey" type="number" placeholder="补充终止年" value="${initial.supplement_end_year ?? ''}">
    </div>
    <div class="nf-buttons"><button class="nf-save">保存</button><button class="nf-cancel">取消</button></div>
  </div>`;
}

function readForm(form) {
  const get = (sel) => form.querySelector(sel).value.trim();
  const title = get('.nf-title');
  const body = get('.nf-body');
  const ssy = get('.nf-ssy');
  const sey = get('.nf-sey');
  return {
    title, body,
    supplement_start_year: ssy ? Number(ssy) : null,
    supplement_end_year: sey ? Number(sey) : null,
  };
}

function bindCards(sec, properties, target, list) {
  sec.querySelectorAll('.note-card').forEach((card) => {
    const id = Number(card.dataset.id);
    const note = list.find((n) => n.id === id);
    card.querySelector('[data-act="del"]').addEventListener('click', async () => {
      if (!confirm('删除这条笔记及其图片？')) return;
      await notesApi.remove(id);
      toast('已删除');
      loadAndRender(sec, properties);
    });
    card.querySelector('[data-act="edit"]').addEventListener('click', () => {
      card.innerHTML = noteFormHtml(note);
      card.querySelector('.nf-save').addEventListener('click', async () => {
        const data = readForm(card);
        if (!data.title) { toast('标题必填'); return; }
        await notesApi.update(id, data);
        toast('已更新');
        loadAndRender(sec, properties);
      });
      card.querySelector('.nf-cancel').addEventListener('click', () => loadAndRender(sec, properties));
    });
    const fileInput = card.querySelector('[data-act="upload"]');
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files[0];
      if (!f) return;
      try {
        await imagesApi.upload(f, { noteId: id });
        toast('图片已上传');
        loadImages(card.querySelector('.note-images'), id);
      } catch (e) { /* api.js 已 toast */ }
      fileInput.value = '';
    });
  });
}

function bindNewForm(sec, properties, target) {
  const form = sec.querySelector('.notes-new .note-form');
  if (!form) return;
  form.querySelector('.nf-save').addEventListener('click', async () => {
    const data = readForm(form);
    if (!data.title) { toast('标题必填'); return; }
    await notesApi.create({ ...target, ...data });
    toast('笔记已保存');
    sec.querySelector('.notes-new').open = false;
    loadAndRender(sec, properties);
  });
  form.querySelector('.nf-cancel').addEventListener('click', () => {
    sec.querySelector('.notes-new').open = false;
  });
}

async function loadImages(container, noteId) {
  if (!container) return;
  let imgs = [];
  try { imgs = await imagesApi.listByNote(noteId); }
  catch (e) { return; }
  if (!imgs.length) { container.innerHTML = ''; return; }
  container.innerHTML = imgs.map((im) => `
    <div class="note-img" data-id="${im.id}">
      <img src="${esc(im.url)}" alt="" loading="lazy">
      <button class="note-img-del" title="删除图片">×</button>
    </div>`).join('');
  container.querySelectorAll('.note-img').forEach((el) => {
    el.querySelector('.note-img-del').addEventListener('click', async () => {
      await imagesApi.remove(Number(el.dataset.id));
      loadImages(container, noteId);
    });
  });
}
