// ─────────────────────────────────────────────────────────────────────────────
// spider-service.ts — 机器人（站外爬虫 / 聚合器）只读 API 业务逻辑
//
// 三个只读端点。**鉴权在路由层**：需 core+ 登录（见 src/app/api/spider/*/route.ts）。
// 本站的机器人模型一直是「一个 core+ 账号 + 会话 cookie」（docs/bot/chat-bot.md §2），
// 这一组与之一致。因此这里的产物一律是与调用者无关的**公开 DTO** ——
// 不要因为路由层拿得到会话，就往里加随人而变的字段。
//
// ── 【⚠️「站外」描述的是调用者，**不是权限边界**】──────────────────────────────
//
// 「站外爬虫 / 聚合器」说的是**谁在调**（机器人、聚合器），不是「这里放行了什么」。
// 权限边界是 core+ **再叠加文章自己的可见性**：本站的四档是角色维度，
// 「仅志愿者及以上」的帖子对 core 账号也读不到，spider 没有理由比站内多给。
// 机器人能调它，是因为机器人手里就是一个 core+ 账号；它没有绕过任何东西。
//
// 取数口统一带 `SpiderViewer`：文章详情按 `readableVisibilities(role) + link + 作者本人`
// 收口（link 档凭 URL 持有即通行，id 就是那串 URL）；评论列表按「所属文章对查看者可见」
// 收口，并排除已软删文章 —— 否则一条评论的 `blog_id` 就能把 volunteer/link 帖子的
// id 漏出来。别再回到「core+ 全读」的旧口径（那是 raricy 三档时代的规则）。
//   - getSpiderBlog     —— Blog 公开字段 + content/liked/user_fed
//   - getRecentComments —— status='approved' 最近 100 条，含已删除占位
//   - getSpiderComment  —— 按 id 查，is_deleted=false
//
// 评论的**公共字段**序列化复用 comment-service.serializeCommentBase —— 两边各写一份
// 逐字相同的实现，改了一处另一边不会变，而对外契约恰恰最不该 drift。
// 这里只加自己的那一样东西：children 恒为 []（spider 出扁平列表，不是树）。
// 契约用例见 tests/service/spider-comment.test.ts（断言键集合逐字相等，
// 站内给评论新增字段时不会顺着漏到站外）。
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db';
import { serializeCommentBase, type CommentBaseDTO } from './comment-service';
import { categoryFullPath, ymd } from './format';
import { contentFormatFromSyntaxVersion } from './content-format';
import { LINK_VISIBILITY, readableVisibilities } from './blog-visibility';

/** spider 读口的查看者：角色决定能读哪些档位，id 用来放行作者本人。 */
export interface SpiderViewer {
  id: string;
  role: string;
}

/** 评论所属文章对查看者可见的 where 片段（含作者本人，排除软删）。 */
function readableBlogOfComment(viewer: SpiderViewer) {
  return {
    OR: [
      {
        blog: {
          is: {
            ignore: false,
            visibility: { in: readableVisibilities(viewer.role) },
          },
        },
      },
      { blog: { is: { ignore: false, authorId: viewer.id } } },
    ],
  };
}
import type { ContentFormat } from './content-format';
import type { Prisma } from '@prisma/client';

// ── 评论扁平序列化（对外契约，见 tests/service/spider-comment.test.ts）──────────

/** 对外契约：公共部分 + 恒为空的 children。**不得**混入站内才有的字段。 */
export interface SpiderCommentDict extends CommentBaseDTO {
  children: SpiderCommentDict[];
}

/**
 * 只选公共序列化需要的列 —— 刻意**不含** content（Markdown 原文）/ image_id /
 * quote_blog_id：那是站内才下发的字段，spider 没有必要把它们从库里读出来。
 */
const commentSelect = {
  id: true,
  blogId: true,
  parentId: true,
  rootId: true,
  contentHtml: true,
  status: true,
  isDeleted: true,
  likesCount: true,
  // 化名序号：匿名评论的署名由它推出（CommentBaseRow 把它**定为必填**，漏 select 会
  // 直接 tsc 报错 —— 那是刻意的，见那边的注释）。对外接口同样只出化名：
  // 机器人手里是一个 core+ 账号，也就是会去评论区的普通成员，不该比站内多知道什么。
  anonSeq: true,
  createdAt: true,
  updatedAt: true,
  // 装备两列只为算头像框（serializeCommentBase 的 CommentBaseRow 把这两列**定为必填**，
  // 漏 select 会直接 tsc 报错 —— 那是刻意的，见那边的注释）
  author: {
    select: {
      id: true,
      username: true,
      role: true,
      archivedAt: true,
      equippedFrameKey: true,
      equippedFrameExpiresAt: true,
    },
  },
} satisfies Prisma.BlogCommentSelect;

