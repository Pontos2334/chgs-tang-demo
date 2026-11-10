// 人物网络图谱独立页入口（角色对应地图页的 src/main.js）。
// 只装配本页控制器；地图/时间轴/学习面板等模块不加载。
import { initFiguresPage } from './figuresPage.js';
import { initShutdown } from './shutdown.js';
import { initFigureWorkspace } from './workspace.js';

initFigureWorkspace();
initFiguresPage();
initShutdown(); // 顶栏「停止服务」按钮
