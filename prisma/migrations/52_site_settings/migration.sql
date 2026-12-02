-- 52_site_settings —— 站点级键值配置表（第一项用途：新用户欢迎私聊的文案）。
--
-- 【为什么现在才立这张表】此前本站「管理员可改的文案」一律写在代码里或没有。本轮加了
-- 「新用户注册后自动收到一条私聊」，而这条消息的正文要能在后台改 —— 它既不属于某个用户，
-- 也不属于某个条目，只能落一张表。做成**通用 KV** 而不是给 users/sites 加列：
-- 这类东西会陆续出现（公告、提示语），每来一个加一列会让用户行越来越宽，而它们与用户无关。
--
-- 【形状】key 是语义标识（`welcome_dm` 之类），value 是纯文本。空串 = 「没配置/关闭」，
-- 调用方按「空就不发」处理，不另设 enabled 列 —— 两个字段表达同一件事必然出现矛盾状态。
--
-- 【updated_by 不建外键】它只用于排查「谁最后改的」。建了外键之后，归档/删除那个账号
-- 会连带挡住这张表的写入路径，而这条信息的价值远不值那个耦合。
--
-- 【形态必须与 prisma db push 生成的一致】测试库由 schema.prisma 经 db push 生成，从不跑
-- 本目录。类型映射：String → TEXT、DateTime → DATETIME、String? → TEXT（可空）。

CREATE TABLE "site_settings" (
    "key"        TEXT NOT NULL PRIMARY KEY,
    "value"      TEXT NOT NULL DEFAULT '',
    "updated_at" DATETIME NOT NULL,
    "updated_by" TEXT
);
