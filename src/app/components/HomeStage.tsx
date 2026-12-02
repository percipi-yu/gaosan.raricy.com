'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import HeroLandscape from './HeroLandscape';
import HeroSea from './HeroSea';
import ScrollSnap from './ScrollSnap';
import type { SailboatAnchor } from '@/lib/home-sea';

type Props = {
  blogHref: string;
  /** 帆船在海面上的位置。由服务端读出来传下来（见 lib/home-sea.ts 的 resolveSailboatAnchor）。 */
  anchor: SailboatAnchor;
};

// 卡片视图在滚动里的位置（相对 sticky 层高度的比例）：点「开始探索」跳到这里，
// 展开的进入/退出阈值按同一把尺子给，触屏吸附的卡片停靠点也取这个数 ——
// 三处用同一个值，停下时才是同一幅画面。
const CARD_VIEW_RATIO = 0.55;

/**
 * 首屏「帮助」按钮的去处：站点文档 `content/site-docs/1-致高三同学的一封信.md`。
 *
 * ⚠️ 这里写的是**去掉序号前缀之后的 slug**（见 src/lib/site-docs.ts：URL 里没有那个 `1-`）。
 * 改了那份文档的文件名，这里要跟着改，否则按钮点了是 404。
 * 不加 encodeURIComponent：中文路径交给浏览器/路由按 UTF-8 编码，手动编码在某些
 * 版本里会被再编一次（`%25E8…`）。
 */
const HELP_DOC_HREF = '/docs/致高三同学的一封信';

/** 卡片视图那一格的滚动位置；sticky 层还没挂上时返回 null。 */
function cardViewScrollTop(layer: HTMLElement | null): number | null {
  return layer ? Math.round(layer.getBoundingClientRect().height * CARD_VIEW_RATIO) : null;
}

