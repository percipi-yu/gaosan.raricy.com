'use client';

import { useEffect, useRef, useState } from 'react';
import HeroFeatherTuner, {
  FEATHER_TUNE_DEFAULT,
  FEATHER_TUNE_STORAGE_KEY,
  normalizeFeatherTune,
  type FeatherTune,
} from './HeroFeatherTuner';
import {
  BARB_DENSITY,
  CENTER,
  RACHIS_SEGMENTS,
  BEND_MAX,
  buildBarbSegments,
  buildVaneOutline,
  buildVaneProfile,
  clamp,
  createFeather,
  featherLag,
  featherSquash,
  featherWidthScale,
  lerp,
  mulberry32,
  setFeatherMassScale,
  smoothstep,
  stepFeather,
  vaneBend,
  type FeatherDynamics,
} from '@/lib/feather-physics';
import {
  BOAT_VIEW,
  DEFAULT_SAILBOAT,
  SAILBOAT_DEPTH,
  SEA_HORIZON_RATIO,
  beachShoreBaseX,
  beachShoreX,
  beachSwash,
  normalizeSailboatAnchor,
  sailboatVoyageProgress,
  seaDepthAtY,
  seaRowY,
  seaSurfaceSlope,
  seaSurfaceY,
  type SailboatAnchor,
} from '@/lib/home-sea';
import { MOTION_MS, easeMotion } from '@/lib/motion';

// ─────────────────────────────────────────────────────────────────────────────
// HeroSea —— 首页的「海」：水面、沙滩、帆船、飘落的羽毛
//
// 【唯一出口】波动、船、羽毛都读 src/lib/home-sea.ts 的 seaSurfaceY()，沙滩读同一份里的
// beachShoreX()。这里只负责画，不算第二套正弦 —— 船与羽毛贴在水上是构造出来的，
// 不是调参数凑的。
// 羽毛的运动读 src/lib/feather-physics.ts（准定常气动 + van der Pol 颤振），这里不写
// 第二条轨迹公式：`y += v; x += sin(t)` 那种写法看起来是纸片在平移，不是羽毛在落。
//
// 【颜色】canvas 拿不到 CSS 变量，所以海、沙滩与羽毛的运行时配色在这里按主题写死成两份
// 调色板（CANVAS_LIGHT / CANVAS_DARK），由 html 的 data-theme 切换。
// ⚠️ 无脚本兜底那两层（.hero-sea::before 是水、::after 是沙）的颜色在 _home.scss 里
// 另有一份，改配色要一起改。
//
// 【一块 rAF 驱动三样东西】水面、羽毛两块 canvas 加船的 transform 在同一个循环里画。
// 拆成两个循环会让两块画布各自推理时间，掉一帧就错开，船与浪看起来在打架。
// 循环里有三个时间轴，别混：
//   now    —— 真实时间。海浪、沙滩上的涌退与船用它，浪不能跟着慢动作一起冻住。
//   simTime—— 物理时间，按面板上的时间流速慢放。只有羽毛的动力学用它。
//   dt     —— 真实时间。落水归位、悬停、淡出用它，否则慢放时羽毛要在水上趴一分钟。
//
// 【形状：刚体 + 弯曲】羽面的形状本身是刚性的（每根羽毛只建一次），姿态由两部分组成：
//   · 刚体：绕质心旋转 + 滚转投影（featherLag 那点滞后也是旋转）；
//   · 弯曲：羽尖弯曲 f.bend（物理里的阻尼弹簧），渲染与触水判定都过同一个 vaneBend。
// 渲染路径里**不许出现 ctx.transform 剪切** —— 线性剪切会把羽毛压成平行四边形，旋转时
// 一眼看得出被斜着拉扯。弯曲不是剪切：每个横截面只做刚性转 + 移，由 feather-physics
// 的测试守着（「同一横截面上的点距离不变」）。
//
// 【性能】DPR 封顶 2；水面是「一条闭合路径 + 5 条浪纹描边」，沙滩是「一条闭合路径 +
// 四层描边」；羽毛按屏幕羽长切三档羽枝密度，羽面轮廓与三档羽枝只建一次，每帧只按当前
// 弯曲重铺一遍路径（实测 10 根羽毛约 0.11ms/帧）。标签页隐藏、滚出视口、推进落定后的
// 卡片视图都停环。
// ─────────────────────────────────────────────────────────────────────────────

/** 镜头推进时海层的放大率。origin 在水线中点，读起来是相机朝海面推近。 */
const LENS_SCALE = 0.55;
/** 推进同时把海稍稍下压，避免放大后水线顶到标题上。 */
const LENS_DROP = 14;

/**
 * 船体倾角增益。裸斜率在上述常数下是 ±3.2°，乘这个数落到 ±5.2° —— 帆船该有的横摇。
 * 别调大：到 ±9° 是大浪里的小艇，不是这张画。
 */
const BOAT_TILT_GAIN = 1.6;
/** 与浪无关的一点缓沉，让静止画面里的船也别像钉住的。 */
const BOAT_HEAVE = 1.6;
/** 船与沙滩之间留出的水面（CSS 像素）。贴上去就像搁浅了。 */
const BOAT_BEACH_GAP = 6;
/**
 * 桅顶高出水面多少个画高。船顶在 viewBox 的 y=18、水线 138 → (138−18)/160。
 * 船体倾角用的是绕水线的旋转，桅顶因此还会再垂 0.4px（5° 时），忽略。
 */
const BOAT_MAST_RATIO = (BOAT_VIEW.waterline - 18) / BOAT_VIEW.height;
/** 桅顶与文字块下沿之间至少留多少（CSS 像素）。 */
const BOAT_TEXT_GAP = 12;
/**
 * 浪能把船顶起来多少（CSS 像素）：三条正弦的振幅之和 15.2 × 最大行深系数 1。
 * 求「船最靠上能到哪一行」时必须先把它加上，否则浪高的时候桅顶会捅进文字里。
 * ⚠️ 改 home-sea.ts 的三条正弦振幅时要回头看这个数。
 */
const BOAT_WAVE_MARGIN = 16;
/**
 * 舷底离画面下沿至少留多少（CSS 像素）：船不许被画幅裁掉一条。
 * 这个数 = 舷底本身比水线低 1.7px（viewBox 的 y=140 对水线 138）+ 浪能把船压下去
 * 的最大幅度 15.2px + 1px 余量。矮窗口里文字几乎填满一屏时靠它兜住。
 */
const BOAT_FOOT_GAP = 18;

/**
 * 浪纹按行深排开：越近越暗、越粗。depth 与 seaRowY 的 depth 同义。
 *
 * ⚠️ 第一档从 0.17 起，**没有 0.08**：那一档正好压在水线上，会被读成「贴着海面的一条
 * 白线」，和「水天交界」抢。亮线只留在水面内部，交界处交给渐变自己过渡。
 */
const CRESTS = [
  { depth: 0.17, alpha: 0.36, width: 1.6 },
  { depth: 0.29, alpha: 0.3, width: 1.5 },
  { depth: 0.44, alpha: 0.26, width: 1.4 },
  { depth: 0.62, alpha: 0.22, width: 1.2 },
  { depth: 0.82, alpha: 0.18, width: 1.1 },
];

/**
 * 沙滩。位置与形状在 lib/home-sea.ts（beachShoreX），这里只有画法常数。
 *
 * 岸线是近竖线，所以「水拍沙滩」在这张画里是**横向**的：水从右边涌上来一截、再退回去。
 * 五层从下往上：干沙 → 湿沙带 → 上涌的薄水 → 岸线泡沫 → 水里的碎浪线。
 * 五层全部读同一个岸线函数与同一个相位，谁自己算一份，泡沫就会飘在沙上。
 */
/** 岸线采样段数。26 段在 1000px 高的画面上每段 15px，逐段改透明度看不出接缝。 */
const BEACH_STEPS = 26;
/** 湿沙带宽度上限（CSS 像素）。窄屏按画宽缩，否则会占掉半个沙滩。 */
const BEACH_WET_W = 58;
/** 上涌的薄水最宽到多少（CSS 像素）。**只占湿沙带的一小条** —— 亮的是泡沫，不是水。 */
const BEACH_WASH_W = 46;
/** 水一侧那片浅滩铺出去多远（CSS 像素）。 */
const BEACH_SHALLOW_W = 150;
/**
 * 沙的上沿比水线基准高出多少（CSS 像素）。
 *
 * 两个作用，缺一不可：
 * ① 沙滩是陆，本来就比水面高一线；贴着水线画会读成「沙从水里长出来」。
 * ② 水线那一档有三条正弦叠加（振幅之和 15.2 × 0.38 ≈ 5.8px），沙沿若压在水线上，
 *    浪高的时候水会从沙滩上鼓出来一条 —— 抬到 5.8 之上就没有这个可能了。
 * ⚠️ 改 `home-sea.ts` 的三条正弦振幅时要回头看这个数。
 */
const BEACH_TOP_LIFT = 6.5;
/** 水里那几道碎浪离岸线的距离（CSS 像素）。越远越淡，读作「前几道浪留下的白」。 */
const BEACH_SURF_OFFSETS = [22, 52, 92];
/**
 * 湿沙带的滞后（秒）。湿沙记录的是「水最近到过哪」，不是「水现在在哪」：
 * 用同一个相位往后错一段时间，岸线退下去之后湿痕才慢慢收 —— 这一步不做，
 * 湿沙边界会跟着浪一起高频抽动，像一块在沙上滑动的板子。
 */
const BEACH_WET_LAG = 2.2;

// ── 羽毛：可调的那几个参数在面板上（HeroFeatherTuner），这里只留观感常数 ─────
// 观感参考：feather-rain/README.md §二 的实测表（降速 0.4–0.8 m/s、横向摆幅 30cm、
// 俯仰 ±41°、滚转 ±64°）。改了模型参数就重跑那张表，别凭手感调。

/**
 * 视口高度对应多少米 —— 把「米」换成屏幕像素的比例尺，海与羽毛的世界坐标都靠它。
 *
 * 面板上的「羽毛大小」是**显示倍率**（只乘画出来的羽长与羽宽，不动物理与轨迹）：
 * 否则一放大，下落速度也跟着变 —— 调大小和调快慢就纠缠在一起了。
 */
const FEATHER_WORLD_H = 1.35;
/** 窄屏兜底：视口宽度至少看到这么多米，否则手机上羽毛大得只剩两三根。 */
const FEATHER_MIN_WORLD_W = 0.52;
/** 物理固定步长上限。时间流速低时会再缩小（见 physicsStep），只会更准，不会失稳。 */
const PHYSICS_DT_MAX = 1 / 180;
/**
 * 落水归位时长（秒，真实时间）：从触海的姿态平滑躺到水面上。
 *
 * 整段只有 3–4 秒，归位必须压到 1.3 秒。别嘲笑它短：归位本身是 `smoothstep` 缓动，
 * 短只是让翻身快一点，不会重新出现「触海瞬间跳一下」—— 那个病根是「把 y 直接设成
 * 水面高度」，不是时长。
 */
