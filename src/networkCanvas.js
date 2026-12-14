// One slot per person. Sort the slots by bearing so related people share a sector.
export function arrange(nodes, layout, narrow = false) {
  const count = nodes.length;
  if (!count) return;
  // A portrait screen fits more legible labels in short rows above and below the centre.
  if (narrow && layout === 'group' && count > 12) {
    const cols = Math.ceil(Math.sqrt(count / 2.5));
    const rows = Math.ceil(count / cols);
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / cols);
      const size = Math.min(cols, count - row * cols);
      const offset = row - Math.ceil(rows / 2);
      nodes[i].x = ((i % cols) - (size - 1) / 2) * 108;
      nodes[i].y = offset < 0 ? offset * 72 - 38 : offset * 72 + 110;
    }
    return;
  }
  if (layout === 'tree') {
    const cols = Math.ceil(Math.sqrt(count * 0.73));
    let row = 0;
    for (let i = 0; i < count; ) {
      const size = Math.min(cols, count - i);
      for (let j = 0; j < size; j++) {
        Object.assign(nodes[i++], { x: (j - (size - 1) / 2) * 98, y: 122 + row * 57 });
      }
      row++;
    }
    return;
  }
  if (layout === 'group') {
    // The golden angle distributes balls without an iterative force simulation.
    const slots = nodes.map((_, i) => {
      const a = (i * Math.PI * (3 - Math.sqrt(5))) % (2 * Math.PI);
      const r = Math.sqrt(i + 5);
      return { a, x: Math.cos(a) * 52 * r, y: Math.sin(a) * 39 * r };
    });
    slots.sort((a, b) => a.a - b.a);
    nodes.forEach((node, i) => Object.assign(node, slots[i]));
    return;
  }
  const rings = Math.ceil((Math.sqrt(1 + (count * 8) / 13) - 1) / 2);
  const slots = [];
  let remainder = count;
  for (let r = rings; r > 0; r--) {
    const size = Math.round((2 * remainder) / (r + 1));
    remainder -= size;
    for (let j = 0; j < size; j++) {
      const a = ((j + (r % 2) * 0.5) * 2 * Math.PI) / size;
      slots.push({ a, x: Math.sin(a) * (r * 143 + 18), y: -Math.cos(a) * (r * 102 + 14) });
    }
  }
  slots.sort((a, b) => a.a - b.a);
  nodes.forEach((node, i) => Object.assign(node, slots[i]));
}

export class Graph {
  constructor(container, events) {
    const canvas = (this.canvas = document.createElement('canvas'));
    canvas.setAttribute('aria-label', '人物关系网，可在详情面板选择关联人物');
    this.ctx = canvas.getContext('2d');
    this.events = events;
    this.names = document.createElement('div');
    this.names.className = 'network-names';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    container.replaceChildren(canvas, this.names);
    this.bind();
    this.resize(container.clientWidth || 1, container.clientHeight || 1);
  }

  update(data, edges, state, expanded, categoryOf) {
    this.focus = state.focusId;
    this.selected = state.selectedId;
    this.hover = this.drag = null;
    this.nodes = new Map();
    this.links = [];
    const node = (id, cat) => {
      if (!this.nodes.has(id)) {
        const person = data.get(id);
        const name = person.name || String(id);
        this.nodes.set(id, {
          id,
          name,
          year: person.index_year,
          cat,
          x: 0,
          y: 0,
          label: name.length > 4 ? name.slice(0, 3) + '…' : name,

          expanded: expanded.has(id),
          links: [],
        });
      }
      return this.nodes.get(id);
    };
    const root = node(this.focus);
    const pairs = new Map();
    for (const edge of edges.values()) {
      const cat = categoryOf(edge.type);
      if (state.options.hiddenTypes?.has(cat.key) || edge.from === edge.to) continue;
      const a = node(edge.from, cat),
        b = node(edge.to, cat);
      // Reciprocal records share a line. Preserve their direction in the tooltip.
      const key = [Math.min(a.id, b.id), Math.max(a.id, b.id), cat.key].join('/');
      if (!pairs.has(key)) {
        const link = { a, b, cat, labels: [] };
        pairs.set(key, link);
        a.links.push(link);
        b.links.push(link);
        this.links.push(link);
      }
      pairs
        .get(key)
        .labels.push(a.name + ' → ' + b.name + ' · ' + (edge.type || '关系').replaceAll('Y', b.name));
    }
    const others = [...this.nodes.values()].filter((n) => n !== root);
    const layout = state.options.layout;
    if (layout === 'group') others.sort((a, b) => a.cat.key.localeCompare(b.cat.key));
    else if (layout === 'tree') others.sort((a, b) => (a.year ?? Infinity) - (b.year ?? Infinity));
    this.others = others;
    this.layout = layout;
    arrange(others, layout, this.w < 540);
    this.names.replaceChildren();
    for (const n of this.nodes.values()) {
      n.text = document.createElement('span');
      n.text.textContent = n.label;
      n.text.dataset.person = n.id;
      if (n === root) n.text.className = 'network-root';
      this.names.appendChild(n.text);
    }
    this.anchor();
    this.fit();
    if (!this.reduced.matches && others.length <= 160) {
      for (const n of others) {
        n.x *= 0.78;
        n.y *= 0.78;
      }
      this.moving = true;
    }
  }

