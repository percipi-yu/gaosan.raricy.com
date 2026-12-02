-- 文章可见性从「受众维度」改为「角色维度」三档。
--
-- 旧（raricy.com）：internal（站内 core+）/ link（凭链接的任何人）/ public（对外可枚举）
-- 新（本站 高三：？）：volunteer（仅志愿者以上）/ core（仅核心用户以上）/ public（公开）
--
-- 映射取**保守**一侧：
--   · internal → core     站内成员可见 → 核心以上可见（人群收窄，不会多放出去）
--   · link     → core     「凭链接可读」在本站不存在；映射到 public 等于把一批文章
--                         一次性对全网放开，且不可逆。宁可收窄，由作者自己重新放开。
-- 历史变更记录（blog_visibility_logs 的 from_value / to_value）**不改写** —— 那是按当时
-- 口径写下的账，改了就变成伪造；读取侧用 visibilityLabelOf 把旧值标成「旧档」。
--
-- ⚠️ 本迁移只动 blogs.visibility，不重建表：SQLite 改不了列默认值，所以生产库那一列的
-- DEFAULT 仍是旧的 'internal'。**没有生产路径依赖它** —— createBlog 每次都显式写这一列
-- （见 prisma/schema.prisma 该列注释）。别为了「修好默认值」去重建表。
UPDATE "blogs" SET "visibility" = 'core' WHERE "visibility" IN ('internal', 'link');
UPDATE "blogs" SET "visibility" = 'core' WHERE "visibility" IS NULL OR "visibility" = '';
