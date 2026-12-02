// ─────────────────────────────────────────────────────────────────────────────
// home-sea.ts —— 首页「海」的几何真相源（零依赖：服务端与浏览器共用）
//
// 【唯一出口】水面高度只有 seaSurfaceY()。帆船、落在海面的羽毛、水面浪纹都从它取数。
// 谁也别再算一份正弦 —— 三份实现一旦漂移，症状是「羽毛浮在浪上面一截」「船在浪里穿模」，
// 而且都不报错，只能靠眼睛发现。沙滩的岸线同理，只有 beachShoreX() 一个出口。
//
// 【天空也在这一份里】沙滩的左沿要对齐太阳的中轴线，而太阳画在 HeroLandscape 的
// preserveAspectRatio="xMidYMid slice" 画幅里 —— 同一个用户坐标在不同宽高比下落在不同
// 的屏幕比例上。sunCenterX() 用同一套映射把「太阳在哪一列像素」算出来，画幅常数由两边
// 共用，别在组件里另写一个 78%。
//
// 【坐标系】视口百分比，**不是** hero 画幅的 1800×900 用户单位。山景 SVG 用
// preserveAspectRatio="xMidYMid slice"，同一个用户坐标在不同宽高比下落在不同的屏幕比例
// 上；水线必须恒定在层高的 SEA_HORIZON_RATIO 处，否则换个机型海平面就会跳。
//
// 【羽毛不在这里】羽面几何与飘落动力学在 src/lib/feather-physics.ts，那边只产出纯数字；
// 本文件只提供「羽毛落到哪一行水面」。两件事分开是因为前者要能在测试里跑几万步，
// 后者要被船和羽毛共用。
//
// 【常数从哪来】实测（780px 高的视口）：水线上下 ±5px —— 需求要的是「海面近似一条
// 直线」，这一档必须小到读成直线；画面底 ±14px 才是看得见的波动。全档位单帧垂向位移
// < 0.22px，不会抖。改这三个正弦前先重跑那张表，别凭手感调。
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 水线在层高上的位置。海层的坐标轴全按这个比例给，与画幅裁切无关。
 *
 * 0.68 而不是 0.62：帆船要从画幅最左（与首屏文字左对齐）起航，那条位置正好压在文字
 * 那五行的下沿。水线抬到 0.68 之后，画面底那 32% 才是海与沙滩，船有地方待，也能被
 * 水面托住 —— 帆船自己的纵向位置由 HeroSea 按文字块的下沿算（见那里的 paintBoat）。
 */
export const SEA_HORIZON_RATIO = 0.68;

/**
 * 帆船所在水面行的**默认（也是最近）深度**：0 = 水线（最远），1 = 画面底（最近）。
 *
 * 这是「一行都不挤」时用的值。文字块压下来的时候，实际行深由 HeroSea 从字号反推，
 * 只会比它更深（更近），不会更浅 —— 见 seaDepthAtY。
 */
export const SAILBOAT_DEPTH = 0.28;

/**
 * 帆船 SVG 的画布尺寸与水线位置（用户单位）。
 *
 * 水线是**唯一**能把船钉在水上的数：组件按 waterline 画船体，脚本按 waterline 算
 * `translateY`。两处各写一个数字就会出现「船底陷进水里」或「船浮在浪上方」——
 * 所以放在这里，两边都读它。
 */
export const BOAT_VIEW = { width: 120, height: 160, waterline: 138 } as const;

/** 水面在屏幕上的垂向偏移。三条正弦叠加，解析可导（坡度直接给船体倾角用）。 */
const COMPONENTS = [
  { amp: 8.0, len: 900, omega: 0.62, phase: 0.0 }, // 长涌，周期约 10s
  { amp: 4.6, len: 470, omega: 1.05, phase: 1.7 }, // 主浪
  { amp: 2.6, len: 260, omega: 1.63, phase: 3.4 }, // 细纹
] as const;

/**
 * 近处的振幅下限：水线附近**不是**零振幅。
 * 取 0 会让地平线像一根钉死的铁丝；0.38 让它在 ±5px 内呼吸 —— 直线感还在，但活着。
 */
const NEAR_FLOOR = 0.38;

const ampScale = (depth: number) => NEAR_FLOOR + (1 - NEAR_FLOOR) * depth ** 1.6;
/** 透视：越近的行波长越长。 */
const spread = (depth: number) => 1 + depth * 1.6;

