'use client';

// AdminWelcomeDm — 「新用户欢迎私聊」文案编辑（**仅站长**）
//
// 与批量私聊**同一页**（/admin/dm）但**不同面板、不同权限**：那个是「现在给这批人
// 发一条」（管理员及以上），这个是「以后每个新注册的人都收到这一条」（仅站长）——
// 文案以站长本人的名义发出，所以页面与服务端接口同档（/api/admin/welcome-dm）。
// 混在同一张表单里还会让人分不清「保存」到底是发给谁。
//
// 【按档位一块面板】注册时的档位由邀请码决定，core / volunteer 收到的是两条不同的
// 欢迎语，所以这里也拆成两块、各自保存。**两块互不回退**：清空志愿者那条只关掉志愿者，
// 核心用户照旧收到自己那条（判定见 src/lib/welcome-dm.ts）。
//
// 空内容 = 关闭（不发）。界面上直接说明这一点，不留「保存了但没生效」的悬念。
//
// ⚠️ 不要在客户端组件里 import src/lib/welcome-dm.ts：它拖着 prisma 进不了客户端包。
// 档位名/提示这类纯展示文案就地写在这里（与 lib 里那张标签表只是一份拷贝，不是判据）。
import { useState } from 'react';
import { useRouter } from 'next/navigation';

export type WelcomeDmRole = 'core' | 'volunteer';

export interface WelcomeDmInitial {
  content: string;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** 每个档位一块面板的展示文案（标题 / 提示 / 控件 id / 占位符）。 */
const ROLE_COPY: Record<
  WelcomeDmRole,
  { title: string; hint: string; label: string; fieldId: string; placeholder: string }
> = {
  core: {
    title: '新用户欢迎私聊 · 核心用户',
    hint: '用核心用户（core）邀请码注册的新用户，注册成功后由站长自动给他发这一条私聊。留空 = 这类新用户不发。',
    label: '核心用户私聊内容',
    fieldId: 'welcomeDmContentCore',
    placeholder: '例如：欢迎来到高三：？。有问题可以先看知识库，也可以在「提问」里发出来。',
  },
  volunteer: {
    title: '新用户欢迎私聊 · 志愿者',
    hint: '用志愿者（volunteer）邀请码注册的新用户，注册成功后由站长自动给他发这一条私聊。留空 = 这类新用户不发。',
    label: '志愿者私聊内容',
    fieldId: 'welcomeDmContentVolunteer',
    placeholder: '例如：欢迎加入志愿者。新投稿会出现在「知识库审核」里，审核标准见站内文档。',
  },
};

export default function AdminWelcomeDm({
  role,
  initial,
}: {
  role: WelcomeDmRole;
  initial: WelcomeDmInitial;
}) {
  const router = useRouter();
  const [content, setContent] = useState(initial.content);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);

  const copy = ROLE_COPY[role];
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
        // role 必须显式带上：接口没有默认档位（漏传 = 改错档位，且是静默的）。
        body: JSON.stringify({ role, content }),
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
      <h2 className="admin-panel__title">{copy.title}</h2>
      <p className="admin-broadcast-hint">{copy.hint}</p>

      <div className="admin-field">
        <label className="admin-field__label" htmlFor={copy.fieldId}>
          {copy.label}
        </label>
        <textarea
          className="form-control admin-field__control"
          id={copy.fieldId}
          rows={5}
          placeholder={copy.placeholder}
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
