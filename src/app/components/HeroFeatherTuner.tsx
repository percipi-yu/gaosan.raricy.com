'use client';

import { Fragment, useEffect, useState, type ChangeEvent } from 'react';

// ─────────────────────────────────────────────────────────────────────────────
// HeroFeatherTuner —— 首页羽毛的参数控制条
//
// 【怎么打开】参数已经定稿在 FEATHER_TUNE_DEFAULT，首页按那组跑，**面板默认不挂**。
// 要调手感时在地址后面加 `?tune`（例如 `<你的站点>/?tune`），HeroSea 才会把它渲染出来。
// 调好之后把那五个数搬进 FEATHER_TUNE_DEFAULT 即可，面板本身留着不动。
//
// 【为什么需要一个面板】这几个参数只有连续看着调才定得住：下落快慢、翻滚幅度、贴水
// 姿态是同一条时间线上的东西。做成常量就得改代码 → 重启 → 刷新才能比一次。
//
// 【唯一出口】默认值只有 FEATHER_TUNE_DEFAULT 一份；HeroSea 的循环从它初始化。
// 范围与步长也在这里给，别在组件里另写一串 min/max —— 两处不一致时滑杆会跳到边界。
//
// 【存储】只有在 `?tune` 下才读写 localStorage（草稿只属于正在调参的人）。定稿值不该
// 被某台浏览器里的旧草稿盖掉，所以面板没开时完全不碰存储。
// 坏数据一律当没存过 —— 一个 NaN 进了 canvas，整片羽毛会静默消失且控制台一句都不说。
// ─────────────────────────────────────────────────────────────────────────────

/** 面板上调的那几个数。每一项都直接喂给物理或绘制，单位写在下面注释里。 */
export interface FeatherTune {
  /** 同屏羽毛数（根）。 */
  count: number;
  /** 基准风速（m/s）。 */
  wind: number;
  /** 时间流速（倍）。不改变物理，只把时间轴拉长。 */
  timeScale: number;
  /** 羽面轻重（倍）。同时缩放 m / I / 弹簧刚度，降速按 √k 变化。 */
  massScale: number;
  /** 羽毛大小（显示倍率）。只乘画出来的羽长羽宽，不动物理与轨迹。 */
  size: number;
  /** 触水消失时炸出几片碎羽（片）。 */
  shardCount: number;
  /** 碎羽的初速度（px/s）。每片在这个值的 0.7–1.3 倍之间抖。 */
  shardSpeed: number;
  /** 碎羽的大小（羽长比例）。每片在这个值的 0.75–1.3 倍之间抖。 */
  shardSize: number;
  /**
   * 「触水 → 消失」的**平均**总时长（秒）。每根在两边的 ±0.5 秒内随机，
   * 免得它们掐着同一个节拍一起消失。
   *
   * ⚠️ 这个均值只是预算，实际下限是「归位 1.3 秒 + 碎羽飞行时间」——悬停取余量，
   * 余量被压到 0 之后就没法再短了（见 HeroSea 的 LANDED_SPREAD）。
   */
  landedSeconds: number;
  /**
   * 碎羽的飞行时间（秒）：从炸开到全部化掉。
   *
   * ⚠️ 它变大会**挤掉悬停时间** —— 归位与它都是定值，悬停永远是余量。
   * 所以这个旋钮改的是「那几秒怎么分配」，不是「总共多久」。
   */
  shardSeconds: number;
}

export const FEATHER_TUNE_STORAGE_KEY = 'raricy:home-feather-tune';

/**
 * 默认值 = 定稿值。站长在 `?tune` 面板上调完就定在这里，首页按这组跑，控制条不再挂出来。
 *
 * 这一组是「极简」观感：10 根、羽面偏轻（0.30）、落水后停留很久（均值 8 秒）、
 * 消失时只炸 4 片、飞得很慢（20 px/s）、时长 1.3 秒。
 *
 * 时间流速的 0.11 配上 FEATHER_WORLD_H = 1.35 是「屏幕上的降速」这一档：屏幕降速 =
 * 终端降速 × 每米像素数 × 时间流速。要更快/更慢只动这一个数，别去动大小 —— 那会把
 * 观感和快慢纠缠在一起。
 */
export const FEATHER_TUNE_DEFAULT: FeatherTune = {
  count: 10,
  wind: 0.12,
  timeScale: 0.11,
  massScale: 0.3,
  size: 0.8,
  shardCount: 4,
  shardSpeed: 20,
  shardSize: 0.3,
  landedSeconds: 8,
  shardSeconds: 1.3,
};

interface Spec {
  key: keyof FeatherTune;
  label: string;
  min: number;
  max: number;
  step: number;
  /** 滑杆右侧的读数。 */
  format: (value: number) => string;
  /** 非空则在这一行之前插一段分组标题。 */
  heading?: string;
}

