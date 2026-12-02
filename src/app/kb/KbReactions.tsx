'use client';

// KbReactions — 知识条目详情页的读者/作者交互区（点赞 + 改稿 + 删除 + 返回）。
//
// 【为什么不做成博客那套 FeedButton】那边是「点赞 / 投喂 / 收藏 / 可见性 / 删除」五件
// 事的壳层，其中三件（投喂、收藏、可见性变更日志）在知识库没有对应物：没有鱼干体系、
// 知识条目不进收藏夹、可见性只有两档且改稿即重审（不需要单独的「设置可见性」入口）。
// 硬套那套壳只会带进一堆恒空的 props。
//
// 【样式词汇照抄博客】read-controls / read-controls__bar / read-controls__row /
// like-btn / read-count 全部沿用 _blog.scss 里已有的规则 —— 两页的互动条因此**逐像素
// 同源**，不新增一套 .kb- 控件样式。
//
// 写路径：
//   · 点赞 → POST /api/kb/:id/like（kb-service.toggleKbLike，事务内重算计数）
//   · 删除 → DELETE /api/kb/:id（kb-service.softDeleteKbEntry，软删）
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

function toast(msg: string, type: string) {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { showToast?: (m: string, t: string) => void };
  if (w.showToast) w.showToast(msg, type);
}

/** 计数徽标：零值不占宽度；收回时保留上一枚数字供淡出（与 BlogReactions 同款）。 */
function ReadCount({ count, id, className }: { count: number; id: string; className: string }) {
  const visible = count > 0;
  const [lastCount, setLastCount] = useState(count);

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
  entryId: string;
  entryTitle: string;
  /** 当前用户是否已点赞（未登录 / 非 core 传 false）。 */
  initialLiked: boolean;
  /** 点赞总数。 */
  initialLikes: number;
  /** 是否登录（未登录点「返回」之外什么也不做）。 */
  isAuth: boolean;
  /** 是否已作者本人（可改稿、可删除）。 */
  canEdit: boolean;
  /** 是否管理员及以上（可删他人条目）。 */
  canAdminDelete: boolean;
  /**
   * 能不能点赞。**未通过审核的条目传 false** —— 点赞接口对它一律 404（判据在
   * kb-service.toggleKbLike 的事务里），给一个点了会报错的按钮只是噪音。
   */
  canLike?: boolean;
  /** 是否回落 /kb（历史记录不足时「返回」的去处）。 */
  backHref?: string;
}

export default function KbReactions({
  entryId,
  entryTitle,
  initialLiked,
  initialLikes,
  isAuth,
  canEdit,
  canAdminDelete,
  canLike = true,
  backHref = '/kb',
}: Props) {
  const router = useRouter();
  const [liked, setLiked] = useState(initialLiked);
  const [likes, setLikes] = useState(initialLikes);
  const [likeBusy, setLikeBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleLike() {
    if (!isAuth) {
      toast('请先登录后再点赞', 'info');
      window.location.href = '/login';
      return;
    }
    if (likeBusy) return;
    setLikeBusy(true);
    try {
      const res = await fetch(`/api/kb/${entryId}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
      });
      const data = await res.json();
      if (data.code === 200) {
        setLiked(!!data.liked);
        setLikes(typeof data.likes_count === 'number' ? data.likes_count : likes);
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

  async function handleDelete() {
    if (deleting) return;
    // 删除前必须确认：管理员删他人条目还要填理由（进审计日志），这里只做作者态，
    // 管理员的删除入口在管理后台（/admin），不在读者页。
    if (!window.confirm(`确定删除《${entryTitle}》吗？删除后读者将不再看到它。`)) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/kb/${entryId}`, { method: 'DELETE', credentials: 'same-origin' });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.code === 200) {
        toast('条目已删除', 'success');
        router.push(backHref);
        router.refresh();
        return;
      }
      toast(data?.message || '删除失败', 'error');
    } catch {
      toast('网络错误，请稍后重试', 'error');
    } finally {
      setDeleting(false);
    }
  }

  /**
   * 「返回上页」：历史记录多于一条就 back()，否则落回列表页 ——
   * 否则 history.back() 是静默空操作，按钮成死键（与 FeedButton 同一条判据）。
   */
  function handleBack() {
    if (window.history.length > 1) window.history.back();
    else router.push(backHref);
  }

  return (
    <div className="read-controls" id="read-controls">
      <div className="read-controls__bar">
        <button onClick={handleBack} className="read-btn" aria-label="返回上页" title="返回上页">
          <ChevronLeft aria-hidden="true" />
        </button>

        <div className="read-controls__interaction">
          <div className="read-controls__row">
            {canLike && (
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
            )}

            {canEdit && (
              <a className="read-btn" href={`/kb/${entryId}/edit`} title="改稿">
                改稿
              </a>
            )}

            {(canEdit || canAdminDelete) && (
              <button
                type="button"
                className="read-btn"
                onClick={handleDelete}
                disabled={deleting}
                title="删除条目"
              >
                {deleting ? '删除中…' : '删除'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
