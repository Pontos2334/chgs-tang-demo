import { applyYear, scheduleRegionsUpdate } from './map.js';
import { setBasemapForEra } from './basemap.js';

// 全朝代时间跨度。与 scripts/v6_cnty_pts_to_geojson.py 的 MIN_YEAR/MAX_YEAR 对齐。
// 取数据真实范围 -763~1911（首尾不再取整，避免时间轴两端出现无数据空白误导用户）。
const MIN_YEAR = -763;
const MAX_YEAR = 1911;

// 中国主要朝代分界（半开区间 [start, end)：start 含、end 不含，故朝代建立年归本朝；
// 最后一段清的 end=1912 以含 1911）。下一段 start = 上一段 end，无重叠无缝隙。
// 【跨语言契约】必须与 Python 脚本 v6_cnty_pts_to_geojson.py 的 DYNASTY_BANDS 逐段一致。
// 用于：eraFor(year) 返回某年所属朝代；时间轴上标注主要朝代分界点。
const DYNASTIES = [
  { start: -763, end: -221, name: '先秦' },
  { start: -221, end: -206, name: '秦' },
  { start: -206, end: 220, name: '汉' },
  { start: 220, end: 280, name: '三国' },
  { start: 280, end: 420, name: '晋' },
  { start: 420, end: 589, name: '南北朝' },
  { start: 589, end: 618, name: '隋' },
  { start: 618, end: 907, name: '唐' },
  { start: 907, end: 960, name: '五代' },
  { start: 960, end: 1127, name: '北宋' },
  { start: 1127, end: 1271, name: '南宋' },
  { start: 1271, end: 1368, name: '元' },
  { start: 1368, end: 1644, name: '明' },
  { start: 1644, end: 1912, name: '清' },
];

// 时间轴上标注的分界节点年份（主要朝代更替点；不含首段起点 -763）。
const MARK_YEARS = [-221, -206, 220, 589, 618, 907, 960, 1127, 1271, 1368, 1644, 1911];

/** 返回某年份所属朝代名；超出范围取最近段（先秦/清）。 */
export function eraFor(year) {
  for (const d of DYNASTIES) {
    if (year >= d.start && year < d.end) return d.name;
  }
  return year < DYNASTIES[0].start ? DYNASTIES[0].name : DYNASTIES[DYNASTIES.length - 1].name;
}

/** 公元前格式化：负年份显示「前 X 年」，公元后显示纯数字。 */
export function formatYear(year) {
  return year < 0 ? `前 ${-year} 年` : String(year);
}

let current = 741; // 首屏默认唐开元盛期（数据密集、视觉锚点）

export function initTimeline() {
  const el = document.getElementById('timeline');
  const yearEl = document.getElementById('current-year');
  const eraEl = document.getElementById('current-era');

  // 节点标记：主要朝代分界点
  MARK_YEARS.forEach((y) => {
    const pct = ((y - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
    const dot = document.createElement('div');
    dot.className = 'tl-node';
    dot.style.left = `${pct}%`;
    dot.title = `${formatYear(y)} · ${eraFor(y)}`;
    dot.dataset.year = y;
    el.appendChild(dot);
  });

  // 拖动手柄
  const handle = document.createElement('div');
  handle.id = 'tl-handle';
  el.appendChild(handle);

  function setYear(year) {
    current = Math.max(MIN_YEAR, Math.min(MAX_YEAR, Math.round(year)));
    const pct = ((current - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
    handle.style.left = `${pct}%`;
    yearEl.textContent = formatYear(current);
    eraEl.textContent = eraFor(current);
    applyYear(current);
    // 面数据量大、addLayer/removeLayer 成本高：拖动期间完全不碰面，只在时间停留满 1 秒后
    // 才按当前年份过滤面并懒加载新朝代面（scheduleRegionsUpdate 内部 debounce）。
    scheduleRegionsUpdate(current);
    // 切换历史栅格底图（basemap 内部按 url 缓存，同朝代 noop）。
    const era = eraFor(current);
    setBasemapForEra(era);
  }

  function yearFromEvent(e) {
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, (e.touches ? e.touches[0].clientX : e.clientX) - rect.left));
    return MIN_YEAR + (x / rect.width) * (MAX_YEAR - MIN_YEAR);
  }

  let dragging = false;
  // 拖动时节流：用 requestAnimationFrame 合并，避免每次 mousemove 都全量 applyYear
  // （10522 个点）导致卡顿。
  let rafId = null;
  let lastEvent = null;
  const scheduleSet = (e) => {
    lastEvent = e;
    if (rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (lastEvent) setYear(yearFromEvent(lastEvent));
    });
  };

  const start = (e) => { dragging = true; setYear(yearFromEvent(e)); };
  const move = (e) => { if (dragging) scheduleSet(e); };
  const end = () => { dragging = false; };

  el.addEventListener('mousedown', start);
  el.addEventListener('touchstart', start, { passive: true });
  window.addEventListener('mousemove', move);
  window.addEventListener('touchmove', move, { passive: true });
  window.addEventListener('mouseup', end);
  window.addEventListener('touchend', end);

  // 点击节点直接跳转
  el.addEventListener('click', (e) => {
    if (e.target.classList.contains('tl-node')) setYear(Number(e.target.dataset.year));
  });

  setYear(current);
}
