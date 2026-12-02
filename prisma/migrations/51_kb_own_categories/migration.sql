-- 51_kb_own_categories —— 知识库与提问各用一套栏目分类。
--
-- 【为什么分家】categories 是从 raricy.com 继承的**博客栏目树**（博客列表的栏目筛选、
-- 发布文章的「栏目」下拉都读它）。知识库是「答疑沉淀」，它的分类维度（学科 / 学习与备考 /
-- 心态与生活 / 升学与志愿）与提问区的文章栏目不是一回事；共用一棵树会让两边互相污染：
-- 发布文章时看见「数学」，投知识库时看见博客的栏目。
--
-- 【本迁移做四件事】
--   1. 建 kb_categories（与 categories 同构，但去掉博客专属列：exclude_from_all /
--      admin_only_posting / notify_admin_on_post / focus_hidden —— 那四个都是博客列表
--      的行为开关，知识库没有对应语义）；
--   2. 把这套高三分类种进新表（迁移 50 当时种错在了 categories 里）；
--   3. kb_entries 的栏目列改指向新表：加 kb_category_id → 按 slug 把旧值搬过去 →
--      删掉旧的 category_id（SQLite 3.35+ 的 DROP COLUMN；本机 3.46）；
--   4. 从 categories 里删掉第 2 步那批行 —— **只在没有任何博客文章引用它时**才删，
--      免得把站长已经挂上去的文章变成孤儿。
--
-- 【为什么能安全 DROP COLUMN】kb_entries 的子表（kb_comments / kb_likes /
-- kb_anon_identities）引用的是 kb_entries.id，与这一列无关；而 DROP COLUMN 前必须先
-- 删掉引用它的索引（ix_kb_entries_category），否则 SQLite 拒绝。列上的外键约束随列
-- 一起消失，这正是我们要的 —— 新列 kb_category_id 自己带着指向 kb_categories 的外键。
--
-- 【幂等】整份脚本在一个事务里；重复执行时 ADD COLUMN 会撞「duplicate column」，
-- 但 migrate 的哨兵与 checksum 表让整份文件只在第一次运行（同 26 / 50 的写法）。

BEGIN IMMEDIATE;

CREATE TABLE IF NOT EXISTS "kb_categories" (
    "id"          INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name"        TEXT NOT NULL,
    "slug"        TEXT NOT NULL,
    "description" TEXT DEFAULT '',
    "parent_id"   INTEGER,
    "sort_order"  INTEGER DEFAULT 0,
    "is_active"   BOOLEAN DEFAULT true,
    "icon"        TEXT DEFAULT '',
    "created_at"  DATETIME,
    CONSTRAINT "kb_categories_slug_key" UNIQUE ("slug"),
    CONSTRAINT "kb_categories_parent_id_fkey" FOREIGN KEY ("parent_id")
        REFERENCES "kb_categories" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "ix_kb_categories_slug" ON "kb_categories"("slug");
CREATE INDEX IF NOT EXISTS "ix_kb_categories_parent_id" ON "kb_categories"("parent_id");
CREATE INDEX IF NOT EXISTS "ix_kb_categories_is_active" ON "kb_categories"("is_active");
CREATE INDEX IF NOT EXISTS "ix_kb_categories_sort_order" ON "kb_categories"("sort_order");

-- ── 分类骨架：4 个根 + 15 个子栏目（与迁移 50 种下的那套同名同 slug）────────────

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '学科', 'subjects', '九门高考科目的答疑沉淀。', NULL, 10, 1, '📘', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'subjects');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '学习与备考', 'study', '怎么学、怎么练、怎么复盘。', NULL, 20, 1, '🧠', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'study');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '心态与生活', 'life', '高三这一年里的情绪、作息与身体。', NULL, 30, 1, '🌱', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'life');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '升学与志愿', 'admission', '分数之外的那部分准备工作。', NULL, 40, 1, '🎯', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'admission');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '语文', 'chinese', '阅读、作文与文言文。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'chinese');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '数学', 'math', '从函数到导数的题型与思路。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'math');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '英语', 'english', '词汇、语法、阅读与写作。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'english');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '物理', 'physics', '模型、受力分析与实验题。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 40, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'physics');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '化学', 'chemistry', '方程式、工艺流程与实验。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 50, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'chemistry');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '生物', 'biology', '课本细节、遗传与实验设计。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 60, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'biology');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '政治', 'politics', '时政、原理与主观题框架。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 70, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'politics');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '历史', 'history', '时间线、材料题与答题模板。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 80, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'history');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '地理', 'geography', '自然地理与人文地理。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'subjects'), 90, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'geography');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '学习方法', 'study-methods', '怎么记、怎么练、怎么讲给别人听。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'study'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'study-methods');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '时间管理', 'time-management', '一轮二轮的节奏、每天的分配。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'study'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'time-management');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '错题与复盘', 'review-notes', '错题本怎么记才有用、考后怎么复盘。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'study'), 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'review-notes');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '情绪调节', 'emotions', '焦虑、内耗、考前失眠。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'life'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'emotions');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '作息与健康', 'sleep-health', '睡眠、饮食、久坐与运动。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'life'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'sleep-health');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '志愿填报', 'application', '位次、冲稳保与专业组。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'admission'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'application');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '强基与综评', 'special-programs', '强基计划、综合评价与校测。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'admission'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'special-programs');

