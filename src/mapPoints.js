import L from 'leaflet';

// Leaflet 1.9 的 CircleMarker 默认取整，SVG 连续放大时误差会随之放大。
// 点和 SVG 共用同一份投影参数，避免动画中修改样式把个别点提前移到终点。
const MapPoint = L.CircleMarker.extend({
  _project() {
    const renderer = this._renderer;
    this._point = this._map.project(this.getLatLng(), renderer._zoom).subtract(renderer.pixelOrigin);
    this._updateBounds();
  },
});

// 只为点图层定制 Leaflet 1.9 的 SVG 变换。以实际绘制时的像素原点为准，
// 避免从视口中心反推原点引入取整误差，特别是平移后和奇数宽度的视口。
const PointRenderer = L.SVG.extend({
  _updateTransform(center, zoom) {
    if (!L.Browser.any3d) return L.SVG.prototype._updateTransform.call(this, center, zoom);
    const scale = this._map.getZoomScale(zoom, this._zoom);
    const origin = this._map._getNewPixelOrigin(center, zoom);
    const offset = this.pixelOrigin.add(this._bounds.min).multiplyBy(scale).subtract(origin);
    L.DomUtil.setTransform(this._container, offset, scale);
  },

  // 在 SVG 更新时统一重投影，同时覆盖 flyTo 中途调整窗口大小的情形。
  getEvents() {
    const events = L.SVG.prototype.getEvents.call(this);
    delete events.zoomend;
    return events;
  },
});

export function createPointFactory(map) {
  const renderer = new PointRenderer();
  // 比 Leaflet 的路径重绘监听器先运行，包括首次打开此前隐藏的点图层。
  renderer.on('update', () => {
    const origin = map.getPixelOrigin();
    if (renderer.drawZoom === renderer._zoom && renderer.pixelOrigin.equals(origin)) return;
    renderer.drawZoom = renderer._zoom;
    renderer.pixelOrigin = origin;
    renderer._onZoomEnd();
  });
  return (latlng, options) => new MapPoint(latlng, { ...options, renderer });
}
