// ─────────────────────────────────────────────────────────────────────────────
// focus-mode.spec.ts —— 专注模式（账号级浏览偏好）
//
// 【功能面】开启专注模式后：博客列表与侧栏隐藏**生效的屏蔽栏目**及其文章并显示
// 关闭横幅；详情页仍可直达。设置页的专注面板已随设置页精简撤掉，开关只走
// PATCH /api/users/me/focus（服务端与页面行为仍由本文件覆盖）。
//
// 【造数纪律 —— 与全库 spec 共存】
//   • 动态幂等：被标记栏目用 uniqueTag 的 slug 现场建（owner API），文章走
//     POST /api/blogs（core，纯接口、不经过编辑器 UI）。绝不 PATCH e2e-cat、不挪 SEED_BLOG。
//   • 每个用例 afterEach 把 focusMode 复位 false（两个 project 共用一个库，
//     残留 focus 会让后续 blog.spec 带着过滤跑）。
//   • 该 spec 文件名序（f）在 admin-permissions（a）/ blog（b）之后，
//     残留的被标记栏目 + 文章只影响自己（blog.spec 无全局计数断言，已核实）。
// ─────────────────────────────────────────────────────────────────────────────

import { test, expect } from '@playwright/test';
import { SEED_USERS, BLOG_BODY_MARKER } from './seed';
import { loginViaApi, uniqueTag } from './helpers';

/**
 * 开/关当前登录用户的专注模式，并把全部子项与自选栏目**复位成默认**。
 *
 * 走真实的 PATCH /api/users/me/focus：e2e 共用一个库，任何一条用例留下
 * 「只屏蔽某板块」「自选了某个板块」都会让后面的 spec 按错误的前提跑。
 */
async function setFocus(page: import('@playwright/test').Page, on: boolean) {
  const res = await page.request.patch('/api/users/me/focus', {
    data: {
      enabled: on,
      blockLobby: true,
      blockGames: true,
      blockFishTrade: true,
      hiddenCategoryIds: null,
    },
  });
  expect(res.status()).toBe(200);
}

/** 建栏目：栏目管理 API 仅站长可用 → 切 owner 会话建，建完换回 core。 */
async function createCategory(
  page: import('@playwright/test').Page,
  opts: { name: string; focusHidden: boolean }
) {
  const tag = uniqueTag();
  const slug = `focus-cat-${tag}`;
  await loginViaApi(page, SEED_USERS.owner.username);
  const res = await page.request.post('/api/admin/categories', {
    data: { name: `${opts.name} ${tag}`, slug, focusHidden: opts.focusHidden },
  });
  await loginViaApi(page, SEED_USERS.core.username);
  expect(res.status(), `建栏目失败: ${JSON.stringify(await res.json().catch(() => ({})))}`).toBe(200);
  const body = (await res.json()) as { category: { id: number } };
  return { id: body.category.id, slug, name: `${opts.name} ${tag}` };
}

/** 建「专注隐藏」栏目（站长默认集合里的一员）。 */
async function createFlaggedCategory(page: import('@playwright/test').Page) {
  return createCategory(page, { name: '专注水区', focusHidden: true });
}

/** core 用户发一篇博客到指定栏目（POST /api/blogs → { blog_id }）。 */
async function createBlogIn(page: import('@playwright/test').Page, categoryId: number | null) {
  const tag = uniqueTag();
  const title = `专注过滤文 ${tag}`;
  const res = await page.request.post('/api/blogs', {
    data: {
      title,
      description: '专注模式 e2e 用',
      content: `# 正文\n\n${BLOG_BODY_MARKER}\n\n专注关键词-${tag}`,
      category_id: categoryId,
    },
  });
  const body = (await res.json()) as { code?: number; blog_id?: string };
  expect(res.status(), `发文失败: ${JSON.stringify(body)}`).toBe(200);
  return { title, id: body.blog_id ?? '' };
}

test.describe('专注模式（博客过滤）', () => {
  test.afterEach(async ({ page }) => {
    await loginViaApi(page, SEED_USERS.core.username);
    await setFocus(page, false);
  });

  test('博客：被标记栏目文章在列表/侧栏/搜索/直达过滤，详情可直达', async ({ page }) => {
    await loginViaApi(page, SEED_USERS.core.username);

    // 造数：被标记栏目 + 其中一篇文章 + 一篇未分类对照
    const { id: catId, slug } = await createFlaggedCategory(page);
    const flagged = await createBlogIn(page, catId);
    const plainTitle = `对照文 ${uniqueTag()}`;
    await page.request.post('/api/blogs', {
      data: { title: plainTitle, description: 'd', content: '# x', category_id: null },
    });

    await setFocus(page, true);
    await page.goto('/blog');
    // 列表：被过滤文不出现、对照文在
    await expect(page.locator(`.blog-item:has-text("${flagged.title}")`)).toHaveCount(0);
    await expect(page.locator(`.blog-item:has-text("${plainTitle}")`)).toHaveCount(1);
    // 栏目下拉：整组入口消失（含「专注水区」根）
    await expect(page.locator(`.blog-category-select__option:has-text("专注水区")`)).toHaveCount(0);
    // 搜索命中关键词也不出现
    await page.goto(`/blog?search=${encodeURIComponent('专注关键词')}`);
    await expect(page.locator(`.blog-item:has-text("${flagged.title}")`)).toHaveCount(0);
    // 分类直达被标记栏目 → 空态（无 no-results 卡片；用列表区无该文且提示存在验证）
    await page.goto(`/blog?category=${slug}`);
    await expect(page.locator(`.blog-item`)).toHaveCount(0);
    // 详情页可直达（正文 marker 由客户端 marked 渲染后出现）
    await page.goto(`/blog/${flagged.id}`);
    await expect(page.locator('body')).toContainText(BLOG_BODY_MARKER, { timeout: 15_000 });
  });

  test('关闭后全部恢复', async ({ page }) => {
    await loginViaApi(page, SEED_USERS.core.username);
    const { id: catId } = await createFlaggedCategory(page);
    const flagged = await createBlogIn(page, catId);

    await setFocus(page, true);
    await page.goto('/blog');
    await expect(page.locator(`.blog-item:has-text("${flagged.title}")`)).toHaveCount(0);

    await setFocus(page, false);
    await page.goto('/blog');
    await expect(page.locator(`.blog-item:has-text("${flagged.title}")`)).toHaveCount(1);
    await expect(page.locator('.focus-banner')).toHaveCount(0);
  });
});
