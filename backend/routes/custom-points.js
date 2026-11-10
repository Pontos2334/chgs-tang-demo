import { db } from '../db.js';
import { deleteFilesOfImages } from './images.js';

const FIELDS = ['name','modern_name','dynasty','start_year','end_year','type','note','lng','lat'];
const TYPES = new Set(['prefecture','county','capital','州','郡','县','城','羁縻州','羁縻县','赕','部','诏','国']);
const DYNASTIES = new Set(['先秦','秦','汉','三国','晋','南北朝','隋','唐','五代','北宋','南宋','元','明','清']);
const validId = id => Number.isSafeInteger(Number(id)) && Number(id) > 0;
function rowToFeature(r) {
  return { type:'Feature', properties: { _id:r.id,_custom:true,name:r.name,modern_name:r.modern_name,dynasty:r.dynasty === '（不限）' ? null : r.dynasty,start_year:r.start_year,end_year:r.end_year,type:r.type,note:r.note },
    geometry:{ type:'Point',coordinates:[r.lng,r.lat] } };
}
function normalizeAndValidate(b) {
  if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 200) return '古地名必填，且不能超过 200 字。';
  b.name = b.name.trim();
  for (const [key, max] of [['modern_name',500],['note',10000]]) {
    if (b[key] != null && (typeof b[key] !== 'string' || b[key].length > max)) return key === 'note' ? '备注不能超过 10000 字。' : '今地不能超过 500 字。';
    b[key] = b[key]?.trim() || null;
  }
  if (b.dynasty === '（不限）' || b.dynasty === '') b.dynasty = null;
  if (b.dynasty != null && !DYNASTIES.has(b.dynasty)) return '请选择有效朝代或不限。';
  if (!TYPES.has(b.type)) return '请选择有效的地点类型。';
  for (const key of ['start_year','end_year']) {
    if (b[key] === '' || b[key] == null || !Number.isInteger(Number(b[key])) || Number(b[key]) < -763 || Number(b[key]) > 1911) return '起止年份须为 -763 至 1911 之间的整数。';
    b[key] = Number(b[key]);
  }
  if (b.start_year > b.end_year) return '起始年不能晚于终止年。';
  for (const [key, min, max] of [['lng',-180,180],['lat',-90,90]]) {
    if (b[key] === '' || b[key] == null || !Number.isFinite(Number(b[key])) || Number(b[key]) < min || Number(b[key]) > max) return '地图坐标无效，请重新选择地点。';
    b[key] = Number(b[key]);
  }
  return '';
}

export default async function customPointsRoutes(app) {
  app.get('/custom-points', async () => ({ type:'FeatureCollection', features:db.prepare('SELECT * FROM custom_points ORDER BY id').all().map(rowToFeature) }));
  app.post('/custom-points', async (req, reply) => {
    const b = { modern_name:null,dynasty:null,note:null,...req.body };
    const error = normalizeAndValidate(b); if (error) return reply.code(400).send({ error });
    const values = Object.fromEntries(FIELDS.map(key => [key,b[key]]));
    const info = db.prepare('INSERT INTO custom_points (name,modern_name,dynasty,start_year,end_year,type,note,lng,lat) VALUES (@name,@modern_name,@dynasty,@start_year,@end_year,@type,@note,@lng,@lat)').run(values);
    return reply.code(201).send(rowToFeature(db.prepare('SELECT * FROM custom_points WHERE id = ?').get(info.lastInsertRowid)));
  });
  app.put('/custom-points/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!validId(id)) return reply.code(400).send({ error:'地点编号无效。' });
    const previous = db.prepare('SELECT * FROM custom_points WHERE id=?').get(id);
    if (!previous) return reply.code(404).send({ error:'这个自定义地点已不存在，请刷新。' });
    const b = { ...previous };
    for (const key of FIELDS) if (Object.hasOwn(req.body || {},key)) b[key] = req.body[key];
    const error = normalizeAndValidate(b); if (error) return reply.code(400).send({ error });
    const values = { id,...Object.fromEntries(FIELDS.map(key => [key,b[key]])) };
    db.prepare('UPDATE custom_points SET name=@name,modern_name=@modern_name,dynasty=@dynasty,start_year=@start_year,end_year=@end_year,type=@type,note=@note,lng=@lng,lat=@lat WHERE id=@id').run(values);
    return rowToFeature(db.prepare('SELECT * FROM custom_points WHERE id=?').get(id));
  });
  app.delete('/custom-points/:id', async (req, reply) => {
    const id = Number(req.params.id);
    if (!validId(id)) return reply.code(400).send({ error:'地点编号无效。' });
    const images = db.prepare('SELECT * FROM images WHERE custom_point_id=? OR note_id IN (SELECT id FROM notes WHERE custom_point_id=?)').all(id,id);
    db.prepare('DELETE FROM custom_points WHERE id=?').run(id);
    await deleteFilesOfImages(images);
    return { ok:true };
  });
}
