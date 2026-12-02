// ─────────────────────────────────────────────────────────────────────────────
// kb-sort.ts — 知识库目录排序的**唯一词表**（零依赖，服务端与客户端共用）
//
// 【为什么单独一个文件】排序控件 `src/app/kb/KbSort.tsx` 是**客户端组件**，而
// `kb-service.ts` 拖着 prisma、进不了客户端包。把 `KB_SORTS` 留在 service 里，
// 前端就只能手抄一份数组 —— 加第四种排序时前端会静默少一个按钮（不报错，只是
// 那一档从此点不到）。所以词表放这里，service 与组件都从它取。
//
// 【顺序】数组顺序 = 滑块里的顺序；`created` 必须排第一（它是默认项）。
// ─────────────────────────────────────────────────────────────────────────────

export const KB_SORTS = ['created', 'updated', 'likes'] as const;

export type KbSort = (typeof KB_SORTS)[number];

/** 控件上的文案（穷尽 Record：加排序时 tsc 当场报错）。 */
export const KB_SORT_LABEL: Record<KbSort, string> = {
  created: '发布时间',
  updated: '更新时间',
  likes: '最多点赞',
};

/**
 * 排序参数解析：只认显式合法值，其余（缺省 / 脏值 / 数组）一律回退 `created`。
 *
 * 回退而不是报错：排序是**视图偏好**，一个坏链接不该把整页打成 400。
 * （真正要 fail-closed 的是写路径，那里不走这个函数。）
 */
export function parseKbSort(raw: unknown): KbSort {
  return (KB_SORTS as readonly string[]).includes(raw as string) ? (raw as KbSort) : 'created';
}