// 首屏是一次「镜头推进」：页面滚过一小段、或点「开始探索」，文字向上退场、
// 山景靠近并居中、暗色蒙层压下来，探索与三张卡随后浮到蒙层之上。
// 卡片视图固定在视口里，后面的滚动继续走山景的竖直视差，滚完这一段才是页脚。
export default function HomeStage({ blogHref, anchor }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  // inert 只能等挂载后再加：SSR 里没有「展开态」这个概念，若把 inert 写进首屏 HTML，
  // 禁用 JS 的访客会看到卡片却点不动（`html:not(.js)` 只负责版面回退，管不了惰性）。
  // 挂载后客户端接管，收起态卡片与展开态文字层才真正退出焦点序列。
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    const layer = layerRef.current;
    if (!stage || !layer) return;
    let frame = 0;
    // 两个阈值：进入要比退出更难一点，停在交界处来回滚时不至于反复切换。
    // 尺子用 sticky 层的高度（窄屏 lvh、桌面 vh − 顶栏），它不随地址栏收放变化。
    const evaluate = () => {
      frame = 0;
      const travelled = -stage.getBoundingClientRect().top;
      const unit = layer.getBoundingClientRect().height;
      const enter = unit * 0.3;
      const exit = unit * 0.18;
      setExpanded((prev) => (prev ? travelled > exit : travelled >= enter));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(evaluate);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    evaluate();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // 深链：地址里带 #features 时直接进展开态。sticky 层里的锚点本身不产生滚动，
  // 所以这里按同样的位置把页面挪到位，分享与刷新都能回到卡片视图。
  useEffect(() => {
    const applyHash = () => {
      if (window.location.hash !== '#features') return;
      const top = cardViewScrollTop(layerRef.current);
      if (top === null) return;
      window.scrollTo({ top, behavior: 'auto' });
      setExpanded(true);
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, []);

  // 点「开始探索」：跳过默认的锚点跳转（sticky 层里锚点滚不动），把页面一次性挪到
  // 展开态该在的位置，地址栏仍留 #features 以便分享/刷新。
  // 这里用瞬时跳转而不是平滑滚动：sticky 层钉在原处，画面上看不出位移，
  // 而平滑滚动会让滚动与镜头推进抢同一条时间线，读起来就是一次抽搐。
  const onExplore = (event: MouseEvent<HTMLAnchorElement>) => {
    // 带修饰键的点击让它按浏览器默认行为走（新标签打开 #features）。
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const top = cardViewScrollTop(layerRef.current);
    if (top === null) return;
    event.preventDefault();
    window.scrollTo({ top, behavior: 'auto' });
    window.history.replaceState(null, '', '#features');
    setExpanded(true);
    // 焦点跟着视图走：否则键盘用户还停在已经淡出的「开始探索」上。等一帧 ——
    // 卡片区这一帧还带着 inert，立即调用 focus 会被浏览器忽略。
    window.requestAnimationFrame(() => {
      document.getElementById('features-title')?.focus({ preventScroll: true });
    });
  };

  return (
    <div className={`home-stage${expanded ? ' is-expanded' : ''}`} ref={stageRef}>
      <ScrollSnap mode="stage" />
      <div className="hero-section" id="home">
        {/* 触屏吸附的两个停靠点：0 与卡片视图。都用 1px 标记 —— 整屏高的元素当停靠点时，
            顶边与底边之间会空出一段不吸附的位置（见 styles-scss/base/_scroll-snap.scss）。
            卡片视图那格的 top 与「开始探索」的滚动位置同源，lvh 与窄屏 sticky 层等高。 */}
        <div className="home-stage__snap" aria-hidden="true" style={{ top: 0 }} />
        <div
          className="home-stage__snap home-stage__snap--card"
          aria-hidden="true"
          style={{ top: `calc(${CARD_VIEW_RATIO} * 100lvh)` }}
        />
        <div className="home-stage__viewport" ref={layerRef}>
          <HeroLandscape />
          {/* 海 / 帆船 / 羽毛。层级：天空 → 海 → 羽毛 → 帆船 → 蒙层 → 文字与卡片。 */}
          <HeroSea anchor={anchor} />
          <div className="home-stage__scrim" aria-hidden="true" />

          <div className="home-container home-stage__copy" inert={mounted && expanded}>
            <div className="hero-content">
              <p className="hero-eyebrow">gaosan.raricy.com</p>
              <h1 className="hero-title" id="hero-title">高三：？</h1>
              <p className="hero-description">
                这是一个专注于为高三同学服务的交流平台
                <br />
                如果你对网站的内容有任何疑问，可以点击“帮助”
              </p>
              {/* 两颗同款主按钮并排：「开始探索」往下推进镜头，「帮助」跳去那封信。 */}
              <div className="hero-actions">
                <a className="hero-explore" href="#features" onClick={onExplore}>开始探索</a>
                <Link className="hero-explore" href={HELP_DOC_HREF}>帮助</Link>
              </div>
            </div>
          </div>

          <section className="home-features" id="features" aria-labelledby="features-title" inert={mounted && !expanded}>
            <h2 className="home-display" id="features-title" tabIndex={-1}>探索</h2>
            <p className="home-features__sub">纷兮繁兮 · 众生如羽</p>
            <div
              className="home-grid"
              style={{ '--home-card-count': 3 } as CSSProperties}
            >
              <div className="home-grid-item">
                <Link className="feature-card card-story" href="/kb">
                  <div className="card-body home-text-center">
                    <span className="feature-icon" aria-hidden="true"></span>
                    <h4 className="card-title">知识库</h4>
                    <p className="card-text">经过志愿者审核的答疑沉淀。目录对所有人开放，正文按条目档位可见。</p>
                    <span className="home-btn home-btn--outline-primary home-btn--sm">浏览知识库</span>
                  </div>
                </Link>
              </div>

              <div className="home-grid-item">
                <Link className="feature-card card-blog" href={blogHref}>
                  <div className="card-body home-text-center">
                    <span className="feature-icon" aria-hidden="true"></span>
                    <h4 className="card-title">提问</h4>
                    <p className="card-text">提出你的问题，选择可见范围；在评论区等志愿者答疑，或私聊题主。</p>
                    <span className="home-btn home-btn--outline-warning home-btn--sm">去提问</span>
                  </div>
                </Link>
              </div>

              <div className="home-grid-item">
                <Link className="feature-card card-tool" href="/tool">
                  <div className="card-body home-text-center">
                    <span className="feature-icon" aria-hidden="true"></span>
                    <h4 className="card-title">工具</h4>
                    <p className="card-text">常用小工具合集：Base 编码、Hex 查看等，助你更高效。</p>
                    <span className="home-btn home-btn--outline-info home-btn--sm">打开工具箱</span>
                  </div>
                </Link>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