/** 该行水面的基准 y（不含波动）。1.35 次幂让近处行距更大，读起来是铺开的水面。 */
export function seaRowY(depth: number, height: number): number {
  return height * (SEA_HORIZON_RATIO + (1 - SEA_HORIZON_RATIO) * depth ** 1.35);
}

/**
 * seaRowY 的反函数：某个屏幕高度上是哪一行（0..1）。
 *
 * 帆船要用它：文字块的下沿给出「船最靠上能到哪」，那个 y 得换算成行深才能取到正确的
 * 浪高与坡度。开 1.35 次方是单调的，直接反解；**别用二分**，这里每帧都要算。
 *
 * 水线以上（y < 水线）返回 0，画面底以下返回 1。
 */
export function seaDepthAtY(y: number, height: number): number {
  if (!(height > 0)) return 0;
  const u = (y / height - SEA_HORIZON_RATIO) / (1 - SEA_HORIZON_RATIO);
  if (!(u > 0)) return 0;
  if (u >= 1) return 1;
  return u ** (1 / 1.35);
}

/**
 * 水面高度。船、羽毛、浪纹**全部**读它。
 *
 * @param x      画面横坐标（CSS 像素）
 * @param depth  行深 0..1
 * @param t      秒
 * @param height 海层高度（CSS 像素）
 */
export function seaSurfaceY(x: number, depth: number, t: number, height: number): number {
  const near = ampScale(depth);
  const sp = spread(depth);
  let y = seaRowY(depth, height);
  for (const c of COMPONENTS) {
    const k = (Math.PI * 2) / (c.len * sp);
    y += c.amp * near * Math.sin(k * x + c.omega * t + c.phase + depth * 2.4);
  }
  return y;
}

/**
 * 水面斜率（seaSurfaceY 的解析导数）。
 *
 * 船体倾角与落水羽毛的躺平方向都用它，**别用差分**：差分步长会随 DPR 与画布宽度变，
 * 同一条浪在不同设备上摆幅就不一样（手机上像在颠，桌面上像静止）。解析式与设备无关。
 */
export function seaSurfaceSlope(x: number, depth: number, t: number, height: number): number {
  const near = ampScale(depth);
  const sp = spread(depth);
  let s = 0;
  for (const c of COMPONENTS) {
    const k = (Math.PI * 2) / (c.len * sp);
    s += c.amp * near * k * Math.cos(k * x + c.omega * t + c.phase + depth * 2.4);
  }
  return s;
}

// ── 天空：太阳的中轴线（沙滩左沿对齐它）────────────────────────────────────────
// 这几个数就是 HeroLandscape 的 viewBox 与日月圆心，那边直接引用 —— 改构图只改这里。

/** 天空画幅（HeroLandscape 的 viewBox）。 */
export const SKY_VIEW = { width: 1800, height: 900 } as const;

/** 日月的圆心、本体半径与外面那圈细环（用户单位）。两颗天体同心同径，只靠不透明度交替。 */
export const SUN_VIEW = { x: 1375, y: 185, radius: 103, ring: 126 } as const;

/**
 * 窄屏日月的定位：画幅盒的这两个比例。与 HeroLandscape 的 layoutSky 同源。
 * 宽屏不搬 —— 日月就待在画幅的 (1375, 185)，由 slice 裁切决定落在屏幕哪一列。
 */
export const SKY_NARROW_MAX_WIDTH = 1024;
export const SKY_NARROW_QUERY = `(max-width: ${SKY_NARROW_MAX_WIDTH}px)`;
export const SKY_NARROW_X = 0.78;
export const SKY_NARROW_Y = 0.27;

/**
 * 太阳圆心在画幅盒里的横向位置（CSS 像素，从盒左沿算起）。
 *
 * 宽屏走 slice 映射：缩放取 max(宽/1800, 高/900)，多出来的一截按 xMid 平分（两侧都被
 * 裁掉，所以偏移是负的）。窄屏由 layoutSky 把日月直接搬到盒宽的 78% 处，横向位置与
 * slice 无关。**只依赖盒子尺寸**：日月在换主题时是绕 (1375, 480) 转半圈，圆心横坐标
 * 前后一致，所以这个值在昼夜之间不变 —— 岸线不会跟着天黑挪位。
 */
