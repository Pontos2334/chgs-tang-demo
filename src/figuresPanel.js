// 历史人物面板：侧栏人物搜索 + 选中人物画地图轨迹 + 跳转全屏关系网络页。
// sidebar 不再内嵌 G6 关系图（太卡）；关系网络在独立页 figures.html 查看。
// 搜索框挂在 sidebar；选中人物后：
//   1) 地图画一生轨迹（map.showFigureTrajectory）
//   2) learning-panel 切到人物模式（showFigureLearning）显示人物卡 + 「全屏查看关系网络」跳转
import { figures as figuresApi } from './api.js';
import { showFigureTrajectory, clearFigureTrajectory } from './map.js';
import { showFigureLearning } from './learningPanel.js';
import { toast } from './status.js';
import { DYNASTIES, getCurrentEra } from './timeline.js';

let input, results, dynastySelect;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/** 选中一个人物：拉详情+轨迹+关系条数。sidebar 不再渲染 G6 关系图（太卡，移到全屏页），
 *  仅画地图轨迹 + 在学习面板显示人物卡与「全屏查看关系网络」跳转。 */
async function selectFigure(id) {
  try {
    const [figure, addresses, rel] = await Promise.all([
      figuresApi.get(id),
      figuresApi.addresses(id),
      figuresApi.relations(id),
    ]);
    const n = showFigureTrajectory(addresses, figure.name);
    if (!n) toast('该人物暂无可定位的轨迹点');

    showFigureLearning(figure, rel?.edges?.length || 0);
    // 清除轨迹按钮
    document.getElementById('figure-clear-traj')
      ?.addEventListener('click', clearFigureTrajectory);

    // 选中人物后，全屏跳转按钮带上 ?id= 直达该人物关系网络
    const fsLink = document.getElementById('figure-fullscreen-link');
    if (fsLink) fsLink.href = `figures.html?id=${figure.id}`;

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

  // 离开页面/切换时清理轨迹（sidebar 已无 G6 图实例）
  window.addEventListener('beforeunload', () => {
    clearFigureTrajectory();
  });
}
