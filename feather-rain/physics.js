/**
 * 羽毛飘落 —— 降阶物理模型（单一数据源）
 * 浏览器用 <script> 引入（挂到 globalThis.FeatherPhysics），Node 用 import 校验。
 *
 * 单位：米 / 秒 / 千克。屏幕坐标 y 轴向下，重力 +y。
 * 角度 th、phi 均按 y 向下的右手系取值。
 *
 * 模型由四部分组成：
 *   1) 准定常平板气动力：法向构件阻力远大于切向，这是羽毛「面朝上被托住、
 *      侧边朝下突然下滑」的根源；
 *   2) 羽面滚转自由度 phi（绕羽轴的自转）：气动弹性自激振荡，用 van der Pol
 *      振子降阶描述，它决定羽面投影宽度与有效迎风面积；
 *   3) 平面内俯仰 th：绕「迎风角」的 van der Pol 振子，产生 S 形摆尾；
 *   4) 压心偏移力矩：压心与质心不重合，提供不均匀的下滑偏置。
 */
;(function (global, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  global.FeatherPhysics = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RHO = 1.225; // 空气密度 kg/m^3
  const G = 9.81;

  const TAU = Math.PI * 2;
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * 生成一根羽毛的几何与动力学参数。
   * @param {Function} rnd 0..1 随机函数
   */
  function create(rnd) {
    const L = lerp(0.105, 0.185, Math.pow(rnd(), 0.85)); // 羽长（飞羽量级）
    const Wmax = L * lerp(0.13, 0.185, rnd()); // 半宽（较长侧）
    const rL = lerp(0.45, 0.95, rnd()); // 短侧 / 长侧（羽面不对称程度）
    const A = L * Wmax * (1 + rL) * 0.5; // 羽面面积
    const sigma = lerp(0.0058, 0.0138, Math.pow(rnd(), 1.15)); // 面密度 kg/m^2
    const m = sigma * A;
    const I = (m * L * L) / 12; // 绕质心、垂直于羽面的转动惯量（细杆近似）

    const fRock = lerp(0.5, 0.8, rnd()); // 平面摆尾频率 Hz
    const d0 = lerp(0.3, 0.58, rnd()); // van der Pol 尺度 → 摆幅
    const fRoll = lerp(0.55, 1.2, rnd()); // 滚转频率 Hz
    const dphi0 = lerp(0.36, 0.72, rnd()); // 滚转尺度 → 翻转幅度

    const k = I * Math.pow(TAU * fRock, 2);
    const dCp = 2e-5 * (L / 0.085); // 压心偏移
    return {
      // 几何
      L, Wmax, rL, A,
      // 动力学
      m, I, k,
      m0: m, I0: I, k0: k, dCp0: dCp, // 基准值，供 setMassScale 复原
      cn: 1.25, // 法向阻力系数（薄板）
      ct: 0.16, // 切向阻力系数
      dCp,
      eps: 1.6, d0,
      epsR: 2.2, dphi0, phi0: lerp(-0.1, 0.1, rnd()),
      wRoll: TAU * fRoll,
      // 状态
      x: 0, y: 0, vx: 0, vy: 0,
      th: lerp(-0.3, 0.3, rnd()), om: 0,
      phi: lerp(-0.4, 0.4, rnd()), phid: 0,
      theq: Math.PI / 2,
      // 表现层
      seed: (rnd() * 1e9) | 0,
      tint: rnd(),
      z: lerp(0.78, 2.1, Math.pow(rnd(), 0.8)), // 假景深：越大越远
      wobble: rnd() * TAU,
    };
  }

  /**
   * 推进一个固定步长。
   * @param {object} f  羽毛
   * @param {number} dt 秒
   * @param {{x:number,y:number}} wind 该位置的风速 (m/s)
   */
  function step(f, dt, wind) {
    const wx = wind ? wind.x : 0;
    const wy = wind ? wind.y : 0;

    // —— 相对风 ——
    const vrx = f.vx - wx;
    const vry = f.vy - wy;
    const sp2 = vrx * vrx + vry * vry;

    // 迎风角：让「羽面法线」对齐相对风向的姿态，即羽毛正对气流（迎风"兜风"）
    if (sp2 > 4e-4) {
      const target = Math.atan2(vry, vrx) - Math.PI / 2;
      f.theq = Math.atan2(Math.sin(target), Math.cos(target));
    }

    const c = Math.cos(f.th);
    const s = Math.sin(f.th);
    const nx = -s; // 羽面法线（屏幕平面内分量）
    const ny = c;
    const vn = vrx * nx + vry * ny;
    const vt = vrx * c + vry * s;

    // 滚转让迎风面积按 |cos phi| 收缩；保留一点残余面积（羽轴 + 羽枝间的缝隙）
    const ac = Math.abs(Math.cos(f.phi));
    const Aeff = f.A * (0.16 + 0.84 * ac);
    const q = 0.5 * RHO * Aeff;
    const Fn = -q * f.cn * Math.abs(vn) * vn;
    const Ft = -q * f.ct * Math.abs(vt) * vt;

    const fx = Fn * nx + Ft * c;
    const fy = Fn * ny + Ft * s + f.m * G;

    // —— 平面内俯仰：绕迎风角的自激振荡（van der Pol） ——
    const d = wrap(f.th - f.theq);
    const tauVdp = -f.I * f.eps * ((d * d) / (f.d0 * f.d0) - 1) * f.om;
    const tauSpring = -f.k * Math.sin(d);
    // 压心偏移力矩 τ = (dCp·u) × F
    const tauAero = f.dCp * (c * fy - s * fx);

    f.om += ((tauSpring + tauVdp + tauAero) / f.I) * dt;
    f.th = wrap(f.th + f.om * dt);

    // —— 羽面滚转：气动弹性自激振荡 ——
    const dphi = f.phi - f.phi0;
    const rollAcc =
      -f.wRoll * f.wRoll * dphi -
      f.epsR * ((dphi * dphi) / (f.dphi0 * f.dphi0) - 1) * f.phid +
      0.9 * f.om;
    f.phid += rollAcc * dt;
    f.phi += f.phid * dt;
    if (Math.abs(f.phi) > 1.62) {
      f.phi = Math.sign(f.phi) * 1.62;
      f.phid *= -0.25;
    }

    // —— 平动 ——
    f.vx += (fx / f.m) * dt;
    f.vy += (fy / f.m) * dt;
    f.x += f.vx * dt;
    f.y += f.vy * dt;

    // 数值兜底：出现 NaN 就直接标记，由上层重生
    if (
      !Number.isFinite(f.x) || !Number.isFinite(f.y) ||
      !Number.isFinite(f.th) || !Number.isFinite(f.om) ||
      !Number.isFinite(f.phi) || !Number.isFinite(f.phid)
    ) {
      f.dead = true;
    }
  }

  /** 羽面投影宽度系数（0..1），供渲染使用 */
  function squash(f) {
    return Math.abs(Math.cos(f.phi));
  }

  /**
   * 按倍率缩放质量 / 转动惯量 / 弹簧刚度（三者同倍缩放 → 摆落节奏不变，
   * 终端速度随 sqrt(k) 变化，等价于羽面更疏或更密）。
   */
  function setMassScale(f, k) {
    if (f.m0 === undefined) { f.m0 = f.m; f.I0 = f.I; f.k0 = f.k; f.dCp0 = f.dCp; }
    if (f.dCp0 === undefined) f.dCp0 = f.dCp;
    f.m = f.m0 * k;
    f.I = f.I0 * k;
    f.k = f.k0 * k;
    f.dCp = f.dCp0 * k;
  }

  return { RHO, G, create, step, squash, setMassScale, wrap, clamp, lerp, mulberry32, TAU };
});