type CommentRow = Prisma.BlogCommentGetPayload<{ select: typeof commentSelect }>;

function serializeComment(c: CommentRow): SpiderCommentDict {
  return {
    ...serializeCommentBase(c),
    children: [], // 扁平输出恒为空数组
  };
}

/**
 * 最近评论：
 * status='approved'，按 created_at 倒序，最多 limit 条。
 * 注意：不过滤 is_deleted —— 已删除但已批准的评论也会出现（content_html 为占位符）。
 */
export async function getRecentComments(
  viewer: SpiderViewer,
  limit = 100
): Promise<SpiderCommentDict[]> {
  const rows = await prisma.blogComment.findMany({
    where: { status: 'approved', ...readableBlogOfComment(viewer) },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: commentSelect,
  });
  return rows.map(serializeComment);
}

/**
 * 单条评论（对齐 CommentService.get_comment）：id 命中且未删除才返回，否则 null。
 */
export async function getSpiderComment(
  commentId: string,
  viewer: SpiderViewer
): Promise<SpiderCommentDict | null> {
  const row = await prisma.blogComment.findFirst({
    where: { id: commentId, isDeleted: false, ...readableBlogOfComment(viewer) },
    select: commentSelect,
  });
  if (!row) return null;
  return serializeComment(row);
}

// ── 博客详情（对齐 BlogService.get_blog_detail + Blog.to_dict）─────────────────

export interface SpiderBlogMeta {
  id: string;
  title: string;
  description: string;
  author_id: string;
  author: string | null;
  date: string | null;
  ignore: boolean;
  likes_count: number;
  comments_count: number;
  fish_count: number;
  category_id: number | null;
  category: string | null;
  category_path: string | null;
  is_featured: boolean;
  /**
   * 正文**语言**的派生标签：'markdown' | 'reactive'（由 syntax_version 派生）。
   * `content` 仍是**源码**，不新增 HTML 字段 —— 这是对外契约的一部分：
   * 消费方可以按 format 分支，但服务端渲染只看源码。
   */
  format: ContentFormat;
  /** 仅 reactive 有意义（语法版本，用于升级审计）；不是渲染开关。 */
  syntax_version: string | null;
  content: string;
  liked: boolean;
  user_fed: boolean;
}

export interface SpiderBlogResult {
  meta: SpiderBlogMeta;
  content: string;
}

/**
 * 博客详情：
 * blog 不存在或 ignore=true → null（路由据此回 404）。
 * liked / user_fed 恒为 false —— 这两个字段随人而变，而本函数的产物是**公开 DTO**，
 * 与调用者是谁无关。鉴权在路由层，拿得到会话也不往下传。
 */
export async function getSpiderBlog(
  blogId: string,
  viewer: SpiderViewer
): Promise<SpiderBlogResult | null> {
  const blog = await prisma.blog.findFirst({
    where: {
      id: blogId,
      ignore: false,
      OR: [
        {
          visibility: {
            in: [...readableVisibilities(viewer.role), LINK_VISIBILITY],
          },
        },
        { authorId: viewer.id },
      ],
    },
    select: {
      id: true,
      title: true,
      description: true,
      authorId: true,
      createdAt: true,
      ignore: true,
      likesCount: true,
      commentsCount: true,
      fishCount: true,
      categoryId: true,
      isFeatured: true,
      author: { select: { username: true } },
      category: { select: { name: true, parentId: true, parent: { select: { name: true } } } },
      content: { select: { content: true, syntaxVersion: true } },
    },
  });
  if (!blog) return null;

  const content = blog.content?.content ?? '';
  const meta: SpiderBlogMeta = {
    id: blog.id,
    title: blog.title,
    description: blog.description,
    author_id: blog.authorId,
    author: blog.author?.username ?? null,
    date: ymd(blog.createdAt),
    ignore: blog.ignore ?? false,
    likes_count: blog.likesCount ?? 0,
    comments_count: blog.commentsCount ?? 0,
    fish_count: blog.fishCount ?? 0,
    category_id: blog.categoryId,
    category: blog.category?.name ?? null,
    category_path: blog.category ? categoryFullPath(blog.category) : null,
    is_featured: blog.isFeatured ?? false,
    format: contentFormatFromSyntaxVersion(blog.content?.syntaxVersion),
    syntax_version: blog.content?.syntaxVersion ?? null,
    content, // 对齐 get_blog_detail：blog_dict['content'] = content
    liked: false, // 公开 DTO：不随调用者变化（理由见 getSpiderBlog 的注释）
    user_fed: false, // 同 liked
  };

  return { meta, content };
}
