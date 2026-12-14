import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as helpers from '../src/mapUx.js';
import { placeNotes } from '../src/data/learning.js';
import { fingerprintOf } from '../src/fingerprint.js';

test('year input rejects empty, fractional, out of range and year zero values', () => {
  for (const value of ['', ' ', null, undefined, 'abc', '0', '741.5', '-764', '1912']) assert.equal(helpers.parseYearInput(value), null);
  assert.equal(helpers.parseYearInput('-100'), -100);
  assert.equal(helpers.parseYearInput('1911'), 1911);
  assert.equal(helpers.normalizeHistoricalYear(0, -1), 1);
  assert.equal(helpers.normalizeHistoricalYear(0, 1), -1);
  assert.equal(helpers.normalizeHistoricalYear(9999), 1911);
  assert.equal(helpers.normalizeHistoricalYear(''), null);
});

test('search keeps same-name historical records distinct and prioritizes current year', () => {
  const old = { name: '长安县', start_year: 417, end_year: 447, _fingerprint: 'taiyuan' };
  const current = { name: '长安县', start_year: 703, end_year: 1911, _fingerprint: 'xian' };
  const ranked = helpers.rankPlaceRecords([old, current], '长安', 741);
  assert.deepEqual(ranked, [current, old]);
  assert.notEqual(helpers.placeKey(old), helpers.placeKey(current));
  assert.deepEqual(helpers.rankPlaceRecords([old, current], ' ', 741), []);
});

test('trajectory excludes missing dates and invalid coordinates from its chronological route', () => {
  const addresses = [
    { lng: 112, lat: 35, year: null }, { lng: 120, lat: 30, year: 755 },
    { lng: 110, lat: 34, year: 701 }, { lng: 110, lat: 34, year: 0 },
    { lng: 999, lat: 30, year: 720 }, { lng: null, lat: 30, year: 730 },
  ];
  const result = helpers.prepareTrajectory(addresses);
  assert.equal(result.points.length, 4);
  assert.deepEqual(result.dated.map((point) => point.year), [701, 755]);
  assert.equal(result.undated.length, 2);
  assert.equal(addresses[0].year, null);
});

class Element {
  constructor(tag = 'div') {
    this.tagName = tag; this.children = []; this.style = {}; this.listeners = {};
    this.attrs = {}; this.value = ''; this.textContent = ''; this.className = '';
    this.innerHTML = ''; this.dataset = {}; this.checked = false;
    this.classList = { toggle: () => {}, contains: (name) => this.className.split(' ').includes(name) };
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  removeAttribute(key) { delete this.attrs[key]; }
  addEventListener(name, listener) { (this.listeners[name] ||= []).push(listener); }
  fire(name, details = {}) {
    const event = { target: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...details };
    for (const listener of this.listeners[name] || []) listener(event);
    return event;
  }
  append(...items) { items.forEach((item) => { this.children.push(item); item.parentElement = this; }); }
  appendChild(item) { this.append(item); return item; }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  insertAdjacentElement(_where, item) { this.parentElement?.append(item); }
  contains(target) { return target === this || this.children.some((child) => child.contains(target)); }
  closest(selector) { return selector === '.search-wrap' ? this.parentElement : null; }
  scrollIntoView() {}
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this); }
  click() { this.fire('click'); }
  focus() { this.fire('focus'); }
  select() {}
  blur() { this.fire('blur'); }
  setCustomValidity(value) { this.validationMessage = value; }
  reportValidity() { this.validityReported = true; }
  getBoundingClientRect() { return { width: 1000, left: 0 }; }
}

function documentHarness(ids = []) {
  const elements = Object.fromEntries(ids.map((id) => { const element = new Element(); element.id = id; return [id, element]; }));
  const body = new Element('body');
  const find = (node, id) => node.id === id ? node : node.children.map((child) => find(child, id)).find(Boolean);
  Object.values(elements).forEach((element) => body.append(element));
  const doc = {
    body, activeElement: null,
    getElementById: (id) => find(body, id) || null,
    createElement: (tag) => new Element(tag),
    querySelector: (selector) => selector === '.sidebar-year-box' ? elements['year-box'] : null,
    addEventListener() {},
  };
  return { elements, doc };
}