INSERT INTO "kb_categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '专业选择', 'major-choice', '专业是学什么的、以后做什么。', (SELECT "id" FROM "kb_categories" WHERE "slug" = 'admission'), 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "kb_categories" WHERE "slug" = 'major-choice');

-- ── kb_entries 的栏目列改指向 kb_categories ───────────────────────────────────
--
-- 顺序有讲究：先删旧索引（DROP COLUMN 不允许列上还有索引），再加新列，
-- 按 slug 把旧值搬过去，最后删旧列、建新索引。

DROP INDEX IF EXISTS "ix_kb_entries_category";

ALTER TABLE "kb_entries" ADD COLUMN "kb_category_id" INTEGER REFERENCES "kb_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 旧值指向 categories，按 slug 一一对应搬到新表；旧栏目标题若在新表里不存在
-- （站长自建过别的栏目），这一格回落 NULL = 未分类，不会留下悬空外键。
UPDATE "kb_entries"
SET "kb_category_id" = (
  SELECT k."id"
  FROM "categories" c
  JOIN "kb_categories" k ON k."slug" = c."slug"
  WHERE c."id" = "kb_entries"."category_id"
)
WHERE "category_id" IS NOT NULL;

ALTER TABLE "kb_entries" DROP COLUMN "category_id";

CREATE INDEX IF NOT EXISTS "ix_kb_entries_category" ON "kb_entries"("kb_category_id");

-- ── 从博客栏目树里清掉这批知识库分类 ─────────────────────────────────────────
--
-- 只删「没有任何博客文章引用」的那些行：站长若已经把某篇文章挂到「数学」上，
-- 那一行留着（知识库那条也只删自己的映射，不影响博客）。
DELETE FROM "categories"
WHERE "slug" IN (
  'subjects','study','life','admission',
  'chinese','math','english','physics','chemistry','biology','politics','history','geography',
  'study-methods','time-management','review-notes',
  'emotions','sleep-health',
  'application','special-programs','major-choice'
)
AND NOT EXISTS (SELECT 1 FROM "blogs" b WHERE b."category_id" = "categories"."id");

-- 哨兵：与上面几条同一事务。checksum 由 migrate.mjs 的 markApplied 随后 upsert 成真值。
INSERT INTO _raricy_migrations (name, applied_at, checksum)
  SELECT '51_kb_own_categories', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'pending'
  WHERE NOT EXISTS (SELECT 1 FROM _raricy_migrations WHERE name = '51_kb_own_categories');

COMMIT;
