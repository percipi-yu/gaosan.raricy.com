'use client';

// BlogReactions — 文章详情页「读者写路径」：点赞 / 收藏。
//
// 事实归属：
//   · BlogLike 行 + 点赞数：唯一写者是 POST /api/blogs/:id/like（blog-service.toggleLike）；
//   · 收藏：由 FavoriteButton 自己持有，本组件只负责摆位置。
//
// 作者/管理员写路径（可见性 / 删除 / 编辑）在 BlogManageMenu / BlogManageDialogs，
// 只读名单投影（点赞者）在 BlogAudienceDialogs —— 不在这里。
// 壳层 BlogInteractions 只保留布局、返回按钮、overlay 开合与 effect 编排。

import { useEffect, useState } from 'react';
import FavoriteButton from './FavoriteButton';

function toast(msg: string, type: string) {
  const w = window as unknown as { showToast?: (m: string, t: string) => void };
  if (w.showToast) w.showToast(msg, type);
}

function ReadCount({ count, id, className }: { count: number; id: string; className: string }) {
  const visible = count > 0;
  const [lastCount, setLastCount] = useState(count);

  // 收回时保留上一枚数字供淡出；零值不占宽度，也不进入辅助技术的读数。
  useEffect(() => {
    if (count > 0) setLastCount(count);
  }, [count]);

  return (
    <span
      className={`read-count numeric${visible ? ' read-count--visible' : ''}`}
      style={{ width: visible ? `calc(${String(count).length}ch + 6px)` : '0px' }}
      aria-hidden={!visible}
    >
      <span className={className} id={visible ? id : undefined}>
        {visible ? count : lastCount || ''}
      </span>
    </span>
  );
}

interface Props {
  blogId: string;
  /** 是否已登录。 */
  isAuth: boolean;
  /** 当前用户是否已点赞。 */
  initialLiked: boolean;
  /** 点赞总数。 */
  initialLikes: number;
  /** 当前用户的任一收藏夹是否含本文 —— 星标按钮的初始态（未登录传 false）。 */
  initialFavorited?: boolean;
}

export default function BlogReactions({
  blogId,
  isAuth,
  initialLiked,
  initialLikes,
  initialFavorited = false,
}: Props) {
  // ── 点赞 ────────────────────────────────────────────────────────────────────
  const [liked, setLiked] = useState(initialLiked);
  const [likes, setLikes] = useState(initialLikes);
  const [likeBusy, setLikeBusy] = useState(false);

  async function handleLike() {
    if (!isAuth) {
      toast('请先登录后再点赞', 'info');
      window.location.href = '/login';
      return;
    }
    setLikeBusy(true);
    try {
      const res = await fetch(`/api/blogs/${blogId}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (data.code === 200) {
        setLiked(!!data.liked);
        setLikes(data.likes_count);
        toast(data.liked ? '已点赞' : '已取消点赞', data.liked ? 'success' : 'info');
      } else {
        toast(data.message || '操作失败', 'error');
      }
    } catch {
      toast('网络错误，请稍后重试', 'error');
    } finally {
      setLikeBusy(false);
    }
  }

  return (
    <div className="read-controls__row">
      <button
        id="like-btn"
        className={`like-btn${liked ? ' liked' : ''}`}
        onClick={handleLike}
        disabled={likeBusy}
        aria-label="点赞"
        aria-pressed={liked}
        title={liked ? '已点赞' : '点赞'}
      >
        <span className="icon icon-heart-fill" aria-hidden="true"></span>
        <ReadCount count={likes} id="like-count" className="like-count-badge" />
      </button>

      {/* 收藏夹（黄色五角星）。刻意**不带计数徽标** —— 站内不显示被收藏数。
          组件自带选择器弹窗；只在这个 member 分支里渲染（见 FavoriteButton 的说明）。 */}
      <FavoriteButton blogId={blogId} initialFavorited={initialFavorited} />
    </div>
  );
}
