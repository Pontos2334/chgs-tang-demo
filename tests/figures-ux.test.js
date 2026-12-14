import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { findFigures, pageOptions, searchVariants } from '../backend/figureSearch.js';

test('people search matches both scripts, ranks exact names first, and reports pagination', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE figures (id INTEGER PRIMARY KEY,name TEXT,pinyin TEXT,dynasty TEXT,index_year INTEGER)');
  const insert = db.prepare('INSERT INTO figures VALUES (?,?,?,?,?)');
  insert.run(1, '任氏(蘇軾乳母)', null, '北宋', 1000);
  insert.run(2, '蘇軾', 'Su Shi', '北宋', 1037);
  insert.run(3, '蘇軾明', null, '明', 1500);
  insert.run(4, '百分%人物', null, '清', 1700);
  assert(searchVariants('苏轼').includes('蘇軾'));
  const first = findFigures(db, { q: '苏轼', limit: 1 });
  assert.equal(first.items[0].name, '蘇軾'); assert.equal(first.total, 3); assert.equal(first.hasMore, true);
  const second = findFigures(db, { q: '苏轼', limit: 1, offset: first.nextOffset });
  assert.equal(second.items[0].name, '蘇軾明');
  assert.equal(findFigures(db, { q: '苏轼', dynasty: '明' }).total, 1);
  assert.equal(findFigures(db, { q: '%' }).total, 1);
  assert.equal(findFigures(db, { q: 'Su Shi' }).items[0].name, '蘇軾');
  assert.equal(findFigures(db, { q: '不存在' }).total, 0);
  assert.deepEqual(pageOptions({ limit: 100000, offset: -5 }), { limit: 100, offset: 0 });
  db.close();
});

function graphHarness() {
  const instances = [];
  class Graph {
    constructor() { instances.push(this); }
    update() {}
    resize(width, height) { this.size = [width, height]; } destroy() { this.destroyed = true; }
  }
  const context = vm.createContext({ Graph, window: { innerWidth: 1000, innerHeight: 700 }, console, figuresApi: { relations: async id => ({ nodes: [{ id }, { id: 3, name: '新人物' }], edges: [{ from: id, to: 3, type: '友' }], total: 2, nextOffset: 1, hasMore: true }) } });
  const code = readFileSync(new URL('../src/figureGraph.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(code, context);
  return { context, instances };
}

test('graph resize preserves expanded nodes, current data, selection and session state', async () => {
  const { context, instances } = graphHarness();
  vm.runInContext("renderFigureGraph({clientWidth:600,clientHeight:400}, {nodes:[{id:1,name:'中心'},{id:2,name:'朋友'}],edges:[{from:1,to:2,type:'友'}],total:1,nextOffset:1},1,null,{})", context);
  await vm.runInContext('expandNode(2)', context);
  assert.equal(vm.runInContext('getGraphData().nodes.length', context), 3);
  vm.runInContext('resizeFigureGraph()', context);
  assert.deepEqual(instances[0].size, [600, 400]); assert.equal(instances.length, 1); assert.equal(instances[0].destroyed, undefined);
  assert.equal(vm.runInContext('getGraphData().edges.length', context), 2);
  assert.equal(vm.runInContext('getGraphSession().expandedIds.includes(2)', context), true);
  assert.equal(vm.runInContext('relationPageFor(2).hasMore', context), true);
  await vm.runInContext('collapseNode(2)', context);
  assert.equal(vm.runInContext('getGraphData().nodes.length', context), 2);
  assert.equal(vm.runInContext('getGraphData().edges.length', context), 1);
});

test('late node expansion cannot mutate a newly selected graph', async () => {
  const { context } = graphHarness();
  vm.runInContext("renderFigureGraph({clientWidth:600,clientHeight:400},{nodes:[{id:1},{id:2}],edges:[]},1,null,{})", context);
  vm.runInContext('figuresApi.relations = () => new Promise(resolve => { globalThis.complete = resolve; })', context);
  const pending = vm.runInContext('expandNode(2)', context);
  vm.runInContext('renderFigureGraph({clientWidth:600,clientHeight:400},{nodes:[{id:9}],edges:[]},9,null,{})', context);
  vm.runInContext('complete({nodes:[{id:2},{id:3}],edges:[{from:2,to:3}]})', context);
  await pending;
  assert.equal(vm.runInContext('getGraphData().nodes.length', context), 1);
  assert.equal(vm.runInContext('getGraphData().nodes[0].id', context), 9);
});

test('people combobox ignores stale responses and supports arrows, Enter and empty results', async () => {
  class Element {
    constructor(id = '') { this.id = id; this.value = ''; this.children = []; this.style = {}; this.listeners = {}; this.attributes = {}; }
    setAttribute(k, v) { this.attributes[k] = v; } removeAttribute(k) { delete this.attributes[k]; }
    appendChild(child) { this.children.push(child); return child; } replaceChildren() { this.children = []; }
    addEventListener(k, fn) { (this.listeners[k] ||= []).push(fn); }
    insertAdjacentElement(_position, element) { this.clearButton = element; }
    scrollIntoView() {} focus() {} contains() { return false; }
  }
  const requests = []; let selected;
  const context = vm.createContext({ AbortController, setTimeout, clearTimeout, document: { createElement: () => new Element(), addEventListener() {} }, figures: { search: (q, _dynasty, options) => new Promise(resolve => requests.push({ q, options, resolve })) } });
  const source = readFileSync(new URL('../src/figureSearchBox.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  vm.runInContext(source, context);
  const input = new Element('input'), results = new Element('results'); input.parentElement = new Element();
  const search = vm.runInContext('createFigureSearch', context)({ input, results, dynasty: new Element(), onSelect: id => selected = id });
  input.value = '苏轼'; const first = search.refresh();
  input.value = '李白'; const second = search.refresh();
  requests[1].resolve({ items: [{ id: 2, name: '李白' }], total: 1, hasMore: false }); await second;
  requests[0].resolve({ items: [{ id: 1, name: '蘇軾' }], total: 1, hasMore: false }); await first;
  assert(results.children[0].textContent.startsWith('李白')); assert.equal(requests[0].options.signal.aborted, true);
  const key = name => input.listeners.keydown[0]({ key: name, preventDefault() {}, stopPropagation() {} });
  key('ArrowDown'); key('Enter'); assert.equal(selected, 2); assert.equal(input.attributes['aria-expanded'], 'false');
  input.value = '不存在'; const empty = search.refresh(); requests[2].resolve({ items: [], total: 0 }); await empty;
  assert(results.children[0].children[0].textContent.includes('未找到人物'));
  key('Escape'); assert.equal(results.style.display, 'none'); search.destroy();
});

test('graph slots remain separate across densities, layouts and portrait screens', async () => {
  const { arrange } = await import('../src/networkCanvas.js');
  for (const count of [1, 2, 14, 40, 74, 150, 318, 900]) {
    for (const layout of ['group','radial','tree']) {
      for (const narrow of [true,false]) {
        const nodes = Array.from({length:count}, () => ({}));
        arrange(nodes,layout,narrow);
        const cells = new Set();
        for (const {x,y} of nodes) {
          assert(Number.isFinite(x) && Number.isFinite(y));
          assert(Math.hypot(x,y) > 60);
          cells.add([x,y].join(','));
        }
        assert.equal(cells.size,count);
      }
    }
  }
});
