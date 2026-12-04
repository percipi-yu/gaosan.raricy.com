import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import Avatar from '@/app/components/Avatar';
import BlogTimestamps from '@/app/components/BlogTimestamps';
import CommentSection from '@/app/components/CommentSection';
import ReactiveDocument from '@/app/components/reactive/ReactiveDocument';
import ReadingProgress from '@/app/blog/ReadingProgress';
import { getCurrentUser, hasAdminRights, hasVolunteerRights, isCoreUser } from '@/lib/auth';
import { getKbEntry, KB_STATUS_LABEL, listKbCategoryOptions } from '@/lib/kb-service';
import { kbVisibilityLabelOf } from '@/lib/kb-visibility';
import { resolveReadRender } from '@/lib/reactive/read-render';
import { clientIp } from '@/lib/request-ip';
import { prisma } from '@/lib/db';
import KbReactions from '../KbReactions';
import KbReviewActions from '../KbReviewActions';
import KbCategorySetter from '../KbCategorySetter';

export const dynamic = 'force-dynamic';

// 知识条目详情 —— 版式与博客阅读页同构（同一个 .read-card / .read-hero / 正文容器）。
//
// 【读不到就 404】getKbEntry 的 canView 把「状态 + 可见性 + 软删 + 查看者」合成一个
// 判断；不满足时这里**不区分**「不存在」与「没权限」—— 区分了就等于给出一个
// 可以枚举条目存在性的接口。
//
// 【正文只有一条渲染路径】与博客共用 resolveReadRender：能编译出来就是 reactive，
// 否则给一句可读提示。不存在第二条 Markdown 渲染管线（见 docs/content-rendering.md）。
//
// 【metadata 自己判一次】页面那道守卫管不到 generateMetadata（两个独立的渲染步），
// 判不过就返回中性标题、绝不回显 —— 与 blog/[id]/page.tsx 同一条纪律。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const user = await getCurrentUser();
  const entry = await getKbEntry({
    id,
    viewer: user ? { id: user.id, role: user.role ?? 'user' } : null,
  });
  if (!entry) return { title: '知识库 - 高三：？' };
  return { title: `${entry.title} - 知识库 - 高三：？` };
}

