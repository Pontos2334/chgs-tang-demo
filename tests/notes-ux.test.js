import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { req, ApiError, images, figures, validateImage, MAX_IMAGE_SIZE } from '../src/api.js';
import { loadDraft, saveDraft, clearDraft, getDraftVersion, clearDraftIfUnchanged } from '../src/drafts.js';

const originalFetch = globalThis.fetch;
const originalStorage = globalThis.localStorage;
let app, db, testRoot;
const oldDbPath = process.env.CHGS_DB_PATH;
const oldUploads = process.env.CHGS_UPLOADS_DIR;

before(async () => {
  testRoot = await mkdtemp(join(tmpdir(), 'chgs-notes-ux-'));
  process.env.CHGS_DB_PATH = join(testRoot, 'test.db');
  process.env.CHGS_UPLOADS_DIR = join(testRoot, 'uploads');
  const [{ default: Fastify }, { default: multipart }, cp, notes, imgs, database] = await Promise.all([
    import('../backend/node_modules/fastify/fastify.js'),
    import('../backend/node_modules/@fastify/multipart/index.js'),
    import('../backend/routes/custom-points.js'),
    import('../backend/routes/notes.js'),
    import('../backend/routes/images.js'),
    import('../backend/db.js'),
  ]);
  db = database.db;
  app = Fastify({ logger: false });
  app.register(multipart);
  app.register(cp.default, { prefix: '/api' });
  app.register(notes.default, { prefix: '/api' });
  app.register(imgs.default, { prefix: '/api' });
  await app.ready();
});

after(async () => {
  globalThis.fetch = originalFetch;
  if (originalStorage === undefined) delete globalThis.localStorage; else globalThis.localStorage = originalStorage;
  await app?.close();
  db?.close();
  if (oldDbPath === undefined) delete process.env.CHGS_DB_PATH; else process.env.CHGS_DB_PATH = oldDbPath;
  if (oldUploads === undefined) delete process.env.CHGS_UPLOADS_DIR; else process.env.CHGS_UPLOADS_DIR = oldUploads;
  if (testRoot) await rm(testRoot, { recursive: true, force: true });
});

function memoryStorage() {
  const entries = new Map();
  return { entries, getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) };
}

test('drafts restore, clear and keep the newest edit when persistent storage is full', () => {
  const storage = memoryStorage(); globalThis.localStorage = storage;
  storage.setItem('chgs:draft:v1:restored-note', JSON.stringify({ data: { body: '恢复的正文' } }));
  assert.deepEqual(loadDraft('restored-note'), { body: '恢复的正文' });
  assert.equal(saveDraft('new-note', { body: '旧正文' }), true);
  storage.setItem = () => { throw new Error('quota full'); };
  assert.equal(saveDraft('new-note', { body: '最新修改' }), false);
  assert.deepEqual(loadDraft('new-note'), { body: '最新修改' });
  clearDraft('new-note');
  assert.equal(loadDraft('new-note'), null);
  globalThis.localStorage = { getItem() { throw new Error('unavailable'); }, setItem() { throw new Error('unavailable'); }, removeItem() { throw new Error('unavailable'); } };
  assert.equal(saveDraft('private-note', { title: '隐私模式草稿' }), false);
  assert.deepEqual(loadDraft('private-note'), { title: '隐私模式草稿' });
  clearDraft('private-note');
  assert.equal(loadDraft('private-note'), null);
});

test('an older completed save retains a newer draft, including memory-only edits', async () => {
  const storage = memoryStorage(); globalThis.localStorage = storage;
  const key = 'race:note';
  saveDraft(key, { title: '提交的 A' });
  const submittedVersion = getDraftVersion(key);
  let complete;
  const response = new Promise(resolve => { complete = resolve; });
  const saved = response.then(() => clearDraftIfUnchanged(key, submittedVersion));
  storage.setItem = () => { throw new Error('quota full'); };
  assert.equal(saveDraft(key, { title: '随后编辑的 B' }), false);
  complete();
  assert.equal(await saved, false);
  assert.deepEqual(loadDraft(key), { title: '随后编辑的 B' });
  const latestVersion = getDraftVersion(key);
  assert.equal(clearDraftIfUnchanged(key, latestVersion), true);
  assert.equal(loadDraft(key), null);
});

