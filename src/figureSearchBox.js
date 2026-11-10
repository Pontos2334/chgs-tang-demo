import { figures } from './api.js';

export function createFigureSearch({ input, results, dynasty, onSelect }) {
  let timer, controller, version = 0, items = [], active = -1, actions = [], page, dismissed = false;
  const box = input.parentElement;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', results.id);
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-label', '搜索历史人物，支持简体、繁体和拼音');
  results.setAttribute('role', 'listbox');
  const clear = document.createElement('button');
  clear.type = 'button'; clear.className = 'search-clear'; clear.textContent = '×';
  clear.setAttribute('aria-label', '清空人物搜索'); clear.hidden = !input.value;
  input.insertAdjacentElement('afterend', clear);
  const close = () => { dismissed = true; results.style.display = 'none'; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
  const open = () => { if (!dismissed) { results.style.display = 'block'; input.setAttribute('aria-expanded', 'true'); } };
  const choose = (value) => { input.value = value.name; clear.hidden = false; close(); onSelect(value.id); };
  function action(text, fn, className = '') {
    const li = document.createElement('li'); li.id = results.id + '-option-' + actions.length;
    li.setAttribute('role', 'option'); li.className = className; li.textContent = text;
    li.addEventListener('mousedown', event => event.preventDefault());
    li.addEventListener('click', fn); results.appendChild(li); actions.push({ li, fn });
    return li;
  }
  function status(text, retry) {
    results.replaceChildren(); actions = []; active = -1;
    const li = document.createElement('li'); li.className = 'figure-search-status'; li.setAttribute('role', 'presentation');
    const span = document.createElement('span'); span.setAttribute('role', 'status'); span.textContent = text; li.appendChild(span); results.appendChild(li);
    if (retry) action('重试搜索', () => run(false), 'fp-retry');
    open();
  }
  function render() {
    results.replaceChildren(); actions = []; active = -1;
    if (!items.length) { status(dynasty?.value ? '未找到人物，试试切换“全朝代”或更换关键词。' : '未找到人物，可尝试全名、简繁写法或拼音。'); return; }
    for (const item of items) {
      const value = item.birth_year ?? item.index_year;
      const yr = value == null ? '年代不详' : value < 0 ? '前' + -value + '年' : value + '年';
      action(item.name + ' · ' + (item.dynasty || '朝代不详') + ' · ' + yr, () => choose(item));
    }
    if (page?.hasMore) action('继续加载（已显示 ' + items.length + ' / ' + page.total + ' 条）', () => run(true), 'fp-more');
    else {
      const li = document.createElement('li'); li.className = 'figure-search-status'; li.setAttribute('role', 'presentation'); li.textContent = '共 ' + (page?.total ?? items.length) + ' 条结果'; results.appendChild(li);
    }
    open();
  }
  async function run(append = false) {
    dismissed = false;
    clearTimeout(timer); controller?.abort(); const current = ++version; const q = input.value.trim();
    clear.hidden = !q; if (!q) { items = []; close(); return; }
    controller = new AbortController(); const options = { paginated: true, offset: append ? page?.nextOffset ?? items.length : 0, signal: controller.signal };
    if (!append) status('正在搜索…');
    else { const last = actions.at(-1)?.li; if (last) last.textContent = '正在加载更多…'; }
    try {
      const response = await figures.search(q, dynasty?.value || '', options);
      if (version !== current || input.value.trim() !== q) return;
      const rows = Array.isArray(response) ? response : response.items || [];
      page = Array.isArray(response) ? { total: rows.length, hasMore: false } : response;
      items = append ? [...items, ...rows] : rows; render();
    } catch (error) {
      if (error.name === 'AbortError' || current !== version) return;
      status('搜索失败，请检查连接后重试。', true);
    }
  }
  const schedule = () => { dismissed = false; controller?.abort(); version++; clearTimeout(timer); clear.hidden = !input.value; if (!input.value.trim()) { close(); return; } status('正在搜索…'); timer = setTimeout(() => run(), 200); };
  input.addEventListener('compositionstart', () => { controller?.abort(); version++; clearTimeout(timer); });
  input.addEventListener('input', event => { if (!event.isComposing) schedule(); });
  input.addEventListener('compositionend', schedule);
  input.addEventListener('focus', () => { if (input.value.trim()) run(); });
  dynasty?.addEventListener('change', () => { if (input.value.trim()) run(); });
  clear.addEventListener('click', () => { controller?.abort(); version++; clearTimeout(timer); input.value = ''; clear.hidden = true; close(); input.focus(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); event.preventDefault(); event.stopPropagation(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key) || !actions.length) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Enter') { if (active < 0) active = 0; actions[active]?.fn(); return; }
    dismissed = false; open(); active = active < 0 ? (event.key === 'ArrowDown' ? 0 : actions.length - 1) : (active + (event.key === 'ArrowDown' ? 1 : -1) + actions.length) % actions.length;
    for (let i = 0; i < actions.length; i++) actions[i].li.setAttribute('aria-selected', String(i === active));
    input.setAttribute('aria-activedescendant', actions[active].li.id); actions[active].li.scrollIntoView({ block: 'nearest' });
  });
  document.addEventListener('click', event => { if (!box.contains(event.target)) close(); });
  return { close, refresh: () => run(), status, destroy: () => { controller?.abort(); clearTimeout(timer); version++; } };
}
