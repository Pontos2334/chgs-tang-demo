// 历史点属性指纹：给无 id 的 CHGS 历史点派生稳定 key，用于关联笔记。
// 坐标四舍五入 4 位（~11m 精度）：抗 CHGS 微小坐标抖动，又能区分 11m 外的不同点。
// 仅运行时派生附加到 layer.feature.properties._fingerprint，不改 tang.geojson 源文件。

function round4(n) {
  return Number(n).toFixed(4);
}

/**
 * @param {object} feature GeoJSON Feature（点）或其 properties + 坐标
 * @param {[number,number]} [lngLat] 可选显式坐标，覆盖 geometry
 */
export function fingerprintOf(feature, lngLat) {
  const p = feature.properties ?? feature;
  const co = lngLat || feature?.geometry?.coordinates || [];
  return [p.name, p.dynasty, p.start_year, p.end_year, round4(co[0]), round4(co[1])]
    .map((v) => (v == null ? '' : String(v))).join('|');
}