export function sunCenterX(width: number, height: number): number {
  if (width <= SKY_NARROW_MAX_WIDTH) return width * SKY_NARROW_X;
  const scale = Math.max(width / SKY_VIEW.width, height / SKY_VIEW.height);
  return (width - SKY_VIEW.width * scale) / 2 + SUN_VIEW.x * scale;
}

// ── 沙滩：画幅右侧，左沿大致压在太阳的中轴线上 ────────────────────────────────
// 岸线是**近竖线**：沙滩从它往右、从远处水线往下一直铺出画幅。读起来是「站在水边
// 沿着海滩望出去」—— 远处是水天交界，近处脚边就是沙。
//
// 形状三项 + 时间一项，缺一样就立刻读成一条直尺：
//   FAR  —— 水线端（远处）相对太阳中线右移。
//   NEAR —— 画面底（近处）左移。近端更靠左是透视：越近的滩越宽。
//   BOW  —— 中段朝水面鼓出去一点，岸线才有弧度。
//   swash—— 沿滩**行波**（相位跟 y 走），不是整条岸线一起呼吸：一起呼吸看起来像
//           画面在缩放，不像水在拍。
const BEACH_FAR_SHIFT = 0.012;
const BEACH_NEAR_SHIFT = -0.006;
const BEACH_BOW = 0.005;

/** 岸线随浪左右摆动的幅度（CSS 像素）。再大就会把船底扫进沙滩里。 */
export const BEACH_SWASH_AMP = 10;

/**
 * 岸线随浪的横向摆动（−1..1）。
 *
 * 岸线、上涌的薄水宽度、碎浪的亮度全部乘同一个相位 —— 水一涌上来，那三样必须一起动，
 * 否则「泡沫在岸上、水还在外面」。0.62 的长涌叠 0.38 的短碎，读起来才不机械。
 */
export function beachSwash(y: number, t: number): number {
  return (
    Math.sin(y * 0.019 - t * 1.15) * 0.62 + Math.sin(y * 0.0073 + t * 0.63 + 1.9) * 0.38
  );
}

/**
 * 岸线的**静息位置**（不含涌退，CSS 像素）。
 *
 * 给「静态约束」用：帆船不许压到沙滩上，判断依据必须是这条不动的线 —— 用带涌退的
 * beachShoreX 去夹船，船会跟着浪左右抽动 ±10px。
 */
export function beachShoreBaseX(y: number, width: number, height: number): number {
  const far = seaRowY(0, height);
  const span = Math.max(1, height - far);
  const u = Math.min(1, Math.max(0, (y - far) / span));
  const shape =
    width *
    (BEACH_FAR_SHIFT * (1 - u) + BEACH_NEAR_SHIFT * u - BEACH_BOW * Math.sin(Math.PI * u));
  return sunCenterX(width, height) + shape;
}

/**
 * 岸线在某个屏幕高度上的横坐标（CSS 像素）。
 *
 * 沙滩填充、湿沙带、上涌的薄水、岸线泡沫、水里的碎浪线全部读这一个函数 —— 各自算一份
 * 的话泡沫会飘在沙上或悬在水里，而且不报错，只能靠眼睛发现。
 *
 * @param y      屏幕纵坐标（CSS 像素），水线以上（天空里）按水线那一端处理
 * @param width  海层宽
 * @param height 海层高
 * @param t      秒（真实时间，与海浪同一条时间轴）
 */
export function beachShoreX(y: number, width: number, height: number, t: number): number {
  return beachShoreBaseX(y, width, height) + beachSwash(y, t) * BEACH_SWASH_AMP;
}

// ── 帆船行程：位置是日期的函数 ──────────────────────────────────────────────────
//
// 船不是摆在那里好看的，它是一段倒计时：起航那天贴着画面最左（与首屏文字左对齐），
// 2027-06-07（高考第一天）正好驶到海与沙滩的交界处，中间按日历线性推进。
// 每天推进的距离完全相同 —— `progress` 直接按「离起航日过了几天」算，不掺任何缓动，
// 否则「线性」这件事在跨月、跨闰年时会漂。

export const SAILBOAT_VOYAGE = {
  /** 起航日：帆船在最左。改这个日期等于把整条航线平移。 */
  from: { year: 2026, month: 11, day: 30 },
  /** 终点日：帆船到海与沙滩的交界处。 */
  to: { year: 2027, month: 6, day: 7 },
} as const;

