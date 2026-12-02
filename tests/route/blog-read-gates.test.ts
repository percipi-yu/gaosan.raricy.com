// 「仅志愿者及以上」文章的**子资源出口**必须复判可见性 —— route 层。
//
// 【两件事别混】档位（core+）管的是「你有没有资格用博客区」，可见性（volunteer / core /
// public）管的是「这一篇你能读哪一篇」。评论 / 点赞 / 投喂各自一条路由，历史上只判了前者：
// 于是核心用户拿到 id 就能读到私有文章的整个评论树，还能往自己读不到的文章里发评论 / 点赞
// （都会给作者推通知）。本文件钉住「读不到就一律 404，与详情口同形」。
//
// 【反方向也要钉】读口不能把志愿者降权成 core：`/api/blogs/:id` 曾经只传 isCore，
// getBlogDetail 于是退回 `'core'` —— 志愿者读「仅志愿者及以上」的文章反被 404，而页面
// 是 200。构造 viewer 一律走 blogViewerOf。
//
// 【DB】真实 SQLite（tests/.tmp/test-*）。

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { session } = vi.hoisted(() => ({ session: { token: undefined as string | undefined } }));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (session.token ? { value: session.token } : undefined),
  }),
}));

import { GET as getBlog } from '@/app/api/blogs/[id]/route';
import { GET as listComments, POST as createComment } from '@/app/api/blogs/[id]/comments/route';
import { POST as likeBlog } from '@/app/api/blogs/[id]/like/route';
import { POST as feedBlog } from '@/app/api/blogs/[id]/feed/route';
import { createSessionToken } from '@/lib/session';
import { makeBlog, makeUser, prisma, resetDb } from '../helpers/db';

beforeEach(async () => {
  session.token = undefined;
  await resetDb();
});

const login = async (id: string) => {
  session.token = await createSessionToken({ uid: id, sv: 0 });
};

const params = (id: string) => ({ params: Promise.resolve({ id }) });

const post = (url: string, body?: unknown) =>
  new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

/** 直接在库里造一条已通过审核的评论（不经过路由，避免被待测的闸门挡住）。 */
const seedComment = async (blogId: string, authorId: string, content: string) => {
  const now = new Date();
  return prisma.blogComment.create({
    data: {
      id: `c_${Math.random().toString(36).slice(2)}`,
      blogId,
      authorId,
      content,
      contentHtml: content,
      status: 'approved',
      isDeleted: false,
      likesCount: 0,
      createdAt: now,
      updatedAt: now,
    },
  });
};

describe('GET /api/blogs/:id 不把志愿者降权成 core', () => {
  it('志愿者能读「仅志愿者及以上」的文章，核心用户读不到', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer', title: '只给志愿者' });

    const volunteer = await makeUser({ role: 'volunteer' });
    await login(volunteer.id);
    const ok = await getBlog(new Request('http://localhost/x'), params(blog.id));
    expect(ok.status).toBe(200);
    expect((await ok.json()).blog).toMatchObject({ title: '只给志愿者', visibility: 'volunteer' });

    // 反方向：核心用户仍然读不到（放宽不能变成放水）
    const core = await makeUser({ role: 'core' });
    await login(core.id);
    expect((await getBlog(new Request('http://localhost/x'), params(blog.id))).status).toBe(404);
  });

  it('作者本人永远读得到自己的文章（哪怕设成比自己高的档位）', async () => {
    // 作者是 core，却把文章设成「仅志愿者及以上」：详情页与接口都要能打开，
    // 否则「隐私设置」会把主人锁在门外（知识库早就定过同一条口径）。
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });

    await login(author.id);
    const res = await getBlog(new Request('http://localhost/x'), params(blog.id));
    expect(res.status).toBe(200);
    expect((await res.json()).blog).toMatchObject({ id: blog.id, visibility: 'volunteer' });

    // 子资源口也跟着放行：作者要能给自己文章的评论树/点赞走同一条判据
    const comments = await listComments(
      new Request(`http://localhost/api/blogs/${blog.id}/comments`),
      params(blog.id)
    );
    expect(comments.status).toBe(200);
  });
});

