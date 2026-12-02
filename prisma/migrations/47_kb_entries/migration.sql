-- 知识库：本站（高三：？）把原来的故事区改造成知识库。
--
-- 一张表 + 自增 revision 表达「投稿 → 待审 → 通过/退回 → 改稿重提 → 下架」这条状态机；
-- 审核留痕走既有的 admin_action_logs（与审核动作同一事务写入），所以这里不再单开
-- 版本快照表 —— 那是每日一言（daily_quote_revisions）的形状，知识库不需要逐版正文。
--
-- 可见性三档 volunteer / core / public 是**角色维度**，词汇表在 src/lib/kb-visibility.ts；
-- 与 blogs.visibility 的受众维度（internal/link/public）不是同一套，别混用。
--
-- 时间列一律写「UTC+8 墙上时间贴 Z 标签」（见 src/lib/db-time.ts），由应用层
-- nowForDb() 赋值，所以这里不给 DEFAULT。
CREATE TABLE IF NOT EXISTS "kb_entries" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "syntax_version" TEXT,
  "author_id" TEXT NOT NULL,
  "visibility" TEXT NOT NULL DEFAULT 'core',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "review_reason" TEXT,
  "reviewer_id" TEXT,
  "reviewed_at" DATETIME,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" DATETIME,
  "created_at" DATETIME NOT NULL,
  "updated_at" DATETIME NOT NULL,
  FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ix_kb_entries_pool" ON "kb_entries"("status", "visibility");
CREATE INDEX IF NOT EXISTS "ix_kb_entries_author" ON "kb_entries"("author_id", "created_at");
CREATE INDEX IF NOT EXISTS "ix_kb_entries_reviewer" ON "kb_entries"("reviewer_id");
