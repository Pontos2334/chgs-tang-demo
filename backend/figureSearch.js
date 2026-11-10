import * as OpenCC from 'opencc-js';

const toTraditional = OpenCC.Converter({ from: 'cn', to: 't' });
const toSimplified = OpenCC.Converter({ from: 't', to: 'cn' });
const escapeLike = (value) => value.replace(/[!%_]/g, '!$&');

export function searchVariants(query) {
  const q = String(query || '').trim().slice(0, 100);
  return [...new Set([q, toTraditional(q), toSimplified(q)])].filter(Boolean);
}

export function pageOptions(query = {}, defaultLimit = 50, maximum = 100) {
  const integer = (value, fallback) => Number.isFinite(Number(value)) ? Math.floor(Number(value)) : fallback;
  return {
    limit: Math.max(1, Math.min(maximum, integer(query.limit, defaultLimit))),
    offset: Math.max(0, Math.min(1000000, integer(query.offset, 0))),
  };
}

export function findFigures(db, query = {}) {
  const variants = searchVariants(query.q);
  const { limit, offset } = pageOptions(query);
  const clauses = [];
  const values = {};
  let ranking = '';
  if (variants.length) {
    clauses.push('(' + variants.map((value, i) => {
      values['q' + i] = '%' + escapeLike(value) + '%';
      values['exact' + i] = value;
      values['prefix' + i] = escapeLike(value) + '%';
      return `(name LIKE @q${i} ESCAPE '!' OR pinyin LIKE @q${i} ESCAPE '!')`;
    }).join(' OR ') + ')');
    ranking = 'CASE WHEN name IN (' + variants.map((_, i) => '@exact' + i).join(',') + ') THEN 0 WHEN ' + variants.map((_, i) => `name LIKE @prefix${i} ESCAPE '!'`).join(' OR ') + ' THEN 1 ELSE 2 END, ';
  }
  if (query.dynasty) { clauses.push('dynasty = @dynasty'); values.dynasty = String(query.dynasty); }
  const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  const countValues = Object.fromEntries(Object.entries(values).filter(([key]) => !key.startsWith('exact') && !key.startsWith('prefix')));
  const total = db.prepare('SELECT COUNT(*) AS count FROM figures' + where).get(countValues).count;
  const items = db.prepare('SELECT * FROM figures' + where + ' ORDER BY ' + ranking + 'index_year IS NULL, index_year, name, id LIMIT @limit OFFSET @offset').all({ ...values, limit, offset });
  return { items, total, limit, offset, hasMore: offset + items.length < total, nextOffset: offset + items.length };
}
