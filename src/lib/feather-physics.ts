// ─────────────────────────────────────────────────────────────────────────────
// feather-physics.ts —— 羽毛飘落：准定常气动动力学 + 羽面几何。零依赖，浏览器与 Node 共用。
//
// 【来历】模型与参数量级迁自仓库根目录的 feather-rain/（那份单页实现的 physics.js，
// README§2 有实测表）；羽面比例、羽缘缺口与羽尖弯曲后来按首屏观感重调过，理由写在各
// 常数旁边（Wmax / CURVE_GAIN / BEND_MAX / buildVaneProfile）。只把 Path2D 组装留给
// 组件：本文件只产出纯数字，好让测试不依赖 DOM，也让「形」只有一个出口。
//
// 【为什么不写 y += v; x += sin(t)】那种写法看起来像纸片在平移。这里的运动来自
// 「法向阻力远大于切向」（1.25 vs 0.16）加两个自激振荡自由度：迎风面积随羽面滚转按
// |cos phi| 收缩，于是「面朝上被托住、侧过身突然下滑」；羽面倾斜让法向力有水平分量，
// 与迎风角反馈成之字形极限环；绕羽轴的滚转用 van der Pol 振子描述气动弹性颤振。
//
// 【羽长不决定降速】终端速度 v = √(2σg/(ρ·Cn)) 只由面密度 σ 决定，与羽长 L 无关。
// 「羽面轻重」倍率同时缩放 m / I / 弹簧刚度，等价于羽面更疏或更密，降速按 √k 变化。
//
// 【唯一出口】运动只有 createFeather / stepFeather；形只有 buildVaneProfile 一族，
// 姿态映射只有 vaneOffset（刚体）+ vaneBend（羽尖弯曲）。组件不许自带第二套羽毛几何 ——
// 羽枝一旦越过羽面轮廓，看着就是「长毛的叶子」；而羽面、羽枝、羽轴必须走同一个弯曲映射，
// 否则三者会在羽尖处分家。
// ─────────────────────────────────────────────────────────────────────────────

/** 空气密度 kg/m³。 */
export const FEATHER_RHO = 1.225;
/** 重力加速度 m/s²。屏幕坐标 y 轴向下，重力 +y。 */
export const FEATHER_G = 9.81;
export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 归一到 (-π, π]。角度做差一定要走它，否则会绕远路转一大圈。 */
export const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

/** 0..1 的平滑过渡。归位、淡入淡出都用它，`x*x*(3-2x)` 在两端导数为零。 */
export const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * 确定性随机源。羽毛的几何、面密度、摆尾频率都从它取 —— 用 `Math.random()` 会让同一根
 * 羽毛每次重绘换一个形状，而且测试无法复现。
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 一根羽毛的几何与动力学状态。
 *
 * **坐标是米，不是像素**：屏幕坐标 = 世界坐标 × (PPM / z)。`z` 是假景深（越大越远），
 * 每根羽毛各有自己的缩放，所以「贴住水面」这种判断必须换算到屏幕坐标再做。
 */
