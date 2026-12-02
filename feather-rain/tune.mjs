/**
 * 数值校验脚本（开发用）：验证 physics.js 的轨迹是否合理，并顺带量一下 CPU 开销。
 * 用法：node tune.mjs
 */
const mod = await import('./physics.js');
const FP = mod.default ?? globalThis.FeatherPhysics;

const deg = (r) => (r * 180) / Math.PI;

function measure(seed, T = 20, warm = 8) {
  const f = FP.create(FP.mulberry32(seed));
  f.vx = 0; f.vy = 0; f.x = 0; f.y = 0;
  const dt = 1 / 180;
  const wind = { x: 0, y: 0 };
  const traj = [];
  let vyMin = 1e9, vyMax = -1e9, thMin = 1e9, thMax = -1e9, phMin = 1e9, phMax = -1e9;
  let thin = 0, cnt = 0, xMin = 1e9, xMax = -1e9;

  for (let i = 0; i < T / dt; i++) {
    FP.step(f, dt, wind);
    if (i * dt > warm) {
      vyMin = Math.min(vyMin, f.vy); vyMax = Math.max(vyMax, f.vy);
      thMin = Math.min(thMin, f.th); thMax = Math.max(thMax, f.th);
      phMin = Math.min(phMin, f.phi); phMax = Math.max(phMax, f.phi);
      xMin = Math.min(xMin, f.x); xMax = Math.max(xMax, f.x);
      if (FP.squash(f) < 0.3) thin++;
      cnt++;
      traj.push([f.x, f.y]);
    }
  }
  // 去趋势摆幅：把轨迹对时间做线性拟合后取残差峰峰值
  const n = traj.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (let i = 0; i < n; i++) { sx += i; sy += traj[i][0]; sxx += i * i; sxy += i * traj[i][0]; }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const icept = (sy - slope * sx) / n;
  let rMin = 1e9, rMax = -1e9;
  for (let i = 0; i < n; i++) {
    const r = traj[i][0] - (slope * i + icept);
    rMin = Math.min(rMin, r); rMax = Math.max(rMax, r);
  }
  return {
    L: f.L, sigma: f.m / f.A, vy: (vyMin + vyMax) / 2, vyMin, vyMax,
    sway: rMax - rMin, drift: (xMax - xMin - (rMax - rMin)),
    thSwing: deg(thMax - thMin), phMin, phMax,
    thin: thin / cnt, traj, f,
  };
}

console.log('=== 单根羽毛长程行为（20s，取 8s 后统计）===');
const rows = [
  ['平均', null],
];
const all = [];
for (let s = 1; s <= 12; s++) all.push(measure(s * 7919));
const mean = (k) => all.reduce((a, b) => a + b[k], 0) / all.length;
const rng = (k) => [Math.min(...all.map(a => a[k])), Math.max(...all.map(a => a[k]))];
console.log(`  长度 L        ${(mean('L') * 100).toFixed(1)} cm`);
console.log(`  面密度 sigma  ${(mean('sigma') * 1000).toFixed(1)} g/m^2`);
console.log(`  平均降速 vy   ${mean('vy').toFixed(3)} m/s   [${rng('vy')[0].toFixed(2)} ~ ${rng('vy')[1].toFixed(2)}]`);
console.log(`  瞬时降速范围  ${mean('vyMin').toFixed(2)} ~ ${mean('vyMax').toFixed(2)} m/s  （面朝/侧边的速度脉动）`);
console.log(`  横向摆幅      ${(mean('sway') * 100).toFixed(0)} cm 峰峰值`);
console.log(`  俯仰摆幅      ${mean('thSwing').toFixed(0)}° 峰峰值`);
console.log(`  滚转范围      ±${deg(mean('phMax')).toFixed(0)}°`);
console.log(`  「接近侧边」时间占比 ${(mean('thin') * 100).toFixed(0)}%`);

// —— 轨迹形状 ——
function plot(traj) {
  const W = 66, H = 22;
  const xs = traj.map(t => t[0]), ys = traj.map(t => t[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  const g = Array.from({ length: H }, () => Array(W).fill(' '));
  traj.forEach(([x, y], i) => {
    const cx = Math.round(((x - x0) / (x1 - x0 + 1e-9)) * (W - 1));
    const cy = Math.round(((y - y0) / (y1 - y0 + 1e-9)) * (H - 1));
    g[cy][cx] = i % 60 < 30 ? '.' : 'o';
  });
  console.log(g.map(r => '   |' + r.join('') + '|').join('\n'));
}
console.log('\n=== 单根轨迹（1s 亮暗交替）===');
plot(measure(31337).traj);

// —— 性能 ——
const N = 120, dt = 1 / 180, steps = 180 * 10;
const flock = Array.from({ length: N }, (_, i) => FP.create(FP.mulberry32(i + 1)));
const t0 = performance.now();
for (let i = 0; i < steps; i++) for (const f of flock) FP.step(f, dt, { x: 0.1, y: 0 });
const ms = performance.now() - t0;
console.log(`\n=== 性能 ===`);
console.log(`  ${N} 根羽毛 × 10s 模拟（${steps} 步，1/180s）耗时 ${ms.toFixed(0)} ms`);
console.log(`  折算单帧（1/60s，3 子步）约 ${((ms / (steps / 3)) * 1).toFixed(2)} ms  →  占 16.7ms 预算的 ${((ms / (steps / 3) / 16.7) * 100).toFixed(1)}%`);
