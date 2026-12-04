// ─────────────────────────────────────────────────────────────────────────────
// blog-visibility.ts — 文章可见性的**适配层**（零依赖）
//
// 真正的词表与判据在 `./visibility.ts`（本站四档：link / volunteer / core / public，
// 后三档是角色维度）。本文件只保留**文章域原有的导出名**，让既有调用点不必改名迁移。
//
// 【与 raricy.com 的关系】本站的档位词表已经**完全等于** raricy 的四档
// （`link` / `volunteer` / `core` / `public`），判定与标签都只有 ./visibility.ts 一份。
// 历史：link 档曾被移除、把判据从「档位」换成「谁拿到 URL」的顾虑写在 visibility.ts
// 的文件头，迁移 48 也把旧值改写成了 core；2026-11 站长要求把它加回来，用在提问上。
// 现在它又回到词表里，旧值 `internal` 仍只在历史变更记录里显示。
//
// 【为什么不把判定写在这里】判定必须只有一处（visibility.ts）。本文件若再实现一遍
// canRead，迟早会与知识库那边分叉 —— 症状是「同一篇内容两个页面结论不同」。
// ─────────────────────────────────────────────────────────────────────────────

export {
  VISIBILITIES as BLOG_VISIBILITIES,
  EXTERNAL_VISIBILITIES,
  INDEXABLE_VISIBILITIES,
  LINK_VISIBILITY,
  ROLE_VISIBILITIES,
  VISIBILITY_LABEL,
  VISIBILITY_BADGE,
  VISIBILITY_DESCRIPTION,
  isVisibility,
  isLinkVisibility,
  parseVisibility,
  canReadVisibility,
  readableVisibilities,
  visibilityLabelOf,
  type Visibility as BlogVisibility,
} from './visibility';
