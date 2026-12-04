import type { Metadata } from 'next';
import Link from 'next/link';
import PageHeader from '@/app/components/PageHeader';
import { requireCoreUser } from '@/lib/guard';
import { listMyKbEntries, KB_STATUS_LABEL } from '@/lib/kb-service';
import { KB_VISIBILITY_BADGE } from '@/lib/kb-visibility';
import { ymd } from '@/lib/format';

export const metadata: Metadata = { title: '我的投稿 - 高三：？' };

// 我的投稿（核心用户及以上）：连待审与被退回的稿件一起列出来 ——
// 作者必须能看到「我投过什么、现在卡在哪」，否则退回等于石沉大海。
export default async function KbMinePage() {
  const user = await requireCoreUser('/kb/mine');
  const items = await listMyKbEntries(user.id);

  return (
    <div className="content-wrapper">
      <PageHeader
        title="我的投稿"
        back={{ href: '/kb', label: '返回知识库' }}
        description="待审核与被退回的稿件都在这里；退回的稿件改稿后会重新进入审核。"
        actions={<Link href="/kb/new" className="btn btn-primary">投稿</Link>}
      />

      {items.length === 0 ? (
        <div className="empty-state">
          <h3>还没有投稿</h3>
          <p>把你在答疑里反复讲过的那个问题写成一条知识，别人就不用再问第二遍。</p>
        </div>
      ) : (
        <div className="kb-list">
          {items.map((item) => (
            <div key={item.id} className="card kb-card">
              <div className="card-body">
                <h2 className="card-title">
                  <Link href={`/kb/${item.id}`}>{item.title}</Link>
                </h2>
                <p className="card-text">{item.summary}</p>
                <div className="kb-meta">
                  <span
                    className={
                      'kb-badge' +
                      (item.status === 'pending'
                        ? ' kb-badge--pending'
                        : item.status === 'approved'
                          ? ' kb-badge--approved'
                          : '')
                    }
                  >
                    {KB_STATUS_LABEL[item.status]}
                  </span>
                  <span className="kb-badge">{KB_VISIBILITY_BADGE[item.visibility]}</span>
                  <span>{ymd(item.updatedAt) ?? ''}</span>
                  {(item.status === 'pending' || item.status === 'rejected') && (
                    <Link href={`/kb/${item.id}/edit`}>改稿</Link>
                  )}
                </div>
                {(item.status === 'rejected' || item.status === 'retired') &&
                  item.reviewReason && (
                    <p className="form-hint">
                      {item.status === 'retired' ? '下架原因：' : '审核意见：'}
                      {item.reviewReason}
                    </p>
                  )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
