// 历史人物面板：侧栏人物搜索 + 与地图轨迹/G6 关系图联动。
// 搜索框挂在 sidebar；选中人物后：
//   1) 地图画一生轨迹（map.showFigureTrajectory）
//   2) learning-panel 切到人物模式（showFigureLearning）+ 渲染 G6 关系图
//   3) 点 G6 节点 → 切到该人物（递归 1~2）
import { figures as figuresApi } from './api.js';
import { showFigureTrajectory, clearFigureTrajectory } from './map.js';
import { showFigureLearning } from './learningPanel.js';
import { renderFigureGraph, destroyFigureGraph } from './figureGraph.js';
import { toast } from './status.js';
import { DYNASTIES, getCurrentEra } from './timeline.js';

let input, results, dynastySelect;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 选中一个人物：拉详情+轨迹+关系，三处联动。 */
async function selectFigure(id) {
  try {
    const [figure, addresses, rel] = await Promise.all([
      figuresApi.get(id),
      figuresApi.addresses(id),
      figuresApi.relations(id),
    ]);
    const n = showFigureTrajectory(addresses, figure.name);
    if (!n) toast('该人物暂无可定位的轨迹点');

    const graphContainer = showFigureLearning(figure, rel.edges.length);
    // G6 容器需已挂载且有尺寸。若学习面板刚从折叠态展开（grid 列宽 transition 0.2s），
    // 容器此刻 clientWidth 可能为 0 —— 等过渡完成再渲染；否则下一帧即可。
    const render = () => renderFigureGraph(graphContainer, rel, id, (nextId) => selectFigure(nextId));
    if (graphContainer && graphContainer.clientWidth > 0) requestAnimationFrame(render);
    else setTimeout(render, 240);
    // 清除轨迹按钮
    graphContainer?.parentElement.querySelector('#figure-clear-traj')
      ?.addEventListener('click', clearFigureTrajectory);

    if (input) input.value = figure.name;
    if (results) results.style.display = 'none';
  } catch (e) {
    toast('加载人物失败');
    console.warn('[figures]', e);
  }
}

function renderResults(list) {
  if (!results) return;
  results.innerHTML = '';
  if (!list.length) { results.style.display = 'none'; return; }
  results.style.display = 'block';
  list.forEach((f) => {
    const li = document.createElement('li');
    const fy = (y) => (y == null ? '' : (Number(y) < 0 ? `前${-y}` : `${y}`));
    li.innerHTML = `<span class="res-badge">人</span><span class="res-name">${esc(f.name)}</span><span class="res-modern">${fy(f.index_year) || ''}${f.dynasty ? ' · ' + esc(f.dynasty) : ''}</span>`;
    li.addEventListener('click', () => selectFigure(f.id));
    results.appendChild(li);
  });
}

export function initFigures() {
  input = document.getElementById('figure-search-input');
  results = document.getElementById('figure-search-results');
  dynastySelect = document.getElementById('figure-dynasty');
  if (!input) return;

  // 朝代下拉：(不限) + 14 朝代，默认跟随时间轴当前朝代
  if (dynastySelect && !dynastySelect.options.length) {
    const cur = getCurrentEra();
    dynastySelect.add(new Option('全朝代', ''));
    DYNASTIES.forEach((d) => dynastySelect.add(new Option(d.name, d.name)));
    if ([...dynastySelect.options].some((o) => o.value === cur)) dynastySelect.value = cur;
    // 切换朝代时，若搜索框已有内容则立即重搜
    dynastySelect.addEventListener('change', () => { if (input.value.trim()) input.dispatchEvent(new Event('input')); });
  }
  const dynasty = () => dynastySelect?.value || '';

  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) { renderResults([]); return; }
    timer = setTimeout(async () => {
      try {
        const list = await figuresApi.search(q, dynasty());
        renderResults(list);
      } catch { /* api.js 已 toast */ }
    }, 200);
  });
  input.addEventListener('focus', () => { if (input.value) input.dispatchEvent(new Event('input')); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.figure-search-wrap')) results.style.display = 'none';
  });

  // 离开页面/切换时清理轨迹与图（可选，防 G6 泄漏）
  window.addEventListener('beforeunload', () => {
    clearFigureTrajectory();
    destroyFigureGraph();
  });
}