export interface FeatherDynamics {
  // ── 几何（米）──
  /** 羽长：10.5–18.5 cm，飞羽量级。 */
  L: number;
  /** 羽面最大半宽（较长一侧，米）。 */
  Wmax: number;
  /** 短侧 / 长侧（羽面不对称程度）。 */
  rL: number;
  /** 羽面面积 m²。 */
  A: number;
  // ── 动力学 ──
  m: number;
  I: number;
  k: number;
  dCp: number;
  /** 基准值，供 setFeatherMassScale 复原（倍率必须乘基准，不能叠乘当前值）。 */
  m0: number;
  I0: number;
  k0: number;
  dCp0: number;
  /** 法向 / 切向阻力系数（薄板）。二者比值就是「兜风感」的强弱。 */
  cn: number;
  ct: number;
  eps: number;
  /** 摆尾（平面内俯仰）极限环尺度 → 之字形幅度。 */
  d0: number;
  epsR: number;
  /** 滚转极限环尺度 → 「薄片侧立」的幅度。 */
  dphi0: number;
  /** 滚转的静止偏置：羽毛天然不是绝对平的。 */
  phi0: number;
  wRoll: number;
  // ── 状态 ──
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 平面内俯仰：羽面长轴相对屏幕 x 轴的角度。 */
  th: number;
  om: number;
  /** 绕羽轴的滚转：决定羽面投影宽度。 */
  phi: number;
  phid: number;
  /** 「迎风角」：让羽面法线正对相对风向的姿态。 */
  theq: number;
  /**
   * 羽尖弯曲角（弧度）。羽面柔软度的唯一来源：渲染走 vaneBend，触水判定也读它，
   * 所以「看见的形状」和「碰到水的形状」永远是同一个。
   */
  bend: number;
  /** 弯曲角速度（弧度/秒），弹簧的中间量。 */
  bendd: number;
  // ── 表现层 ──
  seed: number;
  /** 0..1，选羽色用（四套白）。 */
  tint: number;
  z: number;
  /** 数值发散标记：上层见到就重生。**不要**让 NaN 进 canvas。 */
  dead?: boolean;
}

/**
 * 生一根羽毛。**随机数调用次序与 feather-rain 一致**，改次序等于换一整套形状。
 */
export function createFeather(rnd: () => number): FeatherDynamics {
  const L = lerp(0.105, 0.185, rnd() ** 0.85);
  const rL = lerp(0.45, 0.95, rnd());
  // 羽面**总宽**（两侧之和）取羽长的 0.18–0.23 —— 长宽比 4.3–5.6:1，细长。
  // 用总宽给而不是「长侧半宽」给：后者会随两侧不对称度（rL）漂，同一屏里出现一根肥的
  // 一根瘦的。**别再放宽**：首屏上羽毛只有几十像素长，宽一点就成了一片肥叶子。
  // 宽窄与下落速度无关：终端速度只由面密度决定，面积在阻力与重量里约掉了。
  // ⚠️ 它要读 rL，所以排在 rL 之后 —— 这一改动把后面各随机量的配对整体挪了一格，
  // 整屏羽毛的形状因此换了一套（都是随机的，没有对错，撞上一根难看的就换种子）。
  const Wmax = (L * lerp(0.18, 0.23, rnd())) / (1 + rL);
  const A = (L * Wmax * (1 + rL)) / 2;
  const sigma = lerp(0.0058, 0.0138, rnd() ** 1.15);
  const m = sigma * A;
  const I = (m * L * L) / 12; // 绕质心、垂直于羽面的转动惯量（细杆近似）
  const fRock = lerp(0.5, 0.8, rnd()); // 平面摆尾频率 Hz
  const d0 = lerp(0.3, 0.58, rnd());
  const fRoll = lerp(0.55, 1.2, rnd()); // 滚转频率 Hz
  const dphi0 = lerp(0.36, 0.72, rnd());
  const k = I * (TAU * fRock) ** 2;
  const dCp = 2e-5 * (L / 0.085); // 压心偏移：质心与压心不重合
  // 以下四行取初值，次序不能动（见函数注释）。
  const phi0 = lerp(-0.1, 0.1, rnd());
  const th0 = lerp(-0.3, 0.3, rnd());
  const phi = lerp(-0.4, 0.4, rnd());
  const seed = (rnd() * 1e9) | 0;
  const tint = rnd();
  const z = lerp(0.78, 2.1, rnd() ** 0.8);

  return {
    L,
    Wmax,
    rL,
    A,
    m,
    I,
    k,
    dCp,
    m0: m,
    I0: I,
    k0: k,
    dCp0: dCp,
    cn: 1.25,
    ct: 0.16,
    eps: 1.6,
    d0,
    epsR: 2.2,
    dphi0,
    phi0,
    wRoll: TAU * fRoll,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    th: th0,
    om: 0,
    phi,
    phid: 0,
    theq: Math.PI / 2,
    bend: 0,
    bendd: 0,
    seed,
    tint,
    z,
  };
}

