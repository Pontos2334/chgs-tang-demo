// 「停止服务」按钮：确认后调用 /api/shutdown，关闭后端 + 前端 dev 进程，
// 并显示全屏遮罩提示。两个页面（index / figures）共用，样式自行注入，
// 不依赖各页 CSS，确保两页表现一致。
//
// 调用方：main.js、figuresApp.js 各自 initShutdown()。

injectStyles();

/** 绑定 #stop-service-btn 点击事件。无该按钮则静默跳过（页面未放置按钮）。 */
export function initShutdown() {
  const btn = document.getElementById('stop-service-btn');
  if (!btn) return;
  btn.addEventListener('click', stopService);
}

async function stopService() {
  const btn = document.getElementById('stop-service-btn');
  if (!window.confirm('确定停止服务？\n这将关闭后端与前端进程，本页将不可用。')) return;
  if (btn) { btn.disabled = true; btn.textContent = '正在停止…'; }
  // 尽力发送；服务关闭后连接会断，失败属预期，静默处理。
  try {
    await fetch('/api/shutdown', { method: 'POST' });
  } catch { /* 连接随服务关闭而断开，预期内 */ }
  showStoppedOverlay();
}

function showStoppedOverlay() {
  if (document.getElementById('service-stopped-overlay')) return;
  const ov = document.createElement('div');
  ov.id = 'service-stopped-overlay';
  ov.innerHTML = `
    <div class="ss-card">
      <div class="ss-title">⏻ 服务已停止</div>
      <p class="ss-text">后端与前端进程已关闭，可以关闭此页面。<br>如需再次使用，请运行 <code>./start.sh</code>。</p>
      <button type="button" class="ss-reload">尝试重新加载</button>
    </div>`;
  document.body.appendChild(ov);
  ov.querySelector('.ss-reload').addEventListener('click', () => location.reload());
}

/** 注入按钮 + 遮罩样式（仅注入一次）。复用两页 :root 中均定义的设计 token。 */
function injectStyles() {
  if (document.getElementById('stop-service-styles')) return;
  const style = document.createElement('style');
  style.id = 'stop-service-styles';
  style.textContent = `
.stop-btn{
  margin-left:auto;
  padding:6px 12px;
  border:1px solid rgba(255,255,255,.5);
  border-radius:var(--r-md,6px);
  background:rgba(255,255,255,.12);
  color:#fff;font-size:var(--fs-md,14px);font-family:inherit;
  cursor:pointer;white-space:nowrap;transition:background .15s;
}
.stop-btn:hover{background:rgba(255,255,255,.25);}
.stop-btn:disabled{opacity:.6;cursor:default;}
#service-stopped-overlay{
  position:fixed;inset:0;z-index:9999;
  display:flex;align-items:center;justify-content:center;
  background:rgba(40,20,20,.55);
  font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
}
#service-stopped-overlay .ss-card{
  background:var(--c-bg-cream,#faf6f0);color:var(--c-text,#1f2933);
  border-radius:10px;padding:32px 40px;text-align:center;
  box-shadow:0 12px 40px rgba(0,0,0,.3);max-width:360px;
}
.ss-title{font-size:20px;font-weight:600;color:var(--c-brand,#7a1f1f);margin:0 0 12px;}
.ss-text{font-size:14px;line-height:1.7;margin:0 0 18px;}
.ss-text code{background:rgba(0,0,0,.06);padding:1px 6px;border-radius:4px;font-size:12px;}
.ss-reload{padding:8px 18px;border:1px solid var(--c-brand,#7a1f1f);border-radius:6px;
  background:var(--c-brand,#7a1f1f);color:#fff;font-size:14px;cursor:pointer;}
.ss-reload:hover{opacity:.9;}
`;
  document.head.appendChild(style);
}
