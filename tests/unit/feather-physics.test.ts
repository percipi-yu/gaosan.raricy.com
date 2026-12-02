// feather-physics.ts 是首页羽毛的动力学与羽面几何内核（迁自仓库根的 feather-rain/）。
// 这里只钉**行为契约**：坏值不进 canvas、降速由「羽面轻重」而非羽长决定、羽毛不会尖头朝下
// 坠落、羽枝不许探出羽面轮廓、旋转时形状不许形变。具体摆幅与配色属观感，按仓库纪律不在
// 测试里固定。
import { describe, expect, it } from 'vitest';
import {
  BARB_DENSITY,
  BEND_MAX,
  CENTER,
  VANE_START,
  buildBarbSegments,
  buildVaneOutline,
  buildVaneProfile,
  createFeather,
  featherLag,
  featherSquash,
  featherWidthScale,
  mulberry32,
  setFeatherMassScale,
  stepFeather,
  vaneBend,
  vaneBodyFrame,
  vaneOffset,
  type FeatherDynamics,
} from '@/lib/feather-physics';

/** 物理固定步长：与 HeroSea 的 PHYSICS_DT 同源（1/180，慢动作时只会更小）。 */
const DT = 1 / 180;
/** 实测用的风速：首页取 0.10 m/s，这里给同量级即可。 */
const WIND = 0.1;

/**
 * 跑 seconds 秒，返回跳过初始瞬态后的统计量。
 * `stepMax` 记录单步位移 —— 它是「有没有跳变」的唯一直接证据。
 */
function run(f: FeatherDynamics, seconds = 40, skip = 8) {
  let vy = 0;
  let n = 0;
  let thMax = 0;
  let phiMax = 0;
  let stepMax = 0;
  let prevX = f.x;
  let prevY = f.y;
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i += 1) {
    stepFeather(f, DT, WIND, 0);
    stepMax = Math.max(stepMax, Math.hypot(f.x - prevX, f.y - prevY));
    prevX = f.x;
    prevY = f.y;
    if (i * DT > skip) {
      vy += f.vy;
      n += 1;
      thMax = Math.max(thMax, Math.abs(f.th));
      phiMax = Math.max(phiMax, Math.abs(f.phi));
    }
  }
  return { vy: vy / n, thMax, phiMax, stepMax };
}

const featherOf = (seed: number) => createFeather(mulberry32(seed));

describe('确定性：同一颗种子长出同一根羽毛', () => {
  it('几何与动力学参数逐项相等', () => {
    const a = featherOf(12345);
    const b = featherOf(12345);
    expect(b.L).toBe(a.L);
    expect(b.Wmax).toBe(a.Wmax);
    expect(b.m0).toBe(a.m0);
    expect(b.z).toBe(a.z);
    expect(b.seed).toBe(a.seed);
  });

  it('不同种子给出不同羽长与面密度（否则整屏羽毛一样大）', () => {
    const sizes = new Set<number>();
    for (let s = 1; s <= 12; s += 1) sizes.add(Math.round(featherOf(s * 7919).L * 1000));
    expect(sizes.size).toBeGreaterThan(8);
  });

  it('羽长落在飞羽量级，质量与面积为正', () => {
    for (let s = 1; s <= 20; s += 1) {
      const f = featherOf(s * 104729);
      expect(f.L).toBeGreaterThan(0.1);
      expect(f.L).toBeLessThan(0.19);
      expect(f.A).toBeGreaterThan(0);
      expect(f.m0).toBeGreaterThan(0);
      expect(f.Wmax).toBeGreaterThan(0);
    }
  });
});

