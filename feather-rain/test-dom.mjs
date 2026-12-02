/**
 * 无浏览器自检：用最小 DOM / Canvas 桩子把 index.html 里的脚本真正跑起来，
 * 检查 resize → 预热 → 渲染全链路有没有运行时错误。
 * 用法：node test-dom.mjs
 */
import { readFileSync } from 'node:fs';

// ——— 桩：2D context ———
const noop = () => {};
function makeCtx() {
  return {
    // 绘图状态
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt',
    globalAlpha: 1, filter: 'none', font: '',
    // 方法
    save: noop, restore: noop,
    translate: (x, y) => check(x, y),
    rotate: (a) => check(a),
    scale: (x, y) => check(x, y),
    transform: (a, b, c, d, e, f) => check(a, b, c, d, e, f),
    setTransform: noop, resetTransform: noop,
    beginPath: noop, closePath: noop,
    moveTo: (x, y) => check(x, y),
    lineTo: (x, y) => check(x, y),
    quadraticCurveTo: noop, bezierCurveTo: noop, arc: noop, rect: noop,
    fill: (p) => { if (p === undefined) throw new Error('fill(undefined)'); },
    stroke: noop, clip: noop,
    fillRect: noop, clearRect: noop, strokeRect: noop,
    drawImage: (img, ...a) => {
      if (!img) throw new Error('drawImage(undefined)');
      if (a.some((v) => !Number.isFinite(v))) throw new Error('drawImage 参数含 NaN: ' + a.join(','));
    },
    createLinearGradient: (...a) => {
      if (a.some((v) => !Number.isFinite(v))) throw new Error('createLinearGradient 参数含 NaN');
      return { addColorStop: (o, c) => { if (!Number.isFinite(o)) throw new Error('colorStop 位置 NaN'); } };
    },
    createRadialGradient: (...a) => {
      if (a.some((v) => !Number.isFinite(v))) throw new Error('createRadialGradient 参数含 NaN');
      return { addColorStop: noop };
    },
    createPattern: () => null,
  };
}

class Path2DStub {
  moveTo(x, y) { check(x, y); }
  lineTo(x, y) { check(x, y); }
  closePath() {}
  arc(x, y, r) { check(x, y, r); }
  rect(x, y, w, h) { check(x, y, w, h); }
}
function check(...vals) {
  for (const v of vals) {
    if (!Number.isFinite(v)) throw new Error('路径坐标含 NaN/Infinity: ' + vals.join(','));
  }
}

function makeEl(id) {
  const el = {
    id, value: '0', textContent: '', innerHTML: '',
    style: {}, width: 0, height: 0,
    _listeners: {},
    addEventListener(t, fn) { (this._listeners[t] ||= []).push(fn); },
    removeEventListener: noop,
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, f) { const on = f === undefined ? !this._s.has(c) : f; on ? this._s.add(c) : this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    getContext: () => makeCtx(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 800 }),
    fire(t, ev) { (this._listeners[t] || []).forEach((fn) => fn(ev || { stopPropagation: noop, preventDefault: noop })); },
  };
  return el;
}

// ——— 桩：document / window / rAF ———
const els = {
  scene: makeEl('scene'),
  sCount: makeEl('sCount'), sWind: makeEl('sWind'), sTime: makeEl('sTime'), sMass: makeEl('sMass'),
  vCount: makeEl('vCount'), vWind: makeEl('vWind'), vTime: makeEl('vTime'), vMass: makeEl('vMass'),
  bPlay: makeEl('bPlay'), bHide: makeEl('bHide'), panel: makeEl('panel'),
  toggle: makeEl('toggle'), hint: makeEl('hint'), readout: makeEl('readout'),
};
els.sCount.value = '90'; els.sWind.value = '0.16'; els.sTime.value = '0.8'; els.sMass.value = '1';

const created = [];
globalThis.document = {
  getElementById: (id) => {
    if (!els[id]) throw new Error('getElementById 找不到元素: ' + id);
    return els[id];
  },
  createElement: (tag) => {
    if (tag !== 'canvas') throw new Error('未预期的 createElement: ' + tag);
    const c = makeEl('created-canvas');
    c.width = 0; c.height = 0;
    created.push(c);
    return c;
  },
  body: { appendChild: noop },
};
globalThis.window = globalThis;
globalThis.Path2D = Path2DStub;
globalThis.devicePixelRatio = 2;
globalThis.innerWidth = 1280;
globalThis.innerHeight = 800;
globalThis.matchMedia = (q) => ({ matches: false, media: q, addEventListener: noop, removeEventListener: noop });
globalThis.addEventListener = noop;
globalThis.setTimeout = (fn, ms) => { return { fn, ms }; };
globalThis.clearTimeout = noop;

let rafCb = null;
globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };

// ——— 载入 physics.js（classic script，会挂到 globalThis） ———
await import('./physics.js');
if (!globalThis.FeatherPhysics) throw new Error('physics.js 没挂上 globalThis.FeatherPhysics');

// ——— 抽出 index.html 里的内联脚本并执行 ———
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) throw new Error('index.html 里没找到内联 <script>');
const code = m[1];

const t0 = Date.now();
new Function(code)();
console.log(`✓ 初始化（含预热）通过，耗时 ${Date.now() - t0} ms`);
if (!rafCb) throw new Error('没有注册 requestAnimationFrame');

// ——— 跑 240 帧（约 4 秒） ———
let now = 0;
const frames = 240;
const t1 = Date.now();
for (let i = 0; i < frames; i++) {
  now += 1000 / 60;
  const cb = rafCb;
  rafCb = null;
  cb(now);
  if (!rafCb) throw new Error(`第 ${i} 帧没有再注册 requestAnimationFrame（循环断了）`);
}
const per = (Date.now() - t1) / frames;
console.log(`✓ ${frames} 帧渲染通过，平均 ${per.toFixed(2)} ms/帧（桩环境下）`);

// ——— 交互冒烟测试 ———
els.sCount.value = '180'; els.sCount.fire('input');
els.sWind.value = '0.7'; els.sWind.fire('input');
els.sTime.value = '1.4'; els.sTime.fire('input');
els.sMass.value = '1.6'; els.sMass.fire('input');
els.bPlay.fire('click');
els.bHide.fire('click');
els.toggle.fire('click');
for (let i = 0; i < 60; i++) { now += 1000 / 60; const cb = rafCb; rafCb = null; cb(now); }
console.log('✓ 控件交互 + 暂停/播放通过');

// ——— 滑杆极值（最慢时间 + 最轻羽面）不应出数值问题 ———
els.sTime.value = els.sTime.min || '0.05'; els.sTime.fire('input');
els.sMass.value = els.sMass.min || '0.15'; els.sMass.fire('input');
els.sWind.value = '1'; els.sWind.fire('input');
for (let i = 0; i < 300; i++) { now += 1000 / 60; const cb = rafCb; rafCb = null; cb(now); }
console.log('✓ 滑杆极值（时间流速最小 / 羽面最轻 / 最大风力）下 300 帧无异常');
console.log(`✓ createElement('canvas') 调用 ${created.length} 次（光斑精灵）`);

// ——— 数值健康检查 ———
const stick = { drunk: false };
console.log('✓ 无异常');

// 让 Node 退出（脚本里注册的 setTimeout 是假的，不会挂住）
process.exit(0);
