import type { Metadata } from 'next';
import { requireCoreUser } from '@/lib/guard';
import { isCurrentlyBanned } from '@/lib/auth';
import { listKbCategoryOptions } from '@/lib/kb-service';
import { hoursUntil } from '@/lib/db-time';
import { ymdhms } from '@/lib/format';
import KbForm, { type KbFormBanInfo } from '../KbForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: '投稿知识库 - 高三：？' };

// 投稿页（核心用户及以上）。
//
// 闸门在服务端：`requireCoreUser()` 未登录跳登录、已登录不够档就地 403。
// 接口 `/api/kb` 自己再判一次同档 —— 页面闸门挡不住直接 POST。
//
// 版式与发布文章页同构：.container + .upload-hero + 共用表单卡
// （.blog-form-container）—— 两处的左右檐沟与卡片宽度因此不会漂开。
export default async function KbNewPage() {
  const user = await requireCoreUser('/kb/new');

  let banInfo: KbFormBanInfo | null = null;
  if (isCurrentlyBanned(user)) {
    // banUntilText 走 ymdhms、remainingHours 走 hoursUntil —— 两者都是「UTC+8 墙上
    // 时间」口径（见 db-time.ts）；用本地 getter / Date.now() 会按服务器时区平移。
    banInfo = {
      reason: user.banReason ?? '',
      banUntilText: ymdhms(user.banUntil),
      remainingHours: hoursUntil(user.banUntil),
    };
  }

  const categories = await listKbCategoryOptions();

  return (
    <div className="container">
      <header className="upload-hero">
        <h1>投稿知识库</h1>
        <p>提交后进入待审核状态；志愿者审核通过后才会出现在目录里。</p>
      </header>
      <KbForm categories={categories} banInfo={banInfo} />
    </div>
  );
}
