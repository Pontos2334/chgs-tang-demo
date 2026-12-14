import { applyYear, scheduleRegionsUpdate, flushRegions, getInitialYear } from './map.js';
import { setBasemapForEra } from './basemap.js';
import { getAllEvents } from './learning.js';
import { normalizeHistoricalYear, parseYearInput } from './mapUx.js';

// 全朝代时间跨度。与 scripts/v6_cnty_pts_to_geojson.py 的 MIN_YEAR/MAX_YEAR 对齐。
// 取数据真实范围 -763~1911（首尾不再取整，避免时间轴两端出现无数据空白误导用户）。
const MIN_YEAR = -763;
const MAX_YEAR = 1911;

// 中国主要朝代分界（半开区间 [start, end)：start 含、end 不含，故朝代建立年归本朝；
// 最后一段清的 end=1912 以含 1911）。下一段 start = 上一段 end，无重叠无缝隙。
// 【跨语言契约】必须与 Python 脚本 v6_cnty_pts_to_geojson.py 的 DYNASTY_BANDS 逐段一致。
// 用于：eraFor(year) 返回某年所属朝代；时间轴上标注主要朝代分界点。
export const DYNASTIES = [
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
const MARK_YEARS = [...DYNASTIES.slice(1).map((d) => d.start), MAX_YEAR];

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

// DOM 句柄（initTimeline 内赋值），供模块级 setYear / 播放 / 输入使用。
const eraBands = new Map();
let activeBand;
let handleEl = null;
let yearEl = null;
let eraEl = null;
let playBtn = null;
let explicitYearInput = null;
let explicitEraSelect = null;

// 播放状态
let playing = false;
let playTimer = null;
const PLAY_INTERVAL = 650; // Keep changes readable and reduce continuous map work.
const PLAY_STEP = 5;       // 每步推进年数
const yearChangeListeners = new Set();
let eventSelectHandler = null;

/** 设置当前年份并刷新地图（点实时 / 面 debounce / 底图缓存）。模块级，被拖动、播放、
 *  键盘、输入框复用。仅更新 DOM 与图层，不触碰播放状态。 */
export function setYear(year, options = {}) {
  const next = normalizeHistoricalYear(year, current);
  if (next === null) return false;
  if (playing && !options.playback) stopPlay();
  current = next;
  const pct = ((current - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
  if (handleEl) handleEl.style.left = `${pct}%`;
  document.getElementById('timeline')?.style.setProperty?.('--played', `${pct}%`);
  if (yearEl) {
    yearEl.textContent = formatYear(current);
    yearEl.dataset.suffix = current > 0 ? ' 年' : '';
  }
  const era = eraFor(current);
  if (eraEl) eraEl.textContent = era;
  const mobileYear = document.getElementById('mobile-year');
  if (mobileYear) mobileYear.textContent = era + ' · ' + formatYear(current) + (current > 0 ? ' 年' : '');
  if (activeBand !== eraBands.get(era)) {
    activeBand?.removeAttribute('aria-current');
    activeBand = eraBands.get(era);
    activeBand?.setAttribute('aria-current', 'true');
  }
  if (handleEl) { handleEl.setAttribute('aria-valuenow', current); handleEl.setAttribute('aria-valuetext', `${formatYear(current)} · ${era}`); }
  if (explicitYearInput && document.activeElement !== explicitYearInput) explicitYearInput.value = current;
  if (explicitEraSelect) explicitEraSelect.value = era;
  applyYear(current);
  // 面数据量大、addLayer/removeLayer 成本高：拖动期间完全不碰面，只在时间停留满 1 秒后
  // 才按当前年份过滤面并懒加载新朝代面（scheduleRegionsUpdate 内部 debounce）。
  scheduleRegionsUpdate(current);
  // 切换历史栅格底图（basemap 内部按 url 缓存，同朝代 noop）。
  setBasemapForEra(era);
  if (!options.silent) notifyYearChange();
  return true;
}

export function getCurrentYear() {
  return current;
}

export function getCurrentEra() {
  return eraFor(current);
}

export function onYearChange(listener) {
  yearChangeListeners.add(listener);
  return () => yearChangeListeners.delete(listener);
}

export function onTimelineEventSelect(listener) {
  eventSelectHandler = listener;
}

function notifyYearChange() {
  const payload = { year: current, era: eraFor(current) };
  for (const listener of yearChangeListeners) listener(payload);
}

/** 停止播放并恢复按钮文案。 */
export function stopPlay() {
  playing = false;
  if (playTimer) { clearInterval(playTimer); playTimer = null; }
  if (playBtn) { playBtn.setAttribute('aria-label', '播放时间轴'); playBtn.setAttribute('aria-pressed', 'false'); }
}

function togglePlay() {
  if (playing) { stopPlay(); return; }
  if (current >= MAX_YEAR) setYear(MIN_YEAR);
  playing = true;
  if (playBtn) { playBtn.setAttribute('aria-label', '暂停播放'); playBtn.setAttribute('aria-pressed', 'true'); }
  playTimer = setInterval(() => {
    const next = current + PLAY_STEP;
    if (next >= MAX_YEAR) { setYear(MAX_YEAR, { playback: true }); stopPlay(); return; }
    setYear(next, { playback: true });
    // 持续播放时 scheduleRegionsUpdate 的 1 秒 debounce 永不触发，每步直接刷新面。
    flushRegions();
  }, PLAY_INTERVAL);
}

function initYearControls() {
  const box = document.querySelector('.sidebar-year-box');
  if (!box) return;
  const form = document.createElement('form');
  form.className = 'year-jump-form';
  const label = document.createElement('label');
  label.htmlFor = 'year-jump-input';
  label.textContent = '年份';
  explicitYearInput = document.createElement('input');
  explicitYearInput.id = 'year-jump-input';
  explicitYearInput.type = 'number';
  explicitYearInput.min = MIN_YEAR;
  explicitYearInput.max = MAX_YEAR;
  explicitYearInput.step = '1';
  explicitYearInput.required = true;
  explicitYearInput.title = '公元前用负数表示，无 0 年';
  explicitYearInput.value = current;
  explicitYearInput.setAttribute('aria-describedby', 'year-jump-hint');
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = '跳转';
  const hint = document.createElement('small');
  hint.id = 'year-jump-hint';
  hint.textContent = '公元前用负数表示，无 0 年';
  const eraLabel = document.createElement('label');
  eraLabel.htmlFor = 'era-jump-select';
  eraLabel.textContent = '朝代';
  explicitEraSelect = document.createElement('select');
  explicitEraSelect.id = 'era-jump-select';
  DYNASTIES.forEach((dynasty) => {
    const option = document.createElement('option');
    option.value = dynasty.name;
    option.textContent = dynasty.name;
    explicitEraSelect.appendChild(option);
  });
  form.append(eraLabel, explicitEraSelect, label, explicitYearInput, submit, hint);
  box.appendChild(form);
  explicitYearInput.addEventListener('focus', stopPlay);
  explicitYearInput.addEventListener('input', () => explicitYearInput.setCustomValidity(''));
  explicitYearInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      explicitYearInput.value = current;
      explicitYearInput.setCustomValidity('');
      explicitYearInput.blur();
      event.preventDefault();
      event.stopPropagation();
    }
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const year = parseYearInput(explicitYearInput.value);
    if (year === null) {
      explicitYearInput.setCustomValidity('请输入前763年至1911年的整数年份，公元前用负数；没有0年。');
      explicitYearInput.reportValidity();
      return;
    }
    explicitYearInput.setCustomValidity('');
    stopPlay();
    setYear(year);
    explicitYearInput.value = current;
    flushRegions();
  });
  explicitEraSelect.addEventListener('change', () => {
    const dynasty = DYNASTIES.find((item) => item.name === explicitEraSelect.value);
    if (dynasty) { stopPlay(); setYear(dynasty.start); flushRegions(); }
  });
  if (yearEl) {
    yearEl.title = '点击输入年份';
    yearEl.addEventListener('click', () => { explicitYearInput.focus(); explicitYearInput.select(); });
  }
}

