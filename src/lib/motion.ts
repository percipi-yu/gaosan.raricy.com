// 脚本侧要用的两档时长：样式在 src/styles-scss/abstracts/_variables.scss
// 的 $motion-duration / $feedback-duration。SCSS 变量进不了 JS，凡是脚本里
// 需要跟过渡对齐的地方都从这里取，不要再散落写数字。
export const MOTION_MS = 720;
export const FEEDBACK_MS = 240;

/**
 * 与 `$motion-easing` 同一条 `cubic-bezier(0.16, 1, 0.3, 1)`。
 *
 * CSS 那边拿不到曲线求值，脚本要按**同一条**曲线推进时（镜头推进就是）必须用这个：
 * 牛顿法由 x 解 t、再取 y。改成别的近似，两处动效就会一快一慢地错开。
 */
export const easeMotion = (() => {
  const x1 = 0.16;
  const y1 = 1;
  const x2 = 0.3;
  const y2 = 1;
  const curve = (a: number, b: number, t: number) =>
    3 * a * t * (1 - t) ** 2 + 3 * b * t ** 2 * (1 - t) + t ** 3;
  return (p: number) => {
    let t = p;
    for (let i = 0; i < 5; i += 1) {
      const dx = curve(x1, x2, t) - p;
      if (Math.abs(dx) < 1e-4) break;
      const slope = 3 * x1 * (1 - t) ** 2 + 6 * (x2 - x1) * t * (1 - t) + 3 * (1 - x2) * t ** 2;
      if (Math.abs(slope) < 1e-6) break;
      t = Math.min(1, Math.max(0, t - dx / slope));
    }
    return curve(y1, y2, t);
  };
})();
