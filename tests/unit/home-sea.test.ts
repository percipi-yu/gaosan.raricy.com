// home-sea.ts 是首页海浪、帆船、落水羽毛共用的几何内核。这里只钉**行为契约**：
// 坏数据不许进 canvas、水线必须真的是「近似一条直线」、船与羽毛读到的必须是同一片水面。
// 具体振幅、构图与观感属外观，按仓库纪律不在测试里固定（见 docs/testing.md §1.2）。
// 羽面形状与飘落动力学已移到 src/lib/feather-physics.ts，那边的契约见 feather-physics.test.ts。
import { afterEach, describe, expect, it } from 'vitest';
import {
  BOAT_VIEW,
  DEFAULT_SAILBOAT,
  SAILBOAT_DEPTH,
  SAILBOAT_X_MAX,
  SAILBOAT_X_MIN,
  SEA_HORIZON_RATIO,
  normalizeSailboatAnchor,
  resolveSailboatAnchor,
  seaRowY,
  seaSurfaceSlope,
  seaSurfaceY,
} from '@/lib/home-sea';

const HEIGHT = 780;

describe('帆船位置：后台来的值', () => {
  it('缺省与坏值都回落默认，NaN 不许穿过去', () => {
    expect(normalizeSailboatAnchor(undefined)).toEqual(DEFAULT_SAILBOAT);
    expect(normalizeSailboatAnchor(null)).toEqual(DEFAULT_SAILBOAT);
    expect(normalizeSailboatAnchor('0.3')).toEqual(DEFAULT_SAILBOAT);
    expect(normalizeSailboatAnchor({ x: Number.NaN })).toEqual(DEFAULT_SAILBOAT);
    // NaN 一旦进了 translate3d，整条船会从画面里消失且控制台一句都不说。
    expect(Number.isFinite(normalizeSailboatAnchor({ x: Number.POSITIVE_INFINITY }).x)).toBe(true);
  });

  it('越界夹到可调区间，不会把船挪出画幅', () => {
    expect(normalizeSailboatAnchor({ x: -5 }).x).toBe(SAILBOAT_X_MIN);
    expect(normalizeSailboatAnchor({ x: 5 }).x).toBe(SAILBOAT_X_MAX);
    expect(normalizeSailboatAnchor({ x: 0.5 }).x).toBe(0.5);
  });

  it('缩放同在合法区间内', () => {
    expect(normalizeSailboatAnchor({ scale: 99 }).scale).toBeLessThanOrEqual(1.4);
    expect(normalizeSailboatAnchor({ scale: 0 }).scale).toBeGreaterThanOrEqual(0.6);
  });
});

describe('帆船位置：环境变量留空等于没设', () => {
  // `.env.example` 写的就是 HOME_SAILBOAT_X=""（留空 = 按日期走）。而 Number('') 是 0、
  // Number.isFinite(0) 为真 —— 不先判空，照抄示例的环境就会把船钉在最左，日期行程
  // 静默失效：那个 bug 只有眼睛能发现，所以钉住「留空 = 不钉」这一条行为。
  const KEY = 'HOME_SAILBOAT_X';
  const original = process.env[KEY];
  afterEach(() => {
    if (original === undefined) delete process.env[KEY];
    else process.env[KEY] = original;
  });

  it('空串 / 纯空白 / 非数字都不算「填了」', () => {
    for (const raw of ['', '   ', 'abc']) {
      process.env[KEY] = raw;
      expect(resolveSailboatAnchor().pinned).not.toBe(true);
    }
  });

  it('给了有限值才钉住，并夹进可调区间', () => {
    process.env[KEY] = '0.3';
    const pinned = resolveSailboatAnchor();
    expect(pinned.pinned).toBe(true);
    expect(pinned.x).toBe(0.3);

    process.env[KEY] = '0';
    expect(resolveSailboatAnchor().x).toBe(SAILBOAT_X_MIN);
  });

  it('环境变量设成 NaN 字面量也按未设处理', () => {
    process.env[KEY] = 'NaN';
    expect(resolveSailboatAnchor().pinned).not.toBe(true);
    expect(resolveSailboatAnchor()).toEqual(DEFAULT_SAILBOAT);
  });
});

describe('水面：船与羽毛读的是同一片海', () => {
  it('水线附近浮动很小 —— 需求要的是「近似一条直线」', () => {
    let min = Infinity;
    let max = -Infinity;
    for (let t = 0; t < 20; t += 0.05) {
      for (let x = 0; x <= 1440; x += 8) {
        const y = seaSurfaceY(x, 0, t, HEIGHT);
        const base = seaRowY(0, HEIGHT);
        if (y - base < min) min = y - base;
        if (y - base > max) max = y - base;
      }
    }
    // 780px 高的视口上 ±10px 已是很保守的上界（实测约 ±5.7）。
    expect(max).toBeLessThan(10);
    expect(min).toBeGreaterThan(-10);
  });

  it('越靠近画面底部振幅越大 —— 否则读不出纵深', () => {
    const spreadAt = (depth: number) => {
      let min = Infinity;
      let max = -Infinity;
      for (let t = 0; t < 20; t += 0.1) {
        for (let x = 0; x <= 1440; x += 8) {
          const d = seaSurfaceY(x, depth, t, HEIGHT) - seaRowY(depth, HEIGHT);
          if (d < min) min = d;
          if (d > max) max = d;
        }
      }
      return max - min;
    };
    expect(spreadAt(1)).toBeGreaterThan(spreadAt(0.5));
    expect(spreadAt(0.5)).toBeGreaterThan(spreadAt(0));
  });

  it('船所在行深拿到的是有限值，且随时间连续（不跳变）', () => {
    const x = 0.74 * 1440;
    let prev = seaSurfaceY(x, SAILBOAT_DEPTH, 0, HEIGHT);
    expect(Number.isFinite(prev)).toBe(true);
    for (let t = 1 / 60; t < 12; t += 1 / 60) {
      const cur = seaSurfaceY(x, SAILBOAT_DEPTH, t, HEIGHT);
      expect(Number.isFinite(cur)).toBe(true);
      // 单帧位移远小于 1px：超过就是抖动，船会看起来在打摆子。
      expect(Math.abs(cur - prev)).toBeLessThan(1);
      prev = cur;
    }
  });

  it('斜率是解析导数，与差分的差应当可以忽略', () => {
    const eps = 0.5;
    for (const t of [0, 3.3, 7.9]) {
      const analytic = seaSurfaceSlope(600, SAILBOAT_DEPTH, t, HEIGHT);
      const numeric =
        (seaSurfaceY(600 + eps, SAILBOAT_DEPTH, t, HEIGHT) -
          seaSurfaceY(600 - eps, SAILBOAT_DEPTH, t, HEIGHT)) /
        (2 * eps);
      expect(Math.abs(analytic - numeric)).toBeLessThan(1e-4);
    }
  });

  it('水线位置由比例给，与画幅裁切无关', () => {
    expect(seaRowY(0, HEIGHT)).toBeCloseTo(HEIGHT * SEA_HORIZON_RATIO, 6);
    // 船的旋转中心落在水线上：换个 viewBox 高度也不会把横摇变成平移。
    expect(BOAT_VIEW.waterline).toBeGreaterThan(0);
    expect(BOAT_VIEW.waterline).toBeLessThan(BOAT_VIEW.height);
  });
});
