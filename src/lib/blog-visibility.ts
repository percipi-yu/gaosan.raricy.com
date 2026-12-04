// ─────────────────────────────────────────────────────────────────────────────
// blog-visibility.ts — 文章可见性的**适配层**（零依赖）
//
// 真正的词表与判据在 `./visibility.ts`（本站四档：link / volunteer / core / public，
// 后三档是角色维度）。本文件只保留**文章域原有的导出名**，让既有调用点不必改名迁移。
//
// 【词表只有一份】本站文章档位为四档（`link` / `volunteer` / `core` / `public`），
// 判定与标签都只有 ./visibility.ts 一份。link 档曾被移除、后按站长要求在提问上恢复：
// 判据从「档位」换成「谁拿到 URL」的顾虑写在 visibility.ts 的文件头，迁移 48 也把旧值
// 改写成了 core；旧值 `internal` 仍只在历史变更记录里显示。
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
