// G6 v5 关系图封装：把后端 /figures/:id/relations 的 {nodes,edges} 渲染成人物关系网。
// 节点=人物（名字+索引年），边=关系（类型上色：亲属/师承/交游/举荐/…）。
//
// 交互：
//   单击节点 → onNodeClick/onNodeSelect（sidebar=切换人物，独立页=看详情）
//   双击节点 → 展开/收起该节点的二阶关系（toggleExpand）
//   拖动节点 → drag-element-force 重新加热 d3-force，其他节点物理联动
//
// 架构：模块内持有持久化 Graph + 结构图谱状态（nodeDepth / expandedChildren /
// expandedSet），renderFigureGraph 负责初始化/重置焦点，expandNode/collapseNode
// 用 addNodeData/removeEdgeData 增量更新并重跑布局，保留已展开层级。
//
// renderFigureGraph 的 options（独立页用，sidebar 不传也兼容）：
//   options.layout      'force' | 'radial' | 'dagre'（默认 force=d3-force）
//   options.hiddenTypes Set<类别key>  按关系大类隐藏边（图例勾选用）
//   options.selectedId  选中高亮的节点 id
//   options.onNodeSelect(figureId)  单击节点回调（独立页=显示详情）
import { Graph, Tooltip } from '@antv/g6';
import { figures as figuresApi } from './api.js';

// 关系类型 → 大类。图例按这 5 大类聚合 + 上色。
const CATEGORIES = [
  { key: 'kin',     label: '亲属', color: '#dc2626', keywords: ['親屬', '亲属', '父', '母', '子', '女', '兄', '弟', '姐', '妹', '祖父', '祖', '孫', '孙', '妻', '夫', '叔', '伯', '姪', '侄', '甥', '堂', '族'] },
  { key: 'teacher', label: '师承', color: '#2563eb', keywords: ['師', '师', '弟子', '門生', '门生', '受業', '受业', '傳', '传'] },
  { key: 'friend',  label: '交游', color: '#16a34a', keywords: ['友', '交遊', '交游', '相識', '相识', '宴', '贈', '赠', '唱和'] },
  { key: 'sponsor', label: '举荐', color: '#9333ea', keywords: ['舉', '举', '薦', '荐', '同僚', '上司', '下屬', '下属', '任', '辟'] },
  { key: 'rival',   label: '敌对', color: '#7a1f1f', keywords: ['敵', '敌', '攻', '伐', '叛', '降'] },
];
const DEFAULT_CATEGORY = { key: 'other', label: '其他', color: '#9ca3af', keywords: [] };

