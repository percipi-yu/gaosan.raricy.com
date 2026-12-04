'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KB_REASON_MAX } from '@/lib/kb-limits';

type ReviewAction = 'approve' | 'reject' | 'retire';

/**
 * 知识库审核按钮组（志愿者及以上）。
 *
 * 【动作与状态机对齐】`approve` / `reject` 只对「待审核」有效，`retire` 只对
 * 「已通过」有效 —— 按钮按当前状态只渲染得动的那几个，但**服务端仍会再判一次**
 * （reviewKbEntry 的条件写带 status 谓词）。前端藏按钮不是权限，是体验。
 *
 * 【为什么退回要理由】退回是作者改稿的唯一线索。「没过」而不说为什么，
 * 作者只能盲改，第二轮还是同一个问题 —— 这是审核队列最容易积压的成因。
 * 【为什么下架也要理由】下架是把已发布的内容拿掉；不说原因，作者只会看到条目
 * 突然从目录里消失，既不知道怎么改，也无从判断是不是误操作。
 */
export default function KbReviewActions({
  id,
  revision,
  status,
}: {
  id: string;
  revision: number;
  status: string;
}) {
  const router = useRouter();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: ReviewAction) {
    if (busy) return;
    if (action !== 'approve' && !reason.trim()) {
      setError(action === 'reject' ? '退回时必须填写理由' : '下架时必须填写理由');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/kb/${id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, reason, revision }),
      });
      const data = (await res.json().catch(() => null)) as
        | { code?: number; message?: string }
        | null;
      if (!res.ok || !data || data.code !== 200) {
        setError(data?.message || '操作失败，请稍后重试');
        return;
      }
      setReason('');
      router.refresh();
    } catch {
      setError('操作失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  }

  const canApproveOrReject = status === 'pending';
  const canRetire = status === 'approved';

  return (
    <div className="kb-review">
      <div className="form-group">
        <label className="form-label" htmlFor={`kb-reason-${id}`}>审核意见 / 下架原因</label>
        <textarea
          id={`kb-reason-${id}`}
          className="form-control"
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          maxLength={KB_REASON_MAX}
          placeholder="退回或下架时必须填写理由；通过时可留空。"
        />
      </div>

      {error && (
        <p className="form-hint" role="alert" style={{ color: 'var(--color-warning-primary)' }}>
          {error}
        </p>
      )}

      <div className="d-flex gap-2">
        {canApproveOrReject && (
          <>
            <button type="button" className="btn btn-sm btn-success" disabled={busy} onClick={() => send('approve')}>
              通过
            </button>
            <button type="button" className="btn btn-sm btn-warning" disabled={busy} onClick={() => send('reject')}>
              退回
            </button>
          </>
        )}
        {canRetire && (
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => send('retire')}>
            下架
          </button>
        )}
      </div>
    </div>
  );
}
