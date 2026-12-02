'use client';

// KbForm — 知识库投稿 / 改稿表单。
//
// 【与 BlogForm 同一套界面与语义】标题 / 摘要 / 栏目 / 可见范围 / 正文（MarkdownEditor），
// 字段名、控件、提示位置、提交节奏全部照抄发布文章那张表单 —— 两页的差别只有三处：
//   · 可见范围只有 core / public 两档（知识库没有「仅志愿者及以上」，见 kb-visibility.ts）；
//   · 没有「匿名评论」开关（知识库不提供匿名发表）；
//   · 提交后进入待审状态，而不是直接发布。
//
// 【为什么字段名保持一致】服务端 /api/kb 接受的键与 /api/blogs 同名（title / summary /
// content / visibility），栏目也走 category。读表单值时用 `[name="…"]` 查询而不是
// `form.elements.namedItem` —— ExpandSelect 的触发钮带 id、隐藏 input 带 name，
// namedItem 会拿到 RadioNodeList 并**恒返回空串**（详见 BlogForm 那段注释与
// tests/unit/blog-form-fields.test.ts）。
//
// 【草稿】只有新建页给 draftKey：编辑态的正文来自服务端，本地草稿在编辑态既不读也不写
// —— 否则「上个月新建到一半的半成品」会覆盖正在改的稿子。
import { useEffect, useMemo, useRef, useState } from 'react';
import MarkdownEditor, { type MarkdownEditorHandle } from '@/app/components/MarkdownEditor';
import ExpandSelect, {
  type ExpandSelectGroup,
  type ExpandSelectOption,
} from '@/app/components/ExpandSelect';
import { KB_CONTENT_MAX, KB_SUMMARY_MAX, KB_TITLE_MAX } from '@/lib/kb-limits';
import {
  KB_VISIBILITIES,
  KB_VISIBILITY_DESCRIPTION,
  KB_VISIBILITY_LABEL,
  type KbVisibility,
} from '@/lib/kb-visibility';
import { DEFAULT_CONTENT_FORMAT, type ContentFormat } from '@/lib/content-format';

function toast(msg: string, type: string) {
  if (typeof window === 'undefined') return;
  const w = window as unknown as { showToast?: (m: string, t: string) => void };
  if (w.showToast) w.showToast(msg, type);
}

/** 新建页的本地草稿键。与博客的键**分开**：两边的半成品正文不该互相覆盖。 */
const DRAFT_KEY = 'kb-upload-editor';

/** 表单里会进请求的字段（提交快照与「提交后又改了没」都只认这一处）。 */
interface FormFields {
  title: string;
  summary: string;
  categoryId: string;
  visibility: string;
  allowAnonymousComments: boolean;
  content: string;
}

/** 字段 → 说给用户听的名字（提示里要能点名：改了哪一格没发出去）。 */
const FIELD_LABELS: ReadonlyArray<readonly [keyof FormFields, string]> = [
  ['title', '标题'],
  ['summary', '摘要'],
  ['categoryId', '栏目'],
  ['visibility', '可见范围'],
  ['allowAnonymousComments', '匿名评论开关'],
  ['content', '正文'],
];

export interface KbFormCategory {
  id: number;
  name: string;
  icon?: string | null;
  children: { id: number; name: string; icon?: string | null }[];
}

export interface KbFormInitial {
  id: string;
  title: string;
  summary: string;
  content: string;
  visibility: KbVisibility;
  categoryId: number | null;
  revision: number;
  /** 这条知识允不允许匿名评论（作者可关，默认允许）。 */
  allowAnonymousComments?: boolean;
  syntaxVersion?: string | null;
  format?: ContentFormat | null;
}

export interface KbFormBanInfo {
  reason: string;
  banUntilText: string | null;
  remainingHours: number | null;
}

