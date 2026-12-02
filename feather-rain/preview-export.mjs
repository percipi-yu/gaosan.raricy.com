/**
 * 预览导出：把 index.html 在桩环境里跑起来，接管 Canvas2D 的绘制调用，
 * 记录「填充多边形 / 描边 / 渐变」的屏幕坐标，导出 JSON 交给 GDI+ 渲染成 PNG。
 * 用途：在没有浏览器的环境下肉眼检查构图、羽毛大小与轮廓。
 * 用法：node preview-export.mjs [宽] [高] [帧数]
 */
import { readFileSync, writeFileSync } from 'node:fs';

const W = +(process.argv[2] || 1280);
const H = +(process.argv[3] || 800);
const FRAMES = +(process.argv[4] || 60);

// ——— 颜色解析 ———
function parseColor(s, gAlpha) {
  if (typeof s !== 'string') return null;
  let r, g, b, a = 1;
  if (s[0] === '#') {
    const h = s.slice(1);
    if (h.length === 3) { r = parseInt(h[0] + h[0], 16); g = parseInt(h[1] + h[1], 16); b = parseInt(h[2] + h[2], 16); }
    else { r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16); }
  } else {
    const m = s.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(',').map((v) => parseFloat(v));
    [r, g, b] = p;
    if (p.length > 3) a = p[3];
  }
  return [r, g, b, a * gAlpha];
}

// ——— 2D 变换矩阵 [a b c d e f] ———
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const applyM = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

const out = []; // 绘制指令

function makeGradient(kind, args) {
  return {
    _grad: kind, _args: args, _stops: [],
    addColorStop(pos, col) { this._stops.push([pos, col]); },
  };
}

