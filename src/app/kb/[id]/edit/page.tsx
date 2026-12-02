import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import PageHeader from '@/app/components/PageHeader';
import { requireCoreUser } from '@/lib/guard';
import { getCurrentUser, hasAdminRights, isCurrentlyBanned } from '@/lib/auth';
import { getKbEntry, listKbCategoryOptions } from '@/lib/kb-service';
import { hoursUntil } from '@/lib/db-time';
import { ymdhms } from '@/lib/format';
import KbForm, { type KbFormBanInfo } from '../../KbForm';

export const dynamic = 'force-dynamic';

// metadata 与页面是两个独立的渲染步：下面那道 requireCoreUser() 拦不住这里，
// 所以这里自己判一次档位，判不过就**不查**（不取进内存就不存在漏出去的活口）。
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const user = await getCurrentUser();
  const entry = user ? await getKbEntry({ id, viewer: { id: user.id, role: user.role ?? 'user' } }) : null;
  return { title: entry ? `改稿 - ${entry.title}` : '改稿 - 高三：？' };
}

// 改稿页（仅作者本人；仅待审 / 已退回）。
//
// 【为什么非作者一律 notFound】页面拿到的是详情 DTO，它已经过了 canView —— 作者能看到
// 自己的待审稿，审核者也能。但改稿是作者的权利，所以不渲染「表单在但提交会 403」的页面
// （那种页面看起来能用，点下去才知道不行）。
export default async function KbEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireCoreUser(`/kb/${id}/edit`);
  const entry = await getKbEntry({ id, viewer: { id: user.id, role: user.role ?? 'user' } });
  if (!entry) notFound();
  if (entry.authorId !== user.id) notFound();
  // 已通过 / 已下架的条目不能再改 —— 与本页表单提交时的服务端判据一致。
  if (entry.status !== 'pending' && entry.status !== 'rejected') {
    return (
      <div className="content-wrapper">
        <PageHeader
          title="无法改稿"
          back={{ href: `/kb/${entry.id}`, label: '返回条目' }}
          description="已通过的条目不能改稿。如需修订，请另投一条知识。"
        />
      </div>
    );
  }

  let banInfo: KbFormBanInfo | null = null;
  if (!hasAdminRights(user) && isCurrentlyBanned(user)) {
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
        <h1>改稿</h1>
        <p>重新提交会回到待审核状态，之前的审核记录仍留给志愿者对照。</p>
      </header>
      <KbForm
        categories={categories}
        banInfo={banInfo}
        initial={{
          id: entry.id,
          title: entry.title,
          summary: entry.summary,
          content: entry.content,
          // 列是 TEXT、没有 CHECK 约束：DTO 已把脏值归一化到两档白名单。
          visibility: entry.visibility,
          categoryId: entry.categoryId,
          revision: entry.revision,
          allowAnonymousComments: entry.allowAnonymousComments,
          syntaxVersion: entry.syntaxVersion,
        }}
      />
    </div>
  );
}