describe('评论读口必须过文章可见性', () => {
  it('核心用户读不到志愿者档文章的评论树', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });
    await seedComment(blog.id, author.id, '私有文章里的讨论');

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const res = await listComments(
      new Request(`http://localhost/api/blogs/${blog.id}/comments`),
      params(blog.id)
    );
    expect(res.status).toBe(404);
    // 404 的 body 里不能夹带评论内容
    expect(JSON.stringify(await res.json())).not.toContain('私有文章里的讨论');
  });

  it('志愿者读得到同一篇的评论树（同一判据的另一侧）', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });
    await seedComment(blog.id, author.id, '私有文章里的讨论');

    const volunteer = await makeUser({ role: 'volunteer' });
    await login(volunteer.id);
    const res = await listComments(
      new Request(`http://localhost/api/blogs/${blog.id}/comments`),
      params(blog.id)
    );
    expect(res.status).toBe(200);
    const payload = await res.json();
    expect(payload.comments).toHaveLength(1);
    expect(payload.comments[0].content).toBe('私有文章里的讨论');
  });

  it('核心档文章的评论对核心用户照常可读（回归）', async () => {
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'core' });
    await seedComment(blog.id, author.id, '普通评论');

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const res = await listComments(
      new Request(`http://localhost/api/blogs/${blog.id}/comments`),
      params(blog.id)
    );
    expect(res.status).toBe(200);
    expect((await res.json()).comments).toHaveLength(1);
  });

  it('不存在的文章与读不到的文章同形（都是 404）', async () => {
    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const res = await listComments(
      new Request('http://localhost/api/blogs/does-not-exist/comments'),
      params('does-not-exist')
    );
    expect(res.status).toBe(404);
  });
});

describe('评论写口必须过文章可见性', () => {
  it('核心用户不能往志愿者档文章里发评论，且没有落库', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const res = await createComment(
      post(`http://localhost/api/blogs/${blog.id}/comments`, { content: '我看不到这篇' }),
      params(blog.id)
    );
    expect(res.status).toBe(404);
    expect(await prisma.blogComment.count({ where: { blogId: blog.id } })).toBe(0);
  });

  it('志愿者可以在同一篇里发评论（另一侧不被误伤）', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });

    const volunteer = await makeUser({ role: 'volunteer' });
    await login(volunteer.id);
    const res = await createComment(
      post(`http://localhost/api/blogs/${blog.id}/comments`, { content: '读得到才写' }),
      params(blog.id)
    );
    expect(res.status).toBe(200);
    expect(await prisma.blogComment.count({ where: { blogId: blog.id } })).toBe(1);
  });
});

describe('点赞 / 投喂必须过文章可见性', () => {
  it('核心用户不能给志愿者档文章点赞', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const res = await likeBlog(post(`http://localhost/api/blogs/${blog.id}/like`), params(blog.id));
    expect(res.status).toBe(404);
    expect(await prisma.blogLike.count({ where: { blogId: blog.id } })).toBe(0);
  });

  it('核心用户不能给志愿者档文章投喂鱼干', async () => {
    const author = await makeUser({ role: 'volunteer' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'volunteer' });

    const core = await makeUser({ role: 'core', driedFish: 10 });
    await login(core.id);
    const res = await feedBlog(
      post(`http://localhost/api/blogs/${blog.id}/feed`, { amount: 1 }),
      params(blog.id)
    );
    expect(res.status).toBe(404);
    // 鱼干没有被扣走
    const after = await prisma.user.findUnique({ where: { id: core.id }, select: { driedFish: true } });
    expect(after?.driedFish).toBe(core.driedFish);
  });

  it('核心档文章的点赞照常可用（回归）', async () => {
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'core' });

    const core = await makeUser({ role: 'core' });
    await login(core.id);
    const res = await likeBlog(post(`http://localhost/api/blogs/${blog.id}/like`), params(blog.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ code: 200, liked: true });
  });
});
