// 人物网络图谱独立页控制器。
// 与地图页的 figuresPanel.js 共用后端 API 与 figureGraph 渲染，但本页无地图：
//   搜索 → 选中人物 → 大画布渲染关系网 + 图例(关系类型筛选) + 节点详情侧栏 + 布局切换。
//   URL ?id=<id> 启动即展开该人物（地图页 sidebar「打开全屏网络」按钮跳转而来）。
import { figures as figuresApi } from './api.js';
import {
  renderFigureGraph,
  destroyFigureGraph,
  setLayout,
  setSelected,
  setHiddenTypes,
  getRelationCategories,
  categoryOf,
  resizeFigureGraph,
  getGraphSession,
  restoreGraphSession,
  toggleExpand,
  loadMoreRelations,
  isNodeExpanded,
  relationPageFor,
} from './figureGraph.js';
import { toast } from './status.js';
import { createFigureSearch } from './figureSearchBox.js';

let searchInput, resultsEl, legendEl, graphWrap, graphEl, emptyEl, detailBodyEl;
let layoutBtns;
let dynastySelect;

let currentData = null;        // 当前 {nodes,edges}，供布局切换/筛选复用
let currentFocusId = null;     // 焦点人物 id
let selectedId = null;         // 当前选中（详情卡）节点 id
let hiddenTypes = new Set();   // 图例隐藏的大类 key
let layoutType = 'force';      // force | radial | dagre
let selectController, detailController, selectVersion = 0, detailVersion = 0, searchBox;
let selectedDetail = null, resizeObserver;
const SESSION_KEY = 'chgs.figures.session';

function saveSession() {
  try { sessionStorage.setItem(SESSION_KEY, JSON.stringify({ focusId: currentFocusId, selectedId, layoutType, hiddenTypes: [...hiddenTypes], graph: getGraphSession() })); } catch { /* Private mode / storage limit must not interrupt browsing. */ }
}
function detailMessage(text, retry) {
  detailBodyEl.replaceChildren();
  const p = document.createElement('p'); p.className = 'fp-async-state'; p.setAttribute('role', 'status'); p.textContent = text; detailBodyEl.appendChild(p);
  if (retry) { const button = document.createElement('button'); button.type = 'button'; button.className = 'fp-retry'; button.textContent = '重试'; button.addEventListener('click', retry); detailBodyEl.appendChild(button); }
}

// 14 朝代名（与 src/timeline.js 的 DYNASTIES 逐字一致；本独立页不 import timeline 以免
// 连带加载 map/basemap/learning 依赖）。仅用于朝代下拉筛选项。
const DYNASTIES = [
  '先秦', '秦', '汉', '三国', '晋', '南北朝', '隋', '唐', '五代', '北宋',
  '南宋', '元', '明', '清',
];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function fy(y) {
  return y == null ? '' : (Number(y) < 0 ? `前${-y}` : `${y}`);
}

/** 把当前 currentData + 状态（布局/筛选/选中）渲染进 G6 画布。 */
function renderGraph() {
  if (!currentData || !currentData.nodes?.length) return;
  emptyEl.style.display = 'none';
  renderFigureGraph(
    graphEl,
    currentData,
    currentFocusId,
    null, // onNodeClick 不用：本页点节点只看详情，不切换人物
    {
      layout: layoutType,
      hiddenTypes,
      selectedId,
      onNodeSelect: (id) => onNodeSelect(id),
      onError: toast,
      onDataChange: (data) => {
        currentData = { ...currentData, ...data };
        renderLegend();
        if (selectedDetail) renderDetail(selectedDetail.figure, selectedDetail.addresses, selectedDetail.offices, extractNeighbors(selectedDetail.figure.id));
        saveSession();
      },
    },
  );
}

/** 点击节点：拉详情+活动地填右侧栏 + 设为选中高亮 + 重渲染（更新节点视觉）。
 *  不拉 relations（点节点要快）；邻居关系从当前已加载网络提取。 */
