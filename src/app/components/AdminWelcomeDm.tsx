'use client';

// AdminWelcomeDm — 「新用户欢迎私聊」文案编辑（管理员及以上）
//
// 与批量私聊**同一页**（/admin/dm）但**不同面板**：那个是「现在给这批人发一条」，
// 这个是「以后每个新注册的人都收到这一条」。两者权限面相同，但一个是动作、一个是配置，
// 混在同一张表单里会让人分不清「保存」到底是发给谁。
//
// 空内容 = 关闭（不发）。界面上直接说明这一点，不留「保存了但没生效」的悬念。
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export interface WelcomeDmInitial {
  content: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

export default function AdminWelcomeDm({ initial }: { initial: WelcomeDmInitial }) {
  const router = useRouter();
  const [content, setContent] = useState(initial.content);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);

  const dirty = content !== initial.content;

  async function save() {
    if (busy || !dirty) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch('/api/admin/welcome-dm', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ content }),
      });
      const data = await res.json();
      const ok = data.code === 200;
      setStatus({ text: data.message ?? (ok ? '已保存' : '保存失败'), ok });
      if (ok) router.refresh();
    } catch {
      setStatus({ text: '网络错误', ok: false });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin-panel">
      <h2 className="admin-panel__title">新用户欢迎私聊</h2>
      <p className="admin-broadcast-hint">
        新用户注册成功后，站长会自动给他发这一条私聊（他会直接在「私聊」里看到）。
        留空 = 不发。
      </p>

      <div className="admin-field">
        <label className="admin-field__label" htmlFor="welcomeDmContent">
          私聊内容
        </label>
        <textarea
          className="form-control admin-field__control"
          id="welcomeDmContent"
          rows={5}
          placeholder="例如：欢迎来到高三：？。有问题可以先看知识库，也可以在「提问」里发出来。"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          disabled={busy}
        />
      </div>

      <div className="admin-broadcast-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !dirty}
          onClick={save}
        >
          {busy ? '保存中…' : '保存'}
        </button>
        {status && (
          <span
            className={`admin-broadcast-result ${status.ok ? 'is-ok' : 'is-error'}`}
            role="status"
          >
            {status.text}
          </span>
        )}
      </div>

      {initial.updatedAt && (
        <p className="admin-user-list__note">
          上次修改：{initial.updatedAt.slice(0, 16).replace('T', ' ')}
          {initial.updatedBy ? `（${initial.updatedBy}）` : ''}
        </p>
      )}
    </section>
  );
}
