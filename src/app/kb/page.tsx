import type { Metadata } from 'next';
import Link from 'next/link';
import Avatar from '@/app/components/Avatar';
import BlogTimestamps from '@/app/components/BlogTimestamps';
import BlogCategorySelect, { type BlogCategoryOption } from '@/app/blog/BlogCategorySelect';
import BlogFilters from '@/app/blog/BlogFilters';
import SearchForm from '@/app/blog/SearchForm';
import SitePager from '@/app/components/SitePager';
import { headers } from 'next/headers';
import { getCurrentUser, hasVolunteerRights, isCoreUser } from '@/lib/auth';
import { checkKbSearchRate, listKbCategoryOptions, listKbDirectory, parseKbSort } from '@/lib/kb-service';
import { clientIp } from '@/lib/request-ip';
import { KB_VISIBILITY_BADGE } from '@/lib/kb-visibility';
import KbSort from './KbSort';

export const dynamic = 'force-dynamic'; // 依赖查询参数，禁用静态化

export const metadata: Metadata = { title: '知识库 - 高三：？' };

interface SearchParams {
  page?: string;
  category?: string;
  search?: string;
  sort?: string;
}

// 知识库目录 —— 对所有人开放（含未登录访客）。
//
// 【只列「够得着」的条目】可见性只有 core / public 两档，收口在
// kb-service.listKbDirectory：它把 viewer 的角色换算成 `visibility in (...)` 传给 SQL。
// 页面**不**在这里再过滤一遍 —— 二次过滤之前，不该看的数据已经下发到客户端了。
//
// 【与博客列表长得一样是刻意的】卡片用的是 .blog-item 那一族类名，筛选条复用
// BlogFilters / SearchForm / BlogCategorySelect —— 两页的外观由此逐像素同源，
// 不会因为「各写一套」而慢慢漂开。差别只有三处：
//   · 没有左侧个人信息悬浮窗（知识库不是「我的文章」视图）；
//   · 排序多一档「最多点赞」（见 KbSort）；
//   · 卡片上带审核状态与「已通过」的时间。
export default async function KbIndexPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const sp = await searchParams;
  const user = await getCurrentUser();
  const viewer = user ? { id: user.id, role: user.role ?? 'user' } : null;
  const page = parseInt(sp.page ?? '1', 10) || 1;
  const sort = parseKbSort(sp.sort);
  const currentSlug = sp.category ?? null;

  // 搜索闸：`content LIKE '%q%'` 是全表扫描，而本目录对游客开放 —— 与 `/api/kb` 共用
  // 同一条额度（checkKbSearchRate）。翻页 / 换栏目不计数，只有真的带搜索词才算。
  const searchLimited = !!sp.search && !checkKbSearchRate(clientIp({ headers: await headers() }));

  const [result, categories] = await Promise.all([
    searchLimited
      ? Promise.resolve({ items: [], total: 0, page: 1, pages: 1 })
      : listKbDirectory({ viewer, page, sort, categorySlug: currentSlug, search: sp.search ?? null }),
    listKbCategoryOptions(),
  ]);

  // 栏目下拉的筛选值是 slug（与博客目录页同口径）。
  const categoryOptions: BlogCategoryOption[] = categories.map((category) => ({
    value: category.slug,
    name: category.name,
    children: category.children.map((child) => ({ value: child.slug, name: child.name })),
  }));

  const qs = (next: number) => {
    const p = new URLSearchParams();
    if (currentSlug) p.set('category', currentSlug);
    if (sp.search) p.set('search', sp.search);
    if (sp.sort) p.set('sort', sp.sort);
    if (next > 1) p.set('page', String(next));
    const s = p.toString();
    return s ? `/kb?${s}` : '/kb';
  };

  const clearHref = (() => {
    const p = new URLSearchParams();
    if (currentSlug) p.set('category', currentSlug);
    if (sp.sort) p.set('sort', sp.sort);
    const s = p.toString();
    return s ? `/kb?${s}` : '/kb';
  })();

  const resetFiltersHref = (() => {
    const p = new URLSearchParams();
    if (sp.sort) p.set('sort', sp.sort);
    const s = p.toString();
    return s ? `/kb?${s}` : '/kb';
  })();

  const canSubmit = isCoreUser(user);
  const canReview = hasVolunteerRights(user);

  return (
    <>
      {/* 抬头与博客目录同一套（.blogs-hero）：居中标题 + 一句说明，动作按钮就落在
          说明的正下方 —— 与博客侧栏那颗「＋ 创建」同一档视觉（.upload-button）。 */}
      <section className="blogs-hero">
        <div className="container">
          <h1>知识库</h1>
          <p>一些可能有用的经验分享</p>
          {(canSubmit || canReview) && (
            <div className="kb-hero-actions">
              {canSubmit && (
                <Link href="/kb/new" className="upload-button">
                  <span className="icon icon-add" aria-hidden="true" />
                  <span>投稿</span>
                </Link>
              )}
              {canReview && (
                /* 审核不带加号：加号表达「新建」，审核只是进入一个既有队列 ——
                   按钮的底色/尺寸仍与投稿同档（.upload-button），只是少了图标那一格。 */
                <Link href="/kb/review" className="upload-button kb-hero-actions__plain">
                  <span>审核</span>
                </Link>
              )}
            </div>
          )}
        </div>
      </section>

      <div className="container">
        {/* 没有左侧个人信息悬浮窗：知识库是「所有人共用的答疑池」，不是「我的文章」。
            内容列另外收到 .kb-main 的宽度里（居中）—— 整页满宽会把搜索框与每张卡片
            拉成又长又扁的一条，读起来很累。 */}
        <div className="kb-main">
            <BlogFilters label="知识库筛选" className="kb-filters">
              <SearchForm
                key={`${currentSlug}:${sp.search ?? ''}`}
                category={currentSlug}
                featured={false}
                scope="all"
                search={sp.search ?? ''}
                clearHref={clearHref}
                sort={sp.sort ?? null}
                basePath="/kb"
                placeholder="搜索标题、摘要、作者、正文..."
              />
              <BlogCategorySelect
                categories={categoryOptions}
                currentValue={currentSlug}
                basePath="/kb"
                showFeatured={false}
              />
              <KbSort />
            </BlogFilters>

            {searchLimited ? (
              <div className="no-blogs">
                <p>搜索太频繁了，请稍候一分钟再试。</p>
              </div>
            ) : result.items.length > 0 ? (
              <div className="blog-list">
                {result.items.map((item) => (
                  <article key={item.id} className="blog-item" id={`id${item.id}`}>
                    {/* 整卡可点击的拉伸链接（与博客卡片同构：作者链接 z-index 置顶） */}
                    <Link href={`/kb/${item.id}`} className="blog-item-cover" aria-label={item.title} />
                    <div className="blog-header">
                      <Link href={`/kb/${item.id}`} className="blog-title">
                        {item.title}
                      </Link>
                      <div className="blog-stats">
                        <span className="blog-likes" title="点赞数">
                          <span className="icon icon-heart-fill" aria-hidden="true"></span>
                          <span className="numeric">{item.likesCount}</span>
                        </span>
                        <span className="blog-comments" title="评论数">
                          <span className="icon icon-chat-dots_new" aria-hidden="true"></span>
                          <span className="numeric">{item.commentsCount}</span>
                        </span>
                      </div>
                    </div>
                    {/* 正文命中的片段优先于摘要 —— 它回答「这条为什么被搜出来」。
                        ⚠️ 纯文本插值：正文是原始 markdown（含字面 HTML），绝不进
                        dangerouslySetInnerHTML。 */}
                    <p className="blog-description">{item.snippet ?? item.summary}</p>
                    <div className="menu-blog-meta">
                      <div className="blog-author">
                        <Link
                          href={`/u/${item.authorId}`}
                          className="blog-author-link"
                          title={item.authorName}
                        >
                          <Avatar
                            userId={item.authorId}
                            frameUrl={item.authorFrameUrl}
                            alt={item.authorName}
                          />
                          <span>{item.authorName}</span>
                        </Link>
                        {item.categoryName && (
                          <span className="blog-category-tag">{item.categoryName}</span>
                        )}
                        {/* 只标非默认档：core 是默认，站内绝大多数条目都是它，标它等于噪音。 */}
                        {item.visibility === 'public' && (
                          <span className="blog-visibility-tag blog-visibility-tag--public">
                            {KB_VISIBILITY_BADGE.public}
                          </span>
                        )}
                      </div>
                      {/* 时间用博客卡片同一个组件：它会按「今年就省略年份」的口径排版，
                          并带北京时间提示 —— 手写 ymd() 会渲染成 2026-11-29，
                          与博客列表的「11月29日」不一致。 */}
                      <BlogTimestamps
                        createdAt={item.reviewedAt ?? item.createdAt}
                        updatedAt={item.updatedAt}
                      />
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="no-blogs">
                <i className="icon icon-journal-text" aria-hidden="true"></i>
                <p>{sp.search ? '没有匹配的条目' : '还没有条目'}</p>
                {sp.search || currentSlug ? (
                  <Link href={resetFiltersHref} className="button-primary">
                    清掉筛选
                  </Link>
                ) : (
                  <p className="kb-empty-hint">
                    {canSubmit ? '你可以先投一篇。' : '注册成为核心用户后可以投稿。'}
                  </p>
                )}
              </div>
            )}

            <SitePager page={result.page} pages={result.pages} href={qs} />
        </div>
      </div>
    </>
  );
}
