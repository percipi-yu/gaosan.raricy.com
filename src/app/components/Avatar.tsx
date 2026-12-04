import type { CSSProperties, MouseEventHandler } from 'react';
import { avatarUrl } from '@/lib/avatar-refs';

// ─────────────────────────────────────────────────────────────────────────────
// Avatar —— 全站**唯一**渲染头像的地方
//
// 【为什么要有它】此前 15 处各写各的 `<img src={/api/avatar/${id}}>`，每个都自己
// 拼模板串、自己记得写 `border-radius: 8%`。收敛成组件之后，尺寸/圆角/兜底只有
// 一份，漏掉某一处也不会静默退回方角（判据见 tests/unit/avatar-sites-guard.test.ts）。
//
// 【为什么没有 'use client'】本组件不碰任何浏览器 API，所以：
//   · 被服务端组件 import → 就在服务端渲染（博客列表 20 个头像 = 0 个 island）
//   · 被客户端组件 import → 进客户端包
// 加一个 `onError` 隐藏破图就会强制它变成客户端组件，让 15 处头像**全部**变成
// hydration 边界。代价换来的是一道已经用「盘上双闸」堵死的失败路径，**不加**。
//
// 【头像框已退役】本站不再提供头像框 / 聊天气泡等装饰系统，组件只画头像位图本身。
// ─────────────────────────────────────────────────────────────────────────────

export interface AvatarProps {
  /** 头像归属者 id。与 `src` 二者至少有一个，都没有则**不渲染**（匿名评论者那条路）。 */
  userId?: string | null;
  /**
   * 头像地址。DTO 已经给了就传（例：评论链路的 `avatar_url`）。
   * 缺省走 `avatarUrl(userId)` —— 别在调用点自己拼模板串，全仓只允许一处拼
   *（tests/unit/avatar-sites-guard.test.ts 盯着）。
   */
  src?: string | null;
  alt: string;

  /** 挂在**外层盒子**上的类（原来是 `.site-user-avatar` / `.chat-msg__avatar` 那一层）。 */
  className?: string;
  /** 挂在**头像 `<img>`** 上的类（原来是 `.comment-author-avatar` 那种直接给 img 的）。 */
  imgClassName?: string;
  /**
   * 仅给原先用**内联尺寸**的那几处（BlogAudienceDialogs 的点赞者/投喂者名单）。
   * 走内联是因为 `docs/frontend-styles.md` §3.4 明确要求「内联样式同样写
   * `border-radius: '8%'`，不要写死 px」。
   */
  size?: number;
  style?: CSSProperties;

  /**
   * 外层元素。默认 `span`；讨论消息作者那处原先是个 `<button>`（点开头像选项框），
   * 传 `'button'` 保持可点击语义。
   */
  as?: 'span' | 'button';
  onClick?: MouseEventHandler<HTMLButtonElement>;
  title?: string;
  /** 只在 `as="button"` 时有意义（span 上没有 role，加 aria-label 是噪音）。 */
  ariaLabel?: string;
  loading?: 'lazy' | 'eager';
}

export default function Avatar({
  userId,
  src,
  alt,
  className,
  imgClassName,
  size,
  style,
  as = 'span',
  onClick,
  title,
  ariaLabel,
  loading,
}: AvatarProps) {
  // ⚠️ 用 `||` 而不是 `??`：DTO 给了**空串**时要当成「没给」，回落到 identicon 兜底
  //（那条路永不 404）。用 `??` 的话空串会被当成一个有效地址穿过 `if (!url)` 的检查，
  // 结果是整个头像不渲染 —— 而「看不到」与「没头像」在页面上长得一样。
  const url = src || (userId ? avatarUrl(userId) : null);
  // 既没有可用的 src 也没有 userId —— 不渲染，而不是渲染一个空 src（那会让浏览器去
  // 请求当前页面地址并画一张裂图）。匿名评论者那条路在这里。
  if (!url) return null;

  const boxClass = className ? `avatar ${className}` : 'avatar';
  const boxStyle: CSSProperties | undefined = size
    ? { width: size, height: size, borderRadius: '8%', ...style }
    : style;
  const imgClass = imgClassName ? `avatar__img ${imgClassName}` : 'avatar__img';

  const layers = <img className={imgClass} src={url} alt={alt} loading={loading} />;

  if (as === 'button') {
    return (
      <button
        type="button"
        className={boxClass}
        style={boxStyle}
        onClick={onClick}
        title={title}
        aria-label={ariaLabel}
      >
        {layers}
      </button>
    );
  }

  return (
    <span className={boxClass} style={boxStyle} title={title}>
      {layers}
    </span>
  );
}
