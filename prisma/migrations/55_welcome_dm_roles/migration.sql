-- 55_welcome_dm_roles —— 欢迎私聊按档位区分：core / volunteer 各一条文案。
--
-- 【为什么拆】注册时的档位由邀请码决定（`invite-code.ts` 的 INVITE_ROLES），两类新用户
-- 要做的事不同：核心用户要的是「站内功能怎么用」，志愿者要的是「审核怎么走」。一条写给
-- 所有人的欢迎语只能取交集，所以文案拆成两个键，由站长在 /admin/dm 分别编辑
-- （发送与判定见 src/lib/welcome-dm.ts）。
--
-- 【存量文案怎么办】把旧键 `welcome_dm` 的正文**原样复制**到两个新键 —— 升级后行为
-- 完全不变（两类新用户都还收到原来那条），站长再去分别改写。旧键本来就是
-- 「空串 = 不发」，复制空串等于两档都明确关闭，与升级前一致，不算语义变化。
--
-- 【旧键保留不删】它现在是回滚时旧代码唯一读得到的副本；新代码不再读它。
-- 删掉省不了什么，却让「退回上一版」静默变成「谁都不发」。
--
-- 【幂等】`INSERT ... WHERE NOT EXISTS`：重复执行只在「新键还不存在」时补写入，
-- 绝不覆盖站长已经改过的新文案（跟踪表之外的第四道保险 —— 与 21/38 号迁移同一口径）。
--
-- 【为什么不建外键 / 不加列】`site_settings` 是通用 KV（迁移 52），键名即语义。
-- 这次只加两行数据，不动结构：`prisma db push` 生成的测试库本来就没有这两行，
-- 由用例自己写入，不存在形态偏差。
INSERT INTO "site_settings" ("key", "value", "updated_at", "updated_by")
SELECT
    'welcome_dm_core',
    legacy."value",
    legacy."updated_at",
    legacy."updated_by"
FROM "site_settings" AS legacy
WHERE legacy."key" = 'welcome_dm'
  AND NOT EXISTS (
    SELECT 1 FROM "site_settings" AS target WHERE target."key" = 'welcome_dm_core'
  );

INSERT INTO "site_settings" ("key", "value", "updated_at", "updated_by")
SELECT
    'welcome_dm_volunteer',
    legacy."value",
    legacy."updated_at",
    legacy."updated_by"
FROM "site_settings" AS legacy
WHERE legacy."key" = 'welcome_dm'
  AND NOT EXISTS (
    SELECT 1 FROM "site_settings" AS target WHERE target."key" = 'welcome_dm_volunteer'
  );
