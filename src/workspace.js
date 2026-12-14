// Responsive workspace controls shared by both pages; deliberately no map imports.
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Session still works without storage. */ } };

function menus() {
  document.addEventListener('click', (event) => {
    document.querySelectorAll('.app-menu[open]').forEach(menu => {
      if (!menu.contains(event.target) || event.target.closest('button,a')) menu.open = false;
    });
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      const open = document.querySelectorAll('.app-menu[open]');
      if (open.length) event.preventDefault();
      open.forEach(menu => { menu.open = false; menu.querySelector('summary')?.focus(); });
    }
  });
}

function trapDrawerTab(event, panel) {
  if (event.key !== 'Tab') return;
  const focusable = [...panel.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary,[tabindex="0"]')]
    .filter(element => element.getClientRects().length && !element.closest('[inert]'));
  const first = focusable[0], last = focusable.at(-1);
  if (!first) return;
  if (!panel.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

export function initMapWorkspace({ onPlaceFocus } = {}) {
  menus();
  const search = document.getElementById('search-input');
  document.addEventListener('keydown', event => {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing ||
        event.target.closest('input, select, textarea, [contenteditable]') ||
        document.querySelector('dialog[open], [data-sidebar-open]')) return;
    event.preventDefault();
    search.focus();
    search.select();
  });
  const layout = document.getElementById('layout');
  const side = document.getElementById('sidebar');
  const sideToggle = document.getElementById('sidebar-toggle');
  const backdrop = document.getElementById('sidebar-backdrop');
  const panel = document.getElementById('learning-panel');
  const learnButton = document.getElementById('learning-open-btn');
  const small = matchMedia('(max-width: 900px)');
  const expand = document.getElementById('map-expand');
  function setWide(wide) {
    if (layout.hasAttribute('data-wide') === wide) return;
    layout.toggleAttribute('data-wide', wide);
    expand.setAttribute('aria-pressed', String(wide));
    expand.querySelector('span').textContent = wide ? '还原布局' : '展开地图';
    syncPanel();
  }
  expand.addEventListener('click', () => setWide(!layout.hasAttribute('data-wide')));
  small.addEventListener('change', () => setWide(false));
  onPlaceFocus?.(() => setWide(false));
  learnButton.addEventListener('click', () => {
    if (layout.hasAttribute('data-wide')) {
      setWide(false);
      if (layout.dataset.learn !== 'collapsed') return;
    }
    document.getElementById('learning-toggle')?.click();
  });
  const setSide = (open, focus = false) => {
    layout.toggleAttribute('data-sidebar-open', open);
    sideToggle.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open || !small.matches;
    side.inert = small.matches && !open;
    if (open && focus) side.querySelector('input,select,button')?.focus();
  };
  const syncPanel = () => {
    const expanded = layout.dataset.learn !== 'collapsed';
    const visible = expanded && !layout.hasAttribute('data-wide');
    learnButton.setAttribute('aria-expanded', String(visible));
    learnButton.querySelector('span').textContent = visible ? '收起' : '导览';
    panel.inert = !visible;
    panel.setAttribute('aria-hidden', String(!visible));
    write('history-map:learning-open:v1', expanded);
  };
  const saved = read('history-map:learning-open:v1', !small.matches);
  if (!saved) layout.dataset.learn = 'collapsed';
  syncPanel();
  new MutationObserver(syncPanel).observe(layout, { attributes: true, attributeFilter: ['data-learn'] });

  sideToggle.addEventListener('click', () => setSide(!layout.hasAttribute('data-sidebar-open'), true));
  backdrop.addEventListener('click', () => { setSide(false); sideToggle.focus(); });
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    if (small.matches && layout.hasAttribute('data-sidebar-open')) trapDrawerTab(event, side);
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (layout.hasAttribute('data-wide')) { setWide(false); expand.focus(); }
    else if (layout.hasAttribute('data-sidebar-open')) { setSide(false); sideToggle.focus(); }
    else if (small.matches && layout.dataset.learn !== 'collapsed') { layout.dataset.learn = 'collapsed'; learnButton.focus(); }
  });
  small.addEventListener('change', () => setSide(false));
  onPlaceFocus?.(() => { if (small.matches) setSide(false); });
  window.addEventListener('figure:detail', () => { if (small.matches) setSide(false); });
  window.addEventListener('point:form', () => {
    if (!small.matches) return;
    setSide(false);
    if (layout.dataset.learn !== 'collapsed') document.getElementById('learning-toggle')?.click();
  });
  setSide(false);
}

export function initFigureWorkspace() {
  menus();
  const app = document.getElementById('fp-app');
  const filter = document.getElementById('fp-filter-toggle');
  const detail = document.getElementById('fp-detail-toggle');
  const backdrop = document.getElementById('fp-backdrop');
  const media = matchMedia('(max-width: 1000px)');
  const setPanel = (name, focus = false) => {
    if (name) app.dataset.panel = name;
    else delete app.dataset.panel;
    filter.setAttribute('aria-expanded', String(name === 'filters'));
    detail.setAttribute('aria-expanded', String(name === 'detail'));
    backdrop.hidden = !name || !media.matches;
    document.getElementById('fp-side').inert = media.matches && name !== 'filters';
    document.getElementById('fp-detail').inert = media.matches && name !== 'detail';
    if (focus && name) document.getElementById(name === 'filters' ? 'fp-side' : 'fp-detail').querySelector('button,input,a,summary')?.focus();
  };
  const closePanel = () => {
    const previous = app.dataset.panel;
    setPanel(null);
    if (previous && media.matches) (previous === 'filters' ? filter : detail).focus();
  };
  filter.addEventListener('click', () => setPanel(app.dataset.panel === 'filters' ? null : 'filters', true));
  detail.addEventListener('click', () => setPanel(app.dataset.panel === 'detail' ? null : 'detail', true));
  backdrop.addEventListener('click', closePanel);
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented) return;
    if (media.matches && app.dataset.panel) trapDrawerTab(event, document.getElementById(app.dataset.panel === 'filters' ? 'fp-side' : 'fp-detail'));
    if (event.key === 'Escape') closePanel();
  });
  window.addEventListener('figure:detail', () => { if (media.matches) setPanel('detail'); });
  media.addEventListener('change', () => setPanel(null));
  setPanel(null);
}
