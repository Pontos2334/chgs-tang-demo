import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const { unzipSync, strFromU8 } = require('fflate');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\//, route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
});
async function ready(page) {
  await page.goto('/');
  await expect(page.locator('#app-loading')).toHaveCount(0);
  await expect(page.locator('#map .leaflet-pane').first()).toBeAttached();
}
async function searchPlace(page, query, match) {
  await page.locator('#search-input').fill(query);
  const options = page.locator('#search-results [role=option]');
  await expect(options.first()).toBeVisible();
  await (match ? options.filter({ hasText: match }).first() : options.first()).click();
  await expect(page.locator('.notes-section')).toBeVisible();
  await expect(page.locator('.notes-state')).not.toHaveText('正在加载笔记…');
}

test('same-name selection is exact and its popup stays open', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await ready(page);
  await searchPlace(page, '长安县', '太原');
  await expect(page.locator('.learn-facts')).toContainText('太原');
  await expect(page.locator('#learning-body')).not.toContainText('汉唐时期尤其重要');
  await expect(page.locator('.leaflet-popup-content')).toContainText('太原');
  await page.waitForTimeout(4800);
  await expect(page.locator('.leaflet-popup-content')).toContainText('太原');
  await page.locator('.popup-jump-btn').click();
  await expect(page.locator('#current-year')).toContainText('417');
  expect(errors).toEqual([]);
});

test('notes survive place switches, refresh and a failed save', async ({ page }) => {
  await ready(page);
  await searchPlace(page, '长安县', '西安');
  await page.locator('.notes-new summary').click();
  await page.locator('.notes-new .nf-title').fill('不会丢失的草稿');
  await page.locator('.notes-new .nf-body').fill('第一行\n第二行，切换地点后继续写。');
  await searchPlace(page, '成都');
  await searchPlace(page, '长安县', '西安');
  await expect(page.locator('.notes-new .nf-title')).toHaveValue('不会丢失的草稿');
  await page.reload(); await expect(page.locator('#app-loading')).toHaveCount(0);
  await searchPlace(page, '长安县', '西安');
  await expect(page.locator('.notes-new .nf-body')).toHaveValue('第一行\n第二行，切换地点后继续写。');
  await page.route('**/api/notes', async route => { if (route.request().method() === 'POST') await route.abort('failed'); else await route.continue(); });
  await page.locator('.notes-new .nf-save').click();
  await expect(page.locator('.notes-new .inline-error')).toBeVisible();
  await expect(page.locator('.notes-new .nf-title')).toHaveValue('不会丢失的草稿');
  await expect(page.locator('.notes-new .nf-save')).toBeEnabled();
});

test('a slow note save preserves newer edits and prevents resubmission after switching places', async ({ page }) => {
  await ready(page);
  await searchPlace(page, '长安县', '西安');
  await page.locator('.notes-new summary').click();
  await page.locator('.notes-new .nf-title').fill('慢速提交的笔记 A');
  await page.locator('.notes-new .nf-body').fill('已经提交的正文 A');
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const pending = new Promise(resolve => { started = resolve; });
  let posts = 0;
  const handler = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++; started(); await gate; await route.continue();
  };
  await page.route('**/api/notes', handler);
  try {
    await page.locator('.notes-new .nf-save').click(); await pending;
    await searchPlace(page, '成都');
    await searchPlace(page, '长安县', '西安');
    await page.locator('.notes-new .nf-title').fill('切换后继续写的 B');
    await page.locator('.notes-new .nf-body').fill('不能被旧响应清除的正文 B');
    await page.locator('.notes-new .nf-save').click();
    await expect(page.locator('.notes-new .inline-error')).toContainText('正在保存');
    expect(posts).toBe(1);
    release();
    await expect(page.locator('#toast')).toContainText('笔记已保存');
    await page.reload(); await expect(page.locator('#app-loading')).toHaveCount(0);
    await searchPlace(page, '长安县', '西安');
    await expect(page.locator('.notes-new .nf-title')).toHaveValue('切换后继续写的 B');
    await expect(page.locator('.notes-new .nf-body')).toHaveValue('不能被旧响应清除的正文 B');
    await expect(page.locator('.note-title').filter({ hasText: '慢速提交的笔记 A' })).toHaveCount(1);
  } finally { release(); await page.unroute('**/api/notes', handler); }
});

