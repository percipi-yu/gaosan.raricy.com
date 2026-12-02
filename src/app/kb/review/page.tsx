import type { Metadata } from 'next';
import Link from 'next/link';
import PageHeader from '@/app/components/PageHeader';
import SitePager from '@/app/components/SitePager';
import { requireVolunteer } from '@/lib/guard';
import { KB_REVIEW_FILTERS, KB_STATUS_LABEL, listKbReviewQueue } from '@/lib/kb-service';
import { KB_VISIBILITY_BADGE } from '@/lib/kb-visibility';
import { ymd } from '@/lib/format';

export const metadata: Metadata = { title: '知识库审核 - 高三：？' };

const FILTER_LABEL: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  rejected: '已退回',
  retired: '已下架',
};

// 审核队列（志愿者及以上）。
//
// 【为什么按状态分栏而不是只列待审】「谁把这条放出去的 / 谁退回的」是志愿者之间
// 交接工作时要看的东西；只看待审队列等于每审完一条就再也查不到它。
// 详细的操作留痕仍在 /audit（审核动作与 AdminActionLog 同事务写入）。
export default async function KbReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string }>;
}) {
  const user = await requireVolunteer('/kb/review');
  const sp = await searchParams;
  const status = (KB_REVIEW_FILTERS as readonly string[]).includes(sp.status ?? '')
    ? (sp.status as string)
    : 'pending';
  const page = parseInt(sp.page ?? '1', 10) || 1;

  const result = await listKbReviewQueue({ reviewerRole: user.role, status, page });
  // 闸门已在 requireVolunteer 判过，这里只做类型收口。
  if (!result) return null;

  return (
    <div className="content-wrapper">
      <PageHeader
        title="知识库审核"
        back={{ href: '/kb', label: '返回知识库' }}
        description="通过后条目进入目录；退回必须给出理由，作者改稿后会重新提交。"
      />

      <nav className="kb-meta" aria-label="按状态筛选">
        {KB_REVIEW_FILTERS.map((f) => (
          <Link
            key={f}
            className={'kb-badge' + (f === status ? ' kb-badge--approved' : '')}
            href={f === 'pending' ? '/kb/review' : `/kb/review?status=${f}`}
          >
            {FILTER_LABEL[f] ?? KB_STATUS_LABEL[f]}
          </Link>
        ))}
      </nav>

      {result.items.length === 0 ? (
        <div className="empty-state">
          <h3>没有条目</h3>
          <p>这个状态下暂时没有需要处理的稿件。</p>
        </div>
      ) : (
        <div className="kb-list">
          {result.items.map((item) => (
            <div key={item.id} className="card kb-card">
              <div className="card-body">
                <h2 className="card-title">
                  <Link href={`/kb/${item.id}`}>{item.title}</Link>
                </h2>
                <p className="card-text">{item.summary}</p>
                <div className="kb-meta">
                  <span className="kb-badge">{KB_VISIBILITY_BADGE[item.visibility]}</span>
                  <span>{item.authorName}</span>
                  <span>第 {item.revision} 版</span>
                  <span>{ymd(item.createdAt) ?? ''}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <SitePager
        page={result.page}
        pages={result.pages}
        href={(n) => {
          const qs = new URLSearchParams();
          if (status !== 'pending') qs.set('status', status);
          if (n > 1) qs.set('page', String(n));
          const s = qs.toString();
          return s ? `/kb/review?${s}` : '/kb/review';
        }}
      />
    </div>
  );
}
