import { searchPlaces, focusPlace } from './map.js';
import { searchLearning, getAliasNamesForQuery, findPlaceNoteForRecord } from './learning.js';
import { showPlaceLearning, goToEvent } from './learningPanel.js';
import { getCurrentYear, onYearChange } from './timeline.js';
import { existsInYear, placeKey } from './mapUx.js';

const yearText = (year) => year == null ? '年代不详' : year < 0 ? '前' + -year + '年' : year + '年';

export function initSearch() {
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');
  if (!input || !results) return;
  const box = input.closest('.search-wrap') || input.parentElement;
  let items = [], active = -1, composing = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', results.id);
  input.setAttribute('aria-expanded', 'false');
  results.setAttribute('role', 'listbox');
  results.setAttribute('aria-label', '地名与专题搜索结果');
  const clear = document.createElement('button');
  clear.type = 'button'; clear.className = 'search-clear'; clear.textContent = '×';
  clear.setAttribute('aria-label', '清空地名搜索'); clear.hidden = !input.value;
  input.insertAdjacentElement('afterend', clear);
  function close() {
    results.style.display = 'none'; input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant'); active = -1;
  }
  function setActive(index) {
    if (!items.length) return;
    active = (index + items.length) % items.length;
    Array.from(results.children).forEach((option, i) => {
      option.setAttribute('aria-selected', String(i === active)); option.classList.toggle('is-active', i === active);
    });
    const selected = results.children[active];
    input.setAttribute('aria-activedescendant', selected.id); selected.scrollIntoView({ block: 'nearest' });
  }
  function select(item) {
    if (!item) return;
    if (item.kind === 'event') { goToEvent(item.event); input.value = item.title; }
    else if (item.kind === 'place-note') {
      const candidates = [item.focusName, ...item.note.matchNames].flatMap(name => searchPlaces(name))
        .filter(place => findPlaceNoteForRecord(place)?.key === item.key)
        .sort((a, b) => Number(existsInYear(b, getCurrentYear())) - Number(existsInYear(a, getCurrentYear())));
      const hit = candidates.length ? focusPlace(candidates[0], { source: 'search' }) : null;
      showPlaceLearning(hit || { name: item.title }, item.note); input.value = item.title;
    } else {
      // Preserve the selected record rather than re-matching its name.
      const hit = focusPlace(item, { source: 'search' });
      if (!hit) return;
      input.value = hit.name;
    }
    clear.hidden = false; close();
  }
  function span(className, text) {
    const node = document.createElement('span'); node.className = className; node.textContent = text; return node;
  }
  function render(list) {
    items = list; active = -1; input.removeAttribute('aria-activedescendant'); results.replaceChildren();
    if (!input.value.trim()) { close(); return; }
    results.style.display = 'block'; input.setAttribute('aria-expanded', 'true');
    if (!items.length) {
      const empty = document.createElement('li'); empty.className = 'search-status figure-search-status';
      empty.setAttribute('role', 'presentation');
      const message = span('', '未找到结果，可试试古地名、今名或更短的关键词。'); message.setAttribute('role', 'status');
      empty.appendChild(message); results.appendChild(empty); return;
    }
    items.forEach((item, index) => {
      const li = document.createElement('li'); li.id = results.id + '-option-' + index;
      li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false');
      if (item.kind === 'event' || item.kind === 'place-note') {
        li.append(span('res-badge', item.kind === 'event' ? '专题' : '沿革'), span('res-name', item.title), span('res-modern', item.subtitle));
      } else {
        li.appendChild(span('res-name', item.name));
        if (existsInYear(item, getCurrentYear())) li.appendChild(span('res-badge', '当前年份'));
        if (item._id != null) li.appendChild(span('res-badge', '我的地点'));
        const dates = yearText(item.start_year) + '—' + yearText(item.end_year);
        li.appendChild(span('res-modern', '今 ' + (item.modern_name || '未详') + ' · ' + dates + (item.hasLearning ? ' · 有学习卡' : '')));
      }
      li.addEventListener('mousedown', (event) => event.preventDefault()); li.addEventListener('click', () => select(item)); results.appendChild(li);
    });
  }
  function searchAll(query) {
    query = query.trim(); if (!query) return [];
    const learning = searchLearning(query);
    const aliases = getAliasNamesForQuery(query).flatMap((name) => searchPlaces(name));
    const seen = new Set();
    const places = [...searchPlaces(query), ...aliases].filter((place) => {
      const key = placeKey(place) || [place.name, place.start_year, place.end_year, place.modern_name || ''].join('|');
      if (seen.has(key)) return false; seen.add(key); return true;
    }).slice(0, 10).map((place) => ({
      ...place, kind: 'place',
      hasLearning: !!findPlaceNoteForRecord(place),
    }));
    return [...learning, ...places].slice(0, 14);
  }
  function refresh() { clear.hidden = !input.value; render(searchAll(input.value)); }
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; refresh(); });
  input.addEventListener('input', (event) => { clear.hidden = !input.value; if (!composing && !event.isComposing) refresh(); });
  input.addEventListener('search', refresh); input.addEventListener('focus', () => { if (input.value.trim()) refresh(); });
  input.addEventListener('keydown', (event) => {
    if (composing || event.isComposing) return;
    if (event.key === 'Escape') { close(); event.preventDefault(); event.stopPropagation(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    if (input.getAttribute('aria-expanded') !== 'true') { if (event.key === 'Enter') return; refresh(); }
    if (!items.length) return; event.preventDefault(); event.stopPropagation();
    if (event.key === 'Enter') { select(items[active < 0 ? 0 : active]); return; }
    setActive(active < 0 ? (event.key === 'ArrowDown' ? 0 : items.length - 1) : active + (event.key === 'ArrowDown' ? 1 : -1));
  });
  clear.addEventListener('click', () => { input.value = ''; items = []; clear.hidden = true; close(); input.focus(); });
  box.addEventListener('focusout', (event) => { if (!box.contains(event.relatedTarget)) close(); });
  document.addEventListener('click', (event) => { if (!box.contains(event.target)) close(); });
  onYearChange(() => { if (input.getAttribute('aria-expanded') === 'true' && !composing) refresh(); });
  close();
}