export function initTimeline() {
  current = getInitialYear();
  const el = document.getElementById('timeline');
  yearEl = document.getElementById('current-year');
  eraEl = document.getElementById('current-era');
  playBtn = document.getElementById('tl-play');

  for (const dynasty of DYNASTIES) {
    const band = document.createElement('button');
    band.type = 'button';
    band.title = dynasty.name + ' · ' + formatYear(dynasty.start);
    band.setAttribute('aria-label', '跳到' + band.title);
    band.addEventListener('click', () => { setYear(dynasty.start); flushRegions(); });
    band.className = 'tl-era';
    const label = document.createElement('span');
    label.textContent = dynasty.name;
    label.className = 'era-name-' + dynasty.name.length;
    band.appendChild(label);
    band.style.left = (dynasty.start - MIN_YEAR) / (MAX_YEAR - MIN_YEAR) * 100 + '%';
    band.style.width = (dynasty.end - dynasty.start) / (MAX_YEAR - MIN_YEAR) * 100 + '%';
    el.appendChild(band);
    eraBands.set(dynasty.name, band);
  }

  // 节点标记：主要朝代分界点
  MARK_YEARS.forEach((y) => {
    const pct = ((y - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'tl-node';
    dot.style.left = `${pct}%`;
    dot.title = `${formatYear(y)} · ${eraFor(y)}`;
    dot.setAttribute('aria-label', `跳到 ${dot.title}`);
    dot.dataset.year = y;
    el.appendChild(dot);
  });

  getAllEvents().forEach((event) => {
    const pct = ((event.year - MIN_YEAR) / (MAX_YEAR - MIN_YEAR)) * 100;
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'tl-event';
    dot.style.left = `${pct}%`;
    dot.title = `${formatYear(event.year)} · ${event.title}`;
    dot.setAttribute('aria-label', dot.title);
    dot.dataset.eventId = event.id;
    el.appendChild(dot);
  });

  const preview = document.createElement('output');
  preview.className = 'tl-preview';
  preview.hidden = true;
  el.appendChild(preview);
  el.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || event.target.closest('.tl-era, .tl-node, .tl-event')) {
      preview.hidden = true;
      return;
    }
    const year = normalizeHistoricalYear(yearFromEvent(event), current);
    preview.textContent = eraFor(year) + ' · ' + formatYear(year);
    preview.style.left = (year - MIN_YEAR) / (MAX_YEAR - MIN_YEAR) * 100 + '%';
    preview.hidden = false;
  });
  el.addEventListener('pointerleave', () => { preview.hidden = true; });

  // 拖动手柄
  handleEl = document.createElement('button');
  handleEl.type = 'button';
  handleEl.setAttribute('role', 'slider');
  handleEl.setAttribute('aria-label', '当前年份，左右键调整，Shift 加速十年');
  handleEl.setAttribute('aria-valuemin', MIN_YEAR);
  handleEl.setAttribute('aria-valuemax', MAX_YEAR);
  handleEl.id = 'tl-handle';
  el.appendChild(handleEl);
  el.tabIndex = 0;
  el.setAttribute('aria-label', '历史时间轴，聚焦后可用左右键微调年份');
  el.style.touchAction = 'none';

  function yearFromEvent(e) {
    const rect = el.getBoundingClientRect();
    if (!rect.width) return current;
    const x = Math.max(0, Math.min(rect.width, (e.touches ? e.touches[0].clientX : e.clientX) - rect.left));
    return MIN_YEAR + (x / rect.width) * (MAX_YEAR - MIN_YEAR);
  }

  let dragging = false;
  // 拖动时节流：用 requestAnimationFrame 合并，避免每次 mousemove 都全量 applyYear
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

  const start = (e) => { if (e.target.closest('.tl-node, .tl-event, .tl-era')) return; dragging = true; stopPlay(); setYear(yearFromEvent(e)); };
  const move = (e) => { if (dragging) scheduleSet(e); };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; if (lastEvent) setYear(yearFromEvent(lastEvent)); }
    lastEvent = null;
    flushRegions();
  };

  el.addEventListener('mousedown', start);
  el.addEventListener('touchstart', start, { passive: true });
  window.addEventListener('mousemove', move);
  window.addEventListener('touchmove', move, { passive: true });
  window.addEventListener('mouseup', end);
  window.addEventListener('touchend', end);
  window.addEventListener('touchcancel', end);
  window.addEventListener('blur', end);

  // 点击节点直接跳转
  el.addEventListener('click', (e) => {
    if (e.target.classList.contains('tl-event')) {
      stopPlay();
      if (eventSelectHandler) eventSelectHandler(e.target.dataset.eventId);
      return;
    }
    if (e.target.classList.contains('tl-node')) { stopPlay(); setYear(Number(e.target.dataset.year)); }
  });

  // 播放按钮
  if (playBtn) playBtn.addEventListener('click', togglePlay);
  for (const [id, step] of [['year-prev', -1], ['year-next', 1]]) {
    document.getElementById(id)?.addEventListener('click', () => {
      setYear(current + step);
      flushRegions();
    });
  }

  // 键盘 ←/→ 微调（焦点不在输入框时；Shift 加速 ×10）
  el.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || (e.target !== el && e.target !== handleEl)) return;
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (playing) stopPlay();
      const d = (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1);
      setYear(e.key === 'Home' ? MIN_YEAR : e.key === 'End' ? MAX_YEAR : current + d);
    }
  });

  document.addEventListener('visibilitychange', () => { if (document.hidden) stopPlay(); });
  initYearControls();
  setYear(current);
}