test('my export and ZIP backup contain saved work and image bytes', async ({ page, request }) => {
  const response = await request.post('/api/custom-points', { data: { name: '自动测试地点', start_year: 700, end_year: 800, dynasty: '唐', type: '县', lng: 109, lat: 34 } });
  expect(response.status()).toBe(201); const point = await response.json();
  const noteResponse = await request.post('/api/notes', { data: { custom_point_id: point.properties._id, title: '备份验证', body: '正文完整保存' } });
  expect(noteResponse.status()).toBe(201); const note = await noteResponse.json();
  const bytes = Buffer.concat([png, Buffer.alloc(256 * 1024)]);
  const upload = await request.post('/api/images', { multipart: { note_id: String(note.id), file: { name: 'large.png', mimeType: 'image/png', buffer: bytes } } });
  expect(upload.status(), await upload.text()).toBe(201);
  await ready(page); await page.locator('#tab-editor').click();
  await page.locator('#export-scope').selectOption('mine');
  const downloadEvent = page.waitForEvent('download'); await page.locator('#export-btn').click();
  const download = await downloadEvent; const stream = await download.createReadStream();
  const chunks = []; for await (const chunk of stream) chunks.push(chunk);
  const exported = JSON.parse(Buffer.concat(chunks).toString());
  expect(exported.features.some(feature => feature.properties.name === '自动测试地点')).toBe(true);
  expect(exported.features.every(feature => !Object.keys(feature.properties).some(key => key.startsWith('_')))).toBe(true);
  const backup = await request.get('/api/backup'); expect(backup.status()).toBe(200);
  const archive = unzipSync(new Uint8Array(await backup.body()));
  const data = JSON.parse(strFromU8(archive['personal-data.json']));
  expect(data.custom_points.some(item => item.name === '自动测试地点')).toBe(true);
  expect(data.notes.some(item => item.title === '备份验证')).toBe(true);
  const images = Object.entries(archive).filter(([name]) => name.startsWith('uploads/'));
  expect(images.some(([,content]) => content.length === bytes.length)).toBe(true);
});

test('keyboard controls do not change years outside the timeline', async ({ page }) => {
  await ready(page);
  const year = await page.locator('#current-year').textContent();
  await page.locator('#tab-layers').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#tab-figures')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#current-year')).toHaveText(year);
  await page.locator('#figure-dynasty').focus(); await page.keyboard.press('ArrowRight');
  await expect(page.locator('#current-year')).toHaveText(year);
  await page.locator('#year-jump-input').fill(''); await page.locator('#year-jump-input').press('Enter');
  await expect(page.locator('#current-year')).toHaveText(year);
  await page.locator('#year-jump-input').fill('618'); await page.locator('#year-jump-input').press('Enter');
  await expect(page.locator('#current-year')).toContainText('618');
});

test('disabled region layer is not downloaded and unavailable basemaps stay disabled', async ({ page }) => {
  const regions = []; page.on('request', request => { if (request.url().includes('/regions/')) regions.push(request.url()); });
  await ready(page);
  await page.waitForTimeout(1300);
  expect(regions).toHaveLength(0);
  await page.locator('#year-jump-input').fill('1700'); await page.locator('#year-jump-input').press('Enter');
  await expect(page.locator('#chk-histbase')).toBeDisabled();
  await expect(page.locator('#histbase-hint')).toContainText('尚未');
});

test('mobile map keeps the map usable and drawers can reopen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await ready(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await page.locator('#map').boundingBox()).width).toBeGreaterThanOrEqual(380);
  await page.locator('#sidebar-toggle').click(); await expect(page.locator('#sidebar')).toBeVisible();
  await page.locator('#sidebar-toggle').click(); await expect(page.locator('#sidebar')).not.toBeVisible();
  await page.locator('#learning-open-btn').click(); await expect(page.locator('#learning-panel')).toBeVisible();
  await page.locator('#learning-toggle').click(); await expect(page.locator('#learning-panel')).not.toBeVisible();
  await page.locator('#learning-open-btn').click(); await expect(page.locator('#learning-panel')).toBeVisible();
  await page.screenshot({ path: 'test-results/map-mobile.png' });
});