/**
 * 推进一个**固定**步长。渲染与物理解耦：掉帧不改变轨迹。
 *
 * @param windX 该位置的水平风速 m/s
 * @param windY 该位置的垂向风速 m/s
 */
export function stepFeather(f: FeatherDynamics, dt: number, windX: number, windY: number): void {
  // —— 相对风 ——
  const vrx = f.vx - windX;
  const vry = f.vy - windY;
  const sp2 = vrx * vrx + vry * vry;

  // 迎风角：让羽面法线对齐相对风向，即羽毛正对气流「兜风」。
  if (sp2 > 4e-4) {
    const target = Math.atan2(vry, vrx) - Math.PI / 2;
    f.theq = wrapAngle(target);
  }

  const c = Math.cos(f.th);
  const s = Math.sin(f.th);
  const nx = -s; // 羽面法线（屏幕平面内分量）
  const ny = c;
  const vn = vrx * nx + vry * ny;
  const vt = vrx * c + vry * s;

  // 滚转让迎风面积按 |cos phi| 收缩；留 16% 残余（羽轴与羽枝之间的缝隙）。
  const ac = Math.abs(Math.cos(f.phi));
  const Aeff = f.A * (0.16 + 0.84 * ac);
  const q = 0.5 * FEATHER_RHO * Aeff;
  const Fn = -q * f.cn * Math.abs(vn) * vn;
  const Ft = -q * f.ct * Math.abs(vt) * vt;

  const fx = Fn * nx + Ft * c;
  const fy = Fn * ny + Ft * s + f.m * FEATHER_G;

  // —— 平面内俯仰：绕迎风角的自激振荡（van der Pol）——
  const d = wrapAngle(f.th - f.theq);
  const tauVdp = -f.I * f.eps * ((d * d) / (f.d0 * f.d0) - 1) * f.om;
  const tauSpring = -f.k * Math.sin(d);
  // 压心偏移力矩 τ = (dCp·u) × F
  const tauAero = f.dCp * (c * fy - s * fx);

  f.om += ((tauSpring + tauVdp + tauAero) / f.I) * dt;
  f.th = wrapAngle(f.th + f.om * dt);

  // —— 羽面弯曲：羽尖被曳在后面 ——
  // 阻尼弹簧追「角速度给出的目标弯曲」，于是羽面在摆动里一直弯弯直直，落地前不会定格成
  // 一片硬板。目标与 -om 同号：th 增大（顺时针）时羽尖落后，弯曲反向。纯几何的后果见
  // vaneBend —— 这是**弯曲**（横截面各自绕局部切线转），不是把整片压成平行四边形的剪切。
  const bendTarget = BEND_MAX * Math.tanh((-f.om * BEND_GAIN) / BEND_MAX);
  f.bendd +=
    (BEND_OMEGA * BEND_OMEGA * (bendTarget - f.bend) - 2 * BEND_ZETA * BEND_OMEGA * f.bendd) * dt;
  f.bend += f.bendd * dt;
  if (Math.abs(f.bend) > BEND_MAX) {
    f.bend = Math.sign(f.bend) * BEND_MAX;
    // 撞到上限时把速度反弹一点（与滚转的 ±93° 同一种收尾），而不是急停 ——
    // 急停会在羽尖画出一个「一顿」的折点。
    f.bendd *= -0.2;
  }

  // —— 羽面滚转：气动弹性自激振荡 ——
  const dphi = f.phi - f.phi0;
  const rollAcc =
    -f.wRoll * f.wRoll * dphi -
    f.epsR * ((dphi * dphi) / (f.dphi0 * f.dphi0) - 1) * f.phid +
    0.9 * f.om;
  f.phid += rollAcc * dt;
  f.phi += f.phid * dt;
  // 滚到 ±93° 就折返：真羽毛的翻面有阻尼，不会无限转下去。
  if (Math.abs(f.phi) > 1.62) {
    f.phi = Math.sign(f.phi) * 1.62;
    f.phid *= -0.25;
  }

  // —— 平动 ——
  f.vx += (fx / f.m) * dt;
  f.vy += (fy / f.m) * dt;
  f.x += f.vx * dt;
  f.y += f.vy * dt;

  // 数值兜底：发散就标记，由上层重生。NaN 一旦进 canvas 整片羽毛会静默消失。
  if (
    !Number.isFinite(f.x) ||
    !Number.isFinite(f.y) ||
    !Number.isFinite(f.th) ||
    !Number.isFinite(f.om) ||
    !Number.isFinite(f.phi) ||
    !Number.isFinite(f.phid) ||
    !Number.isFinite(f.bend) ||
    !Number.isFinite(f.bendd)
  ) {
    f.dead = true;
  }
}