describe('降速：由面密度决定，不由羽长决定', () => {
  it('终端速度是有限正数，且在最慢一档仍有可读的下落', () => {
    for (let s = 1; s <= 6; s += 1) {
      const { vy } = run(featherOf(s * 2654435761));
      expect(Number.isFinite(vy)).toBe(true);
      expect(vy).toBeGreaterThan(0.2);
      expect(vy).toBeLessThan(1.5);
    }
  });

  it('羽面轻重 0.35 倍 → 降速约为 √0.35（不是线性缩）', () => {
    // 这条同时钉住了「m / I / 弹簧刚度同倍缩放」这个设计：只缩 m 会得到别的指数。
    for (let s = 1; s <= 4; s += 1) {
      const base = run(featherOf(s * 7919));
      const light = featherOf(s * 7919);
      setFeatherMassScale(light, 0.35);
      const scaled = run(light);
      expect(scaled.vy / base.vy).toBeGreaterThan(0.45);
      expect(scaled.vy / base.vy).toBeLessThan(0.7);
    }
  });

  it('倍率读的是基准值，重复调用不会叠乘', () => {
    const f = featherOf(4096);
    const m0 = f.m0;
    setFeatherMassScale(f, 0.35);
    setFeatherMassScale(f, 0.35);
    expect(f.m).toBeCloseTo(m0 * 0.35, 12);
    expect(f.I).toBeCloseTo(f.I0 * 0.35, 12);
  });
});