  anchor() {
    this.moving = false;
    this.lastTick = 0;
    for (const n of this.nodes.values()) {
      n.ax = n.x;
      n.ay = n.y;
      n.vx = n.vy = 0;
    }
  }

  // Damped springs use the original layout as rest positions. Propagate
  // displacement to neighbours without a pairwise repulsion pass.
  tick(time) {
    const dt = Math.min(0.032, (time - this.lastTick) / 1000 || 1 / 60);
    this.lastTick = time;
    const held = this.drag?.moved && this.drag.n;
    const dx = held ? held.x - held.ax : 0,
      dy = held ? held.y - held.ay : 0;
    let moving = false;
    for (const n of this.nodes.values()) {
      if (n === held) continue;
      let weight = 0;
      if (held) {
        const distance = Math.hypot(n.ax - held.ax, n.ay - held.ay);
        const direct = n.links.some((link) => link.a === held || link.b === held);
        weight = (direct ? 0.3 : 0.065) + 0.31 * Math.exp(-distance / 225);
      }
      const tx = n.ax + weight * dx,
        ty = n.ay + weight * dy;
      const stiffness = 185 + 30 * (n.id % 5);
      const decay = Math.exp(-19 * dt);
      n.vx = n.vx * decay + (tx - n.x) * stiffness * dt;
      n.vy = n.vy * decay + (ty - n.y) * stiffness * dt;
      n.x += n.vx * dt;
      n.y += n.vy * dt;
      if (Math.abs(n.x - tx) + Math.abs(n.y - ty) + 0.06 * (Math.abs(n.vx) + Math.abs(n.vy)) > 0.12)
        moving = true;
      else {
        n.x = tx;
        n.y = ty;
        n.vx = n.vy = 0;
      }
    }
    this.moving = moving;
  }

  resize(w, h) {
    if (!w || !h || (this.w === w && this.h === h && this.dpr === devicePixelRatio)) return;
    if (this.others && this.w < 540 !== w < 540) {
      arrange(this.others, this.layout, w < 540);
      Object.assign(this.nodes.get(this.focus), { x: 0, y: 0 });
      this.anchor();
    }
    const dpr = (this.dpr = devicePixelRatio);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w;
    this.h = h;
    if (this.nodes) this.fit();
  }

  fit() {
    let left = -50,
      right = 50,
      top = -50,
      bottom = 50;
    for (const n of this.nodes.values()) {
      left = Math.min(left, n.ax - 46);
      right = Math.max(right, n.ax + 46);
      top = Math.min(top, n.ay - 24);
      bottom = Math.max(bottom, n.ay + 42);
    }
    this.scale = Math.max(
      0.05,
      Math.min(1.3, (this.w - 32) / (right - left), (this.h - 24) / (bottom - top)),
    );
    this.x = (this.w - (left + right) * this.scale) / 2;
    this.y = (this.h - (top + bottom) * this.scale) / 2;
    this.changed();
  }