function makeCtx() {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const st = { fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1, lineWidth: 1, lineCap: 'butt' };
  const stStack = [];
  let path = []; // 当前路径的线段
  let cur = null;

  const pushFill = (pts, style) => {
    if (style && style._grad === 'linear') {
      const [x0, y0, x1, y1] = style._args;
      const p0 = applyM(m, x0, y0), p1 = applyM(m, x1, y1);
      const stops = style._stops
        .map(([pos, c]) => [pos, parseColor(c, st.globalAlpha)])
        .filter((s) => s[1]);
      if (stops.length >= 2) out.push({ t: 'f', pts, g: [p0, p1], stops });
      return;
    }
    const col = parseColor(style, st.globalAlpha);
    if (!col) return;
    out.push({ t: 'f', pts, c: col });
  };

  const ctx = {
    save() { stack.push(m); stStack.push({ ...st }); },
    restore() { if (stack.length) { m = stack.pop(); Object.assign(st, stStack.pop()); } },
    translate(x, y) { m = mul(m, [1, 0, 0, 1, x, y]); },
    rotate(a) { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
    scale(x, y) { m = mul(m, [x, 0, 0, y, 0, 0]); },
    transform(a, b, c, d, e, f) { m = mul(m, [a, b, c, d, e, f]); },
    setTransform(a, b, c, d, e, f) { m = [a, b, c, d, e, f]; },
    resetTransform() { m = [1, 0, 0, 1, 0, 0]; },

    beginPath() { path = []; cur = null; },
    moveTo(x, y) { cur = [applyM(m, x, y)]; path.push(cur); },
    lineTo(x, y) { if (!cur) { cur = [applyM(m, x, y)]; path.push(cur); } else cur.push(applyM(m, x, y)); },    closePath() {},
    fill(p) {
      if (p && p._ops) {
        // 填充 Path2D：把 Path2D 的局部坐标按当前 CTM 变换
        for (const sub of p._ops) {
          const pts = sub.map(([x, y]) => applyM(m, x, y));
          if (pts.length > 2) pushFill(pts, st.fillStyle);
        }
      } else {
        for (const sub of path) if (sub.length > 2) pushFill(sub, st.fillStyle);
      }
    },
    stroke(p) {
      const col = parseColor(st.strokeStyle, st.globalAlpha);
      if (!col) return;
      const width = st.lineWidth * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * 0.5;
      // 关键：stroke() 可以接收 Path2D 参数，此时要按 Path2D 的局部坐标做变换
      const subs = p && p._ops
        ? p._ops.map((sub) => sub.map(([x, y]) => applyM(m, x, y)))
        : path;
      for (const sub of subs) {
        if (sub.length < 2) continue;
        out.push({ t: 's', pts: sub, c: col, w: Math.max(width, 0.4), cap: st.lineCap });
      }
    },
    fillRect(x, y, w, h) {
      const pts = [applyM(m, x, y), applyM(m, x + w, y), applyM(m, x + w, y + h), applyM(m, x, y + h)];
      pushFill(pts, st.fillStyle);
    },
    clearRect() {},
    drawImage() {},
    createLinearGradient(...a) { return makeGradient('linear', a); },
    createRadialGradient(...a) { return makeGradient('radial', a); },
    createPattern() { return null; },
    get fillStyle() { return st.fillStyle; }, set fillStyle(v) { st.fillStyle = v; },
    get strokeStyle() { return st.strokeStyle; }, set strokeStyle(v) { st.strokeStyle = v; },
    get globalAlpha() { return st.globalAlpha; }, set globalAlpha(v) { st.globalAlpha = v; },
    get lineWidth() { return st.lineWidth; }, set lineWidth(v) { st.lineWidth = v; },
    get lineCap() { return st.lineCap; }, set lineCap(v) { st.lineCap = v; },
    filter: 'none', font: '',
  };
  return ctx;
}

class Path2DStub {
  constructor() { this._ops = []; this._cur = null; }
  moveTo(x, y) { this._cur = [[x, y]]; this._ops.push(this._cur); }
  lineTo(x, y) { if (!this._cur) { this._cur = [[x, y]]; this._ops.push(this._cur); } else this._cur.push([x, y]); }
  closePath() {}
  arc() {} rect() {}
}
globalThis.Path2D = Path2DStub;

// ——— 桩：DOM ———
const noop = () => {};
const mkEl = (ctx) => ({
  value: '0', textContent: '', innerHTML: '', style: {}, width: 0, height: 0,
  addEventListener: noop,
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  getContext: () => ctx,
});
const mainCtx = makeCtx();
const els = {
  scene: mkEl(mainCtx),
  sCount: mkEl(), sWind: mkEl(), sTime: mkEl(), sMass: mkEl(),
  vCount: mkEl(), vWind: mkEl(), vTime: mkEl(), vMass: mkEl(),
  bPlay: mkEl(), bHide: mkEl(), panel: mkEl(), toggle: mkEl(), hint: mkEl(), readout: mkEl(),
};
els.sCount.value = '90'; els.sWind.value = '0.16'; els.sTime.value = '0.8'; els.sMass.value = '1';

const spriteCtx = makeCtx();
globalThis.document = {
  getElementById: (id) => els[id] || mkEl(),
  createElement: (tag) => mkEl(spriteCtx),
};
globalThis.window = globalThis;
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = W;
globalThis.innerHeight = H;
globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
globalThis.addEventListener = noop;
globalThis.setTimeout = () => 0;
globalThis.clearTimeout = noop;
let rafCb = null;
globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };

await import('./physics.js');
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
new Function(code)();

// 跑若干帧，只保留最后一帧的画面
let now = 0;
for (let i = 0; i < FRAMES; i++) {
  now += 1000 / 60;
  out.length = 0; // 清空上一帧的指令
  const cb = rafCb; rafCb = null; cb(now);
}

writeFileSync(new URL('./preview.json', import.meta.url), JSON.stringify({ W, H, out }));
console.log(`已导出 ${out.length} 条绘制指令 → preview.json（${W}×${H}，第 ${FRAMES} 帧）`);
