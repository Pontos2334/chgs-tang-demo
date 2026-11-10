import { createReadStream } from 'node:fs';
import { access } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import { db } from '../db.js';

const defaultRoot = join(dirname(fileURLToPath(import.meta.url)), '..', 'uploads');
const uploadsRoot = resolve(process.env.CHGS_UPLOADS_DIR || process.env.UPLOADS_DIR || defaultRoot);

// Export only personal work, never duplicate the large, replaceable historical database.
export function personalDataSnapshot() {
  db.exec('BEGIN');
  try {
    const snapshot = {
      format: 'chgs-personal-backup', version: 1, created_at: new Date().toISOString(),
      custom_points: db.prepare('SELECT * FROM custom_points ORDER BY id').all(),
      notes: db.prepare('SELECT * FROM notes ORDER BY id').all(),
      images: db.prepare('SELECT * FROM images ORDER BY id').all(),
    };
    db.exec('COMMIT');
    return snapshot;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

async function* archive(snapshot, files) {
  const chunks = [];
  let failure;
  const zip = new Zip((error, chunk) => {
    if (error) failure = error;
    else if (chunk?.length) chunks.push(Buffer.from(chunk));
  });
  const drain = function* () { if (failure) throw failure; yield* chunks.splice(0); };
  const json = new ZipPassThrough('personal-data.json');
  zip.add(json);
  json.push(strToU8(JSON.stringify(snapshot, null, 2)), true);
  yield* drain();
  const readme = new ZipPassThrough('README.txt');
  zip.add(readme);
  readme.push(strToU8('中国历史地图 · 个人资料备份\n包含自定义点、笔记、图片索引及原始图片。personal-data.json 中的 ID 和关联保持一致。\n历史公共数据不重复包含在本备份。请妥善保留整个 ZIP；当前版本暂不提供界面一键恢复。\n'), true);
  yield* drain();
  for (const file of files) {
    const entry = new ZipPassThrough(file.archivePath);
    zip.add(entry);
    yield* drain();
    for await (const chunk of createReadStream(file.absolutePath)) {
      entry.push(chunk, false);
      yield* drain();
    }
    entry.push(new Uint8Array(), true);
    yield* drain();
  }
  zip.end();
  yield* drain();
}

export default async function backupRoutes(app) {
  app.get('/backup', async (_request, reply) => {
    const snapshot = personalDataSnapshot();
    const files = [];
    for (const image of snapshot.images) {
      const relative = String(image.filepath).replace(/^uploads[\/\\]/, '');
      const absolutePath = resolve(uploadsRoot, relative);
      if (!absolutePath.startsWith(uploadsRoot + sep)) return reply.code(409).send({ error: '图片路径异常，无法生成完整备份' });
      try { await access(absolutePath); }
      catch { return reply.code(409).send({ error: `图片文件缺失：${image.filename}。请先检查文件，再重新备份。` }); }
      files.push({ absolutePath, archivePath: 'uploads/' + relative.replace(/\\/g, '/') });
    }
    const stamp = new Date().toISOString().slice(0, 10);
    return reply.header('Content-Type', 'application/zip')
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', `attachment; filename=chgs-personal-backup-${stamp}.zip`)
      .send(Readable.from(archive(snapshot, files)));
  });
}
