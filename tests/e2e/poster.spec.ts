// 个人主页画报 —— 端到端。
//
// 【为什么必须有 e2e】单测能在 Node 里把 SVG 渲染成 PNG 再解码（tests/unit/poster.test.ts），
// 但证明不了「浏览器里点得到入口、弹窗里真出图、下载真拿到文件」。这条链路横跨
// RSC → route handler → sharp → <img>/<a download>，任何一段断掉，单测都是绿的。
//
// 鱼干收款码 / 扫码收款页已随鱼干功能退役（/fish/* 统一 410），对应用例已删。

import { test, expect } from '@playwright/test';
import { loginViaApi } from './helpers';
import { SEED_USERS } from './seed';

const BASE_URL = 'http://127.0.0.1:3100';

/** 弹窗里的预览 <img>：它加载完才会 display:block，所以「可见」就等于「已经出图」。 */
async function expectPosterRendered(page: import('@playwright/test').Page) {
  const modal = page.locator('.poster-modal');
  await expect(modal).toBeVisible();
  const img = modal.locator('.poster-frame__img');
  await expect(img).toBeVisible();
  const naturalWidth = await img.evaluate((el) => (el as HTMLImageElement).naturalWidth);
  expect(naturalWidth, '图必须真渲染出来（破图 naturalWidth 为 0）').toBeGreaterThan(0);
  return modal;
}

test('个人主页画报：本人能生成、能下载；别人的主页没有入口', async ({ page }) => {
  await loginViaApi(page, SEED_USERS.owner.username);
  await page.goto(`/u/${SEED_USERS.owner.id}`);

  const trigger = page.getByRole('button', { name: '生成画报' });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const modal = await expectPosterRendered(page);

  // 下载：同源 <a download>，文件名由前端指定
  const waiting = page.waitForEvent('download');
  await modal.getByRole('link', { name: '下载 PNG' }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toContain(SEED_USERS.owner.username);
  expect(download.suggestedFilename()).toMatch(/\.png$/);

  // Esc 关掉（弹窗是条件渲染，关了就该从 DOM 里消失）
  await page.keyboard.press('Escape');
  await expect(page.locator('.poster-modal')).toHaveCount(0);

  // 别人主页没有这个入口 —— 生成只对自己开放
  await page.goto(`/u/${SEED_USERS.core.id}`);
  await expect(page.locator('.profile-hero__username')).toHaveText(SEED_USERS.core.username);
  await expect(page.getByRole('button', { name: '生成画报' })).toHaveCount(0);
});

test('画报接口的权限：只能给自己生成；未登录一律 401', async ({ page, browser }) => {
  await loginViaApi(page, SEED_USERS.owner.username);

  // 给自己：200 + PNG
  const mine = await page.request.get(`/api/poster/profile/${SEED_USERS.owner.id}`);
  expect(mine.status()).toBe(200);
  expect(mine.headers()['content-type']).toBe('image/png');

  // 给别人：403（画报入口本来就只在本人主页）
  const other = await page.request.get(`/api/poster/profile/${SEED_USERS.core.id}`);
  expect(other.status()).toBe(403);

  // 未登录：401
  const ctx = await browser.newContext();
  try {
    expect(
      (await ctx.request.get(`${BASE_URL}/api/poster/profile/${SEED_USERS.owner.id}`)).status()
    ).toBe(401);
  } finally {
    await ctx.close();
  }
});
