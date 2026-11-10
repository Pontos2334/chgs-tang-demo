import { db } from '../db.js';
import { deleteFilesOfImages } from './images.js';

const positiveId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
function rowOut(r) { return { ...r }; }
function validateNote(b) {
  if (typeof b.title !== 'string' || !b.title.trim() || b.title.trim().length > 200) return '笔记标题必填，且不能超过 200 字。';
  if (typeof b.body !== 'string' || b.body.length > 100000) return '笔记正文不能超过 100000 字。';
  for (const key of ['supplement_start_year', 'supplement_end_year']) {
    if (b[key] != null && (!Number.isInteger(Number(b[key])) || Math.abs(Number(b[key])) > 9999 || b[key] === '')) return '补充年份须为 -9999 到 9999 之间的整数。';
  }
  if (b.supplement_start_year != null && b.supplement_end_year != null && Number(b.supplement_start_year) > Number(b.supplement_end_year)) return '补充起始年不能晚于终止年。';
  return '';
}
function normalized(b) {
  return { title: b.title.trim(), body: b.body, ssy: b.supplement_start_year == null ? null : Number(b.supplement_start_year), sey: b.supplement_end_year == null ? null : Number(b.supplement_end_year) };
}

export default async function notesRoutes(app) {
  app.get('/notes', async (req, reply) => {
    const { point_key, custom_point_id } = req.query;
    if (point_key) return db.prepare('SELECT * FROM notes WHERE point_key = ? ORDER BY id').all(String(point_key)).map(rowOut);
    if (custom_point_id) {
      if (!positiveId(custom_point_id)) return reply.code(400).send({ error: '地点编号无效。' });
      return db.prepare('SELECT * FROM notes WHERE custom_point_id = ? ORDER BY id').all(Number(custom_point_id)).map(rowOut);
    }
    return [];
  });
  app.post('/notes', async (req, reply) => {
    const b = { body: '', supplement_start_year: null, supplement_end_year: null, ...req.body };
    const hasKey = typeof b.point_key === 'string' && b.point_key.trim().length > 0;
    const hasCp = b.custom_point_id != null;
    if (hasKey === hasCp) return reply.code(400).send({ error: '必须且只能关联一个历史地点或自定义地点。' });
    if (hasKey && b.point_key.length > 1000) return reply.code(400).send({ error: '地点关联标识过长。' });
    if (hasCp && (!positiveId(b.custom_point_id) || !db.prepare('SELECT 1 FROM custom_points WHERE id = ?').get(Number(b.custom_point_id)))) return reply.code(400).send({ error: '关联的自定义地点不存在。' });
    const error = validateNote(b);
    if (error) return reply.code(400).send({ error });
    const info = db.prepare('INSERT INTO notes (point_key,custom_point_id,title,body,supplement_start_year,supplement_end_year) VALUES (@point_key,@custom_point_id,@title,@body,@ssy,@sey)')
      .run({ point_key: hasKey ? b.point_key : null, custom_point_id: hasCp ? Number(b.custom_point_id) : null, ...normalized(b) });
    return reply.code(201).send(rowOut(db.prepare('SELECT * FROM notes WHERE id = ?').get(info.lastInsertRowid)));
  });
  app.put('/notes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!positiveId(id)) return reply.code(400).send({ error: '笔记编号无效。' });
    const previous = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    if (!previous) return reply.code(404).send({ error: '这条笔记已不存在，请刷新。' });
    const body = req.body || {};
    const b = { ...previous };
    for (const key of ['title', 'body', 'supplement_start_year', 'supplement_end_year']) if (Object.hasOwn(body, key)) b[key] = body[key];
    const error = validateNote(b); if (error) return reply.code(400).send({ error });
    db.prepare('UPDATE notes SET title=@title,body=@body,supplement_start_year=@ssy,supplement_end_year=@sey WHERE id=@id').run({ id, ...normalized(b) });
    return rowOut(db.prepare('SELECT * FROM notes WHERE id=?').get(id));
  });
  app.delete('/notes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!positiveId(id)) return reply.code(400).send({ error: '笔记编号无效。' });
    const images = db.prepare('SELECT * FROM images WHERE note_id = ?').all(id);
    db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    await deleteFilesOfImages(images);
    return { ok: true };
  });
}
