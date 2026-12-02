import type { Metadata } from 'next';
import { requireCoreUser } from '@/lib/guard';
import { isCurrentlyBanned } from '@/lib/auth';
import { getCategoryHierarchy } from '@/lib/blog-service';
import { ymdhms } from '@/lib/format';
import { hoursUntil } from '@/lib/db-time';
import BlogForm, { type BlogFormBanInfo } from '@/app/components/BlogForm';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '发起提问 - 高三：？',
};

// 发起提问 — 表单为共用的 BlogForm，页头为 upload-hero。
// 文案统一用「提问」：顶栏、目录页、《提问使用指南》用的都是这个词，
// 这里再写「文章」等于同一个东西在四页上有三个名字。
export default async function UploadBlogPage() {
  const user = await requireCoreUser();

  let banInfo: BlogFormBanInfo | null = null;
  if (isCurrentlyBanned(user)) {
    // banUntilText 走 ymdhms、remainingHours 走 hoursUntil —— 两者都是「UTC+8 墙上时间」
    // 口径（见 db-time.ts）；用本地 getter / Date.now() 会按服务器时区或真实 UTC 平移。
    banInfo = {
      reason: user.banReason ?? '',
      banUntilText: ymdhms(user.banUntil),
      remainingHours: hoursUntil(user.banUntil),
    };
  }

  const categories = await getCategoryHierarchy();

  return (
    /* 整页收进 .container：页头与表单卡片都靠它拿左右檐沟。此前两者直挂 <main> 上，
       窄屏下标题左右贴屏幕边，.blog-form-container（max-width 900 + margin auto，
       自己没有横向内边距）也整张卡片顶着屏幕两条边。 */
    <div className="container">
      <header className="upload-hero">
        <h1>发起提问</h1>
        <p>用 Markdown 编辑器写下你的问题，发布时选择可见范围。</p>
      </header>
      <BlogForm categories={categories} banInfo={banInfo} />
    </div>
  );
}