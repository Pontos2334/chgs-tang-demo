import { searchPlaces, focusFirstAvailable, focusPlace } from './map.js';
import { searchLearning, getAliasNamesForQuery } from './learning.js';
import { showPlaceLearning, goToEvent } from './learningPanel.js';

export function initSearch() {
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');

  function render(list) {
    results.innerHTML = '';
    if (!list.length) { results.style.display = 'none'; return; }
    results.style.display = 'block';
    list.forEach((item) => {
      const li = document.createElement('li');
      if (item.kind === 'event') {
        li.innerHTML = `<span class="res-badge">专题</span><span class="res-name">${item.title}</span><span class="res-modern">${item.subtitle}</span>`;
      } else if (item.kind === 'place-note') {
        li.innerHTML = `<span class="res-badge">沿革</span><span class="res-name">${item.title}</span><span class="res-modern">${item.subtitle}</span>`;
      } else {
        const detail = item.hasLearning ? ' · 有学习卡' : '';
        li.innerHTML = `<span class="res-name">${item.name}</span><span class="res-modern">今 ${item.modern_name || '—'} · ${item.start_year}–${item.end_year}${detail}</span>`;
      }
      li.addEventListener('click', () => {
        if (item.kind === 'event') {
          goToEvent(item.event);
          input.value = item.title;
        } else if (item.kind === 'place-note') {
          const hit = focusFirstAvailable([item.focusName, ...item.note.matchNames], { source: 'search' });
          showPlaceLearning(hit || { name: item.title }, item.note);
          input.value = item.title;
        } else {
          focusPlace(item.name, { source: 'search' });
          showPlaceLearning(item);
          input.value = item.name;
        }
        results.style.display = 'none';
      });
      results.appendChild(li);
    });
  }

  function searchAll(query) {
    const learning = searchLearning(query);
    const aliasNames = getAliasNamesForQuery(query);
    const direct = searchPlaces(query);
    const aliasHits = aliasNames.flatMap((name) => searchPlaces(name));
    const seen = new Set();
    const places = [...direct, ...aliasHits].filter((p) => {
      const key = `${p.name}|${p.start_year}|${p.end_year}|${p.modern_name || ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 10).map((p) => ({
      ...p,
      kind: 'place',
      hasLearning: learning.some((item) => item.kind === 'place-note' && item.note.matchNames.some((name) => p.name.includes(name) || name.includes(p.name))),
    }));
    return [...learning, ...places].slice(0, 14);
  }

  input.addEventListener('input', () => render(searchAll(input.value)));
  input.addEventListener('focus', () => { if (input.value) render(searchAll(input.value)); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrap')) results.style.display = 'none';
  });
}