const SETTLE_SECONDS = 1.3;
/**
 * 「触水 → 消失」总时长的**抖动幅度**（秒）。均值由面板给（`landedSeconds`），
 * 每根在 ±0.5 秒内随机 —— 否则十二根羽毛会掐着同一个节拍依次消失。
 *
 * 三段怎么分：归位固定 1.3 秒、碎羽飞行时间由面板给，**悬停永远取余量**：
 *      hoverFor = max(0, 本轮总时长 − SETTLE_SECONDS − 碎羽飞行时间)
 * 所以「停留时长均值」改的是整段的长短，「碎羽飞行时间」改的是那几秒怎么分配，
 * 两个旋钮各管一件事，不会互相抵消。
 *
 * ⚠️ 均值的下限受另两段约束：归位 1.3 + 碎羽飞行时间（最多 2.4）= 3.7 秒。
 * 均值调到比它更小，悬停被压到 0，实际就停在「归位 + 飞行时间」那一段，压不下去了。
 */
const LANDED_SPREAD = 1;
/**
 * 碎裂时的阻力（1/s）。**不放进面板**：它只决定碎羽「飞多远才停」，而面板上的初速度
 * 已经能表达同一件事；两个旋钮管一个后果，调起来会互相抵消。要改飞散距离就改它。
 */
const SHARD_DRAG = 1.7;
/** 碎羽的每片抖动：初速度 ×0.7–1.3、尺寸 ×0.75–1.3。全一样就像礼花，不像羽毛碎了。 */
const SHARD_SPEED_JITTER = 0.3;
const SHARD_SIZE_JITTER = 0.275;
/**
 * 预热时长（秒，物理时间）：先把姿态推进到极限环，再重新撒点 ——
 * 打开页面看到的就是「已经飘了一会儿」，不是一排羽毛同时从静止开始翻面。
 */
const WARMUP_SECONDS = 6;
/**
 * 落水后羽面沉进水线多少（羽面半宽的倍数）。
 *
 * 0 = 与水面相切（旧行为）：实测羽面上**没有**一个点落在水里 —— 整片浮在水面之上，
 * 读起来就是「立在水面上」。0.55 让羽面真的沉进水里一截（实测约 40% 的羽面在水线
 * 以下）。羽面本身整片盖在水面之上、不罩水色也不画压痕，「进了水」就只由这一截深度
 * 表达 —— 水线、水色、压痕这几种附加画法站长都否掉了，别再往回加。
 */
const FEATHER_SINK = 0.55;
/** 羽色套数（四套白），f.tint 选它。 */
const TONE_COUNT = 4;

/** 运行时调色板。**水线那一档不许太淡**：截图只拍到水线附近那一截时，近白的高光会让
 * 整片海看起来是灰的（上一版正是如此）。所以「晶莹」由 alpha 和浪尖负责，不靠漂白。 */
interface SeaPalette {
  glow: string;
  far: string;
  mid: string;
  near: string;
  crest: string;
  feather: FeatherPalette;
  beach: BeachPalette;
}

/**
 * 沙滩的色。五层各要一个色：沙面三档（远处带雾 → 近处更暖）、湿沙带、上涌的薄水、
 * 泡沫。
 *
 * 沙**不能太黄**：这片海是青蓝的，沙一旦偏橙就成了两张贴纸拼在一起。取「被晒白的湿
 * 沙」那一档 —— 低饱和、略偏暖，远处几乎化进天空。深色主题反过来：月光下的沙是淡淡
 * 的冷灰褐，比海面亮一档才看得出是陆地。
 */
interface BeachPalette {
  sandFar: string;
  sandMid: string;
  sandNear: string;
  /** 贴着岸线的一条湿沙：比干沙深一档，硬边正好是潮线。 */
  wet: string;
  /** 涌到沙滩上的那一层薄水。 */
  wash: string;
  /** 水一侧的浅滩：近岸的水越来越浅，就靠它。分量 + 满水处的 alpha —— 渐变两端要同一个
   *  颜色的不同透明度，所以存分量而不是字符串。 */
  shallow: Rgb;
  shallowAlpha: number;
  /** 岸线泡沫与水里那几道碎浪。 */
  surf: string;
}

/**
 * 羽毛的羽色。四套白，避免整屏死板；羽面两侧收到半透明，轮廓化进背景。
 *
 * ⚠️ 浅色主题的天空本身就接近白色，纯白羽面会直接消失。所以浅色那份把**羽缘**压成灰蓝
 * （轮廓靠它留住），中段仍留白色高光 —— 读起来还是白羽，但形状不糊进背景。
 */
interface FeatherPalette {
  /** 柔边 / 中间调 / 高光 / 柔边。 */
  tones: ReadonlyArray<readonly [string, string, string, string]>;
  /** 背面（翻过去看到的那一面）整体压灰的基色。 */
  backWash: string;
  /** 羽枝纹理。**不能深**：羽片只有百来像素，深色细线一密就糊成一片灰。 */
  barbs: string;
  /** 羽轴正面（带一点暖灰，像真羽轴）/ 背面（偏冷）。 */
  rachisFront: string;
  rachisBack: string;
  /**
   * 羽缘的宽度占比（0 = 参考实现那样纯粹化进背景）。
   *
   * 只给浅色主题用：那里的天空接近白色，白羽没有轮廓就直接消失。0.13 是一圈约
   * 2–4px 的灰蓝羽缘，形状靠它留住；深色主题有对比度，保持柔边更好看。
   */
  rim: number;
}

const LIGHT_FEATHERS: FeatherPalette = {
  tones: [
    ['#8ea6bd', '#dde9f5', '#ffffff', '#a8bed3'], // 冷白
    ['#94aabf', '#e2edf7', '#fdfeff', '#adc1d5'], // 中性白
    ['#88a2bc', '#d9e7f4', '#fbfdff', '#a3bad1'], // 微蓝白
    ['#98a8b8', '#e4edf6', '#fdfeff', '#b3c1cf'], // 微暖白
  ],
  backWash: '#93aac2',
  barbs: 'rgba(96, 124, 158, 1)',
  rachisFront: 'rgba(150, 138, 122, 1)',
  rachisBack: 'rgba(120, 138, 160, 1)',
  rim: 0.13,
};

const DARK_FEATHERS: FeatherPalette = {
  tones: [
    ['#8fa5bc', '#eef5fd', '#ffffff', '#c6d7e9'],
    ['#93a9c0', '#f1f7fd', '#ffffff', '#ccdced'],
    ['#879fb8', '#e9f2fc', '#ffffff', '#c0d3e7'],
    ['#97a7b8', '#f3f8fd', '#ffffff', '#d3dfec'],
  ],
  backWash: '#71879d',
  barbs: 'rgba(150, 170, 196, 1)',
  rachisFront: 'rgba(202, 192, 178, 1)',
  rachisBack: 'rgba(178, 192, 210, 1)',
  rim: 0,
};

const LIGHT_BEACH: BeachPalette = {
  sandFar: 'rgba(248, 243, 232, 0.98)',
  sandMid: 'rgba(240, 228, 203, 0.99)',
  sandNear: 'rgba(227, 208, 174, 1)',
  wet: 'rgba(176, 156, 126, 0.34)',
  wash: 'rgba(226, 246, 252, 0.34)',
  shallow: [206, 240, 250],
  shallowAlpha: 0.34,
  surf: 'rgba(255, 255, 255, 0.95)',
};

const DARK_BEACH: BeachPalette = {
  // 月光下的沙其实比海面亮（沙的反射率高），偏冷一档的浅灰才像夜里的滩；
  // 压成暖褐就成了一片泥。
  sandFar: 'rgba(124, 122, 126, 0.96)',
  sandMid: 'rgba(105, 103, 109, 0.98)',
  sandNear: 'rgba(84, 82, 90, 1)',
  wet: 'rgba(28, 30, 38, 0.3)',
  wash: 'rgba(196, 226, 240, 0.22)',
  shallow: [110, 176, 206],
  shallowAlpha: 0.3,
  surf: 'rgba(214, 234, 244, 0.8)',
};

const CANVAS_LIGHT: SeaPalette = {
  glow: 'rgba(206, 242, 255, 0.95)',
  far: 'rgba(126, 208, 238, 0.94)',
  mid: 'rgba(52, 158, 214, 0.96)',
  near: 'rgba(16, 84, 164, 0.98)',
  crest: 'rgba(255, 255, 255, 0.92)',
  feather: LIGHT_FEATHERS,
  beach: LIGHT_BEACH,
};

const CANVAS_DARK: SeaPalette = {
  glow: 'rgba(112, 190, 228, 0.6)',
  far: 'rgba(56, 142, 192, 0.88)',
  mid: 'rgba(26, 104, 168, 0.94)',
  near: 'rgba(9, 54, 110, 0.98)',
  crest: 'rgba(216, 243, 255, 0.72)',
  feather: DARK_FEATHERS,
  beach: DARK_BEACH,
};

const currentPalette = (): SeaPalette =>
  document.documentElement.dataset.theme === 'dark' ? CANVAS_DARK : CANVAS_LIGHT;

// ── 颜色小工具：羽面渐变在 #rrggbb 上混色，混完直接带 alpha ─────────────────
type Rgb = [number, number, number];

