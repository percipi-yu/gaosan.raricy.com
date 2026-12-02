// 「凭链接可读」（link 档）—— 第四档可见性的判定与出口。
//
// 【这一档的承诺】只有拿到那段 URL 的人能打开：它**不进任何列表 / 搜索 / 后台 / sitemap /
// 分享卡片**，管理员也不会在后台列表里捡到标题。所以本文件钉两件事：
//   ① 读口：知道 id 就能读（游客也算），作者永远能读；
//   ② 列举口：所有「列出来」的地方都不认它。
//
// 【为什么角色维度判它是 false】link 不由角色授予，`canReadVisibility('link', 任意角色)`
// 恒 false —— 所有 `visibility: { in: readableVisibilities(role) }` 的查询因此天然排除它，
// 不需要在每个列表里各写一遍「再排除 link」。
import { beforeEach, describe, expect, it } from 'vitest';
import { makeBlog, makeUser, resetDb } from '../helpers/db';
import {
  canReadBlog,
  getBlogDetail,
  getExternallyVisibleBlog,
  listBlogs,
  listIndexableBlogs,
} from '@/lib/blog-service';
import { listAdminBlogs } from '@/lib/admin-blog-service';
import {
  canReadVisibility,
  isLinkVisibility,
  parseVisibility,
  readableVisibilities,
  visibilityLabelOf,
} from '@/lib/blog-visibility';

beforeEach(resetDb);

describe('link 档的词表判定', () => {
  it('任何角色都读不到「凭角色」，只有 public 才算对外可见', () => {
    for (const role of ['user', 'core', 'volunteer', 'admin', 'owner', null]) {
      expect(canReadVisibility('link', role), `role=${role}`).toBe(false);
      expect(readableVisibilities(role)).not.toContain('link');
    }
    expect(isLinkVisibility('link')).toBe(true);
    expect(isLinkVisibility('core')).toBe(false);
    expect(parseVisibility('link')).toBe('link');
    expect(visibilityLabelOf('link')).toBe('凭链接可读');
  });
});

describe('link 档的读口：知道 id 就能读', () => {
  it('游客、核心用户都能凭 id 读到正文', async () => {
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'link', title: '只给拿到链接的人' });

    const asGuest = await getBlogDetail(blog.id, null);
    expect(asGuest?.title).toBe('只给拿到链接的人');

    const core = await makeUser({ role: 'core' });
    expect(await getBlogDetail(blog.id, { id: core.id, isCore: true, role: 'core' })).not.toBeNull();
  });

  it('作者永远读得到，且评论 / 点赞的闸门对它放行（持有 URL 即通行）', async () => {
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'link' });

    expect(await getBlogDetail(blog.id, { id: author.id, isCore: true, role: 'core' })).not.toBeNull();
    // 子资源口用的是同一份 readScopeWhere：知道 id 的人能读，就能走互动口（档位另判）
    expect(await canReadBlog(blog.id, null)).toBe(true);
  });

  it('对外出口（分享卡片）不认它 —— OG 必须 404', async () => {
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'link' });
    expect(await getExternallyVisibleBlog(blog.id)).toBeNull();
  });
});

describe('link 档的列举口：一律不认它', () => {
  it('目录 / 站内列表里看不到，连 owner 视角也没有', async () => {
    const author = await makeUser({ role: 'core' });
    await makeBlog({ authorId: author.id, visibility: 'link', title: '不该被列举' });
    await makeBlog({ authorId: author.id, visibility: 'core', title: '正常的' });

    for (const role of ['core', 'volunteer', 'admin', 'owner']) {
      const page = await listBlogs({ viewerRole: role });
      expect(page.blogs.map((b) => b.title), `role=${role}`).toEqual(['正常的']);
    }
    // 游客：core 档与 link 档都看不到（只有 public 会出现在游客列表里）
    expect((await listBlogs({ viewerRole: null })).blogs).toHaveLength(0);
  });

  it('管理后台的文章列表也不列它（管理员不该从后台捡到标题）', async () => {
    const author = await makeUser({ role: 'core' });
    await makeBlog({ authorId: author.id, visibility: 'link', title: '后台也不该看到' });
    await makeBlog({ authorId: author.id, visibility: 'core', title: '后台正常的' });

    const admin = await listAdminBlogs({});
    expect(admin.blogs.map((b) => b.title)).toEqual(['后台正常的']);
  });

  it('sitemap / 可索引清单只有 public', async () => {
    const author = await makeUser({ role: 'core' });
    const linkOnly = await makeBlog({ authorId: author.id, visibility: 'link', title: '不可索引' });
    const publicOne = await makeBlog({ authorId: author.id, visibility: 'public', title: '可索引' });

    // 这个清单只出 id（标题级信息本来就不该进 sitemap 的数据结构）
    const indexable = (await listIndexableBlogs()).map((b) => b.id);
    expect(indexable).toEqual([publicOne.id]);
    expect(indexable).not.toContain(linkOnly.id);
  });

  it('作者自己的「我的文章」里看得到 —— 否则设过去就再也找不回来', async () => {
    const author = await makeUser({ role: 'core' });
    const blog = await makeBlog({ authorId: author.id, visibility: 'link', title: '我的链接稿' });

    const mine = await listBlogs({
      viewerRole: 'core',
      personalScope: { kind: 'mine', userId: author.id },
    });
    expect(mine.blogs.map((b) => b.id)).toEqual([blog.id]);

    // 别人的「我的文章」里没有它
    const other = await makeUser({ role: 'core' });
    const others = await listBlogs({
      viewerRole: 'core',
      personalScope: { kind: 'mine', userId: other.id },
    });
    expect(others.blogs).toHaveLength(0);
  });
});