async function onNodeSelect(id) {
  if (selectedDetail?.figure.id === id) { setSelected(id); window.dispatchEvent(new CustomEvent('figure:detail')); return; }
  detailController?.abort(); detailController = new AbortController();
  const version = ++detailVersion; const options = { signal: detailController.signal };
  detailMessage('正在加载人物详情…'); window.dispatchEvent(new CustomEvent('figure:detail'));
  try {
    const [figure, addresses, offices] = await Promise.all([
      figuresApi.get(id, options),
      figuresApi.addresses(id, options),
      figuresApi.offices(id, options),
    ]);
    if (version !== detailVersion) return;
    selectedId = id; selectedDetail = { figure, addresses, offices };
    renderDetail(figure, addresses, offices, extractNeighbors(id));
    setSelected(id); saveSession();
  } catch (e) {
    if (e.name === 'AbortError' || version !== detailVersion) return;
    detailMessage('人物详情加载失败，请检查连接。', () => onNodeSelect(id));
  }
}

/** 从当前网络数据里提取与 figureId 直接相连的邻居，按关系大类分组。
 *  返回 { catKey: [{type, name}, ...] }。零额外请求。 */
function extractNeighbors(figureId) {
  const nodes = currentData?.nodes || [];
  const edges = currentData?.edges || [];
  const nameById = new Map(nodes.map((n) => [n.id, n.name]));
  const groups = {};
  for (const e of edges) {
    let otherId = null;
    if (e.from === figureId) otherId = e.to;
    else if (e.to === figureId) otherId = e.from;
    if (otherId == null) continue;
    const cat = categoryOf(e.type);
    (groups[cat.key] = groups[cat.key] || []).push({
      type: e.type || '关系',
      id: otherId,
      name: nameById.get(otherId) || `#${otherId}`,
    });
  }
  return groups;
}

// 地址按类型分类：籍贯 / 卒地 / 活动。addr_type 是 CBDB 繁体（籍貫(基本地址)/死所/葬地…），用关键词包含匹配。
const ADDR_ORIGIN_KW = ['籍貫', '籍贯', '祖籍', '出生地', '卜居', '落籍', '本族'];
const ADDR_DEATH_KW = ['死所', '葬地'];
function classifyAddr(t) {
  if (!t) return 'activity';
  if (ADDR_ORIGIN_KW.some((k) => t.includes(k))) return 'origin';
  if (ADDR_DEATH_KW.some((k) => t.includes(k))) return 'death';
  return 'activity';
}

/** 地点分区：按 籍贯 / 活动·任所 / 卒地 三组渲染（每组前 6 条）。 */
function addrGroupedHtml(addresses) {
  if (!addresses || !addresses.length) return '';
  const groups = { origin: [], activity: [], death: [] };
  for (const a of addresses) groups[classifyAddr(a.addr_type)].push(a);
  const titles = { origin: '籍贯', activity: '活动 / 任所', death: '卒地' };
  const order = ['origin', 'activity', 'death'];
  const html = order
    .filter((k) => groups[k].length)
    .map((k) => {
      const list = groups[k];
      const row = (a) => `<li><span class="fp-addr-name">${esc(a.addr_name)}</span><span class="fp-addr-year">${a.year != null ? esc(fy(a.year)) : '时间不详'}</span></li>`;
      const shown = list.slice(0, 6);
      const more = list.length - shown.length;
      return `<div class="fp-addr-group">
          <div class="fp-addr-gtitle">${titles[k]} <span class="fp-addr-gcount">${list.length}</span></div>
          <ul class="fp-addr-list">${shown.map(row).join('')}</ul>
          ${more > 0 ? `<details class="fp-more"><summary>展开其余 ${more} 条地点</summary><ul class="fp-addr-list">${list.slice(6).map(row).join('')}</ul></details>` : ''}
        </div>`;
    }).join('');
  return `<div class="fp-card-sec"><div class="fp-card-sec-title">地点 <span class="fp-card-sec-count">${addresses.length}</span></div>${html}</div>`;
}

