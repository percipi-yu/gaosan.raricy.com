-- 50_kb_anon_and_categories —— 知识库补两件事：匿名评论，以及一套栏目分类。
--
-- 【一、匿名评论（与博客同一套机制）】三列 + 一张表，形状照抄迁移 26：
--   · kb_anon_identities —— 「谁在这条知识下的化名是几号」的身份分配表；
--   · kb_entries.allow_anonymous_comments（默认 true）+ .anon_identity_count（发号器）；
--   · kb_comments.anon_seq（非空 ⇔ 这条是匿名评论，值 = 化名序号）。
-- 匿名只匿**展示层**：author_id 仍是真实用户（删除日志、申诉、限频、作者自删全靠它）。
-- 序号必须冻在行上而不是读时现算 —— 现算会在删评论 / 作者注销时让同一个人的化名
-- 无声改名，那是匿名承诺违约（详见 26_blog_anonymous_comments 的文件头与
-- src/lib/anon-identity.ts）。
--
-- 【二、栏目分类】categories 是本仓**博客与知识库共用**的栏目树（知识库投稿表单的
-- 「栏目」一栏就读它，见 src/lib/kb-service.ts 的 listKbCategoryOptions）。原库的分类
-- 来自 raricy.com 的旧站，本站（高三：？）在建库时是空的，于是这里立一套面向高三
-- 答疑的骨架：4 个根 + 15 个子栏目。全部按 slug 幂等插入 —— 重复执行不会造出第二份，
-- 也不动既有的同 slug 行（站长后来改过的名字 / 排序不会被本迁移覆盖）。
--
-- 【形态必须与 prisma db push 生成的一致】测试库由 schema.prisma 经 db push 生成，
-- 从不跑本目录。类型映射：Int → INTEGER、Boolean → BOOLEAN、DateTime → DATETIME。
-- ⚠️ 复合唯一约束：Prisma 在 SQLite 上**忽略** `@@unique(..., name:)`，物理索引名是
-- 派生名 `<表>_<列...>_key`；本文件照派生名手写（写成 uq_* 就会与 db push 漂移）。

BEGIN IMMEDIATE;

-- ── 一、匿名评论 ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "kb_anon_identities" (
    "id"         INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "entry_id"   TEXT NOT NULL,
    "user_id"    TEXT NOT NULL,
    -- 1-based 化名序号：1 = 这条知识下第一个匿名评论的人（化名见 src/lib/anon-identity.ts）。
    "seq"        INTEGER NOT NULL,
    -- 由应用写 nowForDb()，不在 SQL 里取时间（同全仓口径，见 src/lib/db-time.ts）。
    "created_at" DATETIME NOT NULL,
    CONSTRAINT "kb_anon_identities_entry_id_fkey" FOREIGN KEY ("entry_id")
        REFERENCES "kb_entries" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "kb_anon_identities_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- 一个人在同一条知识下只有一个号（重复的匿名评论复用同一行）。
CREATE UNIQUE INDEX IF NOT EXISTS "kb_anon_identities_entry_id_user_id_key"
    ON "kb_anon_identities"("entry_id", "user_id");
-- 一条知识里一个号只归一个人 —— 发号器偶发重号时在这里当场报错。
CREATE UNIQUE INDEX IF NOT EXISTS "kb_anon_identities_entry_id_seq_key"
    ON "kb_anon_identities"("entry_id", "seq");
CREATE INDEX IF NOT EXISTS "ix_kb_anon_identities_entry_id"
    ON "kb_anon_identities"("entry_id");
CREATE INDEX IF NOT EXISTS "ix_kb_anon_identities_user_id"
    ON "kb_anon_identities"("user_id");

ALTER TABLE "kb_entries" ADD COLUMN "allow_anonymous_comments" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "kb_entries" ADD COLUMN "anon_identity_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "kb_comments" ADD COLUMN "anon_seq" INTEGER;

-- ── 二、栏目分类骨架 ─────────────────────────────────────────────────────────
--
-- sort_order 按 10/20/30 留出插队空间；图标只给根栏目（子栏目在表单里缩进一级，
-- 每行都带表情反而吵）。created_at 取本站墙上时间（UTC+8 贴 Z），与 db-time.ts 同口径。

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '学科', 'subjects', '九门高考科目的答疑沉淀。', NULL, 10, 1, '📘', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'subjects');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '学习与备考', 'study', '怎么学、怎么练、怎么复盘。', NULL, 20, 1, '🧠', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'study');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '心态与生活', 'life', '高三这一年里的情绪、作息与身体。', NULL, 30, 1, '🌱', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'life');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "icon", "created_at")
SELECT '升学与志愿', 'admission', '分数之外的那部分准备工作。', NULL, 40, 1, '🎯', strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'admission');

-- 学科下九个子栏目。
INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '语文', 'chinese', '阅读、作文与文言文。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'chinese');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '数学', 'math', '从函数到导数的题型与思路。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'math');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '英语', 'english', '词汇、语法、阅读与写作。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'english');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '物理', 'physics', '模型、受力分析与实验题。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 40, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'physics');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '化学', 'chemistry', '方程式、工艺流程与实验。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 50, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'chemistry');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '生物', 'biology', '课本细节、遗传与实验设计。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 60, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'biology');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '政治', 'politics', '时政、原理与主观题框架。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 70, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'politics');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '历史', 'history', '时间线、材料题与答题模板。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 80, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'history');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '地理', 'geography', '自然地理与人文地理。', (SELECT "id" FROM "categories" WHERE "slug" = 'subjects'), 90, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'geography');

-- 学习与备考。
INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '学习方法', 'study-methods', '怎么记、怎么练、怎么讲给别人听。', (SELECT "id" FROM "categories" WHERE "slug" = 'study'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'study-methods');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '时间管理', 'time-management', '一轮二轮的节奏、每天的分配。', (SELECT "id" FROM "categories" WHERE "slug" = 'study'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'time-management');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '错题与复盘', 'review-notes', '错题本怎么记才有用、考后怎么复盘。', (SELECT "id" FROM "categories" WHERE "slug" = 'study'), 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'review-notes');

-- 心态与生活。
INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '情绪调节', 'emotions', '焦虑、内耗、考前失眠。', (SELECT "id" FROM "categories" WHERE "slug" = 'life'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'emotions');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '作息与健康', 'sleep-health', '睡眠、饮食、久坐与运动。', (SELECT "id" FROM "categories" WHERE "slug" = 'life'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'sleep-health');

-- 升学与志愿。
INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '志愿填报', 'application', '位次、冲稳保与专业组。', (SELECT "id" FROM "categories" WHERE "slug" = 'admission'), 10, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'application');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '强基与综评', 'special-programs', '强基计划、综合评价与校测。', (SELECT "id" FROM "categories" WHERE "slug" = 'admission'), 20, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'special-programs');

INSERT INTO "categories" ("name", "slug", "description", "parent_id", "sort_order", "is_active", "created_at")
SELECT '专业选择', 'major-choice', '专业是学什么的、以后做什么。', (SELECT "id" FROM "categories" WHERE "slug" = 'admission'), 30, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+8 hours')
WHERE NOT EXISTS (SELECT 1 FROM "categories" WHERE "slug" = 'major-choice');

-- 哨兵：与上面几条同一事务。checksum 由 migrate.mjs 的 markApplied 随后 upsert 成真值。
INSERT INTO _raricy_migrations (name, applied_at, checksum)
  SELECT '50_kb_anon_and_categories', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'pending'
  WHERE NOT EXISTS (SELECT 1 FROM _raricy_migrations WHERE name = '50_kb_anon_and_categories');

COMMIT;
