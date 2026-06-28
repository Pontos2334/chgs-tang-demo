// 图片上传/列出/删除。文件落 backend/uploads/YYYY/MM/<uuid>.<ext>，DB 存相对路径。
import { db } from '../db.js';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOADS_ROOT = join(__dirname, '..', 'uploads');
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function rowOut(r) {
  return {
    id: r.id,
    note_id: r.note_id,
    custom_point_id: r.custom_point_id,
    filename: r.filename,
    url: `/${r.filepath}`,          // 前端 <img src="/uploads/...">
    mime: r.mime,
    size_bytes: r.size_bytes,
    created_at: r.created_at,
  };
}

// 供 notes/custom-points 级联删除时清理文件
export async function deleteFilesOfImages(images) {
  await Promise.all(images.map(async (r) => {
    try { await unlink(join(UPLOADS_ROOT, r.filepath.replace(/^uploads\//, ''))); }
    catch { /* 文件可能已不在，忽略 */ }
  }));
}

async function listImages(where, param) {
  return db.prepare(`SELECT * FROM images WHERE ${where} ORDER BY id`).all(param);
}

export default async function imagesRoutes(app) {
  // 列出：按 note_id 或 custom_point_id
  app.get('/images', async (req) => {
    const { note_id, custom_point_id } = req.query;
    if (note_id) return (await listImages('note_id = ?', Number(note_id))).map(rowOut);
    if (custom_point_id) return (await listImages('custom_point_id = ?', Number(custom_point_id))).map(rowOut);
    return [];
  });

  // 上传：multipart，field `file` + `note_id`/`custom_point_id` 二选一
  app.post('/images', async (req, reply) => {
    const data = await req.file();
    if (!data) return reply.code(400).send({ error: '缺少 file 字段' });
    if (!ALLOWED_MIME.has(data.mimetype)) {
      return reply.code(415).send({ error: `不支持的图片类型: ${data.mimetype}` });
    }
    const noteId = data.fields.note_id?.value;
    const cpId = data.fields.custom_point_id?.value;
    const hasNote = noteId != null && noteId !== '';
    const hasCp = cpId != null && cpId !== '';
    if (hasNote === hasCp) {
      return reply.code(400).send({ error: '必须且只能指定 note_id 或 custom_point_id 之一' });
    }

    const buf = await data.toBuffer();
    if (!buf.length) return reply.code(400).send({ error: '空文件' });

    // 年月分目录；文件名用 uuid + 原扩展名（白名单 mime 的扩展）
    const now = new Date();
    const ym = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}`;
    const ext = extname(data.filename) || `.${data.mimetype.split('/')[1]}`;
    const filename = `${randomUUID()}${ext}`;
    const relPath = `uploads/${ym}/${filename}`;
    const absPath = join(UPLOADS_ROOT, ym, filename);
    await mkdir(join(UPLOADS_ROOT, ym), { recursive: true });

    // 先入库（FK 在此校验：note_id/custom_point_id 须存在），再写盘；
    // 这样关联无效时不会留下孤儿文件。写盘失败则回滚记录。
    let info;
    try {
      info = db.prepare(`
        INSERT INTO images (note_id, custom_point_id, filename, filepath, mime, size_bytes)
        VALUES (@note_id, @custom_point_id, @filename, @filepath, @mime, @size_bytes)
      `).run({
        note_id: hasNote ? Number(noteId) : null,
        custom_point_id: hasCp ? Number(cpId) : null,
        filename,
        filepath: relPath,
        mime: data.mimetype,
        size_bytes: buf.length,
      });
    } catch (e) {
      return reply.code(400).send({ error: '关联对象不存在（note_id / custom_point_id 无效）' });
    }
    try {
      await writeFile(absPath, buf);
    } catch (e) {
      db.prepare('DELETE FROM images WHERE id = ?').run(info.lastInsertRowid);
      throw e;
    }
    const row = db.prepare('SELECT * FROM images WHERE id = ?').get(info.lastInsertRowid);
    return reply.code(201).send(rowOut(row));
  });

  // 删除：删文件 + 删 DB 记录
  app.delete('/images/:id', async (req) => {
    const row = db.prepare('SELECT * FROM images WHERE id = ?').get(Number(req.params.id));
    if (row) {
      await deleteFilesOfImages([row]);
      db.prepare('DELETE FROM images WHERE id = ?').run(row.id);
    }
    return { ok: true };
  });
}