/** 羽面投影宽度系数 0..1，供渲染使用。 */
export function featherSquash(f: FeatherDynamics): number {
  return Math.abs(Math.cos(f.phi));
}

/**
 * 羽面滚转的正交投影：**带符号**的 `Wpx·cos φ`，连续过零。
 *
 * 别写回 `Wpx·(0.32 + 0.68|cos φ|)·sign`：那样翻面那一刻宽度会从 +0.32 跳到 −0.32，
 * 看起来是一次抽搐。带符号的余弦过零是连续的，翻面就读成「转过去」。
 */
export function featherWidthScale(f: FeatherDynamics, wpx: number): number {
  return wpx * Math.cos(f.phi);
}

/**
 * 整片羽毛绕质心的刚性滞后（弧度）。摆得越快，羽尖落得越后 —— 但这是**旋转**，
 * 不是形变：形状在任何时刻都一样，只是姿态落后一点。
 */
export function featherLag(f: FeatherDynamics): number {
  return clamp(-f.om * LAG_GAIN, -LAG_MAX, LAG_MAX);
}

/**
 * 羽体局部坐标 (x 沿轴 0..1, y = curve(x)·yScale) → 相对质心的屏幕偏移（未平移）。
 *
 * **渲染必须走这里**，否则「形状刚性」这条契约就只在测试里成立。写法固定为
 * 旋转 → 各向异性缩放（滚转投影）→ 不在任何地方引入剪切：`y` 只是被 `yScale`
 * 缩放，`x` 只被 `Lpx` 缩放，两者不互相耦合，所以换回羽体坐标系之后形状不变。
 *
 * 传 out 数组而不是返回元组：这条路径每帧每根羽毛要跑好几次。
 */
export function vaneOffset(
  out: [number, number],
  x: number,
  curveAt: (x: number) => number,
  th: number,
  yScale: number,
  Lpx: number,
): void {
  const k = (x - CENTER) * Lpx;
  const off = curveAt(x) * yScale;
  const c = Math.cos(th);
  const s = Math.sin(th);
  out[0] = c * k - s * off;
  out[1] = s * k + c * off;
}

/** 屏幕偏移 → 羽体坐标（把刚性旋转去掉）。测试用它验证「形状有没有被逐帧改变」。 */
export function vaneBodyFrame(out: [number, number], dx: number, dy: number, th: number): void {
  const c = Math.cos(th);
  const s = Math.sin(th);
  out[0] = c * dx + s * dy;
  out[1] = -s * dx + c * dy;
}

