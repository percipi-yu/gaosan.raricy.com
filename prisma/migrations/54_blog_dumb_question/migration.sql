-- 54_blog_dumb_question —— 提问可以自愿挂一个「dumb question」标签。
--
-- 【为什么是 blogs 上的一列】它是**这一篇帖子**的属性（题主提交时勾的），随帖子
-- 一起被编辑 / 删除 / 列表读取；放 users 上会让「同一题主的所有帖子」一起变色，
-- 放单独的关系表又要为一行布尔值写一遍并发与软删除。
--
-- 【默认 false】存量帖子一列都没勾过，加列时按默认值补齐即可 —— 不给任何存量内容
-- 增加新的展示标记。读侧也按 `=== true` 判，NULL / 脏值一律当「没勾」。
--
-- 【形态必须与 prisma db push 生成的一致】NOT NULL 带默认值，SQLite 的
-- ALTER TABLE ADD COLUMN 允许（无默认值的 NOT NULL 会直接被拒）。

ALTER TABLE "blogs" ADD COLUMN "dumb_question" BOOLEAN NOT NULL DEFAULT false;
