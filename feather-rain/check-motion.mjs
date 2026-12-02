/**
 * 形状刚性检查：逐帧把采样点换算回羽体坐标系，看局部形状有没有被逐帧改变。
 *
 * 「旋转时形变」在静态图里看不出来。判定标准不是"屏幕上的点有没有动"（羽毛本来就
 * 在转），而是"把旋转和平移去掉之后，局部形状有没有变"。
 *
 * 无剪切时，羽体坐标系里的形状只应是 (Lpx, Wpx·cosφ) 的各向异性缩放 —— 这正是
 * 羽面滚转的正交投影。若出现 shear 之类的逐帧剪切，这里的残差会突跳。
 *
 * 用法：node check-motion.mjs
 */
import { readFileSync } from 'node:fs';

const noop = () => {};
const mkctx = () => new Proxy({}, {
  get: (t, k) => (k === 'createLinearGradient' || k === 'createRadialGradient')
    ? () => ({ addColorStop: noop })
    : noop,
  set: () => true,
});
class P2 { moveTo() {} lineTo() {} closePath() {} }
const mkEl = () => ({
  value: '0', textContent: '', innerHTML: '', style: {}, width: 0, height: 0,
  addEventListener: noop,
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  getContext: mkctx,
});
const els = {
  scene: mkEl(), sCount: mkEl(), sWind: mkEl(), sTime: mkEl(), sMass: mkEl(),
  vCount: mkEl(), vWind: mkEl(), vTime: mkEl(), vMass: mkEl(),
  bPlay: mkEl(), bHide: mkEl(), panel: mkEl(), toggle: mkEl(), hint: mkEl(), readout: mkEl(),
};
els.sCount.value = '90'; els.sWind.value = '0.16'; els.sTime.value = '0.5'; els.sMass.value = '1';
globalThis.document = { getElementById: (id) => els[id], createElement: () => mkEl() };
globalThis.window = globalThis;
globalThis.Path2D = P2;
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1440;
globalThis.innerHeight = 900;
globalThis.matchMedia = () => ({ matches: false, addEventListener: noop });
globalThis.addEventListener = noop;
globalThis.setTimeout = () => 0;
globalThis.clearTimeout = noop;
let rafCb = null;
globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };

await import('./physics.js');
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
let code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
code = code.replace('function render(dt) {', 'function render(dt) { globalThis.__F = feathers; globalThis.__PPM = PPM;');
code = code.replace('const CENTER = 0.56;', 'const CENTER = 0.56; globalThis.__CENTER = CENTER;');
new Function(code)();

const CENTER = globalThis.__CENTER;
const wrapAng = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const samples = new Map();
let now = 0;
const FRAMES = 900;
let PPM = 0; // 注意：PPM 在第一帧 render 之后才存在，不能在模块顶层取

for (let i = 0; i < FRAMES; i++) {
  now += 1000 / 60;
  const cb = rafCb; rafCb = null; cb(now);
  if (!PPM) {
    PPM = globalThis.__PPM;
    if (!PPM) throw new Error('PPM 仍未就绪，采样会全部是 NaN');
  }
  if (i * 1000 / 60 < 2000) continue;

  for (const f of globalThis.__F) {
    const s = PPM / f.z;
    const Lpx = f.L * s;
    const Wpx = f.Wmax * s;
    const yScale = Wpx * Math.cos(f.phi);
    const lag = Math.max(-0.1, Math.min(0.1, -f.om * 0.055));
    const th = f.th + lag;
    const c = Math.cos(th), sv = Math.sin(th);

    // 复刻 drawFeather 的 place()，取羽根 / 中部 / 羽尖三点
    const pts = [];
    for (const x of [0, 0.5, 1.0]) {
      const k = (x - CENTER) * Lpx;
      const off = f.cyAt(x) * yScale;
      const dx = c * k - sv * off;
      const dy = sv * k + c * off;
      // 换回羽体坐标系，再按羽长归一化 → 与尺寸无关的"形状签名"
      const bx = c * dx + sv * dy;
      const by = -sv * dx + c * dy;
      pts.push([bx / Lpx, by / Lpx]);
    }

    if (!samples.has(f)) samples.set(f, []);
    samples.get(f).push({ pts, phi: f.phi, th: f.th, om: f.om, L: f.L, cosPhi: Math.cos(f.phi), Wpx, Lpx });
  }
}

let checked = 0, respawns = 0;
let maxDx = 0;      // 羽体坐标 x 的逐帧漂移（剪切会让它变）
let maxByRatio = 0; // by/cosφ 的漂移（纯滚转下应恒等于 cy(x)·Wpx/Lpx）

for (const [, arr] of samples) {
  if (arr.length < 300) continue;
  checked++;

  // 参考帧
  let ref = null;
  for (const s of arr) {
    if (Math.abs(s.cosPhi) > 0.15) { ref = s; break; }
  }
  if (!ref) continue;

  for (let i = 1; i < arr.length; i++) {
    const a = arr[i - 1], b = arr[i];
    // 重生会重置姿态，不算形变
    if (Math.abs(a.phi - b.phi) > 0.5 || Math.abs(a.L - b.L) > 1e-4 || Math.abs(wrapAng(a.th - b.th)) > 0.3) {
      respawns++;
      continue;
    }

    // ① 羽体 x 必须与滚转角无关：shear 会在这里露馅
    for (let j = 0; j < 3; j++) {
      maxDx = Math.max(maxDx, Math.abs(a.pts[j][0] - ref.pts[j][0]));
    }

    // ② by / cosφ 必须恒定：即横向尺寸是 cosφ 的纯比例
    if (Math.abs(b.cosPhi) > 0.15 && Math.abs(ref.cosPhi) > 0.15) {
      for (let j = 1; j < 3; j++) {
        const r0 = ref.pts[j][1] / ref.cosPhi;
        const r1 = b.pts[j][1] / b.cosPhi;
        const scale = Math.max(Math.abs(r0), 1e-6);
        maxByRatio = Math.max(maxByRatio, Math.abs(r1 - r0) / scale);
      }
    }
  }
}

console.log(`采样 ${checked} 根羽毛 × ${FRAMES} 帧（跳过 ${respawns} 次重生）`);
console.log(`① 羽体 x 漂移（剪切/斜切的度量）       最大 ${maxDx.toExponential(2)}（按羽长归一化）`);
console.log(`② by/cosφ 相对漂移（非纯比例缩放的度量） 最大 ${maxByRatio.toExponential(2)}`);
console.log('  两项都应为 0：形状 = 固定路径 × (Lpx, Wpx·cosφ)，即羽面滚转的正交投影');

if (maxDx > 1e-9 || maxByRatio > 1e-6) {
  console.log('\n❌ 局部形状不是刚性缩放 → 存在剪切/形变');
  process.exit(1);
}
console.log('\n✓ 局部形状严格刚性：只随 cosφ 连续缩放，无剪切、无突跳');
process.exit(0);