/** 仕历分区：官职 + 起止年（+ notes 截断）。 */
function officesHtml(offices) {
  if (!offices || !offices.length) return '';
  return `<div class="fp-card-sec">
      <div class="fp-card-sec-title">仕历 <span class="fp-card-sec-count">${offices.length}</span></div>
      <ul class="fp-office-list">${offices.map((o) => {
        const yr = (o.first_year != null || o.last_year != null)
          ? `${o.first_year != null ? fy(o.first_year) : '?'}${o.last_year != null && o.last_year !== o.first_year ? '–' + fy(o.last_year) : ''}`
          : '';
        const notes = o.notes ? o.notes.slice(0, 80) : '';
        return `<li>
            <div class="fp-office-row"><span class="fp-office-name">${esc(o.office_name)}</span>${yr ? `<span class="fp-office-year">${esc(yr)}</span>` : ''}</div>
            ${notes ? (o.notes.length > 80 ? `<details class="fp-office-notes"><summary>${esc(notes)}… 展开全文</summary><p>${esc(o.notes)}</p></details>` : `<div class="fp-office-notes">${esc(notes)}</div>`) : ''}
          </li>`;
      }).join('')}</ul>
    </div>`;
}

/** 渲染右侧详情卡：基础信息 + 地点(分组) + 仕历 + 当前网络关系分组。 */
function renderDetail(figure, addresses, offices, neighbors) {
  const life = (figure.birth_year != null || figure.death_year != null)
    ? `${figure.birth_year != null ? fy(figure.birth_year) : '?'} – ${figure.death_year != null ? fy(figure.death_year) : '?'}`
    : null;

  // 当前网络中的关系（按大类分组，每类最多 6 条）
  const cats = getRelationCategories();
  const groupsHtml = cats
    .filter((c) => neighbors[c.key] && neighbors[c.key].length)
    .map((c) => {
      const list = neighbors[c.key];
      const shown = list.slice(0, 6);
      const more = list.length - shown.length;
      const itemHtml = (it) => `<button type="button" class="fp-rel-item" data-select="${esc(it.id)}">${esc(it.type)}→${esc(it.name)}</button>`;
      return `<div class="fp-rel-group">
          <div class="fp-rel-cat"><i class="fp-rel-dot" style="background:${c.color}"></i>${esc(c.label)}<span class="fp-rel-cat-n">${list.length}</span></div>
          <div class="fp-rel-items">${shown.map(itemHtml).join('')}</div>${more > 0 ? `<details class="fp-more"><summary>展开其余 ${more} 条关系</summary><div class="fp-rel-items">${list.slice(6).map(itemHtml).join('')}</div></details>` : ''}
        </div>`;
    }).join('');
  const relHtml = groupsHtml
    ? `<div class="fp-card-sec"><div class="fp-card-sec-title">当前网络中的关系</div>${groupsHtml}</div>`
    : '<p class="fp-hint">该人物在当前网络中没有连线。</p>';

  const isFocus = figure.id === currentFocusId;
  const relationPage = relationPageFor(figure.id);
  detailBodyEl.innerHTML = `
    <div class="fp-card-facts">
      <div class="k">人物</div><div class="v">${esc(figure.name)}</div>
      ${figure.dynasty ? `<div class="k">朝代</div><div class="v">${esc(figure.dynasty)}</div>` : ''}
      ${life ? `<div class="k">生卒</div><div class="v">${esc(life)}</div>` : ''}
      ${figure.gender ? `<div class="k">性别</div><div class="v">${esc(figure.gender)}</div>` : ''}
      ${figure.entry ? `<div class="k">入仕</div><div class="v">${esc(figure.entry)}${figure.entry_year != null ? ` · ${esc(fy(figure.entry_year))}` : ''}</div>` : ''}
      ${figure.cbdb_pid != null ? `<div class="k">CBDB</div><div class="v">${esc(figure.cbdb_pid)}</div>` : ''}
    </div>
    ${figure.intro ? `<div class="fp-card-intro">${esc(figure.intro)}</div>` : ''}
    ${addrGroupedHtml(addresses)}
    ${officesHtml(offices)}
    ${relHtml}
    <div class="fp-card-sec fp-relation-actions">
      ${relationPage ? `<p class="fp-hint">此人物已载入 ${relationPage.nextOffset} / ${relationPage.total} 条关系记录。</p>` : ''}
      ${!isFocus ? `<button class="fp-focus-btn" type="button" data-expand="${esc(figure.id)}">${isNodeExpanded(figure.id) ? '收起此人的扩展关系' : '展开此人的关系'}</button>` : ''}
      ${relationPage?.hasMore ? `<button class="fp-focus-btn" type="button" data-more-relations="${esc(figure.id)}">继续载入此人的关系（每次最多 150 条）</button>` : ''}
    </div>
    ${!isFocus
      ? `<button class="fp-focus-btn" type="button" data-focus="${esc(figure.id)}">以此人为中心重绘网络</button>`
      : `<p class="fp-hint">这是当前网络的中心人物。</p>`}`;
}

