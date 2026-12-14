import { Graph } from './networkCanvas.js';
import { figures as figuresApi } from './api.js';

// 关系类型 → 大类。图例按这 5 大类聚合 + 上色。
const CATEGORIES = [
  { key: 'kin',     label: '亲属', color: '#c05643', keywords: ['親屬', '亲属', '父', '母', '子', '女', '兄', '弟', '姐', '妹', '祖父', '祖', '孫', '孙', '妻', '夫', '叔', '伯', '姪', '侄', '甥', '堂', '族'] },
  { key: 'teacher', label: '师承', color: '#4769a6', keywords: ['師', '师', '弟子', '門生', '门生', '受業', '受业', '傳', '传'] },
  { key: 'friend',  label: '交游', color: '#218775', keywords: ['從遊','從Y遊','友', '交遊', '交游', '相識', '相识', '宴', '贈', '赠', '唱和'] },
  { key: 'sponsor', label: '举荐', color: '#b57a27', keywords: ['舉', '举', '薦', '荐', '同僚', '上司', '下屬', '下属', '任', '辟'] },
  { key: 'rival',   label: '敌对', color: '#88508e', keywords: ['彈劾', '弹劾', '敵', '敌', '攻', '伐', '叛', '降'] },
];
const DEFAULT_CATEGORY = { key: 'other', label: '其他', color: '#71808d', keywords: [] };

/** 把任意 CBDB 关系类型字符串归到 5 大类之一（大小写/繁简无关的包含匹配）。 */
export function categoryOf(type) {
  if (!type) return DEFAULT_CATEGORY;
  const t = String(type);
  if (/師|师|弟子|門生|门生|受業|受业|傳授|传授|學生|学生|門人|门人/.test(t)) return CATEGORIES.find(cat => cat.key === 'teacher');
  for (const cat of CATEGORIES) {
    if (cat.keywords.some((k) => t.includes(k))) return cat;
  }
  return DEFAULT_CATEGORY;
}

/** 图例用：返回全部大类（含「其他」），顺序固定。 */
export function getRelationCategories() {
  return [...CATEGORIES, DEFAULT_CATEGORY];
}

// ---- 持久化图谱状态 ----
let graph = null;

let generation = 0;
let dataNodes = new Map(), dataEdges = new Map(), relationPages = new Map();
const loadingIds = new Set();
let nodeDepth = new Map();         // id -> 层级（focal=0，1 阶邻居=1，展开引入=父+1）
let expandedChildren = new Map();  // id -> Set(childId) 该节点展开时引入的子节点
let expandedSet = new Set();       // 已展开的节点 id（视觉虚线）

let state = {                      // 当前渲染上下文
  container: null, onNodeClick: null, options: {}, focusId: null, selectedId: null,
};

function edgeKey(from, to, type) { return `${from}|${to}|${type}`; }
function refresh() {
  graph.update(dataNodes, dataEdges, state, expandedSet, categoryOf);
  notifyDataChange();
}
export function adjustView(factor) { graph?.zoom(factor); }

/** 销毁当前图（切换人物 / 离开页面时调用）。 */
export function destroyFigureGraph() {
  generation++;
  if (graph) {
    graph.destroy();
    graph = null;
  }
  nodeDepth.clear();
  expandedChildren.clear();
  expandedSet.clear();

  dataNodes.clear(); dataEdges.clear(); relationPages.clear(); loadingIds.clear();
  state = { container: null, onNodeClick: null, options: {}, focusId: null, selectedId: null };
}

/** 渲染关系图（初始化 / 重置焦点）。data: { nodes:[figure], edges:[{from,to,type,year}] }。
 *  返回 false 表示数据不足以渲染。sidebar 旧调用（不传 options）零改动兼容。 */
export function renderFigureGraph(container, data, focusId, onNodeClick, options = {}) {
  destroyFigureGraph();
  const { nodes = [], edges = [] } = data || {};
  if (!nodes.length || !container) return false;

  state = { container, onNodeClick, options, focusId, selectedId: options.selectedId ?? focusId };
  nodes.forEach(n => dataNodes.set(Number(n.id), n));
  edges.forEach(e => dataEdges.set(edgeKey(e.from, e.to, e.type), e));
  relationPages.set(Number(focusId), { total: data.total ?? edges.length, nextOffset: data.nextOffset ?? edges.length, hasMore: !!data.hasMore });
  for (const id of dataNodes.keys()) nodeDepth.set(id, id === focusId ? 0 : 1);
  graph = new Graph(container, {
    select(id) { state.options.onNodeSelect?.(id); state.onNodeClick?.(id); },
    toggle(id) {
      if (id !== state.focusId) toggleExpand(id).catch(() => options.onError?.('关系加载失败，请重试'));
    },
    zoom: options.onZoom,
  });
  refresh();
  return true;
}