function rgbOf(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

const css = (c: Rgb, alpha = 1): string => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;

/**
 * 一片碎羽。羽面在消失时拆成十来个这样的碎片飞出去。
 *
 * 坐标是「相对羽毛中心」的 CSS 像素，不是世界米：这段动画只活 0.9 秒、只在屏幕上读，
 * 换算成世界坐标没有任何好处。
 */
interface Shard {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 旋转与角速度（弧度、弧度/秒）。 */
  rot: number;
  spin: number;
  /** 相对羽长的缩放。 */
  scale: number;
  /** 横向压扁比例：碎片有厚有薄，不然像十二片一模一样的羽毛。 */
  squash: number;
  alpha: number;
  /** 翻到背面的碎片用另一套渐变。 */
  back: boolean;
}

/**
 * 一根首页上的羽毛 = 动力学状态 + 表现层缓存 + 落水后的浮态。
 *
 * ⚠️ `x / y` 是**世界坐标（米）**，屏幕坐标 = 世界 × (PPM / z)。每根羽毛的 z 不同，
 * 所以「触到水面」这类判断必须先换算到屏幕坐标再比。
 */
interface FallFeather extends FeatherDynamics {
  phase: 'falling' | 'floating' | 'shattering';
  /** 触海那一瞬确定的行深。整个浮态都按它读水面 —— 用 y 反推深度会自反馈。 */
  depth: number;
  /** 归位进度（秒，真实时间）。 */
  settle: number;
  settleFromTh: number;
  settleFromPhi: number;
  settleFromY: number;
  /** 落水瞬间的羽尖弯曲：归位过程中把它放直（水托着的羽毛不该翘尾）。 */
  settleFromBend: number;
  hovered: number;
  hoverFor: number;
  /** 这一根的碎羽飞行时长（秒）。触水时按当时的面板值冻结，之后拖滑杆不影响它。 */
  shatterFor: number;
  /** 碎裂进度 0..1；空数组表示还没碎。 */
  life: number;
  shards: Shard[];
  tone: number;
  /**
   * 羽轴静态弯曲：沿轴 0..1 → 横向偏移（羽面半宽为单位）。
   * 建形状时从 profile 上取一次，之后不变 —— 形状刚性靠的就是这一点。
   */
  cyAt(x: number): number;
  /**
   * 触海判定用的点集：羽面轮廓（局部坐标，已含烘焙弯曲）加上露出的羽根尖。
   * 判「有没有碰到水」必须逐点算支撑点，见 downwardExtent。
   */
  contactPts: ReadonlyArray<readonly [number, number]>;
  /** 轮廓最靠羽面外侧的横向值：羽面摊平（φ=0）时它就是下缘，静止贴水按它摆。 */
  vaneMaxY: number;
  /** 轮廓横向最大绝对值，给接触判定一个便宜的上界。 */
  vaneMaxAbs: number;
  /**
   * 羽面色标（正面 / 背面）。与尺寸、姿态都无关，只在换主题时重建；每帧用它们在屏幕
   * 像素里新建一条线性渐变 —— 羽面弯了之后不再走「羽面单位 + scale」那套变换，
   * 缓存的渐变对象用不上，但色标本身仍是常量。
   */
  frontStops: ReadonlyArray<readonly [number, string]>;
  backStops: ReadonlyArray<readonly [number, string]>;
  /** 碎羽用的渐变：碎片带着自己的缩放画，所以仍在羽面单位里（随主题重建）。 */
  gradFront: CanvasGradient | null;
  gradBack: CanvasGradient | null;
  /** 羽面轮廓（羽面单位）与未弯曲的路径（碎羽仍用它）。主体每帧按 f.bend 重铺。 */
  outline: ReadonlyArray<readonly [number, number]>;
  vane: Path2D | null;
  /** 三档羽枝的线段表：每帧按当前弯曲重铺，只铺实际用到的那一档。 */
  barbsDense: ReadonlyArray<readonly [number, number, number, number]>;
  barbsMid: ReadonlyArray<readonly [number, number, number, number]>;
  barbsLite: ReadonlyArray<readonly [number, number, number, number]>;
}

type Props = { anchor?: SailboatAnchor };

const HULL_Y = BOAT_VIEW.waterline;
/** 船壳两端的 viewBox 横坐标。左舷是整条船最靠左的墨迹，画框左边那一段是空的。 */
const HULL_LEFT = 12;
const HULL_RIGHT = 108;
const HULL_PATH =
  `M${HULL_LEFT} ${HULL_Y - 18}L${HULL_RIGHT} ${HULL_Y - 18}` +
  `Q${HULL_RIGHT - 8} ${HULL_Y - 5} 60 ${HULL_Y + 2}` +
  `Q${HULL_LEFT + 8} ${HULL_Y - 5} ${HULL_LEFT} ${HULL_Y - 18}Z`;
/** 左舷墨迹相对画框左边的空白，占画框宽度的比例。对齐文字左沿时要抵掉它。 */
const BOAT_HULL_INSET = HULL_LEFT / BOAT_VIEW.width;
const DECK_PATH = `M${HULL_LEFT + 4} ${HULL_Y - 18}L${HULL_RIGHT - 4} ${HULL_Y - 18}`;
const FOAM_PATH = `M22 ${HULL_Y + 1}Q60 ${HULL_Y + 7} 98 ${HULL_Y + 1}`;
const MAST_PATH = `M60 ${HULL_Y - 120}L60 ${HULL_Y - 18}`;

/** 两角之间的最短差（弧度，(-π, π]）。归位走短路径，否则羽面会绕大半圈。 */
const angularDelta = (to: number, from: number) => (((to - from + Math.PI * 3) % (Math.PI * 2)) - Math.PI);

/** buildShape 之前占位用：形状建好之后才有点集。 */
const ZERO_POINTS: ReadonlyArray<readonly [number, number]> = [[0, 0]];

/** 逐点运算的临时出口：这些路径每帧每根羽毛要跑上百次，别在里面 new 数组。 */
const point: [number, number] = [0, 0];

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 羽面**最低点**相对中心的屏幕垂向伸出量（px）。
 *
 * ⚠️ 不能再用「半个羽长 + 半个羽宽」估：羽面宽度的滚转投影是带符号的 `Wpx·cos φ`，
 * 羽轴还有烘焙弯曲、两面不对称，估出来的边界有时偏大有时偏小。偏大就会「看着还没碰到
 * 水面就停住」—— 而停住之后还要悬停好几秒，那个空隙一眼就看得出来。
 * 这里逐点算真实的支撑点：点先过 vaneBend（含羽尖弯曲）再投到屏幕上取 y 分量 ——
 * 和渲染走同一个映射，否则「看到的形状」和「判定用的形状」会对不上。
 *
 * 每次调用 ~147 个点。调用前先用 Lpx·0.56 + Wpx·maxAbs 这个便宜的上界筛一遍。
 */
function downwardExtent(
  pts: ReadonlyArray<readonly [number, number]>,
  Lpx: number,
  yScale: number,
  th: number,
  bend: number,
): number {
  const sinT = Math.sin(th);
  const cosT = Math.cos(th);
  let lowest = 0; // 点集里有 (0,0)，所以下界就是 0
  for (const [x, y] of pts) {
    vaneBend(point, x, y, bend, Lpx, yScale);
    const dy = sinT * point[0] + cosT * point[1];
    if (dy > lowest) lowest = dy;
  }
  return lowest;
}

export default function HeroSea({ anchor }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const waterRef = useRef<HTMLCanvasElement>(null);
  const featherRef = useRef<HTMLCanvasElement>(null);
  const boatRef = useRef<SVGSVGElement>(null);

  // normalizeSailboatAnchor 只管数值（坏值不许进 canvas），`pinned` 是布尔开关，
  // 单独带过来 —— 丢了它，环境变量钉住的位置就会静悄悄地失效，船仍旧按日期走。
  const target: SailboatAnchor = {
    ...normalizeSailboatAnchor(anchor ?? DEFAULT_SAILBOAT),
    pinned: anchor?.pinned === true,
  };
  const anchorRef = useRef(target);
  useEffect(() => {
    anchorRef.current = target;
  }, [target.x, target.scale, target.pinned]);

  // ── 面板上的参数 ──────────────────────────────────────────────────────────
  // 参数已定稿（见 HeroFeatherTuner 的 FEATHER_TUNE_DEFAULT）：首页按默认值跑，
  // 控制条默认不出现，地址里带 ?tune 才挂出来。循环活在挂载时建好的闭包里，
  // 所以参数走 ref：改滑块不重启动画，也不把一整个 effect 重跑（那会把羽毛全重置）。
  const [tune, setTune] = useState<FeatherTune>(FEATHER_TUNE_DEFAULT);
  const [showTuner, setShowTuner] = useState(false);
  const tuneRef = useRef(tune);
  useEffect(() => {
    tuneRef.current = tune;
  }, [tune]);
  /** 循环里的「重画一次」，供面板改参数时立即生效（循环停着的时候也得看得见）。 */
  const repaintRef = useRef<() => void>(() => {});
  /** 面板在用时才读写 localStorage —— 定稿值不该被某台浏览器里的旧草稿盖掉。 */
  const tunerLive = useRef(false);

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has('tune')) return;
    tunerLive.current = true;
    setShowTuner(true);
    try {
      const raw = window.localStorage.getItem(FEATHER_TUNE_STORAGE_KEY);
      if (raw) setTune(normalizeFeatherTune(JSON.parse(raw)));
    } catch {
      // 存的东西坏了 / 隐私模式：就用定稿值。
    }
  }, []);

  useEffect(() => {
    if (!tunerLive.current) return;
    try {
      window.localStorage.setItem(FEATHER_TUNE_STORAGE_KEY, JSON.stringify(tune));
    } catch {
      // 写不进去不影响这次调参。
    }
  }, [tune]);

  useEffect(() => {
    const root = rootRef.current;
    const water = waterRef.current;
    const feathersCanvas = featherRef.current;
    const boat = boatRef.current;
    if (!root || !water || !feathersCanvas || !boat) return;

    const waterEl: HTMLCanvasElement = water;
    const featherEl: HTMLCanvasElement = feathersCanvas;
    const boatEl: SVGSVGElement = boat;
    const stage = root.closest<HTMLElement>('.home-stage');
    const wctx = waterEl.getContext('2d');
    const fctx = featherEl.getContext('2d');
    if (!wctx || !fctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const lowEnd =
      (navigator.hardwareConcurrency ?? 8) <= 4 ||
      ((navigator as Navigator & { deviceMemory?: number })?.deviceMemory ?? 8) <= 4;
    const samples = lowEnd ? 32 : 48;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    /** 当前生效的参数。每帧从 tuneRef 取一次，滑块一动下一帧就变。 */
    const tuneNow = () => tuneRef.current;

    let dispose = false;
    let w = 0;
    let h = 0;
    /** 每米多少 CSS 像素。羽毛的世界坐标靠它换算成屏幕坐标。 */
    let ppm = 0;
    let visible = true;
    let expanded = false;
    let raf = 0;
    let last = 0;
    /** 海浪与船的真实时间（秒）。 */
    let now = 0;
    /** 羽毛的物理时间（秒），按时间流速慢放。 */
    let simTime = 0;
    /** 物理固定步长累加器。 */
    let acc = 0;
    /** 已生效的羽面轻重倍率：与面板不同才重新套一遍。 */
    let appliedMass = Number.NaN;
    let colors = currentPalette();
    const rnd = mulberry32(0x5eed1234);
    const feathers: FallFeather[] = [];
    /** 岸线采样（每帧覆写一次，别每帧 new —— 这是每帧都跑的那条路）。 */
    const beachShore = new Float64Array(BEACH_STEPS + 1);

    // ── 水面渐变 ────────────────────────────────────────────────────────────
    let waterFill: CanvasGradient | null = null;
    /** 沙面渐变：远处带雾 → 近处更暖。横向那条湿沙带另画，不吃这个渐变。 */
    let sandFill: CanvasGradient | null = null;

    function buildFill() {
      if (!h) return;
      const horizon = h * SEA_HORIZON_RATIO;
      waterFill = wctx!.createLinearGradient(0, horizon, 0, h);
      // 高光只占最上面一条（0→5%），往下立刻是真正的蓝 —— 水线附近那一截
      // 就是读者最先看到的部分，它必须是蓝的。
      waterFill.addColorStop(0, colors.glow);
      waterFill.addColorStop(0.05, colors.far);
      waterFill.addColorStop(0.42, colors.mid);
      waterFill.addColorStop(1, colors.near);

      sandFill = wctx!.createLinearGradient(0, horizon, 0, h);
      sandFill.addColorStop(0, colors.beach.sandFar);
      sandFill.addColorStop(0.3, colors.beach.sandMid);
      sandFill.addColorStop(1, colors.beach.sandNear);
    }

    // ── 羽毛：形与羽色 ──────────────────────────────────────────────────────
    /**
     * 羽面的色标。羽面弯曲之后不再靠「羽面单位 + scale」那套变换摊开，所以每帧按屏幕
     * 像素新建一条线性渐变；但**色标本身**只与羽色有关，在这里算一次就存起来。
     * 碎羽仍带着自己的缩放作画，所以另外留两份羽面单位里的渐变给它们。
     */
    function buildGradients(f: FallFeather) {
      const pal = colors.feather;
      const tone = pal.tones[f.tone % pal.tones.length];
      const mid = rgbOf(tone[1]);
      const hi = rgbOf(tone[2]);
      const wash = rgbOf(pal.backWash);
      const rim = pal.rim;

      /**
       * 沿羽面宽度方向排色标。
       *
       * `rim > 0`（浅色主题）：羽缘直接用原色，画出一圈看得见的边 —— 白天空上白羽
       * 没有边就直接消失。`rim = 0`（深色主题）：羽缘混向中间调再收到半透明，
       * 化进背景 —— 这是 feather-rain 原本的做法，靠对比度就够了。
       */
      const emitStops = (
        edgeA: Rgb,
        edgeB: Rgb,
        middle: Rgb,
        highlight: Rgb,
        tint?: Rgb,
      ): Array<[number, string]> => {
        const c = tint ? (v: Rgb) => mixRgb(v, tint, 0.23) : (v: Rgb) => v;
        // 边缘不画成实线：0.88 的收口 + 外面那圈柔光，羽缘才会化进天空而不是勾一条边。
        const edgeAlpha = rim > 0 ? 0.88 : 0.55;
        const inner = 0.12 + rim * 0.7;
        // 羽缘再往中间调里混一点：不混的话，宽的那一侧会读成「半片被涂暗的刀身」。
        const ease = rim > 0 ? (v: Rgb) => mixRgb(v, middle, 0.3) : (v: Rgb) => v;
        const a = rim > 0 ? ease(edgeA) : mixRgb(edgeA, middle, 0.55);
        const b = rim > 0 ? ease(edgeB) : mixRgb(edgeB, middle, 0.55);
        const out: Array<[number, string]> = [
          [0, css(c(a), edgeAlpha)],
          [inner, css(c(middle), 0.97)],
          [0.3, css(c(middle))],
          [0.52, css(c(highlight))],
          [0.82, css(c(middle))],
          [1 - inner, css(c(middle), 0.97)],
          [1, css(c(b), edgeAlpha)],
        ];
        if (rim > 0) {
          out.splice(1, 0, [rim, css(c(ease(edgeA)), 0.94)]);
          out.splice(out.length - 1, 0, [0.92, css(c(ease(edgeB)), 0.94)]);
        }
        return out;
      };

      f.frontStops = emitStops(rgbOf(tone[0]), rgbOf(tone[3]), mid, hi);
      // 背面（翻过去看到的那一面）整体压灰，仍有透光感。
      f.backStops = emitStops(rgbOf(tone[0]), rgbOf(tone[3]), mid, hi, wash);

      const y0 = -f.rL;
      const y1 = 1;
      const front = fctx!.createLinearGradient(0, y0, 0, y1);
      for (const [offset, color] of f.frontStops) front.addColorStop(offset, color);
      const back = fctx!.createLinearGradient(0, y0, 0, y1);
      for (const [offset, color] of f.backStops) back.addColorStop(offset, color);

      f.gradFront = front;
      f.gradBack = back;
    }

    /** 羽面轮廓与三档羽枝。形状只建一次 —— 换主题只重算羽色。 */
    function buildShape(f: FallFeather) {
      const profile = buildVaneProfile(f.seed, f.rL);
      // 110 步而不是默认的 72：羽缘的缺口是「短而密」的（每根羽长约二十来个），
      // 采样太稀会把它们抹成一条光滑的边，羽面又变回一片硬板。
      const outline = buildVaneOutline(profile, 110);
      const vane = new Path2D();
      vane.moveTo(outline[0][0], outline[0][1]);
      for (let i = 1; i < outline.length; i += 1) vane.lineTo(outline[i][0], outline[i][1]);
      vane.closePath();
      f.outline = outline;
      f.vane = vane;
      f.barbsDense = buildBarbSegments(profile, BARB_DENSITY.dense);
      f.barbsMid = buildBarbSegments(profile, BARB_DENSITY.mid);
      f.barbsLite = buildBarbSegments(profile, BARB_DENSITY.lite);
      f.cyAt = profile.curve;

      // 触海判定用的点集与两个标量。露出的羽根尖 (0, curve(0)=0) 也算一条看得见的线。
      let maxY = 0;
      let maxAbs = 0;
      for (const [, y] of outline) {
        if (y > maxY) maxY = y;
        const abs = Math.abs(y);
        if (abs > maxAbs) maxAbs = abs;
      }
      f.contactPts = [...outline, [0, 0] as [number, number]];
      f.vaneMaxY = maxY;
      f.vaneMaxAbs = maxAbs;

      buildGradients(f);
    }

    /**
     * 羽毛在屏幕上的比例尺。**位置**用 `ppm/z`（世界米 → 屏幕像素），
     * **羽长羽宽**再乘面板上的大小倍率 —— 只放大外观，不放大轨迹。
     */
    function pxPerMeter(f: FallFeather): number {
      return ppm / f.z;
    }

    function featherSize(f: FallFeather): { s: number; Lpx: number; Wpx: number } {
      const s = pxPerMeter(f);
      const size = tuneNow().size;
      return { s, Lpx: f.L * s * size, Wpx: f.Wmax * s * size };
    }

    function makeFeather(): FallFeather {
      const base = createFeather(rnd);
      setFeatherMassScale(base, tuneNow().massScale);
      const f: FallFeather = {
        ...base,
        phase: 'falling',
        depth: 0,
        settle: 0,
        settleFromTh: 0,
        settleFromPhi: 0,
        settleFromY: 0,
        settleFromBend: 0,
        hovered: 0,
        hoverFor: 0,
        shatterFor: 0,
        life: 0,
        shards: [],
        tone: Math.min(TONE_COUNT - 1, Math.floor(base.tint * TONE_COUNT)),
        cyAt: () => 0,
        contactPts: ZERO_POINTS,
        vaneMaxY: 0,
        vaneMaxAbs: 0,
        gradFront: null,
        gradBack: null,
        frontStops: [],
        backStops: [],
        outline: ZERO_POINTS,
        vane: null,
        barbsDense: [],
        barbsMid: [],
        barbsLite: [],
      };
      buildShape(f);
      return f;
    }

    /**
     * 重生：回到视口上方。**保留 L / 面密度 / 羽色**（同一根羽毛的形状），
     * 只重置状态 —— 重建 Path2D 是白费。
     */
    function respawn(f: FallFeather) {
      const s = pxPerMeter(f);
      f.phase = 'falling';
      f.dead = false;
      f.x = rnd() * (w / s);
      f.y = -0.06 * (h / s) - rnd() * 0.1 * (h / s);
      f.vx = 0;
      f.vy = 0.2 + rnd() * 0.25;
      f.th = (rnd() * 2 - 1) * Math.PI * 0.5;
      f.om = 0;
      f.phi = (rnd() * 2 - 1) * 0.9;
      f.phid = 0;
      f.bend = 0;
      f.bendd = 0;
      f.theq = Math.PI / 2;
      f.settle = 0;
      f.hovered = 0;
      f.life = 0;
      f.shards = [];
    }

    /**
     * 碎裂：把羽面拆成一批碎羽。
     *
     * 碎片直接拿**这根羽毛自己的羽面路径**缩下来当形状 —— 免费，而且读起来确实是
     * 「同一片羽毛碎了」，不是一堆通用小块。数量、初速度、尺寸都来自面板；方向全向
     * 炸开、略偏上，之后靠阻力刹车 + 一点重力收尾。
     */
    function makeShards(Lpx: number, Wpx: number): Shard[] {
      const tune = tuneNow();
      const out: Shard[] = [];
      for (let i = 0; i < tune.shardCount; i += 1) {
        // 起点撒在羽面身上（沿羽轴 0.15–0.85），不是全从中心冒出来。
        const onAxis = 0.15 + rnd() * 0.7;
        const angle = rnd() * Math.PI * 2;
        // 每片各抖 ±30%，否则十片一模一样的初速度会像礼花。
        const speed = tune.shardSpeed * (1 - SHARD_SPEED_JITTER + rnd() * SHARD_SPEED_JITTER * 2);
        const scale = tune.shardSize * (1 - SHARD_SIZE_JITTER + rnd() * SHARD_SIZE_JITTER * 2);
        out.push({
          x: (onAxis - CENTER) * Lpx * 0.55,
          y: (rnd() - 0.5) * Wpx * 1.4,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 45,
          rot: rnd() * Math.PI * 2,
          spin: (rnd() - 0.5) * 12,
          // 最大到 1.3 倍羽长比例；小到像碎片，又要大到看得出是羽面而不是一根划痕。
          scale: Math.min(0.95, scale),
          squash: 0.9 + rnd() * 0.7,
          alpha: 0.72 + rnd() * 0.28,
          back: rnd() < 0.5,
        });
      }
      return out;
    }

    /** 碎片的抛体：朝外飞 → 阻力刹车 → 一点重力，自转同时减速。 */
    function stepShards(shards: Shard[], dt: number) {
      const drag = Math.exp(-SHARD_DRAG * dt);
      for (const s of shards) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= drag;
        s.vy = s.vy * drag + 230 * dt;
        s.rot += s.spin * dt;
        s.spin *= drag;
      }
    }

    /**
     * 水面上躺着：长轴顺着浪的切线，羽面摊平（phi → 0 才看得见整片羽面）。
     *
     * 贴水高度必须和 stepFeathers 里的 restY 用同一个公式（含 FEATHER_SINK）——
     * 这条路径是「减少动态效果」下**唯一**的落水摆法，漏一个常数整片羽毛就立在水面上。
     */
    function restOnSea(f: FallFeather) {
      const { s, Wpx } = featherSize(f);
      f.phase = 'floating';
      f.depth = 0.1 + rnd() * 0.8;
      f.x = (0.03 + rnd() * 0.9) * (w / s);
      f.settle = SETTLE_SECONDS;
      f.hovered = 0;
      f.hoverFor = Number.POSITIVE_INFINITY;
      f.life = 0;
      f.shards = [];
      f.phi = 0;
      f.phid = 0;
      f.om = 0;
      f.bend = 0;
      f.bendd = 0;
      f.th = Math.atan(seaSurfaceSlope(f.x * s, f.depth, 0, h));
      f.settleFromTh = f.th;
      f.settleFromPhi = 0;
      f.y =
        (seaSurfaceY(f.x * s, f.depth, 0, h) + Wpx * FEATHER_SINK - Wpx * f.vaneMaxY) / s;
      f.settleFromY = f.y;
    }

    /** 把羽毛撒在水线以上。世界的 vh/vw 逐根不同（z 不同），所以逐根算。 */
    function scatter() {
      for (const f of feathers) {
        const s = pxPerMeter(f);
        f.phase = 'falling';
        f.x = rnd() * (w / s);
        f.y = -0.05 * (h / s) + rnd() * 0.6 * (h / s);
        f.settle = 0;
        f.hovered = 0;
        f.life = 0;
      f.shards = [];
      }
    }

    /**
     * 预热：只为把 th / phi / om / phid 推进到各自的极限环。
     * 落到底部的直接搬回顶部 —— 这一步在撒点之前，位置随后会被 scatter() 覆盖。
     */
    function warmUp() {
      const steps = Math.round(WARMUP_SECONDS / (1 / 180));
      const wind = tuneNow().wind * 0.78;
      for (let i = 0; i < steps; i += 1) {
        for (const f of feathers) {
          stepFeather(f, 1 / 180, wind, 0);
          const vh = h / pxPerMeter(f);
          if (f.y > vh * 0.98) f.y = -0.05 * vh;
        }
      }
    }

    function reseed() {
      feathers.length = 0;
      acc = 0;
      simTime = 0;
      appliedMass = tuneNow().massScale;
      for (let i = 0; i < tuneNow().count; i += 1) feathers.push(makeFeather());
      if (reducedMotion.matches) {
        for (const f of feathers) restOnSea(f);
        return;
      }
      warmUp();
      scatter();
    }

    /**
     * 面板改了参数之后把状态对齐。每帧开头调一次，比较都是整数/浮点直比 ——
     * 不相等才动手，所以平时是三次比较的开销。
     */
    function syncTuning() {
      const tune = tuneNow();
      if (tune.massScale !== appliedMass) {
        appliedMass = tune.massScale;
        // 读的是基准值，重复套不会叠乘；已经在空中的羽毛当场换手感。
        for (const f of feathers) setFeatherMassScale(f, appliedMass);
      }
      // 数量：多的从视口上方飘进来，少的直接减掉，不重排其它羽毛。
      if (tune.count > feathers.length) {
        while (feathers.length < tune.count) {
          const f = makeFeather();
          respawn(f);
          feathers.push(f);
        }
      } else if (tune.count < feathers.length) {
        feathers.length = tune.count;
      }
    }

    /** 物理步长。时间流速很低时必须把步长一起缩小，否则一帧推进不了一整步。 */
    function physicsStep(): number {
      return Math.min(PHYSICS_DT_MAX, tuneNow().timeScale / 60);
    }

    // ── 尺寸 ────────────────────────────────────────────────────────────────
    let boatW = 0;
    let boatH = 0;

    /**
     * 首屏文字块的左沿与下沿（相对海层，CSS 像素）。
     *
     * 帆船要从文字左边起航，所以这两条线就是航线的左端点与船的纵向下限。
     * 【左沿】必须是**整层里的绝对位置**：`.hero-content` 的 offsetParent 就是它外层的
     * `.home-stage__copy`（absolute + inset:0，本身又是居中 1140px 的 .home-container），
     * 而 flex 子项正好落在那个容器内容区的左端 —— offsetLeft 只剩容器内距那十几像素，
     * 容器居中让出的几百像素全丢了，船于是贴着屏幕最左边开。改用两层 rect 相减：文字层
     * 与整层挂在同一个未变形的祖先下（镜头推进只动 `.hero-sea`），差值就是文字的真实左沿。
     * 【下沿】仍用 offset*：五段文字在入场动画里带着 translateY，量 rect 会把动画的位移
     * 当成排版位置（船会被判到错的一行）；offset* 是排版值，不受 transform 影响。
     */
    const copyBox = { left: 0, bottom: 0 };

    function measureCopy() {
      const copy = root!.closest<HTMLElement>('.home-stage')?.querySelector<HTMLElement>('.hero-content');
      if (!copy) return;
      const layer = root!.closest<HTMLElement>('.home-stage__viewport');
      const box = copy.getBoundingClientRect();
      // 卡片视图（矮视口）里这层是 display:none，量到的是全 0 的空盒 —— 别拿它覆盖上次的值。
      if (box.width === 0 && box.height === 0) return;
      if (layer) {
        copyBox.left = Math.max(0, box.left - layer.getBoundingClientRect().left);
      }
      const last = copy.lastElementChild as HTMLElement | null;
      copyBox.bottom = copy.offsetTop + (last ? last.offsetTop + last.offsetHeight : copy.offsetHeight);
    }

    function measureBoat() {
      // 量之前先摘掉上一帧的旋转/缩放：rect 是**变换后**的包围盒，横摇会把它量胖一圈，
      // 而左舷对齐文字靠的就是这个宽度 —— 量胖多少，船就偏多少。
      const prev = boatEl.style.transform;
      boatEl.style.transform = 'none';
      const rect = boatEl.getBoundingClientRect();
      boatEl.style.transform = prev;
      if (rect.width <= 0 || rect.height <= 0) return;
      boatW = rect.width;
      boatH = rect.height;
      // 旋转中心必须落在水线上，否则横摇会把整条船平移出去。
      boatEl.style.transformOrigin =
        `50% ${((BOAT_VIEW.waterline / BOAT_VIEW.height) * 100).toFixed(2)}%`;
    }

    /**
     * 行程进度。一分钟才重算一次 —— 位置一天才动一档，每帧 new Date() 是白费；
     * 卡在一分钟上也保证零点开着页面时，最迟一分钟内船就挪到位。
     */
    let voyageAt = 0;
    let voyageProgress = 0;
    function voyageNow(): number {
      const wall = Date.now();
      if (wall - voyageAt > 60_000) {
        voyageAt = wall;
        voyageProgress = sailboatVoyageProgress(wall);
      }
      return voyageProgress;
    }

    function resize() {
      const rect = root!.getBoundingClientRect();
      const nw = Math.max(1, Math.round(rect.width));
      const nh = Math.max(1, Math.round(rect.height));
      const first = w === 0;
      const oldW = w;
      const oldH = h;
      const oldPpm = ppm;
      w = nw;
      h = nh;
      // 视口高度决定羽毛的观感大小；窄屏上按宽度兜底，免得羽毛大得只剩两三根。
      ppm = Math.min(h / FEATHER_WORLD_H, w / FEATHER_MIN_WORLD_W);

      for (const canvas of [waterEl, featherEl]) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      // 入场动画用 translate 属性、脚本写 transform —— 两者互不覆盖。若这里也写
      // translate，CSS 动画一结束就会把海层顶回原位（山景那边踩过同一个坑）。
      root!.style.setProperty('--hero-horizon', `${(h * SEA_HORIZON_RATIO).toFixed(1)}px`);

      buildFill();
      measureBoat();
      measureCopy();

      if (first) {
        reseed();
      } else if (oldPpm > 0) {
        // 转屏 / 拖窗口：保持「占屏比例」不变，别重排也别让满屏羽毛同时瞬移。
        // （羽色不必重建：色标与尺寸无关，只有碎羽那两份羽面单位的渐变随主题走。）
        const kx = (w * oldPpm) / (oldW * ppm);
        const ky = (h * oldPpm) / (oldH * ppm);
        for (const f of feathers) {
          f.x *= kx;
          f.y *= ky;
          f.settleFromY *= ky;
        }
      }
    }

    // ── 风场 ────────────────────────────────────────────────────────────────
    // 多个正弦叠加，不是随机抖动：随机抖动在高频上像电噪声，羽毛会"抽搐"。
    const wind = { x: 0, y: 0 };

    function windAt(x: number) {
      const W = tuneNow().wind;
      const a = Math.sin(x * 0.85 + simTime * 0.5);
      const b = Math.sin(x * 0.31 - simTime * 0.33 + 1.7);
      const c = Math.sin(x * 1.7 + simTime * 1.85 + 0.6);
      wind.x = W * (0.78 + 0.26 * a + 0.18 * b) + W * 0.28 * c;
      wind.y = W * 0.16 * Math.sin(simTime * 1.1 + x * 1.3);
      return wind;
    }

    /** 物理推进：固定步长，只推进「在下落」的羽毛。 */
    function simulate(dt: number) {
      simTime += dt;
      for (const f of feathers) {
        if (f.phase !== 'falling') continue;
        const wnd = windAt(f.x);
        stepFeather(f, dt, wnd.x, wnd.y);
      }
    }

    /**
     * 落水 / 悬停 / 淡出 / 重生。**用真实时间**：慢放是给下落用的，不是让羽毛在水面
     * 上趴半分钟。
     */
    function stepFeathers(dt: number) {
      for (const f of feathers) {
        const { s, Lpx, Wpx } = featherSize(f);

        if (f.dead) {
          respawn(f);
          continue;
        }

        if (f.phase === 'falling') {
          // 横向飘出画幅就绕回另一侧。绕点在画幅之外，看不见这次跳。
          if (f.x * s > w + Lpx * 2) f.x = (-Lpx * 2) / s;
          else if (f.x * s < -Lpx * 2) f.x = (w + Lpx * 2) / s;

          const px = f.x * s;
          const py = f.y * s;
          const depth = clamp01((py / h - SEA_HORIZON_RATIO) / (1 - SEA_HORIZON_RATIO));
          const surface = seaSurfaceY(px, depth, now, h);

          // 先用「羽轴半长 + 羽面最大半幅 + 弯曲能伸出去的那一截」这个上界便宜地筛：
          // 还在天上的羽毛一次乘法就跳过，不必逐点算。（|x − CENTER| 的最大值就是 CENTER
          // 本身：羽根在 x=0。）
          if (py + Lpx * CENTER + Wpx * f.vaneMaxAbs + Lpx * BEND_MAX * 0.5 < surface) continue;

          // 过了上界才逐点求真实的最低点。姿态取**画出来的那个**（含刚性滞后与羽尖弯曲），
          // 否则判定用的姿态和眼睛看到的对不上，就成了「看着还没碰到水就停住」。
          const yScale = featherWidthScale(f, Wpx);
          const lowest = downwardExtent(f.contactPts, Lpx, yScale, f.th + featherLag(f), f.bend);
          if (py + lowest < surface) continue;

          // 触海：钉在这一行水面上。⚠️ **不要把 f.y 直接设成水面高度** —— 那是一次
          // 半身长的瞬跳，正是「触海瞬间顿一下、突然翻个面」的来源。保留落点，
          // 让下面的归位把它平滑躺到水面上。
          f.phase = 'floating';
          f.depth = depth;
          f.settle = 0;
          f.settleFromTh = f.th;
          f.settleFromPhi = f.phi;
          f.settleFromY = f.y;
          f.settleFromBend = f.bend;
          f.hovered = 0;
          // 总时长取「面板均值 ± 抖动」，碎羽飞行时长在这里冻结（拖着滑杆时已经炸开的
          // 碎片不会中途变速），悬停永远是余量。
          f.shatterFor = tuneNow().shardSeconds;
          const total = tuneNow().landedSeconds + (rnd() - 0.5) * LANDED_SPREAD;
          f.hoverFor = Math.max(0, total - SETTLE_SECONDS - f.shatterFor);
          continue;
        }

        // 浮在水面：顺流很慢，越近的漂得稍快。
        f.x += ((2 + 5 * f.depth) * dt) / s;
        const px = f.x * s;
        const surface = seaSurfaceY(px, f.depth, now, h);
        const slope = seaSurfaceSlope(px, f.depth, now, h);
        // 贴水：羽面摊平（φ=0）时下缘**沉到水线以下** `FEATHER_SINK` 个羽面半宽 ——
        // 用轮廓的真实最外沿，不用「半宽 ×(1+rL)/2」那种估法。
        // ⚠️ 沉一截就是「浸润」的全部来源：下缘正好落在水面时，羽毛与水只在一个点上相切，
        // 看起来像立在水面上。羽面本身仍是原样整片画在水面之上（不换画法、不罩水色），
        // 所以这一截深度是唯一读得出「在水里」的东西 —— 别把它调回 0。
        const restY = (surface + Wpx * FEATHER_SINK - Wpx * f.vaneMaxY) / s;

        if (f.phase === 'floating') {
          // 归位一次走完（短路径 + smoothstep），不是每帧往目标插值 ——
          // 插值的头一帧就是急转，看起来就是「突然翻了个面」。
          f.settle = Math.min(SETTLE_SECONDS, f.settle + dt);
          const e = smoothstep(0, 1, f.settle / SETTLE_SECONDS);
          const thTarget = Math.atan(slope);
          f.th = f.settleFromTh + angularDelta(thTarget, f.settleFromTh) * e;
          f.phi = f.settleFromPhi * (1 - e);
          // 羽面躺平的同时把羽尖弯曲也放直：水面上的羽毛是被水托着的，不该还翘着尾。
          f.bend = f.settleFromBend * (1 - e);
          f.bendd = 0;
          f.y = f.settleFromY + (restY - f.settleFromY) * e;

          // 悬停计时从归位结束才算：否则「悬停 X 秒」里有 1.3 秒还在翻身。
          if (f.settle >= SETTLE_SECONDS) f.hovered += dt;
          if (f.hovered >= f.hoverFor || px > w + 60) {
            f.phase = 'shattering';
            f.life = 0;
            f.shards = makeShards(Lpx, Wpx);
          }
          continue;
        }

        // shattering：羽面拆成碎羽飞散、缩小、化掉。碎片是屏幕空间的东西，
        // 只活 f.shatterFor 秒，所以这里不做水面交互。
        f.life = Math.min(1, f.life + dt / Math.max(0.1, f.shatterFor));
        stepShards(f.shards, dt);
        if (f.life >= 1) respawn(f);
      }
    }

    // ── 绘制 ────────────────────────────────────────────────────────────────
    function paintWater(t: number) {
      if (!waterFill) return;
      const ctx = wctx!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // 岸线每帧只采样一次，水面与沙滩共用这一份（见 beachShore 的声明）。
      const far = seaRowY(0, h);
      const span = Math.max(1, h - far);
      const yAt = (i: number) => far + (span * i) / BEACH_STEPS;
      for (let i = 0; i <= BEACH_STEPS; i += 1) beachShore[i] = beachShoreX(yAt(i), w, h, t);
      const x0 = beachShore[0];

      // 水**只铺到岸线**：沙滩是陆，水面在它右边就不存在了。这一裁是必须的 ——
      // 远处水线本身有 ±6px 的起伏，不裁就会在沙滩上露出薄薄一条水，那正是
      // 「沙滩跟着海一起上下起伏」的来源（沙的上沿是静止的，水在那条线上鼓出来）。
      ctx.beginPath();
      ctx.moveTo(0, h);
      for (let i = 0; i <= samples; i += 1) {
        const x = (i / samples) * x0;
        ctx.lineTo(x, seaSurfaceY(x, 0, t, h));
      }
      for (let i = 1; i <= BEACH_STEPS; i += 1) ctx.lineTo(beachShore[i], yAt(i));
      ctx.closePath();
      ctx.fillStyle = waterFill;
      ctx.fill();

      ctx.strokeStyle = colors.crest;
      ctx.lineCap = 'round';
      for (const crest of CRESTS) {
        ctx.globalAlpha = crest.alpha;
        ctx.lineWidth = crest.width;
        ctx.beginPath();
        for (let i = 0; i <= samples; i += 1) {
          const x = (i / samples) * w;
          const y = seaSurfaceY(x, crest.depth, t, h);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      paintBeach(t);
    }

    /**
     * 沙滩。画在海水之上、羽毛之下 —— 沙是画面里最近的一片地，岸线把水挡在左边。
     *
     * 岸线是近竖线（见 home-sea.ts 的 beachShoreX），所以「水拍沙滩」在这里是**横向**
     * 的：水从右边涌上来一截、再退回去。五层都读同一个岸线与同一个相位 —— 谁自己算
     * 一份，泡沫就会飘在沙上、或者水涌上来了泡沫还留在外面。
     *
     * ⚠️ **沙的上沿是静止的**（seaRowY(0, h)）。陆地不会跟着浪上下起伏；写成
     * seaSurfaceY(x, 0, t) 的话整片沙滩会随浪起伏 ±5px —— 一条 300px 宽的地平线
     * 上下抽动，一眼就看得出来。
     */
    function paintBeach(t: number) {
      if (!sandFill) return;
      const ctx = wctx!;
      const far = seaRowY(0, h);
      const span = Math.max(1, h - far);
      const yAt = (i: number) => far + (span * i) / BEACH_STEPS;
      /** 沿滩的归一化位置：0 = 远处水线，1 = 画面底。泡沫的粗细、碎浪的距离都跟着透视缩。 */
      const uAt = (i: number) => i / BEACH_STEPS;

      const shore = beachShore;
      const x0 = shore[0];
      // 沙的上沿：静止、并比水线高一线（见 BEACH_TOP_LIFT）。岸线在 y < 水线 那一段
      // 是常数（beachShoreX 把 u 夹在 0），所以上沿那 6px 的左边仍是 x0，是个直角。
      const topY = far - BEACH_TOP_LIFT;

      // ① 干沙：上沿是**静止**的水线（不是浪线），左沿是岸线，右、下铺出画幅。
      ctx.beginPath();
      ctx.moveTo(x0, topY);
      ctx.lineTo(w, topY);
      ctx.lineTo(w, h);
      for (let i = BEACH_STEPS; i >= 1; i -= 1) ctx.lineTo(shore[i], yAt(i));
      ctx.closePath();
      ctx.fillStyle = sandFill;
      ctx.fill();

      /** 从岸线往沙里推 `inward(i)` 像素的一条带子（i 是沿滩的第几段）。 */
      const band = (inward: (i: number) => number) => {
        ctx.beginPath();
        for (let i = 0; i <= BEACH_STEPS; i += 1) {
          if (i === 0) ctx.moveTo(shore[0], yAt(0));
          else ctx.lineTo(shore[i], yAt(i));
        }
        for (let i = BEACH_STEPS; i >= 0; i -= 1) ctx.lineTo(shore[i] + inward(i), yAt(i));
        ctx.closePath();
      };

      /** 涌退进度 0..1。薄水、泡沫、湿沙全按它给宽度 —— 三样必须同步。 */
      const push = (i: number, lag = 0) => (1 + beachSwash(yAt(i), t - lag)) / 2;

      const wetW = Math.min(BEACH_WET_W, w * 0.06);
      const washW = Math.min(BEACH_WASH_W, w * 0.05) * 0.3;

      // ② 浅滩：水一侧铺出去的一层更浅的水，近岸越来越浅 —— 没有它，岸边那一截
      // 还是深蓝的，泡沫就浮在「深水」上。用一条横向渐变而不是叠色带：色带每一道
      // 都是 2% 的台阶，叠七八道之后在深蓝上仍读得出竖条（Mach band），渐变才是干净的。
      // 渐变按岸线的中位横坐标摆（岸线本身随潮涌左右 ±10px），端头是透明的，
      // 所以这两三像素的错位看不出来。
      const shallows = Math.min(BEACH_SHALLOW_W, w * 0.16);
      let shoreMid = 0;
      for (let i = 0; i <= BEACH_STEPS; i += 1) shoreMid += shore[i];
      shoreMid /= BEACH_STEPS + 1;
      const shallowFill = wctx!.createLinearGradient(shoreMid - shallows, 0, shoreMid, 0);
      const a = colors.beach.shallowAlpha;
      shallowFill.addColorStop(0, css(colors.beach.shallow, 0));
      shallowFill.addColorStop(0.35, css(colors.beach.shallow, a * 0.24));
      shallowFill.addColorStop(0.7, css(colors.beach.shallow, a * 0.59));
      shallowFill.addColorStop(1, css(colors.beach.shallow, a));
      band(() => -shallows);
      ctx.fillStyle = shallowFill;
      ctx.fill();

      // ③ 湿沙带：宽度吃「滞后一点」的相位。硬边留着 —— 湿沙与干沙之间那道边界正是
      // 潮线本来的样子，做渐变反而糊。边沿再叠一点高频起伏：一点没有就成了矢量图形的
      // 平行色带，加 4% 的抖动就够读成一条潮线。
      band(
        (i) =>
          wetW *
          (0.34 + 0.66 * push(i, BEACH_WET_LAG)) *
          (0.94 + 0.06 * Math.sin(yAt(i) * 0.021 + 1.3)) *
          (1 + 0.04 * Math.sin(yAt(i) * 0.13 + 2)),
      );
      ctx.fillStyle = colors.beach.wet;
      ctx.fill();

      // ④ 薄水：贴着岸线那一线水膜。**不能宽**：真实的退水在湿沙上只是一层透明的
      // 薄膜，画成一条宽色带就成了一块薄荷色的贴纸。亮的是泡沫，不是水本身。
      band((i) => washW * push(i) ** 1.4);
      ctx.fillStyle = colors.beach.wash;
      ctx.fill();

      // ⑤⑥ 水线的湿边与泡沫：逐段给透明度与粗细。
      // 一整条固定亮度的白线看着像描边 —— **必须分成两件事**：
      //   ⑤ 湿边 —— 细、淡、不断。水与沙之间确实有这么一道反光，但它只负责分界。
      //   ⑥ 泡沫 —— 成片出现、成片消失，宽度跟着涌退走。一条不喘气的白边就是
      //      「交界处那道不自然的白线」。
      ctx.lineCap = 'round';
      ctx.strokeStyle = colors.beach.surf;
      for (let i = 0; i < BEACH_STEPS; i += 1) {
        const ya = yAt(i);
        const yb = yAt(i + 1);
        // 透视：远处的水边本来就细。
        const perspective = 0.42 + 0.58 * ((i + 0.5) / BEACH_STEPS);
        const p = (1 + beachSwash((ya + yb) / 2, t)) / 2;

        // ⑤ 湿边：alpha 压在 0.3 以下，水色本身就能说明「这里是水」。
        ctx.globalAlpha = (0.1 + 0.2 * p) * perspective;
        ctx.lineWidth = 1.2 * perspective;
        ctx.beginPath();
        ctx.moveTo(shore[i], ya);
        ctx.lineTo(shore[i + 1], yb);
        ctx.stroke();

        // ⑥ 泡沫：**不断线，也不均匀**。两个频率相乘 —— 快的那个决定「碎成多长一段」
        //    （波长约 140px），慢的那个让整条岸线一阵一阵地有精神（约 480px）。
        //    两边都留一点底（0.45 / 0.55），泡沫就永远在水线上、但厚薄差四倍：
        //    做成阈值开关会在某几秒里一条不剩（看起来像泡沫被关掉了），
        //    做成固定值又是那道「不自然的白线」。
        const patch = 0.5 + 0.5 * Math.sin(ya * 0.045 - t * 1.35 + 1.1);
        const mood = 0.55 + 0.45 * Math.sin(ya * 0.013 + t * 0.5);
        const strength = (0.45 + 0.55 * patch) * (0.55 + 0.45 * mood);
        ctx.globalAlpha = (0.1 + 0.5 * p) * strength;
        ctx.lineWidth = (2 + 14 * p * strength) * perspective;
        ctx.beginPath();
        ctx.moveTo(shore[i] + 2 * p, ya);
        ctx.lineTo(shore[i + 1] + 2 * p, yb);
        ctx.stroke();
      }

      // ⑦ 水里的碎浪：比岸线更早涌上来的那几道留下的白，越远越淡。
      // 两个频率叠在一起：低频（beachSwash）决定「这一阵哪儿在碎」，高频决定碎成多长
      // 一小段 —— 只用低频时，那几道会变成贴着岸线的长直白线，读起来像划痕。
      // 端头用圆头：方头一段一段排下来像「虚线」，圆头才是一团泡沫。
      ctx.lineCap = 'round';
      for (let k = 0; k < BEACH_SURF_OFFSETS.length; k += 1) {
        ctx.lineWidth = 3.6 - k * 0.5;
        for (let i = 0; i < BEACH_STEPS; i += 1) {
          const ya = yAt(i);
          const yb = yAt(i + 1);
          const gate = Math.sin(ya * 0.055 - t * 1.2 + k * 2.3) + 0.75 * Math.sin(ya * 0.017 + t * 0.6 + k * 1.3);
          if (gate < 0.25) continue;
          const crest = 0.5 + 0.5 * beachSwash(ya, t - 0.7 * (k + 1));
          const alpha =
            (0.46 - k * 0.1) * crest ** 2 * (0.45 + 0.55 * uAt(i)) * (0.35 + 0.65 * (gate - 0.25) ** 0.5);
          if (alpha < 0.05) continue;
          // 距离按透视缩，再叠一点摆动：几道碎浪不会平行得像尺子画的。
          const swing = 1 + 0.16 * Math.sin(ya * 0.035 + k * 1.7 + t * 0.35);
          const gap = BEACH_SURF_OFFSETS[k] * (0.45 + 0.55 * uAt(i)) * swing;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.moveTo(shore[i] - gap, ya);
          ctx.lineTo(shore[i + 1] - gap, yb);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
      ctx.lineCap = 'butt';
    }

    /**
     * 一片羽毛。局部坐标：x 沿羽轴 0（羽根）→ 1（羽尖），y 横向 ±羽面半宽。
     *
     * 旋转中心在**质心**（羽长的 0.56 处），不是羽根。羽轴的静态弯曲烘焙在几何里，
     * 随姿态变化的柔性部分是 `f.bend`（羽尖弯曲）—— 羽面、羽枝、羽轴**全部**走同一个
     * `vaneBend` 映射，所以三者永远贴着同一片弯面，不会出现「羽枝戳出羽面」。
     *
     * 羽毛**整片盖在水面之上**：落水之后不换画法、不罩水色、不画水线或暗影，羽面把下面
     * 的水完全挡住 —— 「进了水」只由位置表达：它比相切时沉下去一截（FEATHER_SINK）。
     *
     * ⚠️ 这里**不许出现 ctx.transform 剪切**。早先版本用 `y' = y + bend·x` 那种线性剪切
     * 做羽尖滞后，会把整片羽毛压成平行四边形（旋转时一眼看得出被斜着拉扯）。现在的弯曲
     * 是逐点的「横截面绕局部切线转 + 羽轴积分成弧」，每个横截面只做刚性转+移；
     * 由 tests/unit/feather-physics.test.ts 里 vaneBend 那几条契约守着。
     */
    function drawFeather(f: FallFeather, px: number, py: number, Lpx: number, Wpx: number, alpha: number) {
      if (!f.outline.length) return;
      const ctx = fctx!;
      // 羽面绕羽轴滚转时，正交投影下的横向尺寸就是 cos φ：**带符号**、连续过零，
      // 所以翻面那一刻没有跳变。
      const yScale = featherWidthScale(f, Wpx);
      const flip = yScale < 0;
      const sq = featherSquash(f);
      // 侧对气流时羽面受光少，自然变暗。
      const shade = 0.86 + 0.14 * sq;
      // 整片羽毛绕质心轻微滞后于自身摆动 —— 刚性旋转，不产生任何形变。
      const th = f.th + featherLag(f);
      const bend = f.bend;
      const palette = flip ? f.backStops : f.frontStops;
      if (!palette.length) return;

      // 渐变改在屏幕像素里建：羽面弯了以后不再有「羽面单位 + scale」这层变换，
      // 缓存的渐变对象用不上；色标是常量，所以每帧只新建渐变对象本身（十根羽毛）。
      const grad = ctx.createLinearGradient(0, -f.rL * yScale, 0, yScale);
      for (const [offset, color] of palette) grad.addColorStop(offset, color);

      /** 把一条羽面单位的闭合轮廓按当前弯曲铺进当前路径（坐标 = 相对质心的像素）。 */
      const traceVane = () => {
        ctx.beginPath();
        for (let i = 0; i < f.outline.length; i += 1) {
          vaneBend(point, f.outline[i][0], f.outline[i][1], bend, Lpx, yScale);
          if (i === 0) ctx.moveTo(point[0], point[1]);
          else ctx.lineTo(point[0], point[1]);
        }
        ctx.closePath();
      };

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(th);

      if (Math.abs(yScale) > 0.3) {
        // 柔光：整体外扩一圈白，让羽边化进背景，而不是切出一条硬边。
        ctx.save();
        ctx.scale(1.015, 1.18);
        ctx.globalAlpha = alpha * 0.13;
        ctx.fillStyle = '#ffffff';
        traceVane();
        ctx.fill();
        ctx.restore();

        // 羽面
        ctx.globalAlpha = alpha * shade;
        ctx.fillStyle = grad;
        traceVane();
        ctx.fill();
      }

      // 羽枝：同一套弯曲映射，一次性描边。
      // 线宽在局部像素里给（旋转不改长度），约等于旧实现里 0.005 个羽面单位。
      const barbs = Lpx > 90 ? f.barbsDense : Lpx > 48 ? f.barbsMid : f.barbsLite;
      if (Math.abs(yScale) > 1 && barbs.length) {
        ctx.globalAlpha = alpha * (flip ? 0.2 : 0.26);
        ctx.strokeStyle = colors.feather.barbs;
        ctx.lineWidth = Math.max(0.4, 0.005 * Lpx);
        ctx.beginPath();
        for (const [x0, y0, x1, y1] of barbs) {
          vaneBend(point, x0, y0, bend, Lpx, yScale);
          ctx.moveTo(point[0], point[1]);
          vaneBend(point, x1, y1, bend, Lpx, yScale);
          ctx.lineTo(point[0], point[1]);
        }
        ctx.stroke();
      }

      // 羽轴 + 裸露的羽根：沿弯曲的中心线分段，线宽递减。
      // 侧对镜头时羽面几乎透明，羽轴要跟着淡出，否则会变成悬空的细棍。
      ctx.globalAlpha = alpha * 0.3 * (0.3 + 0.7 * sq);
      ctx.strokeStyle = flip ? colors.feather.rachisBack : colors.feather.rachisFront;
      ctx.lineCap = 'round';
      for (const [u0, u1, width] of RACHIS_SEGMENTS) {
        // 中间再取一个点，让羽轴真的顺着弯走，而不是一根直线跨过整段。
        ctx.lineWidth = Math.max(0.5, width * Lpx);
        ctx.beginPath();
        for (const [i, u] of [u0, (u0 + u1) / 2, u1].entries()) {
          vaneBend(point, u, f.cyAt(u), bend, Lpx, yScale);
          if (i === 0) ctx.moveTo(point[0], point[1]);
          else ctx.lineTo(point[0], point[1]);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    /**
     * 碎羽飞散。碎片的形状就是这根羽毛自己的羽面路径缩下来，所以不需要额外的精灵；
     * 12 片一次 fill 也只是 12 次填充。
     */
    function paintShards(
      ctx: CanvasRenderingContext2D,
      f: FallFeather,
      px: number,
      py: number,
      Lpx: number,
      Wpx: number,
      depthAlpha: number,
    ) {
      if (!f.vane) return;
      const t = f.life;
      // 羽面本体在最开始 18% 里退场：碎片刚炸开时还盖着它，否则会「啪」地跳一下。
      if (t < 0.18) {
        drawFeather(f, px, py, Lpx, Wpx, depthAlpha * (1 - smoothstep(0, 0.18, t)));
      }
      // 整体淡出用 smoothstep 的补：前 10% 保持实心，之后快速化掉。
      const fadeOut = 1 - smoothstep(0.1, 1, t);
      if (fadeOut <= 0.02) return;
      const shrink = 1 - 0.35 * t;
      const front = f.gradFront;
      const back = f.gradBack;
      ctx.save();
      for (const s of f.shards) {
        const grad = s.back ? back : front;
        if (!grad) continue;
        ctx.save();
        ctx.globalAlpha = depthAlpha * s.alpha * fadeOut;
        ctx.translate(px + s.x, py + s.y);
        ctx.rotate(s.rot);
        ctx.scale(Lpx * s.scale * shrink, Wpx * s.scale * s.squash * shrink);
        ctx.translate(-CENTER, 0);
        ctx.fillStyle = grad;
        ctx.fill(f.vane);
        ctx.restore();
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    function paintFeathers() {
      const ctx = fctx!;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      for (const f of feathers) {
        const { s, Lpx, Wpx } = featherSize(f);
        const px = f.x * s;
        const py = f.y * s;
        // 假景深：越远的越淡。
        const depthAlpha = clamp(lerp(0.55, 1, (2.1 - f.z) / 1.32), 0.5, 1);
        // 碎羽会飞出这根羽毛原来的包围盒，所以碎裂这段不做裁剪。
        if (f.phase === 'shattering') {
          paintShards(ctx, f, px, py, Lpx, Wpx, depthAlpha);
          continue;
        }
        if (px < -Lpx * 2 || px > w + Lpx * 2 || py < -Lpx * 2 || py > h + Lpx * 2) continue;
        // 羽毛整片盖在水面之上：不裁、不罩水色、不画水线或压痕 —— 水下的那一截靠位置
        // 本身表达（见 FEATHER_SINK）。
        drawFeather(f, px, py, Lpx, Wpx, depthAlpha);
      }
      ctx.globalAlpha = 1;
    }

    /**
     * 帆船：横向位置是**日期的函数**，纵向位置由首屏文字的下沿决定。
     *
     * 【横向】起航日贴着文字左沿，2027-06-07 驶到海与沙滩的交界处，中间按日历线性推进
     * （见 home-sea.ts 的 SAILBOAT_VOYAGE）。左端点是**量出来的**文字左沿，不是写死的
     * 百分比：容器在宽屏是居中的 1140px、窄屏是满宽 16px 内距，同一个比例对不齐两种版面。
     *
     * 【纵向】船比文字靠下多少由文字块的下沿算：桅顶（船里最高的墨）必须留在文字下面，
     * 否则船会从「开始探索」按钮后面冒出来。这个 y 再反推成水面行深，船才真正踩在那一行
     * 浪上。宽屏上文字压得很低（五行 + 大字号），所以船通常落在近处的浪里 —— 那是构图，
     * 不是 bug。
     */
    function paintBoat(t: number) {
      if (boatW === 0) measureBoat();
      if (boatW === 0) return;
      const a = anchorRef.current;
      const half = (boatW * a.scale) / 2;

      // 纵向：桅顶要压在文字下沿之下。船顶在 viewBox 的 y=18、水线 138，也就是高出
      // 水面 (138−18)/160 个画高；再叠上浪能把船顶起来的那一截（三正弦振幅之和 15.2）。
      const mastAbove = boatH * a.scale * BOAT_MAST_RATIO;
      const needRow = copyBox.bottom + BOAT_TEXT_GAP + mastAbove + BOAT_WAVE_MARGIN;
      // 但舷底不许越过画面下沿：矮窗口里文字几乎填满一屏，行深顶到头就停 ——
      // 宁可桅顶贴着文字，也不能把船身裁掉一条（裁掉的船看起来就是坏的）。
      const deepest = seaDepthAtY(h - BOAT_FOOT_GAP, h);
      const depth = Math.min(deepest, Math.max(SAILBOAT_DEPTH, seaDepthAtY(needRow, h)));
      // 行深用**基准行**（不含波动）取岸线：用带浪的 y 去取，船的右舷界限会随浪左右抖。
      const rowY = seaRowY(depth, h);

      // 横向：文字左沿（船的**左舷墨迹**对齐它）→ 岸线（右舷留 BOAT_BEACH_GAP 的水面）。
      // 画框左边还有 BOAT_HULL_INSET 那么多空白，不抵掉它船会比文字多缩进一小段。
      // 夹的是**静息岸线**，不是带涌退的那条 —— 用后者船会跟着浪左右抽动。
      const hullLead = boatW * a.scale * BOAT_HULL_INSET;
      const end = Math.max(half, beachShoreBaseX(rowY, w, h) - half - BOAT_BEACH_GAP);
      const start = Math.max(half - hullLead, copyBox.left + half - hullLead);
      const bx = a.pinned
        ? Math.min(a.x * w, end)
        : start + (end - start) * voyageNow();

      const by = seaSurfaceY(bx, depth, t, h);
      const tilt = Math.atan(seaSurfaceSlope(bx, depth, t, h)) * BOAT_TILT_GAIN;
      const heave = Math.sin(t * 0.55 + 1.2) * BOAT_HEAVE;
      const left = bx - half;
      const top = by + heave - boatH * a.scale * (BOAT_VIEW.waterline / BOAT_VIEW.height);
      boatEl.style.transform =
        `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0) ` +
        `rotate(${((tilt * 180) / Math.PI).toFixed(2)}deg) scale(${a.scale})`;
    }

    // ── 镜头推进 ────────────────────────────────────────────────────────────
    let push = 0;
    let pushTarget = 0;
    let pushFrom = 0;
    let pushStart = -Infinity;

    function applyPush() {
      const scale = 1 + push * LENS_SCALE;
      root!.style.transform =
        `translate3d(0, ${(push * LENS_DROP).toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    }

    function syncPush() {
      const next = stage?.classList.contains('is-expanded') ? 1 : 0;
      expanded = next === 1;
      if (next === pushTarget) return;
      pushFrom = push;
      pushTarget = next;
      pushStart = performance.now();
      if (reducedMotion.matches) {
        push = next;
        applyPush();
        return;
      }
      schedule();
    }

    function stepPush() {
      if (push === pushTarget) return;
      const p = Math.min(1, (performance.now() - pushStart) / MOTION_MS);
      push = pushFrom + (pushTarget - pushFrom) * easeMotion(p);
      if (p >= 1) push = pushTarget;
      applyPush();
    }

    // ── 循环 ────────────────────────────────────────────────────────────────
    function shouldRun(): boolean {
      if (dispose || !visible || document.hidden || reducedMotion.matches) return false;
      // 卡片视图一旦推进落定就停环：那层已经压暗 + 模糊 10px，没人看得出，白烧电。
      if (expanded && push === pushTarget) return false;
      return true;
    }

    function schedule() {
      if (!raf && shouldRun()) {
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    }

    function paintAll() {
      paintWater(now);
      paintFeathers();
      paintBoat(now);
    }

    function tick(frameTime: number) {
      raf = 0;
      if (!last) last = frameTime;
      // 上限 50ms：标签页切回来、卡片视图退回来时 dt 会是好几秒 —— 不夹住就会瞬移。
      const dt = Math.min(0.05, (frameTime - last) / 1000);
      last = frameTime;
      now += dt;
      stepPush();
      syncTuning();

      // 物理按固定步长推进：累加器吃「真实时间 × 时间流速」，一帧几步由它决定。
      // 掉帧只会多跑几步，不会让轨迹变形 —— 渲染与物理解耦。
      const h = physicsStep();
      acc += dt * tuneNow().timeScale;
      let guard = 0;
      while (acc >= h && guard < 64) {
        simulate(h);
        acc -= h;
        guard += 1;
      }
      // 撞上 guard 说明这一帧已经补不完了：丢掉积压的时间，别让它滚成每帧 64 步。
      if (guard >= 64) acc = 0;

      stepFeathers(dt);
      paintAll();
      if (shouldRun()) raf = requestAnimationFrame(tick);
    }

    // ── 事件 ────────────────────────────────────────────────────────────────
    function onVisibility() {
      if (!document.hidden) schedule();
    }

    function onMotionPreference() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      reseed();
      if (reducedMotion.matches) {
        push = pushTarget;
        applyPush();
      }
      paintAll();
      schedule();
    }

    // 换主题：运行时调色板整个换一份，水面渐变与羽色都要重画（形状不必重建）。
    const themeObserver = new MutationObserver(() => {
      colors = currentPalette();
      buildFill();
      for (const f of feathers) buildGradients(f);
      paintAll();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    const stageObserver = new MutationObserver(syncPush);
    if (stage) stageObserver.observe(stage, { attributes: true, attributeFilter: ['class'] });

    const sizeObserver = new ResizeObserver(() => {
      resize();
      paintAll();
      schedule();
    });
    sizeObserver.observe(root);

    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) schedule();
      else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    });
    intersection.observe(root);

    document.addEventListener('visibilitychange', onVisibility);
    reducedMotion.addEventListener('change', onMotionPreference);

    // ── 起手 ────────────────────────────────────────────────────────────────
    repaintRef.current = () => {
      syncTuning();
      paintAll();
      schedule();
    };
    buildFill();
    resize();
    syncPush();
    root.dataset.seaReady = 'true';
    featherEl.dataset.seaReady = 'true';
    paintAll();
    schedule();

    // 字体换上来之后行高会变，文字块的下沿也跟着变：等字体就绪再量一次，否则船会停在
    // 旧的那一行上（首屏用的是 next/font，swap 之前量到的是回退字体的高度）。
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (dispose) return;
        measureCopy();
        paintAll();
        schedule();
      });
    }

    return () => {
      dispose = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      themeObserver.disconnect();
      stageObserver.disconnect();
      sizeObserver.disconnect();
      intersection.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotion.removeEventListener('change', onMotionPreference);
      delete root.dataset.seaReady;
      delete featherEl.dataset.seaReady;
      root.style.removeProperty('transform');
      root.style.removeProperty('--hero-horizon');
      boatEl.style.removeProperty('transform');
      boatEl.style.removeProperty('transform-origin');
      repaintRef.current = () => {};
    };
  }, []);

  // 改完参数立刻生效：即使循环已经停了（减少动态效果、卡片视图），改数量也要看得见。
  useEffect(() => {
    repaintRef.current();
  }, [tune]);

  return (
    <>
      <div className="hero-sea" ref={rootRef} aria-hidden="true">
        <canvas className="hero-sea__waves" ref={waterRef} />
        {/* 羽毛夹在海与船之间：船永远压在最上面。羽毛是屏幕空间的东西，但它和船真的
            会重叠（落到水线附近时），把船切掉一角比"羽毛在船前面"更难看。 */}
        <canvas className="hero-feathers" ref={featherRef} aria-hidden="true" />
        <svg
          className="hero-sea__boat"
          ref={boatRef}
          viewBox={`0 0 ${BOAT_VIEW.width} ${BOAT_VIEW.height}`}
          aria-hidden="true"
          focusable="false"
        >
          {/* 主帆在桅杆右、前帆在左：两片都带一点鼓起来的弧，别画成直边三角。 */}
          <path d="M63 26C78 56 98 96 96 121L63 121Z" fill="var(--hero-boat-sail)" />
          <path d="M57 34C47 62 44 94 48 121L57 121Z" fill="var(--hero-boat-jib)" />
          <path
            d={MAST_PATH}
            stroke="var(--hero-boat-mast)"
            strokeWidth="2.2"
            strokeLinecap="round"
            fill="none"
          />
          <path d={HULL_PATH} fill="var(--hero-boat-hull)" />
          <path d={DECK_PATH} stroke="var(--hero-boat-trim)" strokeWidth="2" strokeLinecap="round" />
          <path
            d={FOAM_PATH}
            stroke="var(--hero-boat-foam)"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
          />
        </svg>
      </div>
      {showTuner && (
        <HeroFeatherTuner
          value={tune}
          onChange={setTune}
          onReset={() => setTune(FEATHER_TUNE_DEFAULT)}
        />
      )}
    </>
  );
}