/**
 * 行程进度 0..1。
 *
 * 按**本地日历日**归一（`ts` 先取本地年月日，再折算成 UTC 零点做减法）：这样跨夏令时
 * 也不会某天多走一点，而且「到零点就前进一档」符合人读日历的直觉。
 * 起航之前恒为 0，终点之后恒为 1 —— 不会开到沙滩上去。
 */
export function sailboatVoyageProgress(ts: number): number {
  const now = new Date(ts);
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const from = Date.UTC(SAILBOAT_VOYAGE.from.year, SAILBOAT_VOYAGE.from.month - 1, SAILBOAT_VOYAGE.from.day);
  const to = Date.UTC(SAILBOAT_VOYAGE.to.year, SAILBOAT_VOYAGE.to.month - 1, SAILBOAT_VOYAGE.to.day);
  if (!(to > from)) return 1;
  return Math.min(1, Math.max(0, (today - from) / (to - from)));
}

// ── 帆船位置（管理员设置的那一个数）────────────────────────────────────────────

/**
 * 帆船的锚点。
 *
 * `x` 是画幅内的水平位置（0 = 最左，1 = 最右）。首页平时**不用**它 —— 位置由日期给
 * （见 SAILBOAT_VOYAGE）；只有环境变量把位置钉住时（构图调试）才照它摆，见 `pinned`。
 * **没有 y** —— 船的纵向由 seaSurfaceY 当场给，可调的只有横向这一个自由度。
 */
export interface SailboatAnchor {
  x: number;
  /** 相对默认尺寸的缩放。留一点余量给构图，不要大到能盖住标题。 */
  scale: number;
  /**
   * `x` 是否被钉住。默认（未设 `HOME_SAILBOAT_X`）为 false，首页按日期推进；
   * 设了就照 `x` 摆，方便在定稿前对比构图。
   */
  pinned?: boolean;
}

export const DEFAULT_SAILBOAT: SailboatAnchor = { x: 0.74, scale: 1 };

/** 可调范围。两端各留 6%：船贴到画幅边缘会被裁掉半条船体。 */
export const SAILBOAT_X_MIN = 0.06;
export const SAILBOAT_X_MAX = 0.94;
export const SAILBOAT_SCALE_MIN = 0.6;
export const SAILBOAT_SCALE_MAX = 1.4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 后台来的值一律过这里。
 *
 * 不是有限数回默认，越界就夹紧 —— 坏值不许进 canvas：`NaN` 一旦进了 `translate3d`，
 * 整条船会从画面里消失且控制台一句都不说。
 */
export function normalizeSailboatAnchor(raw: unknown): SailboatAnchor {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return {
    x: clamp(num(o.x, DEFAULT_SAILBOAT.x), SAILBOAT_X_MIN, SAILBOAT_X_MAX),
    scale: clamp(num(o.scale, DEFAULT_SAILBOAT.scale), SAILBOAT_SCALE_MIN, SAILBOAT_SCALE_MAX),
  };
}

/**
 * 首页现在从哪取帆船参数。**只在服务端调用**（读 `process.env`）。
 *
 * 位置默认由日期决定（SAILBOAT_VOYAGE）；`HOME_SAILBOAT_X` 一旦给了有限值就把位置钉住
 * 并标成 `pinned`，拿来在定稿前对比构图。**留空 / 只写空白等于没设**：`Number('')` 是 0
 * 且 0 是有限数，不先判空，照抄 `.env.example`（那里正是 `HOME_SAILBOAT_X=""`）的环境就会
 * 把船钉到最左、日期行程静默失效。后台滑块（`site_settings` 表 +
 * `/admin/appearance`）上线后把这个函数换成读库即可 —— **动画组件只认识
 * SailboatAnchor，换存储不动它一行**。
 *
 * 客户端误调用不会炸：Next 把未加 `NEXT_PUBLIC_` 前缀的 env 在客户端包里替换成
 * undefined，于是回落默认值。
 */
export function resolveSailboatAnchor(): SailboatAnchor {
  const raw = process.env.HOME_SAILBOAT_X?.trim() ?? '';
  const pinnedX = raw === '' ? Number.NaN : Number(raw);
  const anchor = normalizeSailboatAnchor({ x: pinnedX, scale: 1 });
  return Number.isFinite(pinnedX) ? { ...anchor, pinned: true } : anchor;
}
