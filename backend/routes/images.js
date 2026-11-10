import { db } from '../db.js';
import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const UPLOADS_ROOT = resolve(process.env.CHGS_UPLOADS_DIR || process.env.UPLOADS_DIR || join(__dirname, '..', 'uploads'));
const MAX_SIZE = 6 * 1024 * 1024;
const EXTENSIONS = { 'image/jpeg':'.jpg', 'image/png':'.png', 'image/webp':'.webp', 'image/gif':'.gif' };
const validId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
function rowOut(r) { return { id:r.id,note_id:r.note_id,custom_point_id:r.custom_point_id,filename:r.filename,url:'/' + r.filepath,mime:r.mime,size_bytes:r.size_bytes,created_at:r.created_at }; }
export async function deleteFilesOfImages(images) {
  await Promise.all(images.map(async r => {
    const relative = r.filepath.startsWith('uploads/') ? r.filepath.slice(8) : r.filepath;
    try { await unlink(join(UPLOADS_ROOT, relative)); } catch { /* already absent, or cleanup may be retried */ }
  }));
}

export default async function imagesRoutes(app) {
  app.get('/images', async (req, reply) => {
    const { note_id,custom_point_id } = req.query;
    const field = note_id ? 'note_id' : custom_point_id ? 'custom_point_id' : null;
    if (!field) return [];
    const id = Number(field === 'note_id' ? note_id : custom_point_id);
    if (!validId(id)) return reply.code(400).send({ error:'关联对象编号无效。' });
    return db.prepare('SELECT * FROM images WHERE ' + field + ' = ? ORDER BY id').all(id).map(rowOut);
  });
  app.post('/images', async (req, reply) => {
    let data, buffer, duplicateField = false;
    const fields = Object.create(null);
    try {
      // Read the complete multipart stream: target fields may arrive after the
      // file, even in a later network chunk after the file stream has ended.
      for await (const part of req.parts({ limits: { fileSize:MAX_SIZE, files:1, fields:4 } })) {
        if (part.type === 'file') { data = part; buffer = await part.toBuffer(); }
        else {
          if (Object.hasOwn(fields, part.fieldname)) duplicateField = true;
          fields[part.fieldname] = part.value;
        }
      }
      if (!data) return reply.code(400).send({ error:'请选择一张图片。' });
      if (duplicateField) return reply.code(400).send({ error:'上传包含重复字段，请重新选择图片。' });
    } catch (error) {
      if (error.code === 'FST_REQ_FILE_TOO_LARGE') return reply.code(413).send({ error:'图片不能超过 6 MB，请压缩后再上传。' });
      if (error.code === 'FST_FILES_LIMIT') return reply.code(400).send({ error:'一次只能上传一张图片。' });
      return reply.code(400).send({ error:'图片上传不完整，请重新选择图片后重试。' });
    }
    if (data.fieldname !== 'file') return reply.code(400).send({ error:'缺少 file 图片字段。' });
    if (!Object.hasOwn(EXTENSIONS,data.mimetype)) return reply.code(415).send({ error:'仅支持 JPG、PNG、WebP 或 GIF 图片。' });
    if (!buffer.length) return reply.code(400).send({ error:'不能上传空图片。' });
    const noteId = fields.note_id;
    const cpId = fields.custom_point_id;
    const hasNote = noteId != null && noteId !== '';
    const hasCp = cpId != null && cpId !== '';
    if (hasNote === hasCp) return reply.code(400).send({ error:'必须且只能指定 note_id 或 custom_point_id 之一。' });
    const target = hasNote ? noteId : cpId;
    if (!validId(target)) return reply.code(400).send({ error:'关联对象编号无效。' });
    const table = hasNote ? 'notes' : 'custom_points';
    if (!db.prepare('SELECT 1 FROM ' + table + ' WHERE id=?').get(Number(target))) return reply.code(400).send({ error:'关联的笔记或地点已不存在，请刷新。' });
    const now = new Date();
    const ym = String(now.getFullYear()) + '/' + String(now.getMonth() + 1).padStart(2,'0');
    const filename = randomUUID() + EXTENSIONS[data.mimetype];
    const filepath = 'uploads/' + ym + '/' + filename;
    const absPath = join(UPLOADS_ROOT,ym,filename);
    await mkdir(join(UPLOADS_ROOT,ym),{ recursive:true });
    const info = db.prepare('INSERT INTO images (note_id,custom_point_id,filename,filepath,mime,size_bytes) VALUES (@note_id,@custom_point_id,@filename,@filepath,@mime,@size_bytes)')
      .run({ note_id:hasNote ? Number(noteId) : null,custom_point_id:hasCp ? Number(cpId) : null,filename,filepath,mime:data.mimetype,size_bytes:buffer.length });
    try { await writeFile(absPath,buffer); }
    catch (error) { db.prepare('DELETE FROM images WHERE id=?').run(info.lastInsertRowid); throw error; }
    return reply.code(201).send(rowOut(db.prepare('SELECT * FROM images WHERE id=?').get(info.lastInsertRowid)));
  });
  app.delete('/images/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!validId(id)) return reply.code(400).send({ error:'图片编号无效。' });
    const row = db.prepare('SELECT * FROM images WHERE id=?').get(id);
    if (row) { db.prepare('DELETE FROM images WHERE id=?').run(id); await deleteFilesOfImages([row]); }
    return { ok:true };
  });
}
