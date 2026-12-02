'use client';

// AdminDmSender — 管理员**批量私聊**工作台（真的建/复用私聊会话并投递消息）。
//
// 【与「群发通知」的区别】那条只写 notifications 表（铃铛里的一条），收件人要自己去
// 看；这条进的是私聊，收件人能在「私聊」里直接回复。所以它有自己的限额（单次 ≤ 50 人、
// 6 次/分钟）与逐条结果（谁没发出去、为什么）。
//
// 【谁能用】管理员及以上。门禁在 /admin/dm/layout.tsx 与 /api/admin/dm 两处，
// 本组件不做权限判断（只按能力展示控件：非 core+ 的账号不可勾选）。
//
// 视觉沿用管理端既有词汇：`.admin-broadcast-grid`（左选人 / 右编写）、`.admin-search`、
// `.admin-user-pick`、`.admin-field` —— 与「通知发送」那张工作台同一个观感。
import { useEffect, useMemo, useState } from 'react';
import { Check, Search } from 'lucide-react';

interface UserLite {
  id: string;
  username: string;
  email: string;
  role: string;
}

const ROLE_BADGE: Record<string, { cls: string; label: string }> = {
  owner: { cls: 'admin-chip--brand', label: '站长' },
  admin: { cls: 'admin-chip--brand', label: '管理员' },
  volunteer: { cls: 'admin-chip--success', label: '志愿者' },
  core: { cls: 'admin-chip--success', label: '认证用户' },
  user: { cls: '', label: '普通用户' },
};

const ROLE_CAN_RECEIVE = ['core', 'volunteer', 'admin', 'owner'];

/** 与 admin-dm-service 的 AdminDmSkipReason 一一对应（界面只说结果，不解释实现）。 */
const SKIP_LABEL: Record<string, string> = {
  self: '是管理员自己',
  duplicate: '重复勾选',
  not_found: '用户不存在',
  archived: '账号已归档',
  not_core: '不是核心用户（进不了私聊）',
  channel_failed: '会话创建失败',
  send_failed: '消息发送失败',
  rate_limited: '触发限频',
};

const USER_PAGE_SIZE = 100;
const MAX_USER_PAGES = 100;
/** 与服务端一致的单次上限（服务端仍是权威，这里只用于提前提示）。
 *  20 = 「发起私聊 20/分钟」那条额度 —— 一次能真的发完的上限，见 admin-dm-service 文件头。 */
const MAX_RECIPIENTS = 20;

