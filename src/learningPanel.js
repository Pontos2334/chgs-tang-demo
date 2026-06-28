import { focusFirstAvailable, onPlaceFocus } from './map.js';
import { setYear, getCurrentEra, getCurrentYear, onYearChange, onTimelineEventSelect } from './timeline.js';
import {
  findPlaceNote,
  getEraSummary,
  getEventById,
  getEventFocus,
  getEventsForEra,
  getRelatedEvents,
} from './learning.js';
import { mountNotesSection } from './notesPanel.js';

let panelEl;
let titleEl;
let bodyEl;
let layoutEl;
let toggleEl;
let activeMode = 'era';

/** 展开学习面板（选中对象时调用，确保内容可见）。折叠态由 #layout[data-learn] 控制。 */
function expandPanel() {
  if (layoutEl) layoutEl.removeAttribute('data-learn');
  if (toggleEl) {
    toggleEl.setAttribute('aria-expanded', 'true');
    toggleEl.textContent = '▶';
  }
}

function collapsePanel() {
  if (layoutEl) layoutEl.setAttribute('data-learn', 'collapsed');
  if (toggleEl) {
    toggleEl.setAttribute('aria-expanded', 'false');
    toggleEl.textContent = '◀';
  }
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function formatYear(year) {
  return Number(year) < 0 ? `前 ${Math.abs(Number(year))} 年` : `${year} 年`;
}

function eventCard(event) {
  return `
    <button class="learn-event" type="button" data-event-id="${esc(event.id)}">
      <span class="learn-event-year">${esc(formatYear(event.year))}</span>
      <span class="learn-event-title">${esc(event.title)}</span>
      <span class="learn-event-summary">${esc(event.summary)}</span>
    </button>`;
}

function renderEra({ year = getCurrentYear(), era = getCurrentEra() } = {}) {
  activeMode = 'era';
  titleEl.textContent = `${era} · ${formatYear(year)}`;
  const eraEvents = getEventsForEra(era);
  bodyEl.innerHTML = `
    <p class="learn-lead">${esc(getEraSummary(era))}</p>
    <div class="learn-block">
      <div class="learn-block-title">推荐专题</div>
      ${eraEvents.length ? eraEvents.map(eventCard).join('') : '<p class="learn-muted">这个朝代暂未配置专题，可先用搜索查看地点沿革。</p>'}
    </div>
    <div class="learn-block">
      <div class="learn-block-title">使用方式</div>
      <p class="learn-muted">点击地图上的政区点或搜索地名，可查看地点沿革、相关事件和推荐年份。</p>
    </div>`;
}

function renderTimeline(items) {
  if (!items?.length) return '';
  return `
    <ol class="learn-timeline">
      ${items.map((item) => `<li><button type="button" data-year="${esc(item.year)}">${esc(formatYear(item.year))}</button><span>${esc(item.text)}</span></li>`).join('')}
    </ol>`;
}

function renderYearButtons(years) {
  if (!years?.length) return '';
  return `
    <div class="learn-years">
      ${years.map((year) => `<button type="button" data-year="${esc(year)}">${esc(formatYear(year))}</button>`).join('')}
    </div>`;
}

function renderPlace(properties, explicitNote = null) {
  const note = explicitNote || findPlaceNote(properties?.name) || findPlaceNote(properties?.modern_name);
  expandPanel();
  activeMode = 'place';
  titleEl.textContent = note?.title || properties?.name || '地点详情';
  const relatedEvents = getRelatedEvents(note);
  bodyEl.innerHTML = `
    <div class="learn-facts">
      ${properties?.name ? `<div><span>地图地名</span><strong>${esc(properties.name)}</strong></div>` : ''}
      ${properties?.modern_name ? `<div><span>今地</span><strong>${esc(properties.modern_name)}</strong></div>` : ''}
      ${properties?.start_year !== undefined ? `<div><span>起止</span><strong>${esc(properties.start_year)} – ${esc(properties.end_year)}</strong></div>` : ''}
      ${properties?.type || properties?.kind ? `<div><span>类型</span><strong>${esc(properties.type || properties.kind)}</strong></div>` : ''}
    </div>
    ${note ? `<p class="learn-lead">${esc(note.summary)}</p>` : '<p class="learn-muted">这个地点还没有人工整理的学习卡片。可以继续查看地图属性，或把它加入学习数据。</p>'}
    ${note ? `<div class="learn-block"><div class="learn-block-title">沿革线索</div>${renderTimeline(note.timeline)}</div>` : ''}
    ${note ? `<div class="learn-block"><div class="learn-block-title">推荐查看年份</div>${renderYearButtons(note.suggestedYears)}</div>` : ''}
    ${relatedEvents.length ? `<div class="learn-block"><div class="learn-block-title">相关专题</div>${relatedEvents.map(eventCard).join('')}</div>` : ''}`;
  mountNotesSection(bodyEl, properties); // 追加「我的笔记」区块（笔记 + 图片）
}

function renderEvent(event) {
  if (!event) return;
  expandPanel();
  activeMode = 'event';
  titleEl.textContent = event.title;
  bodyEl.innerHTML = `
    <div class="learn-event-meta">${esc(formatYear(event.year))} · ${esc(event.era)} · ${event.tags.map(esc).join(' / ')}</div>
    <p class="learn-lead">${esc(event.summary)}</p>
    <div class="learn-block">
      <div class="learn-block-title">相关地点</div>
      <div class="learn-place-links">
        ${event.locations.map((name) => `<button type="button" data-place="${esc(name)}">${esc(name)}</button>`).join('')}
      </div>
    </div>
    <div class="learn-block">
      <button class="learn-primary" type="button" data-event-focus="${esc(event.id)}">跳到地图查看</button>
    </div>`;
}

export function showPlaceLearning(properties, note = null) {
  renderPlace(properties, note);
}

/** 人物模式：渲染人物信息卡 + 关系图容器（容器返回给调用方塞 G6）。 */
export function showFigureLearning(figure, relEdgeCount = 0) {
  expandPanel();
  activeMode = 'figure';
  titleEl.textContent = `${figure.name}`;
  const fy = (y) => (y == null ? '' : (Number(y) < 0 ? `前${-y}` : `${y}`));
  const life = (figure.birth_year != null || figure.death_year != null)
    ? `${figure.birth_year != null ? fy(figure.birth_year) : '?'} – ${figure.death_year != null ? fy(figure.death_year) : '?'}`
    : null;
  bodyEl.innerHTML = `
    <div class="learn-facts">
      <div><span>人物</span><strong>${esc(figure.name)}</strong></div>
      ${figure.dynasty ? `<div><span>朝代</span><strong>${esc(figure.dynasty)}</strong></div>` : ''}
      ${life ? `<div><span>生卒</span><strong>${esc(life)}</strong></div>` : ''}
      ${figure.index_year != null ? `<div><span>索引年</span><strong>${esc(fy(figure.index_year))}</strong></div>` : ''}
    </div>
    ${figure.intro ? `<p class="learn-lead">${esc(figure.intro)}</p>` : ''}
    <div class="learn-block">
      <div class="learn-block-title">一生轨迹</div>
      <p class="learn-muted">选中人物的地址点已连成折线标在地图上（绿=起点，红=终点）。可在地图上点序号点查看详情。</p>
      <button class="learn-primary" type="button" id="figure-clear-traj">清除轨迹</button>
    </div>
    <div class="learn-block learn-block--graph">
      <div class="learn-block-title">关系网络 <span class="notes-count">(${relEdgeCount} 条)</span><a class="learn-link" href="figures.html?id=${encodeURIComponent(figure.id)}" target="_blank" rel="noopener" title="在新页打开大图，支持布局切换与关系类型筛选">全屏网络 ↗</a></div>
      <div id="figure-graph" class="figure-graph"></div>
      <p class="learn-muted">节点=人物，边=关系（颜色：红=亲属，蓝=师承，绿=交游，紫=举荐）。点击节点切换该人物。</p>
    </div>`;
  return bodyEl.querySelector('#figure-graph');
}

export function showEventLearning(eventOrId) {
  const event = typeof eventOrId === 'string' ? getEventById(eventOrId) : eventOrId;
  renderEvent(event);
}

export function goToEvent(eventOrId) {
  const event = typeof eventOrId === 'string' ? getEventById(eventOrId) : eventOrId;
  const focus = getEventFocus(event);
  if (!focus) return;
  setYear(focus.year);
  focusFirstAvailable([focus.name, ...(event.locations || [])], { zoom: focus.zoom, source: 'event' });
  renderEvent(event);
}

export function initLearningPanel() {
  panelEl = document.getElementById('learning-panel');
  titleEl = document.getElementById('learning-title');
  bodyEl = document.getElementById('learning-body');
  layoutEl = document.getElementById('layout');
  toggleEl = document.getElementById('learning-toggle');
  if (!panelEl || !titleEl || !bodyEl) return;

  toggleEl?.addEventListener('click', () => {
    const collapsed = layoutEl?.getAttribute('data-learn') === 'collapsed';
    if (collapsed) expandPanel();
    else collapsePanel();
  });

  onYearChange(({ year, era }) => {
    if (activeMode === 'era') renderEra({ year, era });
  });

  onPlaceFocus((properties, meta) => {
    if (meta.source === 'event') return;
    renderPlace(properties);
  });
  onTimelineEventSelect((eventId) => goToEvent(eventId));

  bodyEl.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target) return;
    const year = target.dataset.year;
    if (year !== undefined) {
      setYear(Number(year));
      return;
    }
    const eventId = target.dataset.eventId || target.dataset.eventFocus;
    if (eventId) {
      if (target.dataset.eventFocus) goToEvent(eventId);
      else renderEvent(getEventById(eventId));
      return;
    }
    const place = target.dataset.place;
    if (place) {
      const hit = focusFirstAvailable([place], { source: 'learning' });
      if (hit) renderPlace(hit);
    }
  });

  renderEra();
}
