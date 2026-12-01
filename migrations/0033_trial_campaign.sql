-- 加速试用：每次活动每个客人只送一次（新开、续费都算），到期前一天发邮件提醒。
-- customers.trial_campaign：这个客人拿过哪一次活动的试用（settings 里 accel_trial 的 campaign，打开活动或改活动时间时换新的）
ALTER TABLE customers ADD COLUMN trial_campaign INTEGER;
-- marzban_users.trial_notified：这次试用的到期提醒邮件发过没有（送新的试用时清零）
ALTER TABLE marzban_users ADD COLUMN trial_notified INTEGER NOT NULL DEFAULT 0;
