// 笔记 CRUD。可挂历史点（point_key 指纹）或自定义点（custom_point_id），二选一。
import { db } from '../db.js';
import { deleteFilesOfImages } from './images.js';

function rowOut(r) {
  return {
    id: r.id,
    point_key: r.point_key,
    custom_point_id: r.custom_point_id,
    title: r.title,
    body: r.body,
    supplement_start_year: r.supplement_start_year,
    supplement_end_year: r.supplement_end_year,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function validateTarget(b) {
  const hasKey = b.point_key != null && b.point_key !== '';
  const hasCp = b.custom_point_id != null;
  if (hasKey === hasCp) return '必须且只能指定 point_key 或 custom_point_id 之一';
  return null;
}

export default async function notesRoutes(app) {
  // 列出：按 point_key 或 custom_point_id 过滤
  app.get('/notes', async (req) => {
    const { point_key, custom_point_id } = req.query;
    if (point_key) {
      return db.prepare('SELECT * FROM notes WHERE point_key = ? ORDER BY id').all(point_key).map(rowOut);
    }
    if (custom_point_id) {
      return db.prepare('SELECT * FROM notes WHERE custom_point_id = ? ORDER BY id').all(Number(custom_point_id)).map(rowOut);
    }
    return [];
  });

  // 创建
  app.post('/notes', async (req, reply) => {
    const b = req.body ?? {};
    const err = validateTarget(b);
    if (err) return reply.code(400).send({ error: err });
    if (!b.title || !String(b.title).trim()) return reply.code(400).send({ error: 'title 必填' });
    if (b.body == null) b.body = '';
    const info = db.prepare(`
      INSERT INTO notes (point_key, custom_point_id, title, body, supplement_start_year, supplement_end_year)
      VALUES (@point_key, @custom_point_id, @title, @body, @ssy, @sey)
    `).run({
      point_key: b.point_key || null,
      custom_point_id: b.custom_point_id != null ? Number(b.custom_point_id) : null,
      title: String(b.title),
      body: String(b.body),
      ssy: b.supplement_start_year != null ? Number(b.supplement_start_year) : null,
      sey: b.supplement_end_year != null ? Number(b.supplement_end_year) : null,
    });
    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(info.lastInsertRowid);
    return reply.code(201).send(rowOut(row));
  });

  // 更新
  app.put('/notes/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    const set = [];
    const vals = { id };
    for (const k of ['title', 'body']) {
      if (b[k] !== undefined) { set.push(`${k} = @${k}`); vals[k] = String(b[k]); }
    }
    for (const k of ['supplement_start_year', 'supplement_end_year']) {
      if (b[k] !== undefined) { set.push(`${k} = @${k}`); vals[k] = b[k] == null ? null : Number(b[k]); }
    }
    if (!set.length) return reply.code(400).send({ error: '无可更新字段' });
    db.prepare(`UPDATE notes SET ${set.join(', ')} WHERE id = @id`).run(vals);
    const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    if (!row) return reply.code(404).send({ error: 'not found' });
    return rowOut(row);
  });

  // 删除（CASCADE 删其图片；先清理磁盘文件）
  app.delete('/notes/:id', async (req) => {
    const id = Number(req.params.id);
    const images = db.prepare('SELECT * FROM images WHERE note_id = ?').all(id);
    await deleteFilesOfImages(images);
    db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    return { ok: true };
  });
}