async function evaluateModule(file, sandbox, exports) {
  const source = (await readFile(new URL(file, import.meta.url), 'utf8')).replace(/^import .*$/gm, '').replace(/^export /gm, '');
  const context = vm.createContext({ ...sandbox, module: { exports: {} } });
  vm.runInContext(source + ';module.exports = {' + exports.join(',') + '};', context, { filename: file });
  return context.module.exports;
}

function point(name, start, end, lng, lat, extra = {}) {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: { name, start_year: start, end_year: end, type: '县', ...extra } };
}

async function mapHarness({ query = '', stored = {}, request, historyData } = {}) {
  const { elements, doc } = documentHarness(['map', 'map-compare', 'basemap-right', 'basemap-left', 'chk-points', 'chk-regions', 'map-reset-view', 'map-focus-selected', 'map-share-view']);
  const layers = new Set(), requests = [], downloads = [], timeoutDelays = [], markers = [], polylines = [], notifications = [];
  let center, zoom, shared;
  const map = {
    addLayer(layer) { layers.add(layer); }, removeLayer(layer) { layers.delete(layer); }, hasLayer(layer) { return layers.has(layer); },
    createPane() {}, getPane() { return { style: {} }; }, on() {},
    getCenter() { return center; }, getZoom() { return zoom; },
    flyTo(latlng, value) { center = Array.isArray(latlng) ? { lat: latlng[0], lng: latlng[1] } : latlng; zoom = value; },
    fitBounds() {}, closePopup() {}, invalidateSize() {},
    project(ll) { return { x: ll.lng, y: ll.lat }; },
    getBounds() { return { pad() { return this; }, contains() { return true; } }; },
    latLngToContainerPoint(ll) { return { x: ll.lng, y: ll.lat }; },
  };
  const layer = (latlng, options = {}) => ({
    options, latlng, feature: null, tooltip: null, events: {},
    addTo(target) { target.addLayer(this); return this; },
    addLayer(child) { (this.children ||= []).push(child); },
    eachLayer(fn) { (this.children || []).forEach(fn); },
    on(event, fn) { this.events[event] = fn; return this; },
    bindPopup(content) { this.popup = content; return this; },
    openPopup() { this.open = true; return this; },
    bindTooltip(content) { this.tooltip = content; return this; },
    getTooltip() { return this.tooltip; }, unbindTooltip() { this.tooltip = null; },
    getLatLng() { return this.latlng; }, setRadius(radius) { this.options.radius = radius; }, setStyle() {},
    toGeoJSON() { return structuredClone(this.feature); },
  });
  const L = {
    map(_id, options) { center = { lat: options.center[0], lng: options.center[1] }; zoom = options.zoom; return map; },
    tileLayer: (_url, options) => layer(null, options), layerGroup: () => layer(),
    latLng: (lat, lng) => ({ lat, lng }),
    circleMarker(ll, options) { const value = layer(ll, options); markers.push(value); return value; },
    marker: (ll, options) => layer(ll, options), divIcon: (value) => value,
    polyline(ll, options) { const value = layer(ll, options); polylines.push(value); return value; },
    latLngBounds: () => ({ pad() { return this; } }),
    control: { sideBySide: () => ({ addTo() { return this; }, remove() {}, setLeftLayers() {}, setRightLayers() {} }) },
    geoJSON(data, options) {
      const collection = layer();
      for (const feature of data.features || [data]) {
        if (options.filter && !options.filter(feature)) continue;
        const coordinates = feature.geometry.coordinates;
        const ll = { lat: coordinates[1], lng: coordinates[0] };
        const child = options.pointToLayer ? options.pointToLayer(feature, ll) : layer(ll);
        child.feature = feature; options.onEachFeature?.(feature, child); collection.addLayer(child);
      }
      return collection;
    },
  };
  class TestURL extends URL {
    static createObjectURL(blob) { downloads.push(blob); return 'blob:test'; }
    static revokeObjectURL() {}
  }
  const api = await evaluateModule('../src/map.js', {
    ...helpers, L, createPointFactory: () => L.circleMarker, placeNotes, fingerprintOf, console, Blob, URL: TestURL, URLSearchParams, AbortController,
    document: doc, window: { location: { search: query, pathname: '/', origin: 'http://localhost' }, addEventListener() {}, prompt() {} },
    localStorage: { getItem: () => JSON.stringify(stored), setItem() {} },
    navigator: { clipboard: { async writeText(value) { shared = value; } } },
    setTimeout(_fn, delay) { timeoutDelays.push(delay); return timeoutDelays.length; }, clearTimeout() {},
    requestAnimationFrame() {}, setStatus() {}, toast: (value) => notifications.push(value),
    customPoints: { async list() { return { features: [] }; } }, jumpToYear() {}, getCurrentYear: () => 741,
    async fetch(url) {
      requests.push(url);
      if (request) return request(url);
      const era = decodeURIComponent(url.split('/').at(-1).replace('.geojson', ''));
      return { ok: true, async json() { return { type: 'FeatureCollection', features: [point(era + '政区', -763, 1911, 110, 36, { dynasty: era, kind: 'territory' })] }; } };
    },
  }, ['initMap', 'applyYear', 'searchPlaces', 'focusPlace', 'addCustomPoint', 'removeCustomPoint', 'exportGeoJSON', 'ensureRegionsForEra', 'getMapViewState', 'shareMapView', 'showFigureTrajectory', 'setRegionsVisible', 'restoreRegionSelection']);
  api.initMap(historyData?.features || [point('长安县', 417, 447, 112.38794, 37.728626), point('长安县', 703, 1911, 108.90698, 34.24642)]);
  return { api, map, elements, requests, downloads, timeoutDelays, markers, polylines, notifications, getShared: () => shared };
}

