import { applyYear } from './map.js';

const TANG_START = 618;
const TANG_END = 907;

// 关键时间节点（年份 → 朝代描述）
const NODES = [
  { year: 627, era: '贞观元年 · 初唐' },
  { year: 669, era: '总章二年 · 疆域极盛' },
  { year: 741, era: '开元二十九年 · 盛唐' },
  { year: 763, era: '宝应二年 · 安史之乱后' },
  { year: 907, era: '唐亡' },
];

let current = 741;

export function initTimeline() {
  const el = document.getElementById('timeline');
  const yearEl = document.getElementById('current-year');
  const eraEl = document.getElementById('current-era');

  // 节点标记
  NODES.forEach((n) => {
    const pct = ((n.year - TANG_START) / (TANG_END - TANG_START)) * 100;
    const dot = document.createElement('div');
    dot.className = 'tl-node';
    dot.style.left = `${pct}%`;
    dot.title = `${n.year} ${n.era}`;
    dot.dataset.year = n.year;
    el.appendChild(dot);
  });

  // 拖动手柄
  const handle = document.createElement('div');
  handle.id = 'tl-handle';
  el.appendChild(handle);

  function setYear(year) {
    current = Math.max(TANG_START, Math.min(TANG_END, Math.round(year)));
    const pct = ((current - TANG_START) / (TANG_END - TANG_START)) * 100;
    handle.style.left = `${pct}%`;
    yearEl.textContent = current;
    const node = NODES.reduce((acc, n) => (Math.abs(n.year - current) <= Math.abs(acc.year - current) ? n : acc), NODES[0]);
    eraEl.textContent = node.era;
    applyYear(current);
  }

  function yearFromEvent(e) {
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, (e.touches ? e.touches[0].clientX : e.clientX) - rect.left));
    return TANG_START + (x / rect.width) * (TANG_END - TANG_START);
  }

  let dragging = false;
  const start = (e) => { dragging = true; setYear(yearFromEvent(e)); };
  const move = (e) => { if (dragging) setYear(yearFromEvent(e)); };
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