/**
 * 范围按**首屏**给，不是按羽毛雨整页给：原版页面 34–260 根铺满全屏，首页要和帆船、
 * 标题共存，所以上限收到 120、下限放到 8（比现在的 20 更疏也留了路）。
 *
 * 碎羽那几项后面注明各自的**抖动范围**：面板给的是基准值，每片碎羽再各抖 ±30%，
 * 不然十片一模一样的初速度会像礼花，不像「羽毛碎了」。
 */
const SPECS: readonly Spec[] = [
  { key: 'count', label: '羽毛数量', min: 8, max: 120, step: 1, format: (v) => `${Math.round(v)} 根` },
  { key: 'wind', label: '风力', min: 0, max: 1, step: 0.01, format: (v) => `${v.toFixed(2)} m/s` },
  // 步长 0.0025：默认值 0.11 正好落在格点上，否则滑杆会被浏览器吸附到旁边去。
  { key: 'timeScale', label: '时间流速', min: 0.05, max: 1.6, step: 0.0025, format: (v) => `${v.toFixed(2)}×` },
  { key: 'massScale', label: '羽面轻重', min: 0.15, max: 1.8, step: 0.01, format: (v) => `${v.toFixed(2)}×` },
  { key: 'size', label: '羽毛大小', min: 0.5, max: 2, step: 0.05, format: (v) => `${v.toFixed(2)}×` },
  {
    key: 'landedSeconds',
    label: '停留时长均值',
    min: 2,
    max: 8,
    step: 0.1,
    format: (v) => `${v.toFixed(1)} s`,
    heading: '触水消失',
  },
  {
    key: 'shardCount',
    label: '碎羽数量',
    min: 4,
    max: 20,
    step: 1,
    format: (v) => `${Math.round(v)} 片`,
  },
  // 下界放到 0：碎片不再往外飞，只在原地转着化掉 —— 是「分解」的另一个极端。
  { key: 'shardSpeed', label: '碎羽初速度', min: 0, max: 400, step: 10, format: (v) => `${Math.round(v)} px/s` },
  { key: 'shardSize', label: '碎羽大小', min: 0.15, max: 0.9, step: 0.01, format: (v) => `${v.toFixed(2)} 羽长` },
  // 上界 2.4：归位 1.3 + 2.4 = 3.7 秒，仍在「触水 → 消失 3–4 秒」里面。
  { key: 'shardSeconds', label: '碎羽飞行时间', min: 0.4, max: 2.4, step: 0.05, format: (v) => `${v.toFixed(2)} s` },
];

/**
 * 外部来的值一律过这里：不是有限数就保留默认，越界就夹紧。
 *
 * 坏值不许进 canvas —— `NaN` 一旦进了缩放或步长，整片羽毛会静默消失。
 */
export function normalizeFeatherTune(raw: unknown): FeatherTune {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: FeatherTune = { ...FEATHER_TUNE_DEFAULT };
  for (const spec of SPECS) {
    const v = o[spec.key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[spec.key] = Math.min(spec.max, Math.max(spec.min, v));
    }
  }
  return out;
}

type Props = {
  value: FeatherTune;
  onChange: (next: FeatherTune) => void;
  onReset: () => void;
};

export default function HeroFeatherTuner({ value, onChange, onReset }: Props) {
  const [open, setOpen] = useState(true);

  // 窄屏上标题占满整行，展开的面板会压住它 —— 手机上默认只留一枚胶囊，点开再看。
  // 放在挂载后判断而不是初始 state：初始 state 参与 SSR，读 window 会水合不一致。
  useEffect(() => {
    if (window.matchMedia('(max-width: 640px)').matches) setOpen(false);
  }, []);

  const onSlide = (key: keyof FeatherTune) => (event: ChangeEvent<HTMLInputElement>) => {
    onChange({ ...value, [key]: Number(event.target.value) });
  };

  return (
    <div className={`hero-tuner${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="hero-tuner__toggle"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="hero-feather-tuner"
      >
        动画参数
        <span aria-hidden="true">{open ? '−' : '+'}</span>
      </button>

      {open && (
        <div className="hero-tuner__panel" id="hero-feather-tuner">
          {SPECS.map((spec) => (
            <Fragment key={spec.key}>
              {spec.heading ? <p className="hero-tuner__group">{spec.heading}</p> : null}
              <label className="hero-tuner__row">
                <span className="hero-tuner__label">
                  {spec.label}
                  <b>{spec.format(value[spec.key])}</b>
                </span>
                <input
                  type="range"
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  value={value[spec.key]}
                  onChange={onSlide(spec.key)}
                />
              </label>
            </Fragment>
          ))}
          <button type="button" className="hero-tuner__reset" onClick={onReset}>
            复位
          </button>
        </div>
      )}
    </div>
  );
}
