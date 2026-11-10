// 历史人物节点关系：人物 / 一生轨迹点 / 一阶关系。
// 数据来自 CBDB 导入（scripts/import_cbdb_figures.py）。仿 notes 路由的 Fastify plugin 风格。
import { db } from '../db.js';
import { findFigures, pageOptions } from '../figureSearch.js';

function figureOut(r) {
  return {
    id: r.id,
    cbdb_pid: r.cbdb_pid,
    name: r.name,
    pinyin: r.pinyin,
    birth_year: r.birth_year,
    death_year: r.death_year,
    index_year: r.index_year,
    dynasty: r.dynasty,
    intro: r.intro,
    gender: r.gender,
    entry: r.entry,
    entry_year: r.entry_year,
  };
}

function addrOut(r) {
  return {
    id: r.id,
    figure_id: r.figure_id,
    addr_name: r.addr_name,
    lng: r.lng,
    lat: r.lat,
    addr_type: r.addr_type,
    year: r.year,
    seq: r.seq,
  };
}

export default async function figuresRoutes(app) {
  // 搜索人物：按中文 name 或 pinyin 模糊匹配。dynasty 可选过滤。
  app.get('/figures', async (req) => {
    const page = findFigures(db, req.query);
    // Keep the original array contract for existing API clients. New clients request page=1.
    const items = page.items.map(figureOut);
    return req.query.page === '1' || req.query.paginated === '1' ? { ...page, items } : items;
  });

  // 人物详情
  app.get('/figures/:id', async (req, reply) => {
    const row = db.prepare('SELECT * FROM figures WHERE id = ?').get(Number(req.params.id));
    if (!row) return reply.code(404).send({ error: 'not found' });
    return figureOut(row);
  });

  // 一生轨迹点（按 year/seq 排序）
  app.get('/figures/:id/addresses', async (req, reply) => {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT 1 FROM figures WHERE id = ?').get(id);
    if (!row) return reply.code(404).send({ error: 'not found' });
    return db.prepare(
      'SELECT * FROM figure_addresses WHERE figure_id = ? ORDER BY year IS NULL, year, seq, id'
    ).all(id).map(addrOut);
  });

  // 仕历官职（按 first_year/seq 排序）
  app.get('/figures/:id/offices', async (req, reply) => {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT 1 FROM figures WHERE id = ?').get(id);
    if (!row) return reply.code(404).send({ error: 'not found' });
    return db.prepare(
      'SELECT * FROM figure_offices WHERE figure_id = ? ORDER BY first_year IS NULL, first_year, seq, id'
    ).all(id).map((r) => ({
      id: r.id,
      figure_id: r.figure_id,
      office_name: r.office_name,
      first_year: r.first_year,
      last_year: r.last_year,
      notes: r.notes,
      seq: r.seq,
    }));
  });

  // 一阶关系：该人物直接相连的边 + 对端人物概要。
  // 返回 { nodes:[figure...], edges:[{id,from,to,type,year}] }，供前端 G6 直接渲染。
  app.get('/figures/:id/relations', async (req, reply) => {
    const id = Number(req.params.id);
    const me = db.prepare('SELECT 1 FROM figures WHERE id = ?').get(id);
    if (!me) return reply.code(404).send({ error: 'not found' });

    const { limit, offset } = pageOptions(req.query, 150, 500);
    const total = db.prepare('SELECT COUNT(*) AS count FROM figure_relations WHERE from_id = ? OR to_id = ?').get(id, id).count;
    const edges = db.prepare(`
      SELECT * FROM figure_relations WHERE from_id = ? OR to_id = ?
      ORDER BY year IS NULL, year, id
      LIMIT ? OFFSET ?
    `).all(id, id, limit, offset);

    if (!edges.length) {
      const meRow = db.prepare('SELECT * FROM figures WHERE id = ?').get(id);
      return { nodes: meRow ? [figureOut(meRow)] : [], edges: [], total, limit, offset, hasMore: false, nextOffset: offset };
    }

    // 收集所有涉人物 id（去重）
    const idSet = new Set([id]);
    edges.forEach((e) => { idSet.add(e.from_id); idSet.add(e.to_id); });
    const placeholders = [...idSet].map(() => '?').join(',');
    const nodes = db.prepare(`SELECT * FROM figures WHERE id IN (${placeholders})`)
      .all(...idSet).map(figureOut);

    return {
      total, limit, offset, hasMore: offset + edges.length < total, nextOffset: offset + edges.length,
      nodes,
      edges: edges.map((e) => ({
        id: e.id,
        from: e.from_id,
        to: e.to_id,
        type: e.relation_type,
        year: e.year,
      })),
    };
  });
}