test('successful unchanged saves clear only their own draft version', () => {
  globalThis.localStorage = memoryStorage();
  saveDraft('race:point', { props: { name: 'A' } });
  const version = getDraftVersion('race:point');
  saveDraft('unrelated:note', { title: '另一地点' });
  assert.equal(clearDraftIfUnchanged('race:point', version), true);
  assert.equal(loadDraft('race:point'), null);
  assert.deepEqual(loadDraft('unrelated:note'), { title: '另一地点' });
  assert.equal(clearDraftIfUnchanged('race:point', version), false);
});

test('discarding and reopening a draft invalidates an earlier save version', () => {
  globalThis.localStorage = memoryStorage();
  const key = 'race:reopened-point';
  saveDraft(key, { props: { name: '原草稿' } });
  const oldVersion = getDraftVersion(key);
  clearDraft(key);
  saveDraft(key, { props: { name: '重新开始的草稿' } });
  assert.equal(clearDraftIfUnchanged(key, oldVersion), false);
  assert.deepEqual(loadDraft(key), { props: { name: '重新开始的草稿' } });
  clearDraft(key);
});

test('request client exposes HTTP errors and readable network failures', async () => {
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: '标题不能为空' }), { status: 400 });
    await assert.rejects(req('/api/notes', { silent: true }), error => error instanceof ApiError && error.status === 400 && error.message === '标题不能为空');
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    await assert.rejects(req('/api/notes', { silent: true }), /无法连接服务/);
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Internal Server Error' }), { status: 500 });
    await assert.rejects(req('/api/notes', { silent: true }), /服务暂时异常/);
    globalThis.fetch = async () => new Response(null, { status: 204 });
    assert.equal(await req('/api/notes/1', { silent: true, method: 'DELETE' }), null);
  } finally { globalThis.fetch = originalFetch; }
});

test('request timeout differs from caller cancellation and both abort fetch', async () => {
  const abortableFetch = (_path, { signal }) => new Promise((_resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true });
  });
  try {
    globalThis.fetch = abortableFetch;
    await assert.rejects(req('/api/notes', { timeoutMs: 5, silent: true }), error => error.name === 'TimeoutError' && /确认是否已成功/.test(error.message));
    const controller = new AbortController();
    const request = req('/api/notes', { signal: controller.signal });
    controller.abort();
    await assert.rejects(request, { name: 'AbortError' });
    await assert.rejects(req('/api/notes', { signal: controller.signal }), { name: 'AbortError' });
  } finally { globalThis.fetch = originalFetch; }
});

test('upload sends target before file and leaves multipart headers to the browser', async () => {
  try {
    let captured;
    globalThis.fetch = async (url, options) => { captured = { url, options }; return new Response('{}', { status: 201 }); };
    const file = new File(['image'], 'image.png', { type: 'image/png' });
    await images.upload(file, { noteId: 2 }, { silent: true });
    assert.equal(captured.url, '/api/images');
    assert.deepEqual([...captured.options.body.keys()], ['note_id', 'file']);
    assert.equal(captured.options.body.get('note_id'), '2');
    assert.equal(captured.options.headers['Content-Type'], undefined);
    assert.match(validateImage({ type: 'image/svg+xml', size: 30 }), /请选择/);
    assert.match(validateImage({ type: 'image/png', size: 0 }), /空图片/);
    assert.match(validateImage({ type: 'image/png', size: MAX_IMAGE_SIZE + 1 }), /6 MB/);
    assert.equal(validateImage(file), '');
  } finally { globalThis.fetch = originalFetch; }
});

