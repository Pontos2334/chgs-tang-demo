// Keep startup failures actionable even when the large map module cannot load.
const loading = document.getElementById('app-loading');
const message = loading?.querySelector('.loading-text');
const retry = loading?.querySelector('.loading-retry');
retry?.addEventListener('click', () => location.reload());
const slowTimer = setTimeout(() => {
  if (!loading?.isConnected) return;
  message.textContent = '首次加载需要下载历史数据，请稍候；连接异常时可重新加载。';
  retry.hidden = false;
}, 12000);
import('./main.js').catch(error => {
  if (!loading?.isConnected) return;
  loading.setAttribute('role', 'alert');
  loading.querySelector('.spinner').hidden = true;
  message.textContent = '地图未能加载，请检查连接后重试。';
  retry.hidden = false;
  console.error('Map startup failed:', error);
}).finally(() => clearTimeout(slowTimer));