/** 图例：聚合当前 edges 到 5+1 大类，渲染勾选项 + 数量。 */
function renderLegend() {
  const cats = getRelationCategories();
  const counts = {};
  for (const e of (currentData?.edges || [])) {
    const c = categoryOf(e.type);
    counts[c.key] = (counts[c.key] || 0) + 1;
  }
  legendEl.innerHTML = '';
  cats.forEach((cat) => {
    const n = counts[cat.key] || 0;
    if (n === 0 && cat.key === 'other') return; // 无「其他」边则不显示该行
    const li = document.createElement('li');
    const off = hiddenTypes.has(cat.key);
    li.className = off ? 'is-off' : '';
    li.dataset.cat = cat.key;
    li.innerHTML = `<label><input type="checkbox" ${off ? '' : 'checked'} aria-label="显示${esc(cat.label)}关系">
      <span class="lg-swatch" style="background:${cat.color}"></span>
      <span class="lg-label">${esc(cat.label)}</span>
      <span class="lg-count">${n}</span></label>`;
    li.querySelector('input').addEventListener('change', (event) => {
      if (event.target.checked) hiddenTypes.delete(cat.key);
      else hiddenTypes.add(cat.key);
      li.classList.toggle('is-off', !event.target.checked);
      setHiddenTypes(hiddenTypes); // 轻量更新边显隐，不重跑布局、不丢展开
      saveSession();
    });
    legendEl.appendChild(li);
  });
}

/** 选中一个人物：拉详情+关系+活动地，渲染图例/详情/图。 */
async function selectFigure(id, options = {}) {
  selectController?.abort(); detailController?.abort(); detailVersion++;
  selectController = new AbortController(); const version = ++selectVersion;
  const requestOptions = { signal: selectController.signal };
  detailMessage('正在加载人物、活动地点和关系…');
  try {
    const [figure, rel, addresses, offices] = await Promise.all([
      figuresApi.get(id, requestOptions),
      figuresApi.relations(id, requestOptions),
      figuresApi.addresses(id, requestOptions),
      figuresApi.offices(id, requestOptions),
    ]);
    if (version !== selectVersion) return;
    currentData = rel || { nodes: [], edges: [] };
    if (options.restore?.graph?.nodes?.length) currentData = { ...currentData, nodes: options.restore.graph.nodes, edges: options.restore.graph.edges };
    currentFocusId = id;
    selectedId = id;
    selectedDetail = { figure, addresses, offices };
    renderLegend();
    renderDetail(figure, addresses, offices, extractNeighbors(id));
    if (!currentData.nodes?.length) {
      emptyEl.style.display = 'flex';
      emptyEl.querySelector('.fp-empty-title').textContent = `${figure.name} 暂无关系数据`;
      destroyFigureGraph();
      return;
    }
    renderGraph();
    if (options.restore?.graph) restoreGraphSession(options.restore.graph);
    const url = new URL(location.href); const previous = url.searchParams.get('id'); url.searchParams.set('id', String(id));
    if (options.history !== false && previous !== String(id)) history.pushState(null, '', url);
    else history.replaceState(null, '', url);
    if (options.restore?.selectedId && options.restore.selectedId !== id) onNodeSelect(options.restore.selectedId);
    saveSession();
    // 同步搜索框文案
    if (searchInput) searchInput.value = figure.name;
    if (resultsEl) resultsEl.style.display = 'none';
  } catch (e) {
    if (e.name === 'AbortError' || version !== selectVersion) return;
    detailMessage('人物加载失败，请检查连接后重试。', () => selectFigure(id, options));
  }
}