export function getGraphData() {
  return { nodes: [...dataNodes.values()], edges: [...dataEdges.values()], expandedIds: [...expandedSet], pages: Object.fromEntries(relationPages) };
}
function notifyDataChange() { state.options?.onDataChange?.(getGraphData()); }
export function isNodeExpanded(id) { return expandedSet.has(Number(id)); }
export function relationPageFor(id) { return relationPages.get(Number(id)); }
export function resizeFigureGraph() {
  const container = state.container;
  if (graph && container?.clientWidth > 0 && container?.clientHeight > 0) graph.resize(container.clientWidth, container.clientHeight);
}

export function getGraphSession() {
  return { ...getGraphData(), focusId: state.focusId, selectedId: state.selectedId, depths: [...nodeDepth], children: [...expandedChildren].map(([id, children]) => [id, [...children]]) };
}
export function restoreGraphSession(saved) {
  if (!graph || !saved || saved.focusId !== state.focusId) return;
  nodeDepth = new Map(saved.depths || []);
  expandedChildren = new Map((saved.children || []).map(([id, children]) => [id, new Set(children)]));
  expandedSet = new Set(saved.expandedIds || []);
  relationPages = new Map(Object.entries(saved.pages || {}).map(([id, page]) => [Number(id), page]));
  refresh();
}

/** 展开/收起切换（绑定到 node:dblclick）。 */
export async function toggleExpand(id) {
  if (id == null || !graph) return;
  if (expandedSet.has(id)) await collapseNode(id);
  else await expandNode(id);
}

/** 展开某节点：拉它的 1 阶关系，把新邻居并入图（depth=父+1），重跑布局。 */
export async function expandNode(id) {
  return mergeRelationPage(id, false);
}
export async function loadMoreRelations(id) {
  return mergeRelationPage(id, true);
}
async function mergeRelationPage(id, more) {
  id = Number(id);
  if (!graph || !dataNodes.has(id) || loadingIds.has(id) || (!more && expandedSet.has(id))) return;
  const page = relationPages.get(id);
  if (more && !page?.hasMore) return;
  const currentGeneration = generation;
  loadingIds.add(id);
  let rel;
  try {
    rel = await figuresApi.relations(id, { offset: more ? page.nextOffset : 0 });
  } catch (e) {
    console.warn('[figureGraph] 拉取关系失败:', e);
    throw e;
  } finally {
    if (currentGeneration === generation) loadingIds.delete(id);
  }
  if (!rel || !rel.nodes || currentGeneration !== generation || !graph || !dataNodes.has(id)) return;
  relationPages.set(id, { total: rel.total ?? rel.edges?.length ?? 0, nextOffset: rel.nextOffset ?? rel.edges?.length ?? 0, hasMore: !!rel.hasMore });
  rel.nodes.forEach(n => dataNodes.set(Number(n.id), n));
  (rel.edges || []).forEach(e => dataEdges.set(edgeKey(e.from, e.to, e.type), e));

  const parentDepth = nodeDepth.get(id);
  const childDepth = parentDepth == null ? 1 : parentDepth + 1;
  const introduced = new Set(expandedChildren.get(id) || []);

  for (const n of rel.nodes) {
    const nid = Number(n.id);
    if (nid === id || nodeDepth.has(nid)) continue; // 已在图里则不动（保留原层级）
    nodeDepth.set(nid, childDepth);
    introduced.add(nid);

  }
  expandedSet.add(id);
  expandedChildren.set(id, introduced);
  refresh();
}

export async function collapseNode(id) {
  if (!graph || !expandedSet.has(id)) return;
  const removeIds = collectDescendants(id);
  for (const [key, edge] of dataEdges) {
    if (removeIds.has(edge.from) || removeIds.has(edge.to)) dataEdges.delete(key);
  }
  for (const rid of removeIds) {
    nodeDepth.delete(rid);
    expandedSet.delete(rid);
    expandedChildren.delete(rid);
    dataNodes.delete(rid);
    relationPages.delete(rid);
  }
  expandedSet.delete(id);
  expandedChildren.delete(id);
  relationPages.delete(id);
  refresh();
}

/** 递归收集 id 展开引入的全部后代（含多层展开）。 */
function collectDescendants(id) {
  const out = new Set();
  const stack = [...(expandedChildren.get(id) || [])];
  while (stack.length) {
    const cur = stack.pop();
    if (!out.has(cur)) out.add(cur);
    for (const c of (expandedChildren.get(cur) || [])) stack.push(c);
  }
  return out;
}

export function setLayout(layout) {
  if (!graph) return;
  state.options.layout = layout;
  graph.update(dataNodes, dataEdges, state, expandedSet, categoryOf);
}

export function setSelected(id, locate = false) {
  state.selectedId = id;
  graph?.select(id, locate);
}

export function setHiddenTypes(hiddenTypes) {
  state.options.hiddenTypes = hiddenTypes;
  if (graph) setLayout(state.options.layout);
}
