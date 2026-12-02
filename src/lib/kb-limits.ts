// ─────────────────────────────────────────────────────────────────────────────
// kb-limits.ts — 知识库「标题 / 摘要 / 正文 / 审核意见」长度上限的**唯一定义**
//
// 【为什么单独一个零依赖文件】同一组数字被两端使用 —— 服务端 `kb-service.ts`
// （拖着 prisma）与客户端投稿表单 `kb/page` 下的 `KbForm.tsx`。客户端不能
// import kb-service（会把 prisma / next-headers 打进浏览器包），于是两边各写一份
// 就成了「改一处不报错、只在超限时静默分叉」。
//
// 本文件**禁止 import 任何 service / prisma / node 内置**：它是纯常量模块，
// 客户端与服务端共享。服务端再从 kb-service 重新导出同名的量，保持既有 import 路径不变。
// ─────────────────────────────────────────────────────────────────────────────

/** 标题上限（字符数，按 UTF-16 code unit 计，与服务端 `title.length` 同口径）。 */
export const KB_TITLE_MAX = 80;

/** 摘要上限。列表卡片只放得下一到两句，再多会被截断成无信息的长条。 */
export const KB_SUMMARY_MAX = 200;

/** 正文下限：太短的「知识」没有沉淀价值，也挡不住误触提交。 */
export const KB_CONTENT_MIN = 10;

/** 正文上限。与博客的 250000 不同：知识条目是「一个问题的答案」，不是长文。 */
export const KB_CONTENT_MAX = 40000;

/** 审核意见上限（退回理由 / 下架说明）。 */
export const KB_REASON_MAX = 300;

/** 目录与审核队列的每页条数。 */
export const KB_PAGE_SIZE = 20;
