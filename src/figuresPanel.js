// 历史人物面板：侧栏人物搜索 + 选中人物画地图轨迹 + 跳转全屏关系网络页。
// sidebar 不再内嵌 G6 关系图（太卡）；关系网络在独立页 figures.html 查看。
// 搜索框挂在 sidebar；选中人物后：
//   1) 地图画一生轨迹（map.showFigureTrajectory）
//   2) learning-panel 切到人物模式（showFigureLearning）显示人物卡 + 「全屏查看关系网络」跳转
import { figures as figuresApi } from './api.js';
import { showFigureTrajectory, clearFigureTrajectory } from './map.js';
import { showFigureLearning } from './learningPanel.js';
import { toast } from './status.js';
import { DYNASTIES } from './timeline.js';
import { createFigureSearch } from './figureSearchBox.js';

let input, results, dynastySelect;
let selectionController, selectionVersion = 0, searchBox, loadState;

/** 选中一个人物：拉详情+轨迹+关系条数。sidebar 不再渲染 G6 关系图（太卡，移到全屏页），
 *  仅画地图轨迹 + 在学习面板显示人物卡与「全屏查看关系网络」跳转。 */
async function selectFigure(id) {
  selectionController?.abort();
  selectionController = new AbortController();
  const version = ++selectionVersion;
  const options = { signal: selectionController.signal };
  if (loadState) { loadState.textContent = '正在加载人物与活动地点…'; loadState.setAttribute('role', 'status'); }
  try {
    const [figure, addresses, rel] = await Promise.all([
      figuresApi.get(id, options),
      figuresApi.addresses(id, options),
      figuresApi.relations(id, options),
    ]);
    if (version !== selectionVersion) return;
    const n = showFigureTrajectory(addresses, figure.name);
    if (!n) toast('该人物暂无可定位的轨迹点');

    showFigureLearning(figure, rel?.total ?? rel?.edges?.length ?? 0);
    // 清除轨迹按钮
    document.getElementById('figure-clear-traj')
      ?.addEventListener('click', clearFigureTrajectory);

    // 选中人物后，全屏跳转按钮带上 ?id= 直达该人物关系网络
    const fsLink = document.getElementById('figure-fullscreen-link');
    if (fsLink) fsLink.href = `figures.html?id=${figure.id}&return=${encodeURIComponent(location.href)}`;

    if (input) input.value = figure.name;
    if (results) results.style.display = 'none';
    if (loadState) loadState.textContent = n ? '已显示相关活动地点；时间不详的地点不代表行程先后。' : '此人物暂无可定位的活动地点，可继续查看详情与关系。';
  } catch (e) {
    if (e.name === 'AbortError' || version !== selectionVersion) return;
    if (loadState) {
      loadState.textContent = '人物加载失败，';
      const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '重试';
      retry.addEventListener('click', () => selectFigure(id)); loadState.appendChild(retry);
    }
  }
}

export function initFigures() {
  input = document.getElementById('figure-search-input');
  results = document.getElementById('figure-search-results');
  dynastySelect = document.getElementById('figure-dynasty');
  if (!input) return;

  // 朝代下拉：(不限) + 14 朝代，默认全朝代，避免隐藏其他朝代的搜索结果
  if (dynastySelect && !dynastySelect.options.length) {
    dynastySelect.add(new Option('全朝代', ''));
    DYNASTIES.forEach((d) => dynastySelect.add(new Option(d.name, d.name)));
  }
  searchBox = createFigureSearch({ input, results, dynasty: dynastySelect, onSelect: selectFigure });
  loadState = document.createElement('p'); loadState.className = 'figure-load-state basemap-hint';
  loadState.setAttribute('aria-live', 'polite');
  input.parentElement.insertAdjacentElement('afterend', loadState);

  // 离开页面/切换时清理轨迹（sidebar 已无 G6 图实例）
  window.addEventListener('beforeunload', () => {
    clearFigureTrajectory();
    selectionController?.abort(); searchBox?.destroy();
  });
}
