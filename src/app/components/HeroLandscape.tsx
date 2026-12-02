'use client';

import { useEffect, useId, useRef } from 'react';
import {
  SKY_NARROW_QUERY,
  SKY_NARROW_X,
  SKY_NARROW_Y,
  SKY_VIEW,
  SUN_VIEW,
} from '@/lib/home-sea';

type OrientationEventConstructor = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

// ─────────────────────────────────────────────────────────────────────────────
// HeroLandscape —— 首页天空：光线、日月、星点
//
// 【职责只剩天空】山、湖、丘陵、树林已经撤掉，海面与帆船在 HeroSea 里。这里保留的是
// 天空层与它的视差：日月在天上，不跟着镜头推进变大；换主题时日月沿同一条弧换位。
//
// ⚠️ 日月的过渡时长与 public/static/js/core/base.js 的 theme-colors 时间线**同一条**
// （720ms / 同一条贝塞尔）：改一处要改两处，否则「景已经换完了、天还在转」。
// ─────────────────────────────────────────────────────────────────────────────

// 视差幅度。天空层是唯一参与视差的层，depth 仍由 JSX 的 data-depth 给 ——
// 与 HeroSea 的海层放大共用「越远动得越少」这一条观感。
const PARALLAX_X = 12;
const PARALLAX_Y = 8;