describe('姿态：羽毛不会被吹成一块石头', () => {
  it('长轴始终不会竖起来 —— 尖头朝下坠落是用户明确否掉的', () => {
    for (let s = 1; s <= 8; s += 1) {
      const { thMax } = run(featherOf(s * 65413));
      // 竖直是 90°；留一档余量，实测上界约 61°。
      expect(thMax).toBeLessThan((75 * Math.PI) / 180);
    }
  });

  it('滚转被夹在 ±93°，投影宽度系数落在 (0,1]', () => {
    for (let s = 1; s <= 4; s += 1) {
      const f = featherOf(s * 31);
      const { phiMax } = run(f);
      expect(phiMax).toBeLessThanOrEqual(1.63);
      for (let i = 0; i < 600; i += 1) {
        stepFeather(f, DT, WIND, 0);
        const sq = featherSquash(f);
        expect(sq).toBeGreaterThan(0);
        expect(sq).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('数值：长跑不发散、没有跳变', () => {
  it('40 秒后状态仍是有限数', () => {
    for (let s = 1; s <= 5; s += 1) {
      const f = featherOf(s * 9973);
      run(f);
      for (const v of [f.x, f.y, f.vx, f.vy, f.th, f.om, f.phi, f.phid]) {
        expect(Number.isFinite(v)).toBe(true);
      }
      expect(f.dead).not.toBe(true);
    }
  });

  it('单步位移有上界 —— 掉帧或步长变大也不会瞬移', () => {
    for (let s = 1; s <= 5; s += 1) {
      const { stepMax } = run(featherOf(s * 65537));
      // 实测 0.010 m/步；它同时是「半个身长都不该有」的下限证据。
      expect(stepMax).toBeLessThan(0.02);
    }
  });
});

describe('羽面几何：羽枝不许长到轮廓外面', () => {
  const sample = featherOf(20260101);
  const profile = buildVaneProfile(sample.seed, sample.rL);

  it('轮廓横向只占羽根之后那一段，两端都收成尖', () => {
    const outline = buildVaneOutline(profile);
    expect(outline.length).toBeGreaterThan(100);
    for (const [x] of outline) {
      expect(x).toBeGreaterThanOrEqual(VANE_START - 1e-9);
      expect(x).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(profile.rightW(0)).toBe(0);
    expect(profile.rightW(1)).toBeGreaterThanOrEqual(0);
    expect(profile.rightW(1)).toBeLessThan(0.05);
  });

  it('最宽处在羽根一侧，不在正中 —— 正中的橄榄形是树叶', () => {
    let widest = 0;
    let at = 0;
    for (let i = 0; i <= 200; i += 1) {
      const u = i / 200;
      const width = profile.rightW(u);
      if (width > widest) {
        widest = width;
        at = u;
      }
    }
    expect(at).toBeGreaterThan(0.12);
    expect(at).toBeLessThan(0.5);
  });

  it('三档羽枝密度递减，且每根都落在羽面内部', () => {
    const counts = [
      buildBarbSegments(profile, BARB_DENSITY.dense).length,
      buildBarbSegments(profile, BARB_DENSITY.mid).length,
      buildBarbSegments(profile, BARB_DENSITY.lite).length,
    ];
    expect(counts[0]).toBeGreaterThan(counts[1]);
    expect(counts[1]).toBeGreaterThan(counts[2]);
    expect(counts[2]).toBeGreaterThan(0);

    // 探出羽面边缘就是一根根短毛，配上清晰的羽面轮廓会读成「长满毛的叶子」。
    // 宽度要减去羽轴在该处的弯曲偏移：羽枝是贴着弯曲的羽轴铺开的。
    const widthAt = (x: number, y: number) =>
      y - profile.curve(x) >= 0 ? profile.rightW(profile.toVaneU(x)) : profile.leftW(profile.toVaneU(x));
    for (const count of counts) {
      for (const [x0, y0, x1, y1] of buildBarbSegments(profile, count)) {
        for (const [x, y] of [
          [x0, y0],
          [x1, y1],
          [(x0 + x1) / 2, (y0 + y1) / 2],
        ]) {
          expect(x).toBeGreaterThanOrEqual(VANE_START - 1e-9);
          expect(x).toBeLessThanOrEqual(1 + 1e-9);
          expect(Math.abs(y - profile.curve(x))).toBeLessThanOrEqual(widthAt(x, y) + 1e-9);
        }
      }
    }
  });

  it('羽轴是烘焙进几何的弯：羽根处为零、越往羽尖越弯', () => {
    // 早先版本用逐帧剪切做羽尖滞后，那会把羽毛压成平行四边形；现在静态弯曲是几何，
    // 随姿态变化的柔性部分单独由 vaneBend 负责（见下面的「羽面弯曲」）。
    let sawCurve = false;
    for (let s = 1; s <= 8; s += 1) {
      const f = featherOf(s * 3571);
      const p = buildVaneProfile(f.seed, f.rL);
      expect(Math.abs(p.curve(VANE_START))).toBeLessThan(1e-12);
      expect(Math.abs(p.curve(0.55))).toBeLessThanOrEqual(Math.abs(p.curve(1)) + 1e-12);
      // 幅度上限：±0.9 个羽面半宽（CURVE_GAIN 的一半）。再大就是一张弓。
      expect(Math.abs(p.curve(1))).toBeLessThanOrEqual(0.91);
      if (Math.abs(p.curve(1)) > 0.01) sawCurve = true;
    }
    // 至少有一根真的弯了，否则上面三条在「k 恰好为 0」时是空转。
    expect(sawCurve).toBe(true);
  });

  it('羽枝朝羽尖斜扫，不是横档也不是直刺', () => {
    // 角度从**羽轴**量起：一律向前（dx > 0），中位落在 10–45°。
    // 0° 是垂直的刺、90° 是梯子横档，两者都不像羽枝（实测中位约 30°）。
    const segs = buildBarbSegments(profile, BARB_DENSITY.dense);
    expect(segs.length).toBeGreaterThan(0);
    expect(segs.every(([x0, , x1]) => x1 > x0)).toBe(true);
    const angles = segs
      .map(([x0, y0, x1, y1]) => {
        // 扣掉羽轴自身的弯曲走向，剩下的才是羽枝相对羽轴的角度。
        const dy = Math.abs(y1 - profile.curve(x1) - (y0 - profile.curve(x0)));
        return Math.abs((Math.atan2(Math.abs(x1 - x0), dy) * 180) / Math.PI);
      })
      .sort((a, b) => a - b);
    const median = angles[Math.floor(angles.length / 2)];
    expect(median).toBeGreaterThan(10);
    expect(median).toBeLessThan(45);
  });
});

describe('羽面弯曲：是弯曲，不是剪切', () => {
  // 渲染与触水判定都走 vaneBend（不是 vaneOffset）。它必须是**弯曲**：
  // 同一横截面上的点只做刚性转 + 移（距离不变），羽根几乎不动、羽尖弯得最多。
  // 写成 `y' = y + bend·x` 那种剪切时，第一条立刻不成立 —— 那正是「羽毛被斜着拉扯」的病根。
  const Lpx = 120;
  const Wpx = 18;
  const xs = [0.2, CENTER, 0.8, 1];
  const at = (x: number, y: number, bend: number, yScale = Wpx): [number, number] => {
    const out: [number, number] = [0, 0];
    vaneBend(out, x, y, bend, Lpx, yScale);
    return out;
  };

  it('bend = 0 时精确退化成不旋转的刚体映射', () => {
    for (const x of xs) {
      for (const y of [-0.6, 0, 1]) {
        const [bx, by] = at(x, y, 0);
        expect(bx).toBeCloseTo((x - CENTER) * Lpx, 12);
        expect(by).toBeCloseTo(y * Wpx, 12);
      }
    }
  });

  it('同一横截面上的点只做刚性转 + 移 —— 距离不变（线性剪切会改变它）', () => {
    for (const bend of [0.34, -0.34, 0.12]) {
      for (const x of xs) {
        const [ax, ay] = at(x, 0.9, bend);
        const [bx, by] = at(x, -0.5, bend);
        expect(Math.hypot(ax - bx, ay - by)).toBeCloseTo(1.4 * Wpx, 9);
      }
    }
  });

  it('羽根几乎不动、羽尖弯得最多', () => {
    const bend = 0.3;
    // 羽轴上 (y=0) 的挠度：羽根处一阶近似为零，越往羽尖越大。
    const defl = (x: number) => at(x, 0, bend)[1];
    expect(Math.abs(defl(VANE_START))).toBeLessThan(0.02 * Lpx);
    expect(defl(0.55)).toBeGreaterThan(0);
    expect(defl(1)).toBeGreaterThan(defl(0.8));
    expect(defl(0.8)).toBeGreaterThan(defl(0.55));
    // 反向弯曲对称。
    expect(defl(1)).toBeCloseTo(-at(1, 0, -bend)[1], 9);
    // 羽尖的横截面确实转了 bend 角（羽面法线的方向）。
    const tip = at(1, 0.5, bend);
    const straight = at(1, 0.5, 0);
    expect(tip[0]).not.toBeCloseTo(straight[0], 6);
  });

  it('幅度有上限：羽尖挠度不超过 Lpx·BEND_MAX/3', () => {
    for (const bend of [0.2, 0.34, -0.34]) {
      expect(Math.abs(at(1, 0, bend)[1])).toBeLessThanOrEqual((Lpx * BEND_MAX) / 3 + 1e-9);
    }
  });

  it('弯曲角在弹簧里收敛，且不越界', () => {
    const f = featherOf(20260103);
    let maxBend = 0;
    let sawBend = false;
    for (let i = 0; i < 20_000; i += 1) {
      stepFeather(f, DT, WIND, 0);
      expect(Number.isFinite(f.bend)).toBe(true);
      maxBend = Math.max(maxBend, Math.abs(f.bend));
      if (Math.abs(f.bend) > 0.05) sawBend = true;
    }
    expect(maxBend).toBeLessThanOrEqual(BEND_MAX + 1e-9);
    // 一路飘下来确实弯过：始终为 0 说明弹簧没被驱动（那就还是硬卡片）。
    expect(sawBend).toBe(true);
    expect(maxBend).toBeGreaterThan(0.15);
  });
});

describe('形状刚性：旋转时不许形变', () => {
  // 旧实现用剪切 `y' = y + bend·x` 做羽尖滞后：把旋转去掉之后，局部形状每帧都在变，
  // 静态截图看不出来，只有在羽体坐标系里量才抓得住（见 feather-rain/check-motion.mjs）。
  const Lpx = 120;
  const Wpx = 18;
  const probe = [VANE_START, 0.35, CENTER, 0.8, 1];
  const sample = featherOf(20260102);
  const profile = buildVaneProfile(sample.seed, sample.rL);

  /** 把一点换算回羽体坐标系（按羽长归一化，与尺寸无关）。 */
  const bodyPoint = (x: number, th: number, yScale: number): [number, number] => {
    const off: [number, number] = [0, 0];
    const body: [number, number] = [0, 0];
    vaneOffset(off, x, profile.curve, th, yScale, Lpx);
    vaneBodyFrame(body, off[0], off[1], th);
    return [body[0] / Lpx, body[1] / Lpx];
  };

  it('羽体坐标里的 x 与姿态无关 —— 有剪切这里就会漂', () => {
    const poses: Array<[number, number]> = [
      [0, Wpx],
      [0.9, Wpx * 0.6],
      [-2.4, -Wpx * 0.75],
      [Math.PI / 2, Wpx * 0.2],
    ];
    for (const x of probe) {
      const first = bodyPoint(x, poses[0][0], poses[0][1])[0];
      for (const [th, yScale] of poses) {
        expect(bodyPoint(x, th, yScale)[0]).toBeCloseTo(first, 12);
        // 而且恒等于「沿轴位置 − 质心」：形状与尺寸的比例尺无关。
        expect(bodyPoint(x, th, yScale)[0]).toBeCloseTo(x - CENTER, 12);
      }
    }
  });

  it('横向尺寸只随 cos φ 纯比例变化（翻面不跳变）', () => {
    // by / cosφ 必须恒定 = curve(x)·Wpx/Lpx。写成「0.32 + 0.68|cosφ|」那种带下限的
    // 投影时这条立刻不成立 —— 那正是翻面那一刻会跳变的原因。
    const phis = [0, 0.5, 0.6, -0.9, -1.1, 1.35];
    for (const x of probe) {
      const ratios = phis.map((phi) => {
        sample.phi = phi;
        const yScale = featherWidthScale(sample, Wpx);
        const by = bodyPoint(x, 0.4, yScale)[1];
        return by / Math.cos(phi);
      });
      for (const ratio of ratios) expect(ratio).toBeCloseTo(ratios[0], 12);
    }
  });

  it('滚转投影带符号、连续过零（翻面那一刻没有突跳）', () => {
    const f = featherOf(4096);
    const W = 100;
    f.phi = 0;
    expect(featherWidthScale(f, W)).toBeCloseTo(W, 12);
    expect(featherSquash(f)).toBeCloseTo(1, 12);

    // 滚过 90°：宽度必须连续穿过 0 并且只换一次号。
    // 旧写法「Wpx·(0.32 + 0.68|cos φ|)·sign」会在过零点跳 0.64·W，那正是翻面抽搐的来源。
    const stepRad = 0.05;
    let prev = 0;
    let sign = 0;
    let signChanges = 0;
    let maxJump = 0;
    for (let phi = Math.PI / 2 - 0.6; phi <= Math.PI / 2 + 0.6; phi += stepRad) {
      f.phi = phi;
      const w = featherWidthScale(f, W);
      const nextSign = Math.sign(w);
      if (nextSign !== 0) {
        if (sign !== 0 && nextSign !== sign) signChanges += 1;
        sign = nextSign;
      }
      if (prev !== 0) maxJump = Math.max(maxJump, Math.abs(w - prev));
      prev = w;
    }
    expect(signChanges).toBe(1);
    // |d(w)/dφ| = W·|sin φ| ≤ W，所以单步变化不会超过 W·步长。
    expect(maxJump).toBeLessThan(W * stepRad * 1.05);

    // 偶函数（左右同宽），且滚过 90° 之后反号（背面）。
    f.phi = Math.PI / 3;
    const a = featherWidthScale(f, W);
    f.phi = -Math.PI / 3;
    expect(featherWidthScale(f, W)).toBeCloseTo(a, 12);
    f.phi = Math.PI - Math.PI / 3;
    expect(featherWidthScale(f, W)).toBeCloseTo(-a, 12);
  });

  it('滞后是刚性旋转，不超过 ±0.1 rad', () => {
    const f = featherOf(7);
    f.om = 0;
    expect(featherLag(f)).toBeCloseTo(0, 12);
    f.om = 100;
    expect(featherLag(f)).toBeGreaterThanOrEqual(-0.1 - 1e-12);
    expect(featherLag(f)).toBeLessThanOrEqual(0.1 + 1e-12);
    f.om = -100;
    expect(Math.abs(featherLag(f))).toBeLessThanOrEqual(0.1 + 1e-12);
  });
});