/**
 * 羽面的**弯曲映射**：羽轴按切线角 `φ(q) = bend·q²`（q = 羽根 0 → 羽尖 1）弯成弧，
 * 每个横截面跟着绕当地的切线转 φ 角 —— 所以越靠羽尖弯得越明显，羽根几乎不动。
 *
 * 与 vaneOffset 的分工：vaneOffset 是**刚体**（绕质心旋转 + 滚转投影），本函数是羽面的
 * **柔性**部分。两者都不含剪切：横截面只做「转 + 移」，长度沿羽轴略微变化（弧长积分
 * 到二阶），所以旋转时不会出现平行四边形那种斜着拉扯。
 *
 * `bend = 0` 时精确退化成 vaneOffset 的未旋转部分（`((x−CENTER)·Lpx, y·yScale)`），
 * 渲染与触水判定因此可以无条件走它，不必分叉。
 *
 * @param out   输出：相对质心的局部像素坐标（外面还要 rotate(th)）
 * @param x     羽体坐标沿轴 0（羽根）→ 1（羽尖）
 * @param y     羽体坐标横向（已含烘焙弯曲，单位是羽面半宽）
 * @param bend  羽尖弯曲角（弧度），−BEND_MAX..BEND_MAX
 * @param Lpx   羽长的屏幕像素
 * @param yScale 横向投影倍率（带符号：`Wpx·cos φ`）
 */
export function vaneBend(
  out: [number, number],
  x: number,
  y: number,
  bend: number,
  Lpx: number,
  yScale: number,
): void {
  const sx = (x - CENTER) * Lpx;
  const sv = y * yScale;
  if (bend === 0) {
    out[0] = sx;
    out[1] = sv;
    return;
  }
  const q = x < 0 ? 0 : x > 1 ? 1 : x;
  const phi = bend * q * q;
  // 羽轴挠度 = ∫₀ˣ φ dq = bend·q³/3。小角近似下与 ∫sin φ 的差在 |bend| ≤ 0.35 时 < 0.7%。
  const cy = (Lpx * bend * q * q * q) / 3;
  out[0] = sx - sv * Math.sin(phi);
  out[1] = cy + sv * Math.cos(phi);
}

/**
 * 按倍率缩放质量 / 转动惯量 / 弹簧刚度 / 压心偏移。
 *
 * 三者同倍缩放 → 摆落节奏不变、降速按 √k 变化，等价于「羽面更疏或更密」。
 * 读的是基准值，所以重复调用不会叠乘。
 */
export function setFeatherMassScale(f: FeatherDynamics, k: number): void {
  f.m = f.m0 * k;
  f.I = f.I0 * k;
  f.k = f.k0 * k;
  f.dCp = f.dCp0 * k;
}

// ── 羽面几何 ─────────────────────────────────────────────────────────────────
// 局部坐标系（绘制时先 scale(羽长, 羽面半宽)）：
//   x 沿羽轴 0 = 羽根 → 1 = 羽尖；y 横向，较长一侧为 +，较短一侧为 -rL。
// 五件事缺一件就会退化成「带齿的叶子」：羽根先裸露一段、羽枝朝羽尖斜扫铺满羽面、
// 羽缘因羽枝分开而有**短而密**的缺口（不是光滑曲线，也不是等间距的锯齿）、两侧不对称、
// 短侧在羽尖前就收完（羽尖是斜的，不是对称的矛头）。静态的「天生弯曲」在 curve()，
// 随姿态变化的弯曲在 vaneBend()。

/** 羽面从这里开始，之前是裸露的羽根（calamus）。 */
export const VANE_START = 0.11;
/** 短侧羽面在这里收完（羽尖因此是斜的，长侧铺到 x=1）。 */
const SHORT_SIDE_END = 0.86;
/** 质心在羽长上的位置。旋转中心取它而不是羽根，摆动才像悬着的东西。 */
export const CENTER = 0.56;

/**
 * 羽轴自然弯曲的幅度（横向偏移，单位与羽面半宽相同）。
 *
 * ⚠️ 这个弯曲是**静态烘焙**在几何里的：`cy(x)` 在建轮廓、羽枝、羽轴时一次算好，
 * 之后永不改变 —— 它决定「这片羽面天生有多弯」。随姿态变化的柔性部分是 vaneBend（羽尖
 * 弯曲），那是一条真正的弯曲映射，不是剪切。
 */