test('hidden regions do not fetch and exact search selection preserves same-name coordinates', async () => {
  const { api, requests, map, timeoutDelays } = await mapHarness();
  assert.equal(await api.ensureRegionsForEra('唐'), null);
  assert.equal(requests.length, 0);
  const items = api.searchPlaces('长安');
  assert.equal(items[0].start_year, 703);
  const selected = api.focusPlace(items[1]);
  assert.equal(selected.start_year, 417);
  assert.equal(map.getCenter().lng, 112.38794);
  assert.ok(!timeoutDelays.includes(4500), 'selected popup must not disappear on a fixed timeout');
});

test('my export includes persisted custom points and strips internal properties', async () => {
  const { api, downloads, requests } = await mapHarness();
  api.addCustomPoint(point('我的地点', 100, 900, 110, 36, { _id: 17, _private: 'internal' }));
  const result = await api.exportGeoJSON({ scope: 'mine' });
  assert.equal(result.count, 1);
  assert.equal(requests.length, 0);
  const exported = JSON.parse(await downloads[0].text());
  assert.equal(exported.features[0].properties.name, '我的地点');
  assert.equal(exported.features[0].properties.custom_id, 17);
  assert.equal(exported.features[0].properties._private, undefined);
  assert.equal(exported.features[0].properties._id, undefined);
});

test('current-year export fetches its regions even when hidden and filters date ranges', async () => {
  const { api, downloads, requests } = await mapHarness();
  api.addCustomPoint(point('我的地点', 700, 800, 110, 36, { _id: 17 }));
  api.addCustomPoint(point('不在当年', 1000, 1100, 110, 36, { _id: 18 }));
  const result = await api.exportGeoJSON({ scope: 'year' });
  assert.equal(result.count, 3);
  assert.equal(requests.length, 1);
  assert.ok(decodeURIComponent(requests[0]).includes('唐.geojson'));
  const exported = JSON.parse(await downloads[0].text());
  assert.ok(exported.features.every((feature) => helpers.existsInYear(feature.properties, 741)));
  assert.equal(exported.year, 741);
});

test('all export fetches all fourteen eras independently of browsing and includes every record', async () => {
  const { api, downloads, requests } = await mapHarness();
  api.addCustomPoint(point('我的地点', 700, 800, 110, 36, { _id: 17 }));
  const progress = [];
  const result = await api.exportGeoJSON({ scope: 'all', onProgress: (value) => progress.push(value) });
  assert.equal(new Set(requests).size, 14);
  assert.equal(progress.length, 14);
  assert.equal(result.count, 17);
  const exported = JSON.parse(await downloads[0].text());
  assert.equal(new Set(exported.features.filter((feature) => feature.properties.kind === 'territory').map((feature) => feature.properties.dynasty)).size, 14);
});