test('figure pagination and cancellation options retain the agreed API contract', async () => {
  try {
    let captured;
    const controller = new AbortController();
    globalThis.fetch = async (url, options) => { captured = { url, options }; return new Response('{}'); };
    await figures.search('李白', '唐', { page: true, offset: 100, limit: 50, signal: controller.signal });
    const query = new URL(captured.url, 'http://test').searchParams;
    assert.equal(query.get('q'), '李白'); assert.equal(query.get('page'), '1'); assert.equal(query.get('offset'), '100'); assert.equal(query.get('limit'), '50');
    assert.equal(captured.options.page, undefined); assert.equal(captured.options.offset, undefined);
    assert.equal(captured.options.signal.aborted, false);
    await figures.search('杜甫', null, { paginated: true });
    assert.equal(new URL(captured.url, 'http://test').searchParams.get('page'), '1');
    await figures.relations(1, { offset: 50 });
    assert.equal(captured.url, '/api/figures/1/relations?offset=50');
  } finally { globalThis.fetch = originalFetch; }
});

const validPoint = { name: '测试县', modern_name: '测试今地', dynasty: '唐', start_year: 618, end_year: 907, type: '县', lng: 108.9, lat: 34.2 };
async function createPoint(extra = {}) {
  const response = await app.inject({ method: 'POST', url: '/api/custom-points', payload: { ...validPoint, ...extra } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().properties._id;
}
async function createNote(extra = {}) {
  const response = await app.inject({ method: 'POST', url: '/api/notes', payload: { point_key: 'test:fingerprint', title: '测试笔记', body: '测试正文', supplement_start_year: 700, supplement_end_year: 750, ...extra } });
  assert.equal(response.statusCode, 201, response.body);
  return response.json().id;
}

test('point validation rejects invalid fields and validates merged year edits', async () => {
  for (const change of [{ name: '  ' }, { start_year: '' }, { start_year: 800, end_year: 700 }, { lat: 91 }, { lng: null }, { type: 'unknown' }, { dynasty: 'unknown' }]) {
    const response = await app.inject({ method: 'POST', url: '/api/custom-points', payload: { ...validPoint, ...change } });
    assert.equal(response.statusCode, 400, JSON.stringify(change)); assert.ok(response.json().error);
  }
  const id = await createPoint({ dynasty: '（不限）' });
  const response = await app.inject({ method: 'PUT', url: '/api/custom-points/' + id, payload: { name: '更新后的县' } });
  assert.equal(response.statusCode, 200); assert.equal(response.json().properties.dynasty, null); assert.equal(response.json().properties.start_year, 618);
  const invalid = await app.inject({ method: 'PUT', url: '/api/custom-points/' + id, payload: { start_year: 1000 } });
  assert.equal(invalid.statusCode, 400);
  const missing = await app.inject({ method: 'PUT', url: '/api/custom-points/999999', payload: { name: '不存在' } });
  assert.equal(missing.statusCode, 404);
});

test('notes require one valid target and preserve unaffected fields on update', async () => {
  const id = await createNote();
  for (const payload of [{ title: '  ', point_key: 'x' }, { title: 'n' }, { title: 'n', point_key: 'x', custom_point_id: 1 }, { title: 'n', custom_point_id: 999999 }, { title: 'n', point_key: 'x', supplement_start_year: 900, supplement_end_year: 800 }]) {
    const response = await app.inject({ method: 'POST', url: '/api/notes', payload }); assert.equal(response.statusCode, 400, JSON.stringify(payload));
  }
  const changed = await app.inject({ method: 'PUT', url: '/api/notes/' + id, payload: { title: '只更新标题' } });
  assert.equal(changed.statusCode, 200, changed.body); assert.equal(changed.json().body, '测试正文'); assert.equal(changed.json().supplement_start_year, 700);
  const invalid = await app.inject({ method: 'PUT', url: '/api/notes/' + id, payload: { supplement_start_year: 800 } });
  assert.equal(invalid.statusCode, 400);
  const missing = await app.inject({ method: 'PUT', url: '/api/notes/999999', payload: { title: '不存在' } });
  assert.equal(missing.statusCode, 404);
});

function multipartImage({ noteId, pointId, mime = 'image/png', bytes = Buffer.from('89504e470d0a1a0a', 'hex'), fileFirst = false, delayedFields = false, extraFile = false }) {
  const boundary = 'chgs-ux-test-boundary';
  const fields = [];
  if (noteId != null) fields.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="note_id"\r\n\r\n' + noteId + '\r\n'));
  if (pointId != null) fields.push(Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="custom_point_id"\r\n\r\n' + pointId + '\r\n'));
  const file = Buffer.concat([Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="original.svg"\r\nContent-Type: ' + mime + '\r\n\r\n'), bytes, Buffer.from('\r\n')]);
  const body = Buffer.concat([...(fileFirst ? [file, ...fields] : [...fields, file]), ...(extraFile ? [file] : []), Buffer.from('--' + boundary + '--\r\n')]);
  const chunks = [];
  for (let at = 0; at < body.length; at += 1024) chunks.push(body.subarray(at, at + 1024));
  const delayed = async function* () {
    const split = file.length + Buffer.byteLength('--' + boundary + '\r\n');
    yield body.subarray(0, split); await delay(20); yield body.subarray(split);
  };
  return { method: 'POST', url: '/api/images', headers: { 'content-type': 'multipart/form-data; boundary=' + boundary }, payload: delayedFields ? Readable.from(delayed()) : Readable.from(chunks) };
}

test('file-first chunked uploads resolve their target, canonicalize filename and clean up', async () => {
  const noteId = await createNote();
  const response = await app.inject(multipartImage({ noteId, fileFirst: true, delayedFields: true }));
  assert.equal(response.statusCode, 201, response.body);
  const image = response.json(); assert.equal(image.note_id, noteId); assert.ok(image.filename.endsWith('.png'));
  const path = join(testRoot, image.url);
  assert.equal((await readFile(path)).length, 8);
  const listed = await app.inject('/api/images?note_id=' + noteId); assert.equal(listed.json().length, 1);
  const deletion = await app.inject({ method: 'DELETE', url: '/api/notes/' + noteId }); assert.equal(deletion.statusCode, 200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM images WHERE note_id=?').get(noteId).n, 0);
  await assert.rejects(access(path));
});

test('image uploads report unsupported, empty, oversized and missing targets', async () => {
  const noteId = await createNote();
  for (const [change, status] of [[{ mime: 'image/svg+xml' }, 415], [{ bytes: Buffer.alloc(0) }, 400], [{ bytes: Buffer.alloc(MAX_IMAGE_SIZE + 1) }, 413], [{ noteId: 999999 }, 400]]) {
    const response = await app.inject(multipartImage({ noteId, ...change })); assert.equal(response.statusCode, status, response.body); assert.ok(response.json().error);
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM images WHERE note_id=?').get(noteId).n, 0);
  const multiple = await app.inject(multipartImage({ noteId, extraFile: true }));
  assert.equal(multiple.statusCode, 400, multiple.body); assert.match(multiple.json().error, /一张/);
});

test('deleting a point cascades notes and removes directly and indirectly attached files', async () => {
  const pointId = await createPoint();
  const noteId = await createNote({ point_key: undefined, custom_point_id: pointId });
  const direct = await app.inject(multipartImage({ pointId }));
  const indirect = await app.inject(multipartImage({ noteId }));
  assert.equal(direct.statusCode, 201, direct.body); assert.equal(indirect.statusCode, 201, indirect.body);
  const paths = [direct.json(), indirect.json()].map(im => join(testRoot, im.url));
  const response = await app.inject({ method: 'DELETE', url: '/api/custom-points/' + pointId }); assert.equal(response.statusCode, 200);
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes WHERE custom_point_id=?').get(pointId).n, 0);
  for (const path of paths) await assert.rejects(access(path));
});
