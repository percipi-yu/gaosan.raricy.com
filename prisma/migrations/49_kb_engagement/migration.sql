-- 知识库对齐博客：栏目 + 点赞 + 评论，并把可见性收成两档。
--
-- 【为什么一次迁移做完三件事】三者是同一个功能面（「知识库按博客的样子跑起来」）：
-- 列表要按栏目筛、按点赞排，详情要有评论区。拆成三条迁移只会让中间态跑不起来。
--
-- 【可见性收成两档】知识库**没有**「仅志愿者及以上」这一档（见 src/lib/kb-visibility.ts）。
-- 迁移 47 建表时沿用了博客的三档，这里把可能存在的 volunteer 行改写成 core ——
-- 取**放宽**一侧是刻意的：知识库条目的可见性由作者的投稿表填写，而其语义是「哪些读者
-- 能看这条答疑」。把 volunteer 收成「只有志愿者能看」等于让一条已通过审核的知识
-- 对绝大多数读者消失，而作者当时的意思是「别公开」；core 这一侧同时满足「不公开」
-- 与「作者读得到之外的人也能用得上」。
UPDATE "kb_entries" SET "visibility" = 'core' WHERE "visibility" = 'volunteer';
UPDATE "kb_entries" SET "visibility" = 'core' WHERE "visibility" IS NULL OR "visibility" = '';

-- 栏目：与博客共用 categories 树。SQLite 允许 ADD COLUMN 带 REFERENCES，但要求默认值
-- 为 NULL（本列正是 NULL = 未分类），所以不需要重建表。
ALTER TABLE "kb_entries" ADD COLUMN "category_id" INTEGER REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- 冗余计数：行数在软删之后不再等于「可见数」，所以计数必须单独存一列并由写口重算
-- （同 blogs.likes_count / comments_count 的口径）。
ALTER TABLE "kb_entries" ADD COLUMN "likes_count" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "kb_entries" ADD COLUMN "comments_count" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS "ix_kb_entries_likes_count" ON "kb_entries"("likes_count");
CREATE INDEX IF NOT EXISTS "ix_kb_entries_category" ON "kb_entries"("category_id");

-- 点赞。唯一约束保证「一人一条最多一赞」，取消点赞只翻 deleted（保留行，
-- 全站口径是永不物理删除；也让「赞过又取消」这件事可被审计）。
CREATE TABLE IF NOT EXISTS "kb_likes" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "entry_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "created_at" DATETIME,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "deleted_at" DATETIME,
  FOREIGN KEY ("entry_id") REFERENCES "kb_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kb_like_entry_user" ON "kb_likes"("entry_id", "user_id");
CREATE INDEX IF NOT EXISTS "ix_kb_likes_entry_id" ON "kb_likes"("entry_id");
CREATE INDEX IF NOT EXISTS "ix_kb_likes_user_id" ON "kb_likes"("user_id");

-- 评论。楼中楼语义照抄 blog_comments（parent_id 直接父级 + root_id 顶层串），
-- 但没有 anonymous 相关列（anon_seq）与 quote_blog_id —— 知识库不提供匿名发表，
-- 也不引用单篇博客，见 prisma/schema.prisma 的 KbComment 注释。
CREATE TABLE IF NOT EXISTS "kb_comments" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "entry_id" TEXT NOT NULL,
  "author_id" TEXT NOT NULL,
  "parent_id" TEXT,
  "root_id" TEXT,
  "content" TEXT NOT NULL,
  "content_html" TEXT,
  "image_id" TEXT,
  "status" TEXT DEFAULT 'approved',
  "is_deleted" BOOLEAN DEFAULT false,
  "likes_count" INTEGER DEFAULT 0,
  "created_at" DATETIME,
  "updated_at" DATETIME,
  FOREIGN KEY ("entry_id") REFERENCES "kb_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("parent_id") REFERENCES "kb_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("root_id") REFERENCES "kb_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ix_kb_comments_entry_id" ON "kb_comments"("entry_id");
CREATE INDEX IF NOT EXISTS "ix_kb_comments_author_id" ON "kb_comments"("author_id");
CREATE INDEX IF NOT EXISTS "ix_kb_comments_parent_id" ON "kb_comments"("parent_id");
CREATE INDEX IF NOT EXISTS "ix_kb_comments_created_at" ON "kb_comments"("created_at");
CREATE INDEX IF NOT EXISTS "ix_kb_comments_is_deleted" ON "kb_comments"("is_deleted");

CREATE TABLE IF NOT EXISTS "kb_comment_likes" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "comment_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL,
  "created_at" DATETIME,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "deleted_at" DATETIME,
  FOREIGN KEY ("comment_id") REFERENCES "kb_comments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "uq_kb_comment_like_comment_user" ON "kb_comment_likes"("comment_id", "user_id");
CREATE INDEX IF NOT EXISTS "ix_kb_comment_likes_comment_id" ON "kb_comment_likes"("comment_id");
CREATE INDEX IF NOT EXISTS "ix_kb_comment_likes_user_id" ON "kb_comment_likes"("user_id");
