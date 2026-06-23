import { searchPlaces, focusPlace } from './map.js';

export function initSearch() {
  const input = document.getElementById('search-input');
  const results = document.getElementById('search-results');

  function render(list) {
    results.innerHTML = '';
    if (!list.length) { results.style.display = 'none'; return; }
    results.style.display = 'block';
    list.forEach((p) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="res-name">${p.name}</span><span class="res-modern">今 ${p.modern_name || '—'} · ${p.start_year}–${p.end_year}</span>`;
      li.addEventListener('click', () => {
        focusPlace(p.name);
        results.style.display = 'none';
        input.value = p.name;
      });
      results.appendChild(li);
    });
  }

  input.addEventListener('input', () => render(searchPlaces(input.value)));
  input.addEventListener('focus', () => { if (input.value) render(searchPlaces(input.value)); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-wrap')) results.style.display = 'none';
  });
}
