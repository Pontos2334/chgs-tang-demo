// Shared request client. API methods accept { signal, timeoutMs, silent } last.
import { toast } from './status.js';

export class ApiError extends Error {
  constructor(message, { status, cause, name = 'ApiError' } = {}) {
    super(message, { cause });
    this.name = name;
    if (status != null) this.status = status;
  }
}

export async function req(path, options = {}) {
  const { signal, timeoutMs = 20000, silent = false, headers = {}, ...fetchOptions } = options;
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  try {
    const multipart = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;
    const res = await fetch(path, { ...fetchOptions, signal: controller.signal,
      headers: { ...(!multipart && fetchOptions.body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    });
    if (!res.ok) {
      let message = res.status >= 500 ? '服务暂时异常，请稍后重试。' : '请求失败（' + res.status + '）';
      try { const body = await res.json(); if (typeof body.error === 'string' && !['Internal Server Error', 'Bad Request', 'Not Found'].includes(body.error)) message = body.error; } catch { /* retain status */ }
      throw new ApiError(message, { status: res.status });
    }
    if (res.status === 204) return null;
    return await res.json();
  } catch (cause) {
    if (signal?.aborted && !timedOut) {
      throw new ApiError('请求已取消', { cause, name: 'AbortError' });
    }
    const error = timedOut ? new ApiError('请求超时，请检查服务后重试；保存操作请先确认是否已成功。', { cause, name: 'TimeoutError' })
      : cause instanceof TypeError ? new ApiError('无法连接服务，请检查网络及本地后端是否正在运行。', { cause }) : cause;
    if (!silent) toast(error.message || '请求失败，请稍后重试');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

const json = (method, data, options) => ({ ...options, method, body: JSON.stringify(data) });
export const customPoints = {
  list: (options) => req('/api/custom-points', options),
  create: (p, options) => req('/api/custom-points', json('POST', p, options)),
  update: (id, p, options) => req('/api/custom-points/' + id, json('PUT', p, options)),
  remove: (id, options) => req('/api/custom-points/' + id, { ...options, method: 'DELETE' }),
};
export const notes = {
  listByPointKey: (key, options) => req('/api/notes?point_key=' + encodeURIComponent(key), options),
  listByCustomPoint: (id, options) => req('/api/notes?custom_point_id=' + id, options),
  create: (p, options) => req('/api/notes', json('POST', p, options)),
  update: (id, p, options) => req('/api/notes/' + id, json('PUT', p, options)),
  remove: (id, options) => req('/api/notes/' + id, { ...options, method: 'DELETE' }),
};
export const MAX_IMAGE_SIZE = 6 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export function validateImage(file) {
  if (!file || !IMAGE_TYPES.includes(file.type)) return '请选择 JPG、PNG、WebP 或 GIF 图片。';
  if (!file.size) return '不能上传空图片。';
  if (file.size > MAX_IMAGE_SIZE) return '图片不能超过 6 MB，请压缩后再上传。';
  return '';
}
export const images = {
  listByNote: (id, options) => req('/api/images?note_id=' + id, options),
  listByCustomPoint: (id, options) => req('/api/images?custom_point_id=' + id, options),
  upload: (file, target, options) => {
    const message = validateImage(file);
    if (message) return Promise.reject(new Error(message));
    const fd = new FormData();
    if (target.noteId != null) fd.append('note_id', target.noteId);
    else if (target.customPointId != null) fd.append('custom_point_id', target.customPointId);
    fd.append('file', file);
    return req('/api/images', { ...options, method: 'POST', body: fd });
  },
  remove: (id, options) => req('/api/images/' + id, { ...options, method: 'DELETE' }),
};
export const figures = {
  search: (q, dynasty, options = {}) => {
    const { offset, limit, page, paginated, ...requestOptions } = options;
    const query = new URLSearchParams({ q });
    if (dynasty) query.set('dynasty', dynasty);
    if (offset != null) query.set('offset', String(offset));
    if (limit != null) query.set('limit', String(limit));
    if (page || paginated) query.set('page', '1');
    return req('/api/figures?' + query, requestOptions);
  },
  get: (id, options) => req('/api/figures/' + id, options),
  addresses: (id, options) => req('/api/figures/' + id + '/addresses', options),
  offices: (id, options) => req('/api/figures/' + id + '/offices', options),
  relations: (id, options = {}) => {
    const { offset, limit, ...requestOptions } = options;
    const query = new URLSearchParams();
    if (offset != null) query.set('offset', String(offset));
    if (limit != null) query.set('limit', String(limit));
    return req('/api/figures/' + id + '/relations' + (query.size ? '?' + query : ''), requestOptions);
  },
};