export function initFiguresPage() {
  searchInput = document.getElementById('fp-search-input');
  resultsEl = document.getElementById('fp-results');
  dynastySelect = document.getElementById('fp-dynasty');
  legendEl = document.getElementById('fp-legend');
  graphWrap = document.getElementById('fp-canvas-wrap');
  graphEl = document.getElementById('fp-graph');
  emptyEl = document.getElementById('fp-empty');
  detailBodyEl = document.getElementById('fp-detail-body');
  layoutBtns = document.querySelectorAll('.fp-layout-btn');
  if (!searchInput || !graphEl) return;

  // 朝代下拉：全朝代 + 14 朝代，默认全朝代（独立页无时间轴）
  if (dynastySelect && !dynastySelect.options.length) {
    dynastySelect.add(new Option('全朝代', ''));
    DYNASTIES.forEach((name) => dynastySelect.add(new Option(name, name)));
  }
  searchBox = createFigureSearch({ input: searchInput, results: resultsEl, dynasty: dynastySelect, onSelect: selectFigure });

  // 布局切换（切布局但不丢已展开节点）
  layoutBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      layoutType = btn.dataset.layout;
      layoutBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      setLayout(layoutType);
      saveSession();
    });
  });

  // 详情卡事件委托（「以此人为中心重绘」）
  detailBodyEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-focus]');
    if (btn) selectFigure(Number(btn.dataset.focus));
    const neighbor = e.target.closest('[data-select]');
    if (neighbor) onNodeSelect(Number(neighbor.dataset.select));
    const action = e.target.closest('[data-expand], [data-more-relations]');
    if (action) {
      action.disabled = true; const label = action.textContent; action.textContent = '正在加载关系…';
      try {
        if (action.dataset.moreRelations) await loadMoreRelations(Number(action.dataset.moreRelations));
        else await toggleExpand(Number(action.dataset.expand));
      } catch { toast('关系加载失败，可重新点击重试'); }
      finally { action.disabled = false; action.textContent = label; }
    }
  });

  // 离开页面清理 G6（防泄漏）
  window.addEventListener('beforeunload', () => { saveSession(); searchBox?.destroy(); selectController?.abort(); detailController?.abort(); resizeObserver?.disconnect(); destroyFigureGraph(); });

  // 窗口和抽屉尺寸变化只调整画布，保留已展开的节点与视图
  let resizeTimer = null;
  const resize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resizeFigureGraph, 100); };
  window.addEventListener('resize', resize);
  if (typeof ResizeObserver !== 'undefined') { resizeObserver = new ResizeObserver(resize); resizeObserver.observe(graphWrap); }

  // URL ?id=<id> 直开
  const params = new URLSearchParams(window.location.search);
  let saved;
  try { saved = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch { /* ignore corrupt session */ }
  const initId = params.get('id') || saved?.focusId;
  if (saved && String(saved.focusId) === String(initId)) {
    layoutType = ['force', 'radial', 'dagre'].includes(saved.layoutType) ? saved.layoutType : 'force';
    hiddenTypes = new Set(saved.hiddenTypes || []);
    layoutBtns.forEach(btn => btn.classList.toggle('is-active', btn.dataset.layout === layoutType));
  }
  const returnLink = document.querySelector('.fp-back');
  if (returnLink && params.get('return')) { try { const back = new URL(params.get('return'), location.href); if (back.origin === location.origin && back.pathname === '/') returnLink.href = back.href; } catch { /* keep safe default */ } }
  window.addEventListener('popstate', () => { const id = new URLSearchParams(location.search).get('id'); if (id && /^\d+$/.test(id)) selectFigure(Number(id), { history: false }); });
  if (initId && /^\d+$/.test(String(initId))) {
    selectFigure(Number(initId), { history: false, restore: saved && String(saved.focusId) === String(initId) ? saved : undefined });
  } else {
    searchInput.focus();
  }
}