test('failed complete export does not download a partial file', async () => {
  const { api, downloads } = await mapHarness({ request: async () => ({ ok: false, status: 503 }) });
  await assert.rejects(api.exportGeoJSON({ scope: 'all' }), /503/);
  assert.equal(downloads.length, 0);
});

test('all export contains every actual historical point and every region from fourteen eras', async () => {
  const historyData = JSON.parse(await readFile(new URL('../src/data/tang.geojson', import.meta.url), 'utf8'));
  let expected = historyData.features.length;
  const { api, requests, downloads } = await mapHarness({ historyData, request: async (url) => {
    const data = JSON.parse(await readFile(new URL('../public' + decodeURIComponent(url), import.meta.url), 'utf8'));
    expected += data.features.length;
    return { ok: true, async json() { return data; } };
  } });
  const result = await api.exportGeoJSON({ scope: 'all' });
  assert.equal(requests.length, 14);
  assert.equal(result.count, expected);
  assert.equal(result.count, 14904);
  assert.equal(downloads.length, 1);
});

test('a shared region can restore selection even when the region layer is hidden', async () => {
  const { api, requests } = await mapHarness();
  await api.restoreRegionSelection('region:唐:0');
  assert.equal(api.getMapViewState().place, 'region:唐:0');
  assert.equal(api.getMapViewState().regions, false);
  assert.equal(requests.length, 1);
});

test('URL view overrides stored view and share preserves year, viewport and layer switches', async () => {
  const { api, elements, getShared } = await mapHarness({ query: '?year=-100&lat=40&lng=116&zoom=8&points=0&split=1', stored: { year: 741, zoom: 4 } });
  const state = api.getMapViewState();
  assert.equal(state.year, -100); assert.equal(state.zoom, 8); assert.equal(state.points, false);
  assert.equal(elements['map-compare'].checked, true);
  assert.equal(elements['basemap-right'].disabled, false);
  await api.shareMapView();
  const shared = new URL(getShared());
  assert.equal(shared.searchParams.get('year'), '-100');
  assert.equal(shared.searchParams.get('points'), '0');
  assert.equal(shared.searchParams.get('lat'), '40');
});

test('trajectory renders undated places neutrally and only connects dated records', async () => {
  const { api, markers, polylines } = await mapHarness();
  markers.length = 0;
  const count = api.showFigureTrajectory([{ lng: 100, lat: 30, year: null, addr_name: '<img src=x>' }, { lng: 110, lat: 30, year: 750 }, { lng: 105, lat: 30, year: 700 }], '<script>');
  assert.equal(count, 3);
  assert.deepEqual(Array.from(polylines[0].latlng, (ll) => Array.from(ll)), [[30, 105], [30, 110]]);
  assert.equal(markers[2].options.fillColor, '#64748b');
  assert.ok(markers[2].popup.includes('未定年地点'));
  assert.ok(markers[2].popup.includes('&lt;img'));
  assert.ok(!markers[2].popup.includes('<script>'));
});

test('search supports keyboard exact selection, escape, clear, empty state and IME composition', async () => {
  const { doc, elements } = documentHarness(['search-input', 'search-results']);
  const input = elements['search-input'], results = elements['search-results'];
  const box = new Element(); box.className = 'search-wrap'; box.append(input, results);
  const record = { name: '<历史地点>', start_year: 700, end_year: 800, _fingerprint: 'exact' };
  const selected = []; let searches = 0;
  const { initSearch } = await evaluateModule('../src/search.js', {
    document: doc, ...helpers, getCurrentYear: () => 741, onYearChange() {},
    searchPlaces(q) { searches++; return q === '空' ? [] : [record]; }, searchLearning: () => [], getAliasNamesForQuery: () => [], findPlaceNoteForRecord: () => null,
    focusPlace(value) { selected.push(value); return value; }, focusFirstAvailable() {}, showPlaceLearning() {}, goToEvent() {},
  }, ['initSearch']);
  initSearch();
  input.value = '历史'; input.fire('input');
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  assert.equal(results.children[0].children[0].textContent, '<历史地点>');
  assert.equal(results.children[0].innerHTML, '');
  input.fire('keydown', { key: 'ArrowDown' });
  assert.equal(input.getAttribute('aria-activedescendant'), 'search-results-option-0');
  input.fire('keydown', { key: 'Enter' });
  assert.equal(selected[0]._fingerprint, 'exact');
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  input.value = '空'; input.fire('input');
  assert.equal(results.children[0].getAttribute('role'), 'presentation');
  input.fire('keydown', { key: 'Escape' });
  assert.equal(input.getAttribute('aria-expanded'), 'false');
  const before = searches; input.fire('compositionstart'); input.value = 'h'; input.fire('input', { isComposing: true });
  assert.equal(searches, before);
  input.value = '历史'; input.fire('compositionend');
  assert.ok(searches > before);
  box.children.find((element) => element.className === 'search-clear').click();
  assert.equal(input.value, '');
  assert.equal(input.getAttribute('aria-expanded'), 'false');
});