// 原创矢量天空：光线、日月、星点。SVG 本身参与 SSR；无 JS 或减少动态效果偏好下
// 仍是一幅完整的画面。
export default function HeroLandscape() {
  const ref = useRef<SVGSVGElement>(null);
  const moonMaskId = useId();

  useEffect(() => {
    const scene = ref.current;
    const hero = scene?.closest<HTMLElement>('.hero-section');
    // sticky 那一层：视差行程的终点就是它不再固定在视口里的位置，所以行程要减它的高度。
    const layer = scene?.closest<HTMLElement>('.home-stage__viewport');
    if (!scene || !hero || !layer) return;

    const layers = Array.from(scene.querySelectorAll<SVGGElement>('[data-depth]')).map(
      (element) => ({ element, depth: Number(element.dataset.depth) }),
    );
    // 触屏倾斜的位移上限刻意比鼠标视差大一档：窄屏把整幅画按比例缩过，用户单位换算成
    // 屏幕像素后又打对折，而手持可倾斜的角度也远小于鼠标的横扫范围 —— 两样一叠，
    // 沿用鼠标那套幅度时分层就看不出来了。
    const TILT_GAIN = 2.5;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
    const coarsePointer = window.matchMedia('(pointer: coarse)');
    const orientationEvent = window.DeviceOrientationEvent as OrientationEventConstructor | undefined;
    const tiltSupported = window.isSecureContext && !!orientationEvent;
    let disposed = false;
    let tiltGranted = false;
    let tiltAttempted = false;
    let tiltClickListening = false;
    let tiltListening = false;
    let neutralTilt: { beta: number; gamma: number; angle: number } | null = null;
    let frame = 0;
    let visible = true;
    let targetX = 0;
    let targetY = 0;
    let targetScroll = 0;
    let x = 0;
    let y = 0;
    let scroll = 0;
    // 视差的滚动基准：展开瞬间把当前滚动位置记成零点，之后只算增量 ——
    // 点「开始探索」会一次性跳半屏，若按绝对位置算，日月会被这一跳顶飞。
    let scrollBaseY = 0;
    let scrollSpanY = 1;
    let currentTheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    let orbitAngle = currentTheme === 'dark' ? -180 : 0;
    hero.style.setProperty('--hero-orbit-angle', `${orbitAngle}deg`);
    // 每次切换都逆时针续转半圈，避免切回浅色时沿原轨迹倒放。
    const themeObserver = new MutationObserver(() => {
      const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
      if (nextTheme === currentTheme) return;
      currentTheme = nextTheme;
      orbitAngle -= 180;
      hero.style.setProperty('--hero-orbit-angle', `${orbitAngle}deg`);
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    function paint() {
      for (const { element, depth } of layers) {
        element.style.transform =
          `translate(${(x * depth * PARALLAX_X).toFixed(2)}px, ${(y * depth * PARALLAX_Y - scroll * depth * 70).toFixed(2)}px)`;
      }
    }

    function animate() {
      frame = 0;
      x += (targetX - x) * 0.085;
      y += (targetY - y) * 0.085;
      scroll += (targetScroll - scroll) * 0.085;
      const settling = Math.abs(targetX - x) + Math.abs(targetY - y) + Math.abs(targetScroll - scroll) > 0.001;
      if (!settling) {
        x = targetX;
        y = targetY;
        scroll = targetScroll;
      }
      paint();
      // 只在输入变化或缓动尚未收敛时画下一帧，静止时不占用动画循环。
      if (settling) schedule();
    }

    function schedule() {
      if (!frame && visible && !document.hidden && !reducedMotion.matches) frame = requestAnimationFrame(animate);
    }

    function updateScroll() {
      const rect = hero!.getBoundingClientRect();
      // 行程 = 这一段的总高 − sticky 层高：层高一旦追平，这一层就不再固定在视口里，
      // 视差正该在这条边界上走满。两个高度都是布局高度（段高含 svh、层高是 lvh），
      // 地址栏收放不改它们；若拿 window.innerHeight 当减数，地址栏一收行程就变，
      // 背景会在滚动中途被重新映射一次位置。
      scrollSpanY = Math.max(1, rect.height - layer!.getBoundingClientRect().height);
      targetScroll = Math.max(0, Math.min(1, (window.scrollY - scrollBaseY) / scrollSpanY));
      schedule();
    }

    // 窄屏日月用「屏幕百分比」定位：目标点取画幅盒的 (78%, 27%)，再用 SVG 的坐标变换
    // 反算回用户单位，尺寸按屏宽比例给 —— 不再写死 translate 的数字，换机型也落在
    // 同一处。换算用 scene 的 CTM（不含天空层自身的位移），所以是纯粹的
    // 「屏幕坐标 → 画幅坐标」反解。
    // ⚠️ 这两个比例与画幅常数在 lib/home-sea.ts：海边沙滩的岸线按太阳的中轴线摆，
    // 用的是同一组数（太阳画在哪一列 → sunCenterX）。挪日月要两处一起改。
    const sky = scene.querySelector<SVGGElement>('.hero-scene__layer[data-depth="0.12"]');
    function layoutSky() {
      if (!scene || !sky) return;
      if (!window.matchMedia(SKY_NARROW_QUERY).matches) {
        sky.style.removeProperty('translate');
        sky.querySelectorAll('circle').forEach((c) => c.style.removeProperty('scale'));
        return;
      }
      const ctm = scene.getScreenCTM();
      if (!ctm) return;
      const target = scene.createSVGPoint();
      // 目标点按画幅盒的比例给：右侧 78%、纵向 27% —— 位于标题右侧那片空白的正中，
      // 不再挤在顶栏下面，也稳稳落在水线（68%）之上。基准取画幅盒而不是
      // window.innerWidth/innerHeight：盒高按 svh 定（地址栏收放不动它），日月才不会
      // 在滚动中跟着可见高度挪位置。
      const box = scene.getBoundingClientRect();
      // 比例只由盒子尺寸决定：写成 left + width·比例 而不是 right·比例 ——
      // 盒子滚出视口上沿后 right / bottom 不再是「盒宽 / 盒高」，那时触发 resize
      // （转屏、开开发者工具、地址栏收放）日月会被换算到错的位置。
      target.x = box.left + box.width * SKY_NARROW_X;
      target.y = box.top + box.height * SKY_NARROW_Y;
      const local = target.matrixTransform(ctm.inverse());
      // 日月的圆心在画幅坐标 (SUN_VIEW.x, SUN_VIEW.y)：位移就是「目标点 − 圆心」。
      sky.style.translate = `${(local.x - SUN_VIEW.x).toFixed(1)}px ${(local.y - SUN_VIEW.y).toFixed(1)}px`;
      // 一个用户单位等于多少屏幕像素（CTM 的线性部分），直径目标按屏宽给。
      const unit = Math.hypot(ctm.a, ctm.b) || 1;
      const diameter = Math.min(128, box.width * 0.33);
      const scale = (diameter / (SUN_VIEW.ring * 2 * unit)).toFixed(3);
      sky.querySelectorAll('circle').forEach((c) => {
        c.style.scale = scale;
      });
    }

    function onResize() {
      updateScroll();
      layoutSky();
    }

    // 展开态只由 HomeStage 的 .home-stage.is-expanded 表示 —— 这里观察到类变化就把
    // 视差基准重定，不重复实现滚动阈值（点「开始探索」时页面并不滚动，光靠 scroll
    // 判断会漏掉）。收 / 展两个方向都把「当前滚动」与「当前视差进度」对齐成新的零点，
    // 否则那一跳会把天空顶飞、或收回后先抽一下再回原位。
    const stage = hero.parentElement;
    function onStageChange() {
      scrollBaseY = window.scrollY - scroll * scrollSpanY;
      updateScroll();
    }
    const stageObserver = new MutationObserver(onStageChange);
    if (stage) stageObserver.observe(stage, { attributes: true, attributeFilter: ['class'] });

    function onPointerMove(event: PointerEvent) {
      if (!finePointer.matches || event.pointerType !== 'mouse' || reducedMotion.matches) return;
      const rect = hero!.getBoundingClientRect();
      targetX = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
      targetY = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
      schedule();
    }

    function resetPointer() {
      targetX = 0;
      targetY = 0;
      schedule();
    }

    function onPointerLeave(event: PointerEvent) {
      if (event.pointerType === 'mouse') resetPointer();
    }

    function resetTilt() {
      neutralTilt = null;
      resetPointer();
    }

    function onDeviceOrientation(event: DeviceOrientationEvent) {
      if (!tiltListening || reducedMotion.matches || document.hidden || !visible) return;
      const { beta, gamma } = event;
      if (beta === null || gamma === null || !Number.isFinite(beta) || !Number.isFinite(gamma)) return;
      const angle = window.screen.orientation?.angle
        ?? (window as Window & { orientation?: number }).orientation ?? 0;
      // 以当前握持姿势为中心；旋转屏幕后重新校准，避免角度跳变。
      if (!neutralTilt || neutralTilt.angle !== angle) {
        neutralTilt = { beta, gamma, angle };
        resetPointer();
        return;
      }
      const deltaBeta = ((beta - neutralTilt.beta + 540) % 360) - 180;
      const deltaGamma = gamma - neutralTilt.gamma;
      const rotation = (angle * Math.PI) / 180;
      // 传感器轴固定在设备上，转到屏幕坐标后横竖屏都能左右、上下倾斜。
      // 先按 ±25° 归一化并限幅，再乘倾斜专属的位移增益。
      targetX = TILT_GAIN * Math.max(-1, Math.min(1, (deltaGamma * Math.cos(rotation) + deltaBeta * Math.sin(rotation)) / 25));
      targetY = TILT_GAIN * Math.max(-1, Math.min(1, (deltaBeta * Math.cos(rotation) - deltaGamma * Math.sin(rotation)) / 25));
      schedule();
    }

    function syncTiltInput() {
      const available = tiltSupported && coarsePointer.matches && !reducedMotion.matches;
      const waitForClick = available && !tiltAttempted && !document.hidden;
      if (waitForClick !== tiltClickListening) {
        tiltClickListening = waitForClick;
        // 捕获页面任意位置的真实点击，同时让原本的导航、按钮操作继续执行。
        if (waitForClick) document.addEventListener('click', onFirstClick, { capture: true, passive: true });
        else document.removeEventListener('click', onFirstClick, true);
      }
      const listen = available && tiltGranted && visible && !document.hidden;
      if (listen !== tiltListening) {
        tiltListening = listen;
        resetTilt();
        if (listen) window.addEventListener('deviceorientation', onDeviceOrientation, { passive: true });
        else window.removeEventListener('deviceorientation', onDeviceOrientation);
      }
    }

    async function onFirstClick(event: MouseEvent) {
      if (!event.isTrusted || disposed || tiltAttempted || !tiltSupported || !coarsePointer.matches || reducedMotion.matches) return;
      tiltAttempted = true;
      syncTiltInput();
      try {
        // iOS 必须直接在点击回调内请求，不能移到 effect 或定时器中。
        const permission = orientationEvent?.requestPermission
          ? await orientationEvent.requestPermission() : 'granted';
        if (disposed) return;
        tiltGranted = permission === 'granted';
        syncTiltInput();
      } catch {
        // 装饰性效果的授权拒绝或异常静默降级，后续点击不再重复申请。
      }
    }

    function onInputChange() {
      resetTilt();
      syncTiltInput();
    }

    function syncMotionPreference() {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (reducedMotion.matches) {
        x = y = scroll = targetX = targetY = targetScroll = 0;
        paint();
      } else {
        resetPointer();
        updateScroll();
      }
      syncTiltInput();
    }

    function onVisibilityChange() {
      if (document.hidden) {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      } else updateScroll();
      syncTiltInput();
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) updateScroll();
      else {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      }
      syncTiltInput();
    });
    observer.observe(hero);
    hero.dataset.sceneReady = 'true';
    hero.addEventListener('pointermove', onPointerMove, { passive: true });
    hero.addEventListener('pointerleave', onPointerLeave);
    window.addEventListener('scroll', updateScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    reducedMotion.addEventListener('change', syncMotionPreference);
    finePointer.addEventListener('change', onInputChange);
    coarsePointer.addEventListener('change', onInputChange);
    window.addEventListener('orientationchange', resetTilt);
    window.screen.orientation?.addEventListener('change', resetTilt);
    syncTiltInput();
    scrollBaseY = window.scrollY;
    updateScroll();
    layoutSky();

    return () => {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      themeObserver.disconnect();
      stageObserver.disconnect();
      hero.style.removeProperty('--hero-orbit-angle');
      delete hero.dataset.sceneReady;
      hero.removeEventListener('pointermove', onPointerMove);
      hero.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('scroll', updateScroll);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      reducedMotion.removeEventListener('change', syncMotionPreference);
      finePointer.removeEventListener('change', onInputChange);
      coarsePointer.removeEventListener('change', onInputChange);
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      document.removeEventListener('click', onFirstClick, true);
      window.removeEventListener('orientationchange', resetTilt);
      window.screen.orientation?.removeEventListener('change', resetTilt);
    };
  }, []);

  return (
    <svg
      className="hero-scene"
      ref={ref}
      viewBox={`0 0 ${SKY_VIEW.width} ${SKY_VIEW.height}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <mask id={moonMaskId} maskUnits="userSpaceOnUse" x="1245" y="55" width="260" height="260">
          <circle cx={SUN_VIEW.x} cy={SUN_VIEW.y} r={SUN_VIEW.radius} fill="white" />
          <circle cx="1418" cy="144" r="99" fill="black" />
        </mask>
      </defs>

      {/* 天空层：唯一的一层，日月在远处所以不参与镜头推进（推进由 HeroSea 负责海面）。 */}
      <g className="hero-scene__layer" data-depth="0.12">
        <path d="M825-80H1260L870 665H570Z" fill="var(--hero-ray)" opacity="0.45" />
        <g className="hero-scene__sun">
          <circle cx={SUN_VIEW.x} cy={SUN_VIEW.y} r={SUN_VIEW.radius} fill="var(--hero-sun)" />
          <circle
            cx={SUN_VIEW.x}
            cy={SUN_VIEW.y}
            r={SUN_VIEW.ring}
            fill="none"
            stroke="var(--hero-sun)"
            strokeWidth="1"
            opacity="0.3"
          />
        </g>
        <g className="hero-scene__moon">
          <circle cx={SUN_VIEW.x} cy={SUN_VIEW.y} r={SUN_VIEW.radius} fill="var(--hero-moon)" mask={`url(#${moonMaskId})`} />
          <circle
            cx={SUN_VIEW.x}
            cy={SUN_VIEW.y}
            r={SUN_VIEW.ring}
            fill="none"
            stroke="var(--hero-moon)"
            strokeWidth="1"
            opacity="0.2"
          />
        </g>
        <path d="M994 216h83m-41-41v83M1580 133h45m-22-22v45" fill="none" stroke="var(--hero-line)" strokeWidth="1" opacity="0.3" />
        <path d="m1655 220 13-7 13 7m-58 15 9-5 9 5" fill="none" stroke="var(--hero-ink)" strokeWidth="2" opacity="0.4" />
      </g>
    </svg>
  );
}