/** 把任意 CBDB 关系类型字符串归到 5 大类之一（大小写/繁简无关的包含匹配）。 */
export function categoryOf(type) {
  if (!type) return DEFAULT_CATEGORY;
  const t = String(type);
  if (/師|师|弟子|門生|门生|受業|受业|傳授|传授/.test(t)) return CATEGORIES.find(cat => cat.key === 'teacher');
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
let graphReady = Promise.resolve();
let generation = 0;
let dataNodes = new Map(), dataEdges = new Map(), relationPages = new Map();
const loadingIds = new Set();
let nodeDepth = new Map();         // id -> 层级（focal=0，1 阶邻居=1，展开引入=父+1）
let expandedChildren = new Map();  // id -> Set(childId) 该节点展开时引入的子节点
let expandedSet = new Set();       // 已展开的节点 id（视觉虚线）
let edgeKeySet = new Set();        // 已存在的有向边 key（去重用）
let state = {                      // 当前渲染上下文
  container: null, onNodeClick: null, options: {}, focusId: null, selectedId: null,
};

function edgeColor(type) { return categoryOf(type).color; }
function edgeKey(from, to, type) { return `${from}|${to}|${type}`; }
async function redraw() {
  const instance = graph;
  await graphReady;
  if (instance && graph === instance) await instance.draw();
}

/** 销毁当前图（切换人物 / 离开页面时调用）。 */
export function destroyFigureGraph() {
  generation++;
  if (graph) {
    try { graph.destroy(); } catch { /* ignore */ }
    graph = null;
  }
  nodeDepth.clear();
  expandedChildren.clear();
  expandedSet.clear();
  edgeKeySet.clear();
  dataNodes.clear(); dataEdges.clear(); relationPages.clear(); loadingIds.clear();
  state = { container: null, onNodeClick: null, options: {}, focusId: null, selectedId: null };
}

/** 已展开节点用虚线边框、绿描边，提示「已展开」。字号随层级递减（关系多时不挤）。 */
function depthVisualProps(depth) {
  if (depth === 0) return { size: 28, fill: '#7a1f1f', labelFill: '#7a1f1f', font: 12 };
  if (depth === 1) return { size: 20, fill: '#f59e0b', labelFill: '#3a2a12', font: 10 };
  if (depth === 2) return { size: 16, fill: '#fbbf24', labelFill: '#5a3a12', font: 9 };
  return { size: 14, fill: '#fcd34d', labelFill: '#5a3a12', font: 9 };
}

function toG6Node(numId, n, depth) {
  return {
    id: String(numId),
    data: {
      label: n.name,
      year: n.index_year,
      depth,
      selected: numId === state.selectedId,
      expanded: expandedSet.has(numId),
    },
  };
}

function toG6Edge(e, hiddenSet) {
  const type = e.type;
  const key = edgeKey(e.from, e.to, type);
  return {
    id: `e:${key}`,
    source: String(e.from),
    target: String(e.to),
    data: { type, hidden: hiddenSet.has(categoryOf(type).key) },
  };
}

function behaviorsFor(layoutType) {
  // drag-element-force 仅对 d3-force 生效（拖动时重新加热模拟）；其余布局用静态 drag-element。
  const base = ['drag-canvas', 'zoom-canvas'];
  return layoutType === 'force' ? [...base, 'drag-element-force'] : [...base, 'drag-element'];
}

function pickLayout(layoutType) {
  if (layoutType === 'radial') {
    return {
      type: 'radial', unitRadius: 130, linkDistance: 130, nodeSize: 44,
      preventOverlap: true, sortBy: (d) => (d?.data?.depth ?? 1),
    };
  }
  if (layoutType === 'dagre') {
    return { type: 'dagre', rankdir: 'TB', nodesep: 70, ranksep: 110, preventOverlap: true, nodeSize: 44 };
  }
  // force = d3-force：animation:true 开启迭代 rAF（关键！覆盖 graph 顶层 animation:false），
  // 才有「节点生长 + 拖动物理联动」动效。alphaDecay 调大加快收敛（~100 tick，避免长任务卡顿）。
  // 参数偏松：大 link 距离 + 强排斥 + 大 nodeSize 防重叠，节点间距舒展（占空间无所谓）。
  return {
    type: 'd3-force',
    animation: true,
    alphaDecay: 0.08,
    alphaMin: 0.001,
    link: { distance: 140, strength: 0.4 },
    manyBody: { strength: -420 },
    radial: { strength: 0.35, radius: (n) => ((n?.data?.depth ?? 1) * 160) },
    preventOverlap: true,
    nodeSize: 44,
  };
}

function buildGraph(container, g6Nodes, g6Edges, layoutType) {
  const parent = container.parentElement;
  // 首次渲染可能早于 CSS 高度链完成（容器 clientHeight=0），回退到父级/视口，避免 G6 拿到 0 画崩。
  const w = container.clientWidth || parent?.clientWidth || Math.max(300, window.innerWidth - 600);
  const h = container.clientHeight || parent?.clientHeight || Math.max(240, window.innerHeight - 56);
  graph = new Graph({
    container, width: w, height: h,
    autoFit: 'view',
    animation: false, // 顶层关元素样式过渡；布局动画由 layout.animation:true 单独开
    data: { nodes: g6Nodes, edges: g6Edges },
    node: {
      style: (m) => {
        const depth = m.data?.depth ?? 1;
        const focal = depth === 0;
        const selected = !!m.data?.selected;
        const expanded = !!m.data?.expanded;
        const v = depthVisualProps(depth);
        return {
          size: v.size + (selected ? 4 : 0),
          fill: v.fill,
          fillOpacity: 0.92,
          stroke: focal ? '#7a1f1f' : selected ? '#7a1f1f' : expanded ? '#16a34a' : '#b45309',
          lineWidth: focal ? 2.5 : selected ? 2.5 : expanded ? 2 : 1.2,
          strokeDash: expanded ? [4, 3] : undefined,
          labelText: m.data?.label || '',
          labelFontSize: v.font,
          labelFill: v.labelFill,
          labelStroke: '#fffdf9',       // 白描边：名字压在边线上也清晰
          labelLineWidth: 3,
          labelStrokeOpacity: 0.9,
          labelPosition: 'bottom',
          labelOffsetY: 4,
          cursor: 'pointer',
        };
      },
    },
    edge: {
      // 不再常驻边标签（关系多时三重堆叠很挤）：关系类型靠颜色 + 左栏图例区分，
      // 具体 type 由 hover 时的 Tooltip 显示。
      style: (m) => ({
        stroke: edgeColor(m.data?.type),
        strokeOpacity: 0.75,
        lineWidth: 1.2,
        visibility: m.data?.hidden ? 'hidden' : 'visible',
        endArrow: true,
        endArrowSize: 5,
      }),
    },
    layout: pickLayout(layoutType),
    behaviors: behaviorsFor(layoutType),
    plugins: [
      // hover 节点/边时弹小框：节点显示「名 · 索引年」，边显示关系类型
      {
        type: 'tooltip',
        trigger: 'hover',
        getContent: (_evt, items) => {
          const it = items?.[0];
          if (!it) return '';
          if (it.type === 'edge') return it.data?.type ? `关系：${it.data.type}` : '';
          const y = it.data?.year;
          return y ? `${it.data?.label || ''} · ${y}` : (it.data?.label || '');
        },
      },
    ],
  });

  // 单击：立即触发（独立页=看详情，轻量不重渲染）。不再用延时判定单/双击——
  // 双击时 DOM 会先发两次 click 再发 dblclick：独立页 onNodeSelect 不破坏图，dblclick 照常展开。
  graph.on('node:click', (evt) => {
    const id = evt?.target?.id;
    if (id == null) return;
    const numId = Number(id);
    if (state.options?.onNodeSelect) state.options.onNodeSelect(numId);
    if (state.onNodeClick) state.onNodeClick(numId);
  });
  // 双击：展开/收起
  graph.on('node:dblclick', (evt) => {
    const id = evt?.target?.id;
    if (id == null) return;
    toggleExpand(Number(id)).catch(() => state.options?.onError?.('关系加载失败，请重试'));
  });

  const instance = graph;
  graphReady = graph.render().then(() => { if (graph === instance) fitWithPadding(); }).catch((e) => { console.warn('[figureGraph] render 失败:', e); if (graph === instance) state.options?.onError?.('关系图渲染失败，请重新选择人物'); });
}

/** fitView 适应视口；节点很多时再缩小一档，留出呼吸空间。 */
function fitWithPadding() {
  if (!graph) return;
  const n = graph.getNodeData().length;
  graph.fitView().then(() => {
    if (n > 80) graph.zoomBy(0.8).catch(() => {});
  }).catch(() => {});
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
  const hidden = options.hiddenTypes instanceof Set ? options.hiddenTypes : new Set();

  // 焦点 depth=0，其余初始节点 depth=1
  for (const n of nodes) {
    const numId = Number(n.id);
    nodeDepth.set(numId, numId === focusId ? 0 : 1);
  }
  const g6Nodes = nodes.map((n) => toG6Node(Number(n.id), n, nodeDepth.get(Number(n.id))));
  const g6Edges = [];
  for (const e of edges) {
    const key = edgeKey(e.from, e.to, e.type);
    if (edgeKeySet.has(key)) continue;
    edgeKeySet.add(key);
    g6Edges.push(toG6Edge(e, hidden));
  }

  buildGraph(container, g6Nodes, g6Edges, options.layout || 'force');
  notifyDataChange();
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
  graph.updateNodeData([...dataNodes].map(([id, n]) => toG6Node(id, n, nodeDepth.get(id) ?? 1)));
  redraw().catch(() => {});
  notifyDataChange();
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
  if (!graph || loadingIds.has(id) || (!more && expandedSet.has(id))) return;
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
  if (!rel || !rel.nodes || currentGeneration !== generation || !graph) return;
  relationPages.set(id, { total: rel.total ?? rel.edges?.length ?? 0, nextOffset: rel.nextOffset ?? rel.edges?.length ?? 0, hasMore: !!rel.hasMore });
  rel.nodes.forEach(n => dataNodes.set(Number(n.id), n));
  (rel.edges || []).forEach(e => dataEdges.set(edgeKey(e.from, e.to, e.type), e));

  const parentDepth = nodeDepth.get(id);
  const childDepth = parentDepth == null ? 1 : parentDepth + 1;
  const introduced = new Set(expandedChildren.get(id) || []);
  const newNodes = [];
  for (const n of rel.nodes) {
    const nid = Number(n.id);
    if (nid === id || nodeDepth.has(nid)) continue; // 已在图里则不动（保留原层级）
    nodeDepth.set(nid, childDepth);
    introduced.add(nid);
    newNodes.push(toG6Node(nid, n, childDepth));
  }
  const newEdges = [];
  for (const e of (rel.edges || [])) {
    const key = edgeKey(e.from, e.to, e.type);
    if (edgeKeySet.has(key)) continue;
    edgeKeySet.add(key);
    newEdges.push(toG6Edge(e, state.options?.hiddenTypes instanceof Set ? state.options.hiddenTypes : new Set()));
  }

  expandedSet.add(id);
  expandedChildren.set(id, introduced);
  // 给新节点初始坐标：围绕父节点环形散布。否则 addNodeData 后首帧它们都聚在中心一点
  // （d3-force 收敛动画前），观感像「没展开」。给坐标后第一帧即散开，force 再微调。
  if (newNodes.length) {
    const pNode = graph.getNodeData(String(id));
    const px = pNode?.style?.x ?? pNode?.x ?? 0;
    const py = pNode?.style?.y ?? pNode?.y ?? 0;
    newNodes.forEach((nd, i) => {
      const ang = (i / newNodes.length) * Math.PI * 2;
      nd.style = { ...(nd.style || {}), x: px + Math.cos(ang) * 80, y: py + Math.sin(ang) * 80 };
    });
    graph.addNodeData(newNodes);
  }
  if (newEdges.length) graph.addEdgeData(newEdges);
  graph.updateNodeData([{ id: String(id), data: { expanded: true } }]); // 父节点标「已展开」虚线
  notifyDataChange();
  await redraw();
  if (currentGeneration !== generation || !graph) return;
  await graph.layout();
  fitWithPadding();
}

/** 收起某节点：递归移除其展开引入的全部后代 + 关联边，重跑布局。 */
export async function collapseNode(id) {
  if (!graph || !expandedSet.has(id)) return;
  const removeIds = collectDescendants(id);
  if (!removeIds.size) { expandedSet.delete(id); expandedChildren.delete(id); graph.updateNodeData([{ id: String(id), data: { expanded: false } }]); notifyDataChange(); await redraw(); return; }

  // 移除连向被删节点的所有边
  const allEdges = graph.getEdgeData();
  const removeEdgeIds = [];
  for (const ed of allEdges) {
    if (removeIds.has(Number(ed.source)) || removeIds.has(Number(ed.target))) {
      removeEdgeIds.push(ed.id);
      edgeKeySet.delete(edgeKey(ed.source, ed.target, ed.data?.type));
      dataEdges.delete(edgeKey(ed.source, ed.target, ed.data?.type));
    }
  }
  if (removeEdgeIds.length) graph.removeEdgeData(removeEdgeIds);
  graph.removeNodeData([...removeIds].map(String));
  for (const rid of removeIds) {
    nodeDepth.delete(rid);
    expandedSet.delete(rid);
    expandedChildren.delete(rid);
    dataNodes.delete(rid); relationPages.delete(rid);
  }
  expandedSet.delete(id);
  expandedChildren.delete(id);
  graph.updateNodeData([{ id: String(id), data: { expanded: false } }]);
  notifyDataChange();
  await redraw();
  await graph.layout();
  fitWithPadding();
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

/** 切布局（不丢已展开节点）。供独立页布局按钮用。 */
export async function setLayout(layoutType) {
  if (!graph) return;
  graph.setLayout(pickLayout(layoutType));
  graph.setBehaviors(behaviorsFor(layoutType));
  await graph.layout();
  graph.fitView().catch(() => {});
}

/** 更新选中节点高亮（不重渲染、不丢展开）。供独立页详情侧栏点节点用。 */
export function setSelected(id) {
  if (!graph) return;
  const prev = state.selectedId;
  state.selectedId = id;
  const upd = [];
  if (prev != null && String(prev) !== String(id)) upd.push({ id: String(prev), data: { selected: false } });
  if (id != null) upd.push({ id: String(id), data: { selected: true } });
  if (upd.length) graph.updateNodeData(upd);
  redraw().catch(() => {});
}

/** 按关系大类隐藏/显示边（图例勾选用，不重跑布局、不丢展开）。 */
export function setHiddenTypes(hiddenSet) {
  if (!graph) return;
  state.options = state.options || {};
  state.options.hiddenTypes = hiddenSet;
  const upd = graph.getEdgeData().map((ed) => ({
    id: ed.id,
    data: { hidden: hiddenSet.has(categoryOf(ed.data?.type).key) },
  }));
  if (upd.length) graph.updateEdgeData(upd);
  redraw().catch(() => {});
}
