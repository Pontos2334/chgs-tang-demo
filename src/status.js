// 用户可见的异步状态与错误提示。不 import 任何项目模块，避免循环依赖；
// 由 map.js（面加载）/ basemap.js（底图加载）共用。
//
// 两个出口：
//   setStatus(text) — 写 #status-indicator（timeline-bar 内的轻量文字）；
//                     text 为空/null 则隐藏。
//   toast(msg)      — 在 #toast 显示短时提示（3 秒），仅用于真正的失败。

let toastTimer = null;

/** 设置/清空 timeline-bar 内的异步状态文字。传入空串或 null 则隐藏。 */
export function setStatus(text) {
  const el = document.getElementById('status-indicator');
  if (!el) return;
  if (text) {
    el.textContent = text;
    el.hidden = false;
  } else {
    el.hidden = true;
    el.textContent = '';
  }
}

/** 显示一条短时提示（3 秒自动消失）。用于真正失败时提醒用户。 */
export function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}
