// 自定义点 CRUD。前端作为一等公民进 pointLayers，参与时间过滤/搜索/渲染。
import { db } from '../db.js';
import { deleteFilesOfImages } from './images.js';

const REQUIRED = ['name', 'start_year', 'end_year', 'type', 'lng', 'lat'];

function rowToFeature(r) {
  return {
    type: 'Feature',
    properties: {
      _id: r.id,
      _custom: true,
      name: r.name,
      modern_name: r.modern_name,
      dynasty: r.dynasty,
      start_year: r.start_year,
      end_year: r.end_year,
      type: r.type,
      note: r.note,
    },
    geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
  };
}

export default async function customPointsRoutes(app) {
  // 列出全部自定义点（启动时 loadCustomPoints 调用）
  app.get('/custom-points', async () => {
    const rows = db.prepare('SELECT * FROM custom_points ORDER BY id').all();
    return { type: 'FeatureCollection', features: rows.map(rowToFeature) };
  });

  // 创建
  app.post('/custom-points', async (req, reply) => {
    const b = req.body ?? {};
    for (const k of REQUIRED) {
      if (b[k] === undefined || b[k] === null || b[k] === '') {
        return reply.code(400).send({ error: `缺少字段: ${k}` });
      }
    }
    const info = db.prepare(`
      INSERT INTO custom_points (name, modern_name, dynasty, start_year, end_year, type, note, lng, lat)
      VALUES (@name, @modern_name, @dynasty, @start_year, @end_year, @type, @note, @lng, @lat)
    `).run({
      name: String(b.name),
      modern_name: b.modern_name ? String(b.modern_name) : null,
      dynasty: b.dynasty ? String(b.dynasty) : null,
      start_year: Number(b.start_year),
      end_year: Number(b.end_year),
      type: String(b.type),
      note: b.note ? String(b.note) : null,
      lng: Number(b.lng),
      lat: Number(b.lat),
    });
    const row = db.prepare('SELECT * FROM custom_points WHERE id = ?').get(info.lastInsertRowid);
    return reply.code(201).send(rowToFeature(row));
  });

  // 更新
  app.put('/custom-points/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const b = req.body ?? {};
    const set = [];
    const vals = { id };
    for (const k of ['name', 'modern_name', 'dynasty', 'start_year', 'end_year', 'type', 'note', 'lng', 'lat']) {
      if (b[k] !== undefined) {
        set.push(`${k} = @${k}`);
        vals[k] = k === 'start_year' || k === 'end_year' || k === 'lng' || k === 'lat'
          ? Number(b[k]) : (b[k] === null ? null : String(b[k]));
      }
    }
    if (!set.length) return reply.code(400).send({ error: '无可更新字段' });
    db.prepare(`UPDATE custom_points SET ${set.join(', ')} WHERE id = @id`).run(vals);
    const row = db.prepare('SELECT * FROM custom_points WHERE id = ?').get(id);
    if (!row) return reply.code(404).send({ error: 'not found' });
    return rowToFeature(row);
  });

  // 删除（CASCADE 删其笔记 + 图片；先清理磁盘文件）
  app.delete('/custom-points/:id', async (req, reply) => {
    const id = Number(req.params.id);
    const images = db.prepare(`
      SELECT * FROM images
      WHERE custom_point_id = ?
         OR note_id IN (SELECT id FROM notes WHERE custom_point_id = ?)
    `).all(id, id);
    await deleteFilesOfImages(images);
    db.prepare('DELETE FROM custom_points WHERE id = ?').run(id);
    return { ok: true };
  });
}