export default async function KbDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  const viewer = user ? { id: user.id, role: user.role ?? 'user' } : null;
  const entry = await getKbEntry({ id, viewer });
  // 不存在 / 已软删 / 待审稿对非作者不可见 / 档位不够 —— 对外同形，一律 404。
  // 知识库目录本身就是公开的，所以不像博客那样把访客引到登录页：一个 core 档条目
  // 对访客来说就是「不存在的页面」，区分只会泄露它存在过。
  if (!entry) notFound();

  const isAuthor = !!user && user.id === entry.authorId;
  const isAdmin = hasAdminRights(user);
  const isReviewer = hasVolunteerRights(user);
  const pendingish = entry.status !== 'approved';

  // 互动区（点赞 / 评论）：core+ **且**这一条已通过审核。
  // 待审 / 已退回的稿子只有作者与审核者看得到，给它开点赞与评论区等于凭空造一个
  // 能写内容的洞口 —— 所以这两块按 status 收口，而不是只判 member。
  const member = isCoreUser(user) ? user : null;
  const interactable = !!member && entry.status === 'approved';

  // 审核区的「栏目」下拉：只有审核者用得上，所以只给审核者取（其余人白花一次查询）。
  const categories = isReviewer ? await listKbCategoryOptions() : [];

  const likeRow =
    member && interactable
      ? await prisma.kbLike.findUnique({
          where: { uq_kb_like_entry_user: { entryId: entry.id, userId: member.id } },
          select: { deleted: true },
        })
      : null;

  const readRender = await resolveReadRender({
    source: entry.content,
    viewer: member
      ? { id: member.id, role: member.role, archivedAt: member.archivedAt }
      : null,
    // 成员视图展开站内引用；访客走 external（引用保留原文，不展开）。
    mode: member ? 'expand' : 'external',
    clientIp: clientIp({ headers: await headers() }),
  });

  const document = readRender.bundle?.result.ok ? readRender.bundle.result.document : null;
  const hostData = readRender.bundle?.hostData;
  const contentRenderer = readRender.choice.renderer;

  // 正文外壳的类名与 id 与博客阅读页**逐字一致**：样式（_blog.scss 的
  // .blog-content-container-container > .blog-content-container）只有一份，
  // 这里另造一套 .kb- 正文容器只会得到「两页字号/边距不一致」的长期漂移。
  const contentNode: ReactNode =
    contentRenderer === 'reactive' && document ? (
      <div className="blog-content-container-container">
        <div
          className="blog-content-container"
          id="userContentContainer"
          data-content-renderer="reactive"
        >
          <ReactiveDocument document={document} hostData={hostData} staticFirst role="read" />
        </div>
      </div>
    ) : (
      <div className="blog-content-container-container">
        <div
          className="blog-content-container"
          id="userContentContainer"
          data-content-renderer="unavailable"
        >
          <div className="reactive-document" role="alert">
            <p>这条内容暂时无法显示；正文格式或渲染器配置有误。</p>
          </div>
        </div>
      </div>
    );

  return (
    <>
      <div className="reading-progress" />
      <ReadingProgress />

      <article className="blog-detail" data-kb-id={entry.id}>
        <div className="blog-content-container-container">
          <div className="read-card">
            <header className="read-hero">
              <h1>{entry.title}</h1>
              <div className="blog-meta" id="blog-meta">
                <Link href={`/u/${entry.authorId}`} className="read-hero__author">
                  <Avatar
                    userId={entry.authorId}
                    frameUrl={entry.authorFrameUrl}
                    alt={entry.authorName}
                    className="read-hero__avatar"
                  />
                  <span className="read-hero__author-name">{entry.authorName}</span>
                </Link>
                <BlogTimestamps createdAt={entry.reviewedAt ?? entry.createdAt} updatedAt={entry.updatedAt} detail />
              </div>
            </header>

            {/* 审核状态条：只有作者与审核者看得到 —— 「待审核 / 已退回」不该成为
                读者可见的标记（读者根本看不到未通过的条目）。退回理由同理。 */}
            {pendingish && (isAuthor || isReviewer) && (
              <div className="kb-status-bar" role="status">
                <span
                  className={
                    'kb-badge' + (entry.status === 'pending' ? ' kb-badge--pending' : '')
                  }
                >
                  {KB_STATUS_LABEL[entry.status]}
                </span>
                <span className="kb-badge">{kbVisibilityLabelOf(entry.visibility)}</span>
                {entry.categoryName && <span className="kb-badge">{entry.categoryName}</span>}
                <span className="kb-status-bar__hint">
                  {entry.status === 'rejected'
                    ? '按审核意见改稿后会重新进入审核队列。'
                    : entry.status === 'retired'
                      ? '已下架的条目不再出现在目录里。'
                      : '志愿者审核通过后才会出现在目录里。'}
                </span>
              </div>
            )}

            {(entry.status === 'rejected' || entry.status === 'retired') &&
              entry.reviewReason &&
              (isAuthor || isReviewer) && (
                <p className="kb-status-bar__reason" role="status">
                  {entry.status === 'retired' ? '下架原因：' : '审核意见：'}
                  {entry.reviewReason}
                </p>
              )}

            {contentNode}
          </div>
        </div>

        {/* 互动区（点赞 / 改稿 / 删除）。未登录与低于 core 的读者不渲染 ——
            与博客阅读页同一条判据：对外视图没有任何站内 affordance。
            待审 / 已退回的稿子照旧挂这一条（只是没有点赞）：作者得能从这里进改稿，
            否则「被退回的稿子看不见出口」就等于退回＝石沉大海。 */}
        {member && (
          <KbReactions
            entryId={entry.id}
            entryTitle={entry.title}
            initialLiked={!!likeRow && !likeRow.deleted}
            initialLikes={entry.likesCount}
            isAuth
            canLike={interactable}
            // 改稿只在「待审 / 已退回」有意义：已通过的条目要修订是另投一条
            //（改稿会让正文变了却不重审，那是审核闭环的漏洞）。
            canEdit={isAuthor && (entry.status === 'pending' || entry.status === 'rejected')}
            // 删除：作者可删自己的（含待审稿），管理员可删他人的。
            canAdminDelete={isAdmin && !isAuthor}
          />
        )}

        {/* 审核区：志愿者及以上。
            · 待审 / 已通过的条目给审核动作（通过 / 退回 / 下架）；
            · **栏目**这一格对任何状态都显示 —— 补分类是审核者的日常维护动作，
              而且最常见的场景恰恰是「已通过但投稿时没选栏目」，不该只在待审时出现。 */}
        {isReviewer && (
          <div className="blog-content-container-container">
            <div className="kb-review-card">
              <h2 className="kb-review-card__title">审核</h2>
              <KbCategorySetter
                id={entry.id}
                categories={categories}
                currentCategoryId={entry.categoryId}
              />
              {(entry.status === 'pending' || entry.status === 'approved') && (
                <KbReviewActions id={entry.id} revision={entry.revision} status={entry.status} />
              )}
            </div>
          </div>
        )}

        {interactable && member && (
          <CommentSection
            target={{ kind: 'kb', id: entry.id }}
            currentUserId={member.id}
            isAdmin={isAdmin}
            canComment
            // 匿名评论由条目作者决定（默认允许），与博客同一条规则：这里只负责把
            // 「这条知识让不让」传下去，真正的闸门在 kb-comment-service.createKbComment。
            allowAnonymousComments={entry.allowAnonymousComments}
            // 知识库不引用单篇博客（要引用就写进正文）。
            allowQuoteBlog={false}
          />
        )}

        {/* 访客视图的出口：读完就是死胡同，而从站外点进来的人没经过本站导航。 */}
        {!member && (
          <div className="mt-3">
            <Link href="/kb" className="read-btn">
              更多条目 →
            </Link>
          </div>
        )}
      </article>
    </>
  );
}
