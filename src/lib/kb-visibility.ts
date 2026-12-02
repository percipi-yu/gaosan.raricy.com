// ─────────────────────────────────────────────────────────────────────────────
// kb-visibility.ts — 知识库可见性的词表（零依赖，服务端与客户端共用）
//
// 【只有两档】core（仅核心用户及以上）/ public（公开）。
// 知识库**没有**「仅志愿者及以上」这一档 —— 博客侧才有。理由不是「少写一档」：
// 知识库的每一篇都要过志愿者审核，若还能把可见范围设成「仅志愿者以上」，那条被
// 审核通过的知识就只能给审核者自己看，与「答疑沉淀」的定位正相反。
// 迁移 49 把库里可能存在的 volunteer 行改写成了 core。
//
// 【与博客共用一份判定】档位标签、判定函数都来自 ./visibility.ts —— 两个域若各写
// 一份 canRead，迟早分叉，症状是「同一条内容在列表页与详情页结论不同」。
// 本文件只做两件事：把词表收窄成两档，并保留 KB_* 前缀的导出名。
//
// 【为什么是零依赖】投稿表单是客户端组件，而 kb-service 拖着 prisma 进不了客户端包。
// 词表是唯一两端都要用的部分；抄一份到前端，改档时会静默漏掉。
//
// 【顺序】数组按「可见范围由小到大」排列，这个顺序就是表单选项的顺序。
// ─────────────────────────────────────────────────────────────────────────────

import {
  VISIBILITY_BADGE,
  VISIBILITY_DESCRIPTION,
  VISIBILITY_LABEL,
  canReadVisibility,
  visibilityLabelOf,
} from './visibility';

/** 知识库只有这两档（是 ./visibility 的**子集**，不是另一套词）。 */
export const KB_VISIBILITIES = ['core', 'public'] as const;

export type KbVisibility = (typeof KB_VISIBILITIES)[number];

/** 人话标签（表单选项、详情页说明共用）。 */
export const KB_VISIBILITY_LABEL: Record<KbVisibility, string> = {
  core: VISIBILITY_LABEL.core,
  public: VISIBILITY_LABEL.public,
};

/** 列表卡片上的短标记。 */
export const KB_VISIBILITY_BADGE: Record<KbVisibility, string> = {
  core: VISIBILITY_BADGE.core,
  public: VISIBILITY_BADGE.public,
};

/** 表单里的一句话解释。 */
export const KB_VISIBILITY_DESCRIPTION: Record<KbVisibility, string> = {
  core: VISIBILITY_DESCRIPTION.core,
  public: VISIBILITY_DESCRIPTION.public,
};

export function isKbVisibility(raw: unknown): raw is KbVisibility {
  return typeof raw === 'string' && (KB_VISIBILITIES as readonly string[]).includes(raw);
}

/**
 * 解析提交上来的可见性。
 *
 * 缺省 → `'core'`：缺省必须取保守那一档，不能让没带字段的请求把条目默认公开出去。
 * 非白名单值（含博客侧的 `volunteer`、历史档名 `internal` / `link`）→ null，
 * 由调用方报 400，**不静默丢弃**：一个还在发博客档位的调用方必须当场被告知。
 */
export function parseKbVisibility(raw: unknown): KbVisibility | null {
  if (raw === undefined || raw === null || raw === '') return 'core';
  return isKbVisibility(raw) ? raw : null;
}

/**
 * 当前查看者能否读这一档。判定本身在 ./visibility.ts（唯一一份）。
 *
 * 非白名单值一律 false：库里的脏值不该因为「恰好没人判」而被放出去。
 */
export function canReadKbVisibility(
  visibility: string,
  viewerRole: string | null | undefined
): boolean {
  if (!isKbVisibility(visibility)) return false;
  return canReadVisibility(visibility, viewerRole);
}

/** 该查看者能读的全部档位（喂给 prisma 的 `where in`）。游客只拿到 public。 */
export function readableKbVisibilities(
  viewerRole: string | null | undefined
): KbVisibility[] {
  return KB_VISIBILITIES.filter((v) => canReadKbVisibility(v, viewerRole));
}

/**
 * 任意可见性值的**人话标签**，含历史档名；都不认识就原样返回。
 *
 * 读侧（列表胶囊、我的投稿）用它，而不是直接 `KB_VISIBILITY_LABEL[raw]` ——
 * 后者遇到迁移前的旧值会渲染成 `undefined`。
 */
export function kbVisibilityLabelOf(raw: string | null | undefined): string {
  return visibilityLabelOf(raw);
}