export const CURVE_GAIN = 1.8;

/**
 * 羽尖弯曲角的上限（弧度）：羽尖切线与羽轴基线之间的夹角。
 *
 * 这是羽毛「柔软」的主要可见量 —— 0 就是一片硬卡片。0.34 rad（约 19°）配 100px 的羽长，
 * 羽轴末端横移约 1/9 个羽长、羽尖的横截面再转 19°；再大就成了一条卷曲的缎带，不是羽毛。
 */
export const BEND_MAX = 0.34;
/** 弯曲目标对角速度的增益（秒）：角速度越大，羽尖被曳得越弯。 */
const BEND_GAIN = 0.16;
/** 羽尖弯曲的固有频率（rad/s）与阻尼比：低于摆尾频率，读作「软」，不是「抖」。 */
const BEND_OMEGA = 7;
const BEND_ZETA = 0.5;

/**
 * 刚性滞后：整片羽毛绕质心轻微落后于自身摆动。**是旋转，不是形变** ——
 * 渲染路径里不允许出现任何 shear。
 */
export const LAG_GAIN = 0.055;
export const LAG_MAX = 0.1;

/** 一个羽面的宽度剖面。u 是羽面内部的 0..1 参数（已扣除裸露羽根）。 */
export interface VaneProfile {
  /** u → 局部 x。 */
  at(u: number): number;
  /** 较长一侧的半宽（最长处为 1）。 */
  rightW(u: number): number;
  /** 较短一侧的半宽（最长侧 × rL）。 */
  leftW(u: number): number;
  /** 局部 x → u，夹在 [0,1]。羽枝端点越界会让 `(1-u^2.05)^0.66` 对负数开方。 */
  toVaneU(x: number): number;
  /** 局部 x → 羽轴横向偏移（烘焙的抛物线弯曲）。 */
  curve(x: number): number;
  /** 羽缘细齿与 V 形分叉的相位。 */
  ph: number;
  ph2: number;
}

export function buildVaneProfile(seed: number, rL: number): VaneProfile {
  const ph = seed % TAU;
  const ph2 = (seed * 0.37) % TAU;
  // ±CURVE_GAIN/2（按羽面半宽为单位）。抛物线 = 悬臂梁在均布载荷下的挠度一阶近似，
  // 读起来是「弯」而不是「歪」。指数 1.75 让羽根附近几乎是直的、弯曲集中在羽尖，
  // 这才像羽毛而不是一张弓。
  const k = ((seed % 997) / 997 - 0.5) * CURVE_GAIN;

  const prof = (u: number): number => {
    const rise = u < 0.18 ? Math.sqrt(u / 0.18) : 1;
    // 0.48 而不是 0.66：羽尖收得慢一点，末端是「钝而软」的，不是一枚针尖。
    const taper = (1 - u ** 2.2) ** 0.48;
    const teeth = 1 + 0.03 * Math.sin(u * 63 + ph) + 0.016 * Math.sin(u * 137 + ph2);
    // 羽枝分叉：**短而密**的缺口才是羽缘 —— 缺口一大（十几个像素宽）就变成蕨叶的锯齿，
    // 反而更像「带齿的刀」。间距与深度都不均匀：等间距等深度读成扇贝边。
    const warp = u * 9.5 + 0.5 * Math.sin(u * 4.3 + ph2);
    const notch = 1 - Math.abs(((warp + ph2) % 1) * 2 - 1);
    const fine = 1 - Math.abs(((u * 21.3 + ph) % 1) * 2 - 1);
    const deep = 0.45 + 0.55 * Math.sin(u * 5.1 + ph * 1.3);
    return rise * taper * teeth * (1 - 0.13 * notch ** 6 * deep - 0.06 * fine ** 7);
  };
  const rightW = (u: number): number => prof(u) * (1 - 0.3 * smoothstep(0.55, 0.92, u));
  // 短侧在羽尖前就收完，羽尖于是是**斜的**：长侧一直铺到 x=1，短侧退成贴着羽轴的一条
  // —— 对称的矛头（两侧同时收成一点）正是「像一把剑」的来源。
  const leftW = (u: number): number =>
    rL *
    prof(u) *
    (1 - 0.08 * smoothstep(0.75, 1, u)) *
    (1 - smoothstep(SHORT_SIDE_END - 0.1, SHORT_SIDE_END, u));
  const at = (u: number): number => VANE_START + (1 - VANE_START) * u;
  const toVaneU = (x: number): number => clamp((x - VANE_START) / (1 - VANE_START), 0, 1);
  const curve = (x: number): number => {
    const t = toVaneU(x);
    return k * t ** 1.75;
  };
  return { at, rightW, leftW, toVaneU, curve, ph, ph2 };
}

