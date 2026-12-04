// 功能页**行为**端到端（2026-10 UI 重构后保留下来的部分）
//
// 签到概览、流水、排行榜与商城深链都已随鱼干退役（入口 410），对应用例删除；
// 这里只留「接口层看不到、只有真浏览器走一遍才对」的设置页行为：
// 深链可达、加载失败可重试。

import { test, expect, type Page } from '@playwright/test';
import { loginViaApi } from './helpers';
import { SEED_USERS } from './seed';

const DESKTOP = { width: 1440, height: 900 };

async function desktop(page: Page) {
  await page.setViewportSize(DESKTOP);
}

test('设置：深链可达、加载失败可重试', async ({ page }) => {
  await loginViaApi(page, SEED_USERS.core.username);
  await desktop(page);

  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: '设置分组' });
  // 本站只留两段：资料 / 安全与应用（「浏览偏好」「外观」两栏已撤掉）。
  await expect(nav.locator('a')).toHaveCount(2);
  await expect(page.locator('.settings-section').first()).toBeVisible();

  // 深链：两段不同层级的锚点都要真的滚到视口里（数据是客户端拉的，
  // 后插入的节点不会让浏览器自动再滚一次 —— 这是本页最容易静默失灵的地方）。
  // 每次从别的页面整页进来，避免同文档 hash 变化让浏览器自己滚到位、掩盖冷启动问题。
  await page.goto('/');
  await page.goto('/settings#security');
  await expect(page.locator('#security')).toBeInViewport();
  await page.goto('/');
  await page.goto('/settings#profile');
  await expect(page.locator('#profile')).toBeInViewport();

  // 加载失败 → 不出现任何可编辑字段 → 重试后恢复。
  // 换一个查询串强制整页加载（同一地址换 hash 不会重新挂载组件）。
  await page.route('**/api/users/me', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 500 }) })
  );
  await page.goto('/settings?load=fail');
  const state = page.locator('.settings-state');
  await expect(state).toBeVisible();
  await expect(state).toContainText('设置加载失败');
  await expect(page.locator('#editBio')).toHaveCount(0);
  await expect(page.locator('.settings-section')).toHaveCount(0);

  await page.unroute('**/api/users/me');
  await state.getByRole('button', { name: '重试' }).click();
  await expect(page.locator('#editBio')).toBeVisible();
  await expect(nav.locator('a')).toHaveCount(2);
});
