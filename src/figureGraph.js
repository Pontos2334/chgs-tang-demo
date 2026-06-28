// G6 v5 关系图封装：把后端 /figures/:id/relations 的 {nodes,edges} 渲染成人物关系网。
// 节点=人物（名字+索引年），边=关系（类型上色：亲属/师承/交游/举荐/…）。
// 节点点击 → 回调 onNodeClick(figureId)，由 figuresPanel 触发该人物轨迹+详情切换。
import { Graph } from '@antv/g6';

// 关系类型 → 颜色（同族归并）
const TYPE_COLOR = {
  '亲属': '#dc2626', '父子': '#dc2626', '兄弟': '#dc2626', '母': '#dc2626',
  '师承': '#2563eb', '师': '#2563eb', '弟子': '#2563eb',
  '交游': '#16a34a', '友': '#16a34a',
  '举荐': '#9333ea', '同僚': '#9333ea',
  '敌对': '#7a1f1f',
};
const DEFAULT_EDGE = '#9ca3af';

let graph = null;

function edgeColor(type) {
  if (!type) return DEFAULT_EDGE;
  return TYPE_COLOR[type] || DEFAULT_EDGE;
}

/** 销毁当前图（切换人物前调用）。 */
export function destroyFigureGraph() {
  if (graph) {
    try { graph.destroy(); } catch { /* ignore */ }
    graph = null;
  }
}

/** 渲染关系图到 container。
 *  data: { nodes:[figure], edges:[{from,to,type,year}] }
 *  focusId: 高亮居中的人物 id（当前查看者）
 *  onNodeClick: (figureId) => void
 *  返回 false 表示数据不足以渲染（调用方降级提示）。 */
export function renderFigureGraph(container, data, focusId, onNodeClick) {
  destroyFigureGraph();
  const { nodes = [], edges = [] } = data || {};
  if (!nodes.length || !container) return false;

  const w = container.clientWidth || 300;
  const h = container.clientHeight || 280;

  const g6Nodes = nodes.map((n) => ({
    id: String(n.id),
    data: {
      label: n.name,
      year: n.index_year,
      focal: n.id === focusId,
    },
  }));

  const g6Edges = edges.map((e, i) => ({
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
      style: (m) => ({
        size: m.data.focal ? 40 : 28,
        fill: m.data.focal ? '#7a1f1f' : '#f59e0b',
        fillOpacity: 0.9,
        stroke: m.data.focal ? '#7a1f1f' : '#b45309',
        lineWidth: 2,
        labelText: m.data.label || '',
        labelFontSize: m.data.focal ? 13 : 11,
        labelFill: m.data.focal ? '#fff' : '#3a2a12',
        labelPosition: 'bottom',
        labelOffsetY: 4,
        cursor: 'pointer',
      }),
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
    // d3-force 布局；动画由顶层 animation:false 关闭，一次性算到收敛。
    layout: {
      type: 'd3-force',
      link: { distance: 90 },
      manyBody: { strength: -180 },
      preventOverlap: true,
    },
    behaviors: ['drag-canvas', 'zoom-canvas', 'drag-element'],
  });

  graph.on('node:click', (evt) => {
    const id = evt?.target?.id;
    if (id != null && onNodeClick) onNodeClick(Number(id));
  });

  graph.render().catch((e) => console.warn('[figureGraph] render 失败:', e));
  return true;
}