export default function AdminDmSender() {
  const [users, setUsers] = useState<UserLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [truncated, setTruncated] = useState(false);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    text: string;
    ok: boolean;
    skipped: Array<{ userId: string; reason: string }>;
  } | null>(null);

  const toast = (text: string, type: 'success' | 'error' | 'warning' | 'info' = 'info') => {
    const w = window as unknown as { showToast?: (m: string, t: string) => void };
    if (w.showToast) w.showToast(text, type);
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loaded: UserLite[] = [];
      try {
        for (let page = 1; ; page += 1) {
          const res = await fetch(`/api/admin/users?perPage=${USER_PAGE_SIZE}&page=${page}`, {
            credentials: 'same-origin',
          });
          const data = await res.json();
          if (cancelled) return;
          if (data.code !== 200 || !Array.isArray(data.users)) {
            setLoading(false);
            return;
          }
          for (const u of data.users as UserLite[]) {
            loaded.push({ id: u.id, username: u.username, email: u.email, role: u.role });
          }
          setUsers([...loaded]);
          if (!data.pagination?.has_next) {
            setLoading(false);
            return;
          }
          if (page >= MAX_USER_PAGES) {
            setTruncated(true);
            setLoading(false);
            return;
          }
        }
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) => u.username.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
    );
  }, [users, search]);

  const selectedNames = users.filter((u) => selected.includes(u.id)).map((u) => u.username);

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!selected.length) {
      toast('请先勾选接收人', 'warning');
      return;
    }
    if (!content.trim()) {
      toast('请填写私聊内容', 'warning');
      return;
    }
    if (selected.length > MAX_RECIPIENTS) {
      toast(`单次最多发送给 ${MAX_RECIPIENTS} 人`, 'warning');
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/admin/dm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ userIds: selected, content }),
      });
      const data = await res.json();
      const ok = data.code === 200;
      setResult({
        text: data.message ?? (ok ? '已发送' : '发送失败'),
        ok,
        skipped: Array.isArray(data.skipped) ? data.skipped : [],
      });
      if (ok) {
        setContent('');
        setSelected([]);
      }
    } catch {
      setResult({ text: '网络错误', ok: false, skipped: [] });
    } finally {
      setBusy(false);
    }
  }

  /** 未发送原因按条数汇总（50 人的批次逐条列出来没法看）。 */
  const skippedSummary = useMemo(() => {
    if (!result?.skipped.length) return '';
    const counts = new Map<string, number>();
    for (const item of result.skipped) {
      const label = SKIP_LABEL[item.reason] ?? item.reason;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return [...counts.entries()].map(([label, n]) => `${label} ${n} 人`).join('、');
  }, [result]);

  return (
    <div className="admin-broadcast-grid">
      {/* 左：多选接收人 */}
      <div className="admin-broadcast-picker">
        <div className="admin-broadcast-picker__head">
          <h2 className="admin-broadcast-picker__title">选择接收人</h2>
          <span className="admin-section-count numeric">{selected.length}</span>
        </div>

        <label className="admin-search">
          <span className="admin-search__icon" aria-hidden="true">
            <Search />
          </span>
          <input
            type="search"
            className="admin-search__input"
            placeholder="搜索用户…"
            aria-label="搜索接收人"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>

        {loading && users.length === 0 ? (
          <p className="admin-user-list__empty">加载中…</p>
        ) : filtered.length === 0 ? (
          <p className="admin-user-list__empty">没有匹配的用户</p>
        ) : (
          <div className="admin-user-list" id="dmUserList">
            {filtered.map((u) => {
              const badge = ROLE_BADGE[u.role] ?? ROLE_BADGE.user;
              const checked = selected.includes(u.id);
              // 只有 core+ 能进私聊：非核心用户不提供勾选（服务端也会拒）。
              const canReceive = ROLE_CAN_RECEIVE.includes(u.role);
              // ⚠️ 行是 `<button role="checkbox">` 而不是 `<label><input/></label>`：
              // 原生 checkbox 包在 label 里时，点整行会**转发一次 click 给 input**，而 input
              // 自己的 onChange 又跑一次 —— React 里表现为「勾了立刻又取消」（净零）。
              // 用按钮承担 checkbox 语义（aria-checked + 空格/回车可切换），视觉方块自带。
              return (
                <button
                  key={u.id}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={!canReceive}
                  className={`admin-user-pick${checked ? ' is-selected' : ''}${canReceive ? '' : ' is-disabled'}`}
                  data-user-id={u.id}
                  onClick={() => toggle(u.id)}
                >
                  <span className={`admin-user-pick__box${checked ? ' is-checked' : ''}`} aria-hidden="true">
                    {checked && <Check />}
                  </span>
                  <span className="admin-user-pick__main">
                    <span className="admin-user-pick__name">{u.username}</span>
                    <span className="admin-user-pick__email">{u.email}</span>
                  </span>
                  <span className={`admin-chip ${badge.cls}`.trim()}>{badge.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {truncated && (
          <p className="admin-user-list__note">
            用户过多，仅加载前 <span className="numeric">{users.length}</span> 名；搜索只覆盖已加载的用户。
          </p>
        )}
      </div>

      {/* 右：写内容 + 发送 */}
      <form className="admin-broadcast-form" id="dmForm" onSubmit={submit}>
        <div className="admin-field">
          <label className="admin-field__label" htmlFor="dmRecipients">
            接收人
          </label>
          <input
            type="text"
            className="form-control admin-field__control"
            id="dmRecipients"
            readOnly
            value={selectedNames.join('、')}
            placeholder="请在左侧勾选接收人"
          />
          <small className="admin-broadcast-hint">
            单次最多 {MAX_RECIPIENTS} 人；只有核心用户及以上能收私聊，其余用户无法勾选。
          </small>
        </div>

        <div className="admin-field">
          <label className="admin-field__label" htmlFor="dmContent">
            私聊内容
          </label>
          <textarea
            className="form-control admin-field__control"
            id="dmContent"
            rows={6}
            placeholder="请输入要发送的私聊内容…"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            disabled={busy}
          />
          <small className="admin-broadcast-hint">
            这是真的私聊：收件人会在「私聊」里看到这条消息，并可直接回复。
          </small>
        </div>

        <div className="admin-broadcast-actions">
          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy || !selected.length || !content.trim()}
          >
            {busy ? '发送中…' : `发送给 ${selected.length} 人`}
          </button>
          {selected.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setSelected([])}
              disabled={busy}
            >
              清空勾选
            </button>
          )}
          {result && (
            <span
              className={`admin-broadcast-result ${result.ok ? 'is-ok' : 'is-error'}`}
              role="status"
            >
              {result.text}
            </span>
          )}
        </div>

        {skippedSummary && (
          <p className="admin-user-list__note" role="status">
            未发送：{skippedSummary}
          </p>
        )}
      </form>
    </div>
  );
}