  zoom(factor, x = this.w / 2, y = this.h / 2) {
    if (!factor) return this.fit();
    const next = Math.max(0.05, Math.min(4, this.scale * factor));
    this.x = x - ((x - this.x) * next) / this.scale;
    this.y = y - ((y - this.y) * next) / this.scale;
    this.scale = next;
    this.changed();
  }

  changed() {
    this.hover = null;
    this.canvas.title = '';
    this.events.zoom?.(Math.round(this.scale * 100));
    this.schedule();
  }

  select(id, locate) {
    this.selected = id;
    const n = this.nodes.get(id);
    if (n && locate) {
      this.scale = Math.max(1, this.scale);
      this.x = this.w / 2 - n.x * this.scale;
      this.y = this.h / 2 - n.y * this.scale;
      this.changed();
    }
    this.schedule();
  }

  schedule() {
    if (!this.frame)
      this.frame = requestAnimationFrame((time) => {
        this.frame = null;
        if (this.moving) this.tick(time);
        this.draw();
        if (this.moving) this.schedule();
      });
  }

  draw() {
    const c = this.ctx,
      s = this.scale,
      d = this.dpr;
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    c.translate(this.x, this.y);
    c.scale(s, s);
    const active = this.hover ?? this.nodes.get(this.selected);
    const highlight = active && active.id !== this.focus;
    const near = new Set([active]);
    const line = (edge, opacity, width) => {
      const { a, b, cat } = edge;
      c.globalAlpha = opacity;
      c.strokeStyle = cat.color;
      c.lineWidth = width / s;
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    };
    for (const edge of this.links) line(edge, highlight ? 0.09 : 0.33, 1);
    if (highlight)
      for (const edge of active.links) {
        near.add(edge.a);
        near.add(edge.b);
        line(edge, 0.95, 2);
      }
    // Draw at screen scale. Browser text is never stretched with the canvas.
    c.setTransform(d, 0, 0, d, 0, 0);
    const root = this.nodes.get(this.focus);
    const size = Math.max(this.w < 540 ? 14 : 16, Math.min(20, Math.round(s * 16)));
    this.names.style.fontSize = size + 'px';
    const occupied = new Set();
    const place = (n, important) => {
      const x = Math.round(n.x * s + this.x),
        y = Math.round(n.y * s + this.y);
      const main = n === root;
      const r = main
        ? Math.max(31, Math.min(52, s * 37))
        : Math.max(4, Math.min(19, s * (this.w < 540 ? 9 : 11))) + (important ? 3 : 0);
      n.radius = r;
      n.box = null;
      if (x < -80 || x > this.w + 80 || y < -55 || y > this.h + 55) {
        n.text.hidden = true;
        return;
      }
      const color = main ? '#164f42' : n.cat.color;
      const circle = (radius, fill) => {
        c.fillStyle = fill;
        c.beginPath();
        c.arc(x, y, radius, 0, Math.PI * 2);
        c.fill();
      };
      c.globalAlpha = highlight && !important && !near.has(n) ? 0.54 : 1;
      circle(r + (main || important ? 8 : 4), color + '20');
      circle(r + 2, '#fff');
      circle(r, color);
      if (main || n.expanded || important) {
        c.strokeStyle = main ? '#ddbf81' : color;
        c.lineWidth = 1.4;
        if (n.expanded) c.setLineDash([3, 3]);
        c.beginPath();
        c.arc(x, y, main ? r - 4 : r + 5, 0, Math.PI * 2);
        c.stroke();
        c.setLineDash([]);
      }
      if (!important && s < 0.37) {
        n.text.hidden = true;
        return;
      }
      const cy = main ? y : Math.round(y + r + (s < 0.73 ? 11 : 14));
      const half = main ? r : (n.label.length * size) / 2 + 2;
      // Keep screen-sized text readable in a dense overview.
      const cells = [];
      for (let i = Math.floor((x - half) / 6); i <= Math.floor((x + half) / 6); i++)
        for (let j = Math.floor((cy - 10) / 6); j <= Math.floor((cy + 10) / 6); j++)
          cells.push(i * 16384 + j);
      if (!important && cells.some((cell) => occupied.has(cell))) {
        n.text.hidden = true;
        return;
      }
      cells.forEach((cell) => occupied.add(cell));
      n.box = { x, y: cy, half };
      const el = n.text;
      el.hidden = false;
      el.style.width = 2 * Math.ceil(half) + 'px';
      el.style.left = x - Math.ceil(half) + 'px';
      el.style.top = cy + 'px';
      el.style.opacity = highlight && !important && !near.has(n) ? '.73' : '1';
      if (main) el.style.fontSize = Math.min(24, Math.floor((r * 1.64) / n.label.length)) + 'px';
      else el.classList.toggle('is-active', important);
    };
    place(root, true);
    if (active && active !== root) place(active, true);
    for (const n of this.others) if (n !== active) place(n, n.id === this.selected);
  }