test('timeline leaves focused controls alone and validates its persistent year input', async () => {
  const { doc, elements } = documentHarness(['timeline', 'current-year', 'current-era', 'tl-play', 'year-box']);
  const applied = [], globalListeners = {}, intervals = new Set();
  const { initTimeline, getCurrentYear } = await evaluateModule('../src/timeline.js', {
    ...helpers, document: doc, window: { addEventListener(name, fn) { globalListeners[name] = fn; } },
    applyYear: (value) => applied.push(value), scheduleRegionsUpdate() {}, flushRegions() {}, setBasemapForEra() {}, getInitialYear: () => 741, getAllEvents: () => [],
    setInterval(fn) { intervals.add(fn); return fn; }, clearInterval(fn) { intervals.delete(fn); },
    requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  }, ['initTimeline', 'getCurrentYear']);
  initTimeline();
  assert.equal(globalListeners.keydown, undefined);
  const input = doc.getElementById('year-jump-input'), form = input.parentElement;
  assert.equal(form.className, 'year-jump-form');
  elements['tl-play'].click(); assert.equal(intervals.size, 1);
  input.focus(); assert.equal(intervals.size, 0);
  input.value = ''; form.fire('submit'); assert.equal(getCurrentYear(), 741);
  input.value = '0'; form.fire('submit'); assert.equal(getCurrentYear(), 741);
  input.value = '-100'; form.fire('submit'); assert.equal(getCurrentYear(), -100);
  elements.timeline.fire('keydown', { key: 'ArrowRight', target: input }); assert.equal(getCurrentYear(), -100);
  elements.timeline.fire('keydown', { key: 'ArrowRight' }); assert.equal(getCurrentYear(), -99);
  assert.equal(elements['current-year'].textContent, '前 99 年');
});

test('point index preserves inclusive dates across centuries, viewport and zoom levels', () => {
  const record = (key, start, end, x, priority) => ({
    feature: point(key, start, end, x, 1), key, priority, latlng: { x, y: 1 },
  });
  const a = record('县', -101, 101, 1, 0);
  const b = record('州', -100, 100, 2, 1);
  const outside = record('远处', -101, 101, 200, 2);
  const index = helpers.indexPointYears([a, b, outside]);
  const select = (year, zoom, key) => helpers.selectMapPoints(
    index.get(Math.floor(year / 100)), year, { contains: ll => ll.x < 100 }, zoom, ll => ll, key);
  assert.deepEqual(select(-101, 4), [a]);
  assert.deepEqual(select(-100, 4), [b]);
  assert.deepEqual(select(100, 4, '县'), [a, b]);
  assert.deepEqual(select(100, 7), [a, b]);
  assert.deepEqual(select(101, 4), [a]);
  assert.deepEqual(select(102, 4), []);
});

test('zooming in preserves representatives on either side of a grid boundary', () => {
  const points = [23, 21].map(x => ({
    feature: point(String(x), 700, 800, x, 0), latlng: { x, y: 0 }, priority: 0,
  }));
  const project = ({ x, y }, z) => ({ x: x * 2 ** (z - 4), y });
  for (const zoom of [4, 5, 6, 7]) {
    const visible = helpers.selectMapPoints(points, 741, { contains: () => true }, zoom, project);
    assert.deepEqual(visible, points);
  }
});
