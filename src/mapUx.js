// Pure helpers shared by map, timeline, search and regression tests.
export const MIN_YEAR = -763;
export const MAX_YEAR = 1911;

export function normalizeHistoricalYear(value, previous = 741) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  let year = Math.max(MIN_YEAR, Math.min(MAX_YEAR, Math.round(number)));
  if (year === 0) year = number < 0 ? -1 : number > 0 ? 1 : previous < 0 ? 1 : -1;
  return year;
}

export function parseYearInput(value) {
  if (String(value ?? '').trim() === '') return null;
  const year = Number(value);
  return Number.isInteger(year) && year !== 0 && year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
}

export function existsInYear(properties, year) {
  return Number(properties.start_year) <= year && year <= Number(properties.end_year);
}

export function placeKey(properties) {
  if (properties?._id != null) return `custom:${properties._id}`;
  return properties?._placeKey || (properties?._fingerprint ? `history:${properties._fingerprint}` : null);
}

export function placeSearchScore(properties, query, year) {
  const q = String(query).trim().toLowerCase();
  const name = String(properties.name || '').toLowerCase();
  const modern = String(properties.modern_name || '').toLowerCase();
  let score = name === q ? 1000 : name.startsWith(q) ? 500 : name.includes(q) ? 300 : modern === q ? 400 : modern.includes(q) ? 100 : 0;
  if (existsInYear(properties, year)) score += 150;
  if (properties._id != null) score += 5;
  return score;
}

export function rankPlaceRecords(records, query, year, limit = 12) {
  const q = String(query).trim().toLowerCase();
  if (!q) return [];
  return records.filter((p) => String(p.name || '').toLowerCase().includes(q) || String(p.modern_name || '').toLowerCase().includes(q))
    .sort((a, b) => placeSearchScore(b, q, year) - placeSearchScore(a, q, year) || String(a.name).localeCompare(String(b.name), 'zh-CN') || Number(a.start_year) - Number(b.start_year))
    .slice(0, limit);
}

export function cleanExportProperties(properties) {
  return Object.fromEntries(Object.entries(properties || {}).filter(([key]) => !key.startsWith('_')));
}

export function prepareTrajectory(addresses) {
  const points = (Array.isArray(addresses) ? addresses : []).filter((point) =>
    Number.isFinite(point.lng) && Number.isFinite(point.lat) &&
    Math.abs(point.lng) <= 180 && Math.abs(point.lat) <= 90);
  const hasYear = (point) => Number.isFinite(point.year) && point.year !== 0;
  const dated = points.filter(hasYear).sort((a, b) => a.year - b.year || (a.seq ?? Infinity) - (b.seq ?? Infinity));
  const undated = points.filter((point) => !hasYear(point));
  return { points, dated, undated };
}

// 按世纪缩小时间轴每帧的候选集。跨世纪的记录同时属于多个桶，端点都包含。
export function indexPointYears(records) {
  const buckets = new Map();
  for (const record of records) {
    const { start_year, end_year } = record.feature.properties;
    const first = Math.floor(Math.max(MIN_YEAR, start_year) / 100);
    const last = Math.floor(Math.min(MAX_YEAR, end_year) / 100);
    for (let i = first; i <= last; i++) {
      if (!buckets.has(i)) buckets.set(i, []);
      buckets.get(i).push(record);
    }
  }
  return buckets;
}

// 网格锚定世界像素，平移时同一格始终显示同一地点。高倍率不再抽稀。
export function selectMapPoints(records, year, bounds, zoom, project, selectedKey) {
  // 每级细网格完整落在上一级的格子内，放大时不会用邻近地点替换原代表点。
  const size = zoom < 6 ? 22 : zoom === 6 ? 11 : 0;
  const cells = new Map();
  const result = [];
  for (const record of records) {
    const p = record.feature.properties;
    if (!existsInYear(p, year) || !bounds.contains(record.latlng)) continue;
    if (!size || (selectedKey && record.key === selectedKey)) {
      result.push(record);
      continue;
    }
    if (record.zoom !== zoom) {
      const { x, y } = project(record.latlng, zoom);
      record.cell = `${Math.floor(x / size)},${Math.floor(y / size)}`;
      record.zoom = zoom;
    }
    const previous = cells.get(record.cell);
    if (!previous || record.priority > previous.priority) cells.set(record.cell, record);
  }
  return result.concat([...cells.values()]);
}