  hit(x, y) {
    for (const n of this.nodes.values()) {
      if (Math.hypot(n.x - x, n.y - y) * this.scale < Math.max(n.radius + 5, 12)) return n;
    }
    for (const n of this.nodes.values()) {
      const b = n.box;
      if (
        b &&
        Math.abs(x * this.scale + this.x - b.x) < b.half &&
        Math.abs(y * this.scale + this.y - b.y) < 12
      )
        return n;
    }
  }

  bind() {
    const canvas = this.canvas;
    canvas.onwheel = (e) => {
      e.preventDefault();
      this.zoom(
        Math.exp(-Math.sign(e.deltaY) * Math.min(0.24, Math.abs(e.deltaY) * (e.deltaMode ? 0.06 : 0.002))),
        e.offsetX,
        e.offsetY,
      );
    };
    canvas.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const n = this.hit((e.offsetX - this.x) / this.scale, (e.offsetY - this.y) / this.scale);
      this.drag = { n, x: e.offsetX, y: e.offsetY, ox: n?.x ?? this.x, oy: n?.y ?? this.y };
    };
    canvas.onpointermove = (e) => {
      if (!e.isPrimary) return;
      const d = this.drag;
      if (d) {
        const dx = e.offsetX - d.x,
          dy = e.offsetY - d.y;
        if (!d.moved && Math.hypot(dx, dy) < 4) return;
        d.moved = true;
        const target = d.n || this,
          scale = d.n ? this.scale : 1;
        target.x = d.ox + dx / scale;
        target.y = d.oy + dy / scale;
        if (d.n) {
          this.hover = d.n;
          d.n.vx = d.n.vy = 0;
          this.moving = !this.reduced.matches;
        }
        this.schedule();
        return;
      }
      const x = (e.offsetX - this.x) / this.scale,
        y = (e.offsetY - this.y) / this.scale;
      const n = this.hit(x, y);
      if (n === this.hover && n) return;
      if (this.hover !== n) this.schedule();
      this.hover = n;
      canvas.style.cursor = n ? 'pointer' : 'grab';
      canvas.title = n ? [n.name, ...n.links.flatMap((l) => l.labels).slice(0, 4)].join('\n') : '';
      if (!n)
        for (const { a, b, labels } of this.links) {
          const dx = b.x - a.x,
            dy = b.y - a.y;
          const t = ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy);
          if (t > 0 && t < 1 && Math.hypot(x - a.x - t * dx, y - a.y - t * dy) * this.scale < 3) {
            canvas.title = labels.join('\n');
            break;
          }
        }
    };
    const release = () => {
      const d = this.drag;
      this.drag = null;
      if (d?.moved && d.n) {
        this.hover = null;
        if (this.reduced.matches) {
          d.n.ax = d.n.x;
          d.n.ay = d.n.y;
        } else this.moving = true;
        this.schedule();
      }
      return d;
    };
    canvas.onpointerup = (e) => {
      if (!e.isPrimary) return;
      const d = release();
      if (d?.n && !d.moved) this.events.select(d.n.id);
    };
    canvas.onpointercancel = release;
    canvas.onpointerleave = () => {
      this.hover = null;
      this.schedule();
    };
    canvas.ondblclick = (e) => {
      const n = this.hit((e.offsetX - this.x) / this.scale, (e.offsetY - this.y) / this.scale);
      if (n) this.events.toggle(n.id);
    };
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.canvas.remove();
    this.names.remove();
  }
}