test('simplified figure search supports keyboard selection and keeps exploration on resize', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/figures.html');
  await page.locator('#fp-search-input').fill('苏轼');
  await expect(page.locator('#fp-results [role=option]').first()).toContainText('蘇軾');
  await page.locator('#fp-search-input').press('ArrowDown'); await page.locator('#fp-search-input').press('Enter');
  await expect(page.locator('#fp-detail-body')).toContainText('蘇軾');
  await expect(page).toHaveURL(/id=3/);
  await page.goto('/figures.html?id=1');
  await expect(page.locator('#fp-detail-body')).toContainText('李白');
  await page.waitForFunction(async () => { const graph = await import('/src/figureGraph.js'); return graph.getGraphData().nodes.length >= 2; });
  await page.evaluate(async () => { const graph = await import('/src/figureGraph.js'); await graph.expandNode(2); });
  const before = await page.evaluate(async () => { const graph = await import('/src/figureGraph.js'); return graph.getGraphData().nodes.length; });
  expect(before).toBeGreaterThanOrEqual(3);
  await page.setViewportSize({ width: 1000, height: 750 });
  await expect.poll(() => page.evaluate(async () => { const graph = await import('/src/figureGraph.js'); return graph.getGraphData().nodes.length; })).toBe(before);
  expect(errors).toEqual([]);
});

test('mobile graph has usable canvas and accessible filter/detail drawers', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/figures.html?id=1');
  await expect(page.locator('#fp-detail-body')).toContainText('李白');
  if (await page.locator('#fp-backdrop').isVisible()) await page.locator('#fp-backdrop').click({ position: { x: 8, y: 200 } });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await page.locator('#fp-canvas-wrap').boundingBox()).width).toBeGreaterThanOrEqual(380);
  await page.locator('#fp-filter-toggle').click(); await expect(page.locator('#fp-side')).toBeVisible();
  await page.locator('#fp-filter-toggle').click(); await expect(page.locator('#fp-side')).not.toBeVisible();
  await page.locator('#fp-detail-toggle').click(); await expect(page.locator('#fp-detail')).toBeVisible();
  await page.screenshot({ path: 'test-results/figures-mobile.png' });
});

test('startup failure provides a working reload action', async ({ page }) => {
  await page.route(/\/src\/main\.js(?:\?.*)?$/, route => route.abort('failed'));
  await page.goto('/');
  await expect(page.locator('#app-loading')).toHaveAttribute('role', 'alert');
  await expect(page.locator('.loading-text')).toContainText('未能加载');
  await page.unroute(/\/src\/main\.js(?:\?.*)?$/);
  await page.locator('.loading-retry').click();
  await expect(page.locator('#app-loading')).toHaveCount(0);
});

test('view state restores and shared links retain the selected historical record', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await ready(page);
  await page.locator('#map-compare').check();
  await page.locator('#basemap-left').selectOption('terrain');
  await page.locator('#year-jump-input').fill('700');
  await page.locator('#year-jump-input').press('Enter');
  await searchPlace(page, '长安县', '太原');
  await page.locator('.app-menu > summary').click();
  await page.locator('#map-share-view').click();
  const shared = await page.evaluate(() => navigator.clipboard.readText());
  const params = new URL(shared).searchParams;
  expect(params.get('year')).toBe('700');
  expect(params.get('split')).toBe('1');
  expect(params.get('left')).toBe('terrain');
  expect(params.get('place')).toMatch(/^history:/);
  await page.reload();
  await expect(page.locator('#app-loading')).toHaveCount(0);
  await expect(page.locator('#current-year')).toContainText('700');
  await expect(page.locator('#map-compare')).toBeChecked();
  await expect(page.locator('#basemap-left')).toHaveValue('terrain');
  await page.goto(shared);
  await expect(page.locator('.learn-facts')).toContainText('太原');
  await page.screenshot({ path: 'test-results/map-desktop.png' });
});