/** 羽面轮廓的闭合多边形点列 `[x, y]`：沿较长一侧向羽尖、再沿较短一侧回羽根。 */
export function buildVaneOutline(p: VaneProfile, steps = 72): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= steps; i += 1) {
    const u = i / steps;
    const x = p.at(u);
    pts.push([x, p.curve(x) + p.rightW(u)]);
  }
  for (let i = steps; i >= 0; i -= 1) {
    const u = i / steps;
    const x = p.at(u);
    pts.push([x, p.curve(x) - p.leftW(u)]);
  }
  return pts;
}

/**
 * 羽枝线段的集合 `[x0, y0, x1, y1]`。y 已经带上羽轴的静态弯曲。
 *
 * ⚠️ 两条都不许破：
 *   1. **终点必须按该处的真实宽度重收一次**（`min(w, W(端点)*0.90)`）。斜扫后的端点会
 *      落到更靠羽尖、更窄的位置，不收住就戳出羽面外沿 —— 看着是「羽毛长了毛」。
 *   2. 越过羽尖的那几根直接丢掉：留着只会退化成沿羽轴外伸 1–2px 的线头。
 */
export function buildBarbSegments(p: VaneProfile, count: number): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  const sweep = 0.42; // 朝羽尖倾斜的比例
  for (let i = 1; i <= count; i += 1) {
    const u = 0.05 + (0.92 * i) / count;
    const x = p.at(u);
    const y0 = p.curve(x);
    // 逐根长短略作变化（确定性）：等长的一圈看起来是梳子。
    const jR = 0.9 + 0.1 * Math.sin(i * 2.3 + p.ph);
    const jL = 0.9 + 0.1 * Math.sin(i * 1.9 + p.ph2 + 1.1);
    const wR = p.rightW(u) * jR;
    const wL = p.leftW(u) * jL;
    const push = (w: number, side: 1 | -1, widthAt: (u: number) => number) => {
      if (w <= 0.004) return;
      const xe = x + sweep * w;
      if (xe >= 1) return;
      const we = Math.min(w, widthAt(p.toVaneU(xe)) * 0.9);
      if (we < 0.004) return;
      out.push([x + sweep * w * 0.1, y0 + side * w * 0.1, xe, p.curve(xe) + side * we]);
    };
    push(wR, 1, p.rightW);
    push(wL, -1, p.leftW);
  }
  return out;
}

/**
 * 羽轴的分段与递减线宽（乘羽长得屏幕线宽）：`[起 u, 止 u, 线宽系数]`。
 * 起段 0–0.11 就是裸露的羽根；末段收细到羽尖。
 *
 * 比早先细了一档：羽毛的羽轴只是羽面正中一条**浅痕**，画粗了就变成刀的脊线。
 */
export const RACHIS_SEGMENTS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0.11, 0.005],
  [0.11, 0.55, 0.009],
  [0.55, 0.85, 0.006],
  [0.85, 1, 0.003],
];

/** 羽枝的三档密度：按屏幕上的羽长切换，近了才画细节。 */
export const BARB_DENSITY = { dense: 70, mid: 36, lite: 14 } as const;
