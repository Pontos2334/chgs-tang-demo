// G6 v5 关系图封装：把后端 /figures/:id/relations 的 {nodes,edges} 渲染成人物关系网。
// 节点=人物（名字+索引年），边=关系（类型上色：亲属/师承/交游/举荐/…）。
// 节点点击 → 回调 onNodeClick(figureId)，由 figuresPanel 触发该人物轨迹+详情切换。
//
// renderFigureGraph 支持 options（全屏 figures.html 用，sidebar 旧调用不传也兼容）：
//   options.layout      'force' | 'radial' | 'dagre'（默认 force，即 d3-force）
//   options.hiddenTypes Set<类别key>  按关系大类过滤边（图例勾选用）
//   options.selectedId  选中高亮的节点 id（详情侧栏点击节点后）
//   options.onNodeSelect(figureId)  单击节点回调（全屏页=显示详情，sidebar 走 onNodeClick）
import { Graph } from '@antv/g6';

// 关系类型 → 大类。图例按这 5 大类聚合 + 上色。
// 每个大类带 keywords：边的原始 type（CBDB 码表繁体中文）含任一关键词即归此类。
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
  for (const cat of CATEGORIES) {
    if (cat.keywords.some((k) => t.includes(k))) return cat;
  }
  return DEFAULT_CATEGORY;
}

/** 图例用：返回全部大类（含「其他」），顺序固定。 */
export function getRelationCategories() {
  return [...CATEGORIES, DEFAULT_CATEGORY];
}

let graph = null;

function edgeColor(type) {
  return categoryOf(type).color;
}

/** 销毁当前图（切换人物前调用）。 */
export function destroyFigureGraph() {
  if (graph) {
    try { graph.destroy(); } catch { /* ignore */ }
    graph = null;
  }
}

function pickLayout(layoutType, focusId) {
  switch (layoutType) {
    case 'radial':
      return { type: 'radial', unitRadius: 95, preventOverlap: true, nodeSize: 44, linkDistance: 110, sortBy: 'data' };
    case 'dagre':
      return { type: 'dagre', rankdir: 'TB', nodesep: 52, ranksep: 85, preventOverlap: true };
    case 'force':
    default:
      // d3-force：一次性算到收敛（顶层 animation:false 关掉持续 rAF）。
      // nodeSize 略大于最大节点尺寸，preventOverlap 才能真正撑开防重叠。
      return {
        type: 'd3-force',
        link: { distance: 140 },
        manyBody: { strength: -320 },
        preventOverlap: true,
        nodeSize: 44,
        alphaDecay: 0.028,
      };
  }
}

/** 渲染关系图到 container。
 *  data: { nodes:[figure], edges:[{from,to,type,year}] }
 *  focusId: 高亮居中的人物 id（当前查看者）
 *  onNodeClick: (figureId) => void  （sidebar 用：切换人物）
 *  options: { layout, hiddenTypes:Set<类别key>, selectedId, onNodeSelect }
 *  返回 false 表示数据不足以渲染（调用方降级提示）。 */
export function renderFigureGraph(container, data, focusId, onNodeClick, options = {}) {
  destroyFigureGraph();
  const { nodes = [], edges = [] } = data || {};
  if (!nodes.length || !container) return false;

  // 尺寸读取要稳健：首次渲染可能早于 CSS 高度链完成 layout（容器 clientHeight=0），
  // 此时回退到父级 #fp-canvas-wrap（height:100%）或视口，避免 G6 拿到 0 后画成固定 400px 高。
  const parent = container.parentElement;
  const w = container.clientWidth || parent?.clientWidth || (window.innerWidth - 600) || 600;
  const h = container.clientHeight || parent?.clientHeight || (window.innerHeight - 56) || 400;
  const hidden = options.hiddenTypes instanceof Set ? options.hiddenTypes : new Set();
  const selectedId = options.selectedId;

  const g6Nodes = nodes.map((n) => ({
    id: String(n.id),
    data: {
      label: n.name,
      year: n.index_year,
      focal: n.id === focusId,
      selected: n.id === selectedId,
    },
  }));

  // 过滤掉被图例隐藏的大类边（两端节点保留，孤立节点也展示）
  const g6Edges = edges
    .filter((e) => !hidden.has(categoryOf(e.type).key))
    .map((e, i) => ({
      id: `e${i}`,
      source: String(e.from),
      target: String(e.to),
      data: { type: e.type },
    }));

  graph = new Graph({
    container,
    width: w,
    height: h,
    autoFit: 'view',
    animation: false, // 关所有布局/更新动画：force 布局一次性算到收敛，否则持续 rAF 阻塞主线程
    data: { nodes: g6Nodes, edges: g6Edges },
    node: {
      style: (m) => {
        const focal = m.data.focal;
        const selected = m.data.selected;
        return {
          size: focal ? 36 : selected ? 30 : 24,
          fill: focal ? '#7a1f1f' : '#f59e0b',
          fillOpacity: 0.92,
          stroke: focal ? '#7a1f1f' : selected ? '#7a1f1f' : '#b45309',
          lineWidth: focal ? 2 : selected ? 3 : 1.5,
          labelText: m.data.label || '',
          labelFontSize: focal ? 13 : 11,
          labelFill: focal ? '#fff' : '#3a2a12',
          labelPosition: 'bottom',
          labelOffsetY: 4,
          cursor: 'pointer',
        };
      },
    },
    edge: {
      style: (m) => ({
        stroke: edgeColor(m.data.type),
        lineWidth: 1.5,
        labelText: m.data.type || '',
        labelFontSize: 9,
        labelFill: '#6b7280',
        labelBackground: true,
        labelBackgroundFill: '#fffdf9',
        labelBackgroundOpacity: 0.85,
        endArrow: true,
        endArrowSize: 6,
      }),
    },
    layout: pickLayout(options.layout, focusId),
    behaviors: ['drag-canvas', 'zoom-canvas', 'drag-element'],
  });

  graph.on('node:click', (evt) => {
    const id = evt?.target?.id;
    if (id == null) return;
    const numId = Number(id);
    if (options.onNodeSelect) options.onNodeSelect(numId);
    if (onNodeClick) onNodeClick(numId);
  });

  graph.render().catch((e) => console.warn('[figureGraph] render 失败:', e));
  return true;
}