test('new point form keeps a failed save as a recoverable draft', async ({ page }) => {
  await ready(page);
  await page.locator('.leaflet-pm-icon-marker').click();
  await page.locator('#map').hover({ position: { x: 180, y: 170 } });
  await expect.poll(() => page.locator('img.leaflet-marker-icon').first().evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await page.locator('#map').click({ position: { x: 180, y: 170 } });
  await expect(page.locator('#ef-start')).toHaveValue('741');
  await page.locator('#ef-name').fill('浏览器草稿地点');
  await page.locator('#ef-note').fill('关闭表单后仍可继续');
  await page.route('**/api/custom-points', async route => {
    if (route.request().method() === 'POST') await route.abort('failed');
    else await route.continue();
  });
  await page.locator('#ef-save').click();
  await expect(page.locator('.editor-form .inline-error')).toBeVisible();
  await expect(page.locator('#ef-name')).toHaveValue('浏览器草稿地点');
  await page.locator('#ef-cancel').click();
  await expect(page.locator('.editor-form')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#sidebar-toggle').click();
  await page.locator('#tab-editor').click();
  await page.locator('#restore-point-draft').click();
  await expect(page.locator('#sidebar')).not.toBeVisible();
  await expect(page.locator('#learning-panel')).not.toBeVisible();
  await expect(page.locator('.leaflet-popup')).toHaveCSS('opacity', '1');
  await expect(page.locator('.editor-form')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.leaflet-control-zoom')).not.toBeVisible();
  await expect(page.locator('#ef-name')).toHaveValue('浏览器草稿地点');
  await expect(page.locator('#ef-note')).toHaveValue('关闭表单后仍可继续');
  await page.screenshot({ path: 'test-results/point-form-mobile.png' });
  await page.unroute('**/api/custom-points');
  await page.locator('#ef-save').click();
  await expect(page.locator('.editor-form')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/map-mobile-clear.png' });
});

test('map expands with details collapsed and updates points after dragging and zooming', async ({ page }) => {
  await ready(page);
  await page.locator('#learning-toggle').click();
  await page.locator('#map-expand').click();
  await expect(page.locator('#sidebar')).toBeHidden();
  await expect.poll(async () => (await page.locator('#map').boundingBox()).width).toBe(1366);
  await page.keyboard.press('Escape');
  await expect(page.locator('#sidebar')).toBeVisible();
  await expect(page.locator('#learning-panel')).toBeHidden();
  const bar = await page.locator('#timeline').boundingBox();
  await page.locator('#tl-handle').hover();
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.width * 0.92, bar.y + 30, { steps: 18 });
  await page.mouse.up();
  await expect(page.locator('#current-era')).toHaveText('清');
  await page.locator('#map-reset-view').click();
  await expect(page.locator('#density-hint')).toBeVisible();
  await page.locator('#chk-points').uncheck();
  await expect(page.locator('#map .map-label')).toHaveCount(0);
  await page.locator('#chk-points').check();
  await expect(page.locator('#map .map-label').first()).toBeVisible();
  await page.locator('#map').focus();
  await page.keyboard.press('Shift++');
  await expect(page.locator('#density-hint')).toBeHidden();
});

test('a historical label opens its place and the legend tracks the active layers', async ({ page }) => {
  await ready(page);
  const legend = page.locator('#legend-list');
  await expect(legend).toContainText('政区点');
  await expect(legend).not.toContainText('省级面');
  const label = page.locator('#map .map-label.featured').first();
  await expect(label).toBeVisible();
  const name = await label.textContent();
  await label.click();
  await expect(page.locator('.leaflet-popup-content')).toContainText(name);
  await expect(page.locator('.learn-facts')).toContainText(name);
  await page.locator('#chk-regions').check();
  await expect(legend).toContainText('省级面');
  await expect(page.locator('.leaflet-regions-pane path').first()).toBeAttached();
  await page.locator('#chk-regions').uncheck();
  await expect(page.locator('.leaflet-regions-pane path')).toHaveCount(0);
});

test('atlas controls support search, base previews, year stepping and a return to the era guide', async ({ page }) => {
  await ready(page);
  await page.keyboard.press('/');
  await expect(page.locator('#search-input')).toBeFocused();
  await page.keyboard.press('Escape');
  await page.locator('[data-base=terrain]').click();
  await expect(page.locator('[data-base=terrain]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#map-compare').check();
  await expect(page.locator('#basemap-left')).toHaveValue('terrain');
  await page.locator('#basemap-left').selectOption('streets');
  await page.locator('#map-compare').uncheck();
  await expect(page.locator('[data-base=streets]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#year-next').click();
  await expect(page.locator('#current-year')).toHaveText('742');
  await page.locator('.learn-event').first().click();
  await page.locator('#guide-back').click();
  await expect(page.locator('#learning-title')).toHaveText('时代导览');
  await page.locator('.tl-era').filter({ hasText: '明' }).click();
  await expect(page.locator('#current-year')).toHaveText('1368');
  await page.locator('#year-prev').click();
  await expect(page.locator('#current-era')).toHaveText('元');
});

test('labels stay anchored through wheel, button and multi-level zoom, including hover and panel resize', async ({ page }) => {
  await page.setViewportSize({ width: 1365, height: 851 });
  await ready(page);
  await expect(page.locator('.map-label.featured').first()).toBeVisible();
  await page.evaluate(async () => {
    const { getMap } = await import('/src/map.js');
    const map = getMap();
    const stats = window.zoomStats = { ends: 0, maxGap: 0, maxPositionError: 0, samples: 0 };
    let sampling = false;
    const sample = () => {
      const box = map.getContainer().getBoundingClientRect();
      map.eachLayer(layer => {
        if (!layer.feature || !layer.getRadius) return;
        const marker = layer.getElement().getBoundingClientRect();
        if (!marker.width) return;
        const x = marker.left + marker.width / 2;
        const y = marker.top + marker.height / 2;
        if (!sampling) {
          const expected = map.latLngToContainerPoint(layer.getLatLng());
          stats.maxPositionError = Math.max(stats.maxPositionError,
            Math.hypot(x - box.left - expected.x, y - box.top - expected.y));
        }
        const label = layer.getTooltip()?.getElement()?.getBoundingClientRect();
        if (!label) return;
        // Leaflet 的 top 标签底边在点中心上方 6px。
        stats.maxGap = Math.max(stats.maxGap, Math.hypot(x - label.left - label.width / 2, y - label.bottom - 6));
        stats.samples++;
      });
      if (sampling) requestAnimationFrame(sample);
    };
    map.on('zoomstart', () => {
      sampling = true;
      requestAnimationFrame(() => {
        // 模拟动画中指针扫过原先没有名称的点。
        const candidate = Object.values(map._layers).find(layer => layer.feature && layer.getRadius && !layer.getTooltip());
        candidate?.fire('mouseover');
        sample();
      });
    });
    map.on('zoomend', () => { sampling = false; stats.ends++; });
  });
  const waitZoom = async count => {
    await page.waitForFunction(n => window.zoomStats.ends >= n, count);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  };
  await page.locator('#map').hover({ position: { x: 320, y: 260 } });
  await page.mouse.wheel(0, -360);
  await waitZoom(1);
  await page.locator('.leaflet-control-zoom-out').click();
  await waitZoom(2);
  await page.evaluate(async () => {
    const { getMap } = await import('/src/map.js');
    getMap().setZoom(5, { animate: false });
  });
  await page.evaluate(async () => {
    const { getMap, focusPlace } = await import('/src/map.js');
    getMap().panBy([17, 33], { animate: false });
    focusPlace('长安县', { zoom: 8 });
  });
  await page.waitForFunction(async () => (await import('/src/map.js')).getMap().getZoom() === 8 && window.zoomStats.ends >= 3);
  const stats = await page.evaluate(() => window.zoomStats);
  expect(stats.samples).toBeGreaterThan(20);
  expect(stats.maxGap).toBeLessThan(2);
  expect(stats.maxPositionError).toBeLessThan(1);
});

test('graph zoom, filters, layout and expanded relations work together', async ({ page }) => {
  await page.goto('/figures.html?id=1');
  await expect(page.locator('#fp-graph canvas')).toBeVisible();
  const zoom = page.locator('#fp-zoom output');
  const initial = await zoom.textContent();
  await page.getByRole('button', {name:'缩小'}).click();
  await expect(zoom).not.toHaveText(initial);
  await page.getByRole('button', {name:'适应画布'}).click();
  await expect(zoom).toHaveText(initial);
  await page.locator('[data-select="2"]').first().click();
  await page.locator('[data-expand="2"]').click();
  await expect(page.locator('#fp-stats strong').first()).toHaveText('4');
  await page.locator('[data-layout="tree"]').click();
  await page.locator('[data-cat=friend] input').uncheck();
  await page.locator('#fp-all').click();
  await expect(page.locator('[data-cat=friend] input')).toBeChecked();
  await page.locator('#fp-wide').click();
  await expect(page.locator('#fp-side')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.locator('[data-expand="2"]').click();
  await expect(page.locator('#fp-stats strong').first()).toHaveText('3');
});

test('graph labels stay legible and connected balls follow a drag then settle', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/figures.html?id=1');
  const root = page.locator('.network-root');
  const friend = page.locator('.network-names [data-person="2"]');
  await expect(friend).toBeVisible();
  await page.waitForFunction(() => document.querySelector('.network-root')?.style.top);
  await page.waitForTimeout(1000);
  const start = await friend.boundingBox();
  const center = await root.boundingBox();
  const x = center.x + center.width / 2, y = center.y + center.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y, {steps: 6});
  await expect.poll(async () => (await friend.boundingBox()).x).toBeGreaterThan(start.x + 18);
  await page.mouse.up();
  await expect.poll(async () => (await friend.boundingBox()).x).toBe(start.x);
  for (let i=0; i<3; i++) await page.getByRole('button', {name:'缩小'}).click();
  await expect(friend).toBeVisible();
  expect(await friend.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
});
