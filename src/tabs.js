// 左栏 Tab 切换：click 委托 + 键盘左右箭头（WAI-ARIA Tab 模式）。
// 初始激活态由 HTML 的 aria-selected="true" 决定，这里只兜底 + 绑交互。
// Tab 内无 Leaflet 控件 / canvas，切换不需要 resize 回调。

let tabBar;
let buttons;

function activate(name) {
  if (!name) return;
  buttons.forEach((btn) => {
    const on = btn.dataset.tab === name;
    btn.setAttribute('aria-selected', String(on));
    btn.tabIndex = on ? 0 : -1;
    const panel = document.getElementById(btn.getAttribute('aria-controls'));
    if (panel) panel.hidden = !on;
  });
}

export function initTabs() {
  tabBar = document.querySelector('.sidebar-tabs');
  if (!tabBar) return;
  buttons = Array.from(tabBar.querySelectorAll('.tab-btn'));
  if (!buttons.length) return;

  tabBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (btn) activate(btn.dataset.tab);
  });

  tabBar.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.stopPropagation();
    const cur = buttons.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const next = buttons[(cur + dir + buttons.length) % buttons.length];
    activate(next.dataset.tab);
    next.focus();
    e.preventDefault();
  });

  // 兜底：确保初始激活与 HTML 一致
  const initial = tabBar.querySelector('.tab-btn[aria-selected="true"]') || buttons[0];
  activate(initial?.dataset.tab);
}
