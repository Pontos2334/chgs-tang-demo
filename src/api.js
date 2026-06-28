// 后端 API client（原生 fetch）。dev/prod 都走相对 /api（Vite proxy 或后端静态托管）。
import { toast } from './status.js';

async function req(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try { const j = await res.json(); if (j.error) msg = j.error; } catch { /* ignore */ }
    toast(`请求失败：${msg}`);
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

// ---- 自定义点 ----
export const customPoints = {
  list: () => req('/api/custom-points'),
  create: (p) => req('/api/custom-points', { method: 'POST', body: JSON.stringify(p) }),
  update: (id, p) => req(`/api/custom-points/${id}`, { method: 'PUT', body: JSON.stringify(p) }),
  remove: (id) => req(`/api/custom-points/${id}`, { method: 'DELETE' }),
};

// ---- 笔记 ----
export const notes = {
  listByPointKey: (pointKey) => req(`/api/notes?point_key=${encodeURIComponent(pointKey)}`),
  listByCustomPoint: (customPointId) => req(`/api/notes?custom_point_id=${customPointId}`),
  create: (p) => req('/api/notes', { method: 'POST', body: JSON.stringify(p) }),
  update: (id, p) => req(`/api/notes/${id}`, { method: 'PUT', body: JSON.stringify(p) }),
  remove: (id) => req(`/api/notes/${id}`, { method: 'DELETE' }),
};

// ---- 图片 ----
export const images = {
  listByNote: (noteId) => req(`/api/images?note_id=${noteId}`),
  listByCustomPoint: (cpId) => req(`/api/images?custom_point_id=${cpId}`),
  upload: (file, target) => {
    const fd = new FormData();
    fd.append('file', file);
    if (target.noteId != null) fd.append('note_id', target.noteId);
    else if (target.customPointId != null) fd.append('custom_point_id', target.customPointId);
    // multipart 不要手动设 Content-Type，浏览器自动带 boundary
    return req('/api/images', { method: 'POST', body: fd, headers: {} });
  },
  remove: (id) => req(`/api/images/${id}`, { method: 'DELETE' }),
};

// ---- 历史人物（CBDB 子集）----
export const figures = {
  search: (q, dynasty) => req(`/api/figures?q=${encodeURIComponent(q)}${dynasty ? `&dynasty=${encodeURIComponent(dynasty)}` : ''}`),
  get: (id) => req(`/api/figures/${id}`),
  addresses: (id) => req(`/api/figures/${id}/addresses`),
  offices: (id) => req(`/api/figures/${id}/offices`),
  relations: (id) => req(`/api/figures/${id}/relations`),
};
