// ─────────────────────────────────────────────────────────────────────────────
// profile-questions.ts — 个人主页的「公开提问」列表（只读，服务端组件用）
//
// 只取**公开档**（PUBLIC_BLOG_WHERE：visibility=public 且未软删），与 /explore、
// sitemap 同一个集合（唯一定义在 blog-public-scope.ts）。因此这份列表给匿名访客看
// 也不会多露任何东西：列出来的每一篇本来就对游客可读。
//
// 【为什么不在 user-service.getPublicProfile 里】那个 DTO 服务 `/api/users/:id`
// 名片查询（讨论/评论里的 [@用户/张三]），一次名片请求不该顺带查文章列表。
//
// 【失败为什么返回空数组】主页是匿名可达的门面，查询抖动不该让整页 500；
// 空态文案会兜住「确实没有公开提问」与「这次没查出来」两种情形。
// ─────────────────────────────────────────────────────────────────────────────

import { prisma } from './db';
import { PUBLIC_BLOG_WHERE } from './blog-public-scope';

/** 主页列表最多展示几条公开提问。 */
export const PROFILE_QUESTION_LIMIT = 10;

export interface PublicQuestionRow {
  id: string;
  title: string;
  createdAt: Date | null;
  category: { name: string } | null;
}

export async function listPublicQuestionsByAuthor(
  authorId: string,
  take: number = PROFILE_QUESTION_LIMIT
): Promise<PublicQuestionRow[]> {
  try {
    return await prisma.blog.findMany({
      where: { authorId, ...PUBLIC_BLOG_WHERE },
      orderBy: { createdAt: 'desc' },
      take,
      select: {
        id: true,
        title: true,
        createdAt: true,
        category: { select: { name: true } },
      },
    });
  } catch (error) {
    console.error('[profile] 公开提问查询失败', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return [];
  }
}