export default function KbForm({
  categories,
  initial = null,
  banInfo = null,
}: {
  categories: KbFormCategory[];
  initial?: KbFormInitial | null;
  banInfo?: KbFormBanInfo | null;
}) {
  const editing = !!initial;
  const [title, setTitle] = useState(initial?.title ?? '');
  const [categoryValue, setCategoryValue] = useState(String(initial?.categoryId ?? ''));
  const [visibilityValue, setVisibilityValue] = useState<KbVisibility>(initial?.visibility ?? 'core');
  const [format, setFormat] = useState<ContentFormat>(initial?.format ?? DEFAULT_CONTENT_FORMAT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const editorRef = useRef<MarkdownEditorHandle>(null);
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  /** 同一时刻只允许一笔提交在飞：新建态两笔 POST = 两条待审稿。 */
  const savingRef = useRef(false);

  const [initFailed, setInitFailed] = useState(false);
  const [fallbackValue, setFallbackValue] = useState(initial?.content ?? '');

  // 栏目下拉：值与提交字段名都与发布文章一致（隐藏 input name="category"）。
  const categoryGroups = useMemo<ExpandSelectGroup[]>(() => {
    const options: ExpandSelectOption[] = [{ value: '', label: '选择栏目' }];
    for (const category of categories) {
      options.push({
        value: String(category.id),
        label: category.icon ? `${category.icon} ${category.name}` : category.name,
      });
      for (const child of category.children) {
        options.push({
          value: String(child.id),
          label: child.icon ? `${child.icon} ${child.name}` : child.name,
          depth: 1,
        });
      }
    }
    return [{ options }];
  }, [categories]);

  // 可见性选项来自零依赖词表：加档时这里会跟着长出来，不会静默少一个选项。
  const visibilityGroups = useMemo<ExpandSelectGroup[]>(
    () => [
      {
        options: KB_VISIBILITIES.map((value) => ({ value, label: KB_VISIBILITY_LABEL[value] })),
      },
    ],
    []
  );

  const categoryLabel =
    categoryGroups[0].options.find((option) => option.value === categoryValue)?.label ?? '选择栏目';
  const visibilityLabel =
    visibilityGroups[0].options.find((option) => option.value === visibilityValue)?.label ??
    KB_VISIBILITY_LABEL.core;

  /** 编辑器没起来时读兜底 textarea —— 否则用户在那里改的字一个字都不会提交。 */
  function getContent(): string {
    const editor = editorRef.current;
    if (editor?.isReady()) return editor.getDoc();
    return fallbackRef.current?.value ?? fallbackValue;
  }

  function formValue(form: HTMLFormElement, name: string): string {
    const el = form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
    return el?.value ?? '';
  }

  function readFields(form: HTMLFormElement): FormFields {
    return {
      title: formValue(form, 'title'),
      summary: formValue(form, 'summary'),
      categoryId: formValue(form, 'category'),
      visibility: formValue(form, 'visibility'),
      allowAnonymousComments:
        form.querySelector<HTMLInputElement>('[name="allowAnonymous"]')?.checked ?? false,
      content: getContent(),
    };
  }

  function changedLabels(snapshot: FormFields, current: FormFields): string[] {
    return FIELD_LABELS.filter(([key]) => snapshot[key] !== current[key]).map(([, label]) => label);
  }

  /** 组件还挂着吗（异步回调据此决定「这一页还在不在」）。 */
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (savingRef.current) {
      toast('正在提交，请稍候', 'warning');
      return;
    }
    savingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      let snapshot = readFields(form);
      // 格式以编辑器等到的**权威判定**为准；无效增强语法绝不静默存成 Markdown。
      const prepared = editorRef.current?.isReady()
        ? await editorRef.current.prepareSubmit?.()
        : undefined;
      if (!aliveRef.current) return;
      if (prepared?.blocked) {
        editorRef.current?.flushDraft();
        editorRef.current?.focus();
        const count = prepared.blocked.diagnostics.length;
        toast(`${prepared.blocked.message}${count > 0 ? `（${count} 条诊断）` : ''}`, 'error');
        return;
      }
      if (prepared) snapshot = { ...snapshot, content: prepared.content };

      if (!snapshot.title || !snapshot.summary || !snapshot.content) {
        toast('请填写完整信息', 'warning');
        return;
      }
      if (snapshot.title.length > KB_TITLE_MAX) {
        toast(`标题不能超过${KB_TITLE_MAX}个字符`, 'warning');
        return;
      }
      if (snapshot.summary.length > KB_SUMMARY_MAX) {
        toast(`摘要不能超过${KB_SUMMARY_MAX}个字符`, 'warning');
        return;
      }
      if (snapshot.content.length > KB_CONTENT_MAX) {
        toast(`正文不能超过${KB_CONTENT_MAX}个字符`, 'warning');
        return;
      }

      const url = editing ? `/api/kb/${initial!.id}` : '/api/kb';
      const method = editing ? 'PATCH' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          title: snapshot.title,
          summary: snapshot.summary,
          content: snapshot.content,
          visibility: snapshot.visibility,
          category_id: snapshot.categoryId,
          allow_anonymous_comments: snapshot.allowAnonymousComments,
          ...(editing ? { revision: initial!.revision } : {}),
        }),
      });
      const result = (await response.json().catch(() => null)) as
        | { code?: number; message?: string; data?: { id?: string } }
        | null;
      if (!aliveRef.current) return;
      if (!response.ok || !result || result.code !== 200) {
        const message = result?.message || '提交失败，请稍后重试';
        setError(message);
        toast(message, 'error');
        return;
      }

      // 保存成功后把格式下限抬到服务端已持有的值（同 BlogForm 的 F1）：
      // 不抬的话，之后再删光增强语法保存，会以 markdown 覆盖掉已保存的 reactive。
      if (prepared?.format === 'reactive' && format !== 'reactive') {
        setFormat('reactive');
        editorRef.current?.pinSavedFormat('reactive', prepared.syntaxVersion ?? null);
      }

      const id = result.data?.id ?? initial?.id ?? null;
      if (!editing) editorRef.current?.clearDraft();

      // 请求在飞的时候用户还能接着改：有改动就**不跳转**，把改动留在页面上。
      const changed = changedLabels(snapshot, readFields(form));
      if (changed.length > 0) {
        if (!editing && changed.includes('正文')) editorRef.current?.flushDraft();
        toast(
          `已提交的是提交那一刻的${changed.join('、')}；之后的改动还没保存 —— 请再提交一次`,
          'warning'
        );
        return;
      }

      toast(
        editing ? '已重新提交审核，正在返回...' : '投稿成功！审核通过后才会出现在目录里。',
        'success'
      );
      if (id) window.location.href = `/kb/${id}`;
      else window.location.href = '/kb/mine';
    } catch {
      if (aliveRef.current) toast('出现错误，请稍后重试', 'error');
    } finally {
      savingRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  }

  return (
    <section className="blog-form-container" id="kb-form-container">
      {banInfo && (
        <div className="alert alert-danger" role="alert">
          <strong>您已被禁言，无法{editing ? '改稿' : '投稿'}</strong>
          <p style={{ margin: '8px 0 4px' }}>
            <strong>原因：</strong>
            {banInfo.reason}
          </p>
          {banInfo.banUntilText && (
            <p style={{ margin: '4px 0' }}>
              <strong>解除时间：</strong>
              {banInfo.banUntilText}
            </p>
          )}
          {banInfo.remainingHours != null && (
            <p style={{ margin: '4px 0 0' }}>
              <strong>剩余时间：</strong>
              <span className="numeric">
                {banInfo.remainingHours > 24
                  ? `约${(banInfo.remainingHours / 24).toFixed(1)}天`
                  : `约${banInfo.remainingHours.toFixed(1)}小时`}
              </span>
            </p>
          )}
        </div>
      )}

      <form
        id="kbForm"
        onSubmit={submit}
        style={banInfo ? { opacity: 0.5, pointerEvents: 'none' } : undefined}
      >
        <div className="form-group">
          <label htmlFor="title" className="form-label">
            标题
          </label>
          <input
            type="text"
            className="form-control"
            id="title"
            name="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </div>

        <div className="form-group">
          <label htmlFor="summary" className="form-label">
            摘要
          </label>
          <textarea
            className="form-control"
            id="summary"
            name="summary"
            rows={3}
            defaultValue={initial?.summary ?? ''}
            required
          />
          <span className="form-hint text-muted">
            一句话说明这条知识解决什么问题，会显示在目录卡片里。
          </span>
        </div>

        <div className="form-group">
          <label htmlFor="category" className="form-label">
            栏目
          </label>
          <ExpandSelect
            id="category"
            name="category"
            value={categoryValue}
            onChange={setCategoryValue}
            groups={categoryGroups}
            ariaLabel={`栏目：${categoryLabel}`}
          />
        </div>

        {/* 可见范围：与发布文章同构的一个 ExpandSelect（不另造单选组）。
            只有两档 —— 知识库没有「仅志愿者及以上」（见 kb-visibility.ts 的文件头）。 */}
        <div className="form-group">
          <label htmlFor="visibility" className="form-label">
            可见范围
          </label>
          <ExpandSelect
            id="visibility"
            name="visibility"
            value={visibilityValue}
            onChange={(value) => setVisibilityValue(value as KbVisibility)}
            groups={visibilityGroups}
            ariaLabel={`可见范围：${visibilityLabel}`}
          />
          <span className="form-hint text-muted">{KB_VISIBILITY_DESCRIPTION[visibilityValue]}</span>
          {visibilityValue === 'public' && (
            <span className="form-hint text-muted">
              公开后可能被第三方保存，改回站内不会收回已有副本。
            </span>
          )}
        </div>

        {/* 匿名评论开关：作者对**自己的这条知识**的互动规则设置（与发布文章同一处规则）。
            默认勾上（本站口径：默认允许）。关掉只影响「以后还能不能再匿名发」——
            已经发出的匿名评论不受影响（它们的化名序号冻在评论行上）。
            服务端闸门在 kb-comment-service.createKbComment，这里只是让作者改得到。 */}
        <div className="form-group">
          <label className="form-label" htmlFor="allowAnonymous">
            匿名评论
          </label>
          <div className="form-check">
            <input
              type="checkbox"
              className="form-check-input"
              id="allowAnonymous"
              name="allowAnonymous"
              defaultChecked={initial?.allowAnonymousComments ?? true}
            />
            <label className="form-check-label" htmlFor="allowAnonymous">
              允许读者以化名匿名评论
            </label>
          </div>
          <span className="form-hint text-muted">
            同一读者在本条知识下使用固定化名，评论区不展示其账号资料。
          </span>
        </div>

        <div className="form-group">
          <label className="form-label">内容</label>
          {!banInfo && (
            <MarkdownEditor
              id="editor"
              ref={editorRef}
              initialValue={initial?.content ?? ''}
              initialSyntaxVersion={initial?.syntaxVersion ?? null}
              // 只有新建页给草稿键：编辑态的正文是服务端那一份（见文件头）。
              draftKey={editing ? undefined : DRAFT_KEY}
              format={format}
              referenceMode={visibilityValue === 'public' ? 'external' : 'expand'}
              onDraftFormatRestored={setFormat}
              title={title}
              height="60vh"
              onNotify={toast}
              onInitError={(value) => {
                setFallbackValue(value);
                setInitFailed(true);
              }}
            />
          )}
          {initFailed && !banInfo && (
            <>
              <p id="fallback-message" className="form-text">
                Markdown 编辑器加载失败，已切换到基础文本输入框。
              </p>
              <textarea
                id="fallback-editor"
                ref={fallbackRef}
                className="form-control"
                rows={20}
                value={fallbackValue}
                onChange={(e) => setFallbackValue(e.target.value)}
                style={{ fontFamily: 'var(--font-mono)' }}
              />
            </>
          )}
        </div>

        {error && (
          <p className="form-hint" role="alert" style={{ color: 'var(--color-warning-primary)' }}>
            {error}
          </p>
        )}

        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {busy ? '提交中…' : editing ? '重新提交审核' : '提交审核'}
          </button>
          <a href={editing ? `/kb/${initial!.id}` : '/kb'} className="button button-secondary">
            取消
          </a>
        </div>
      </form>
    </section>
  );
}
