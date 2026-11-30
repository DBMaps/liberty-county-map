-- DO NOT RUN IN STAGE 4H. Only after source, hosting, privacy, role and live-test approval.
-- Existing subscriptions/registration/reporting are untouched.
BEGIN;
SET LOCAL lock_timeout='750ms';
SET LOCAL statement_timeout='2000ms';
UPDATE labels_auth.integration_control SET enabled=true,
 valid_until=clock_timestamp()+interval '5 minutes',remaining=2 WHERE id;
COMMIT;
-- A separate reviewed runtime approval expires within five minutes too.
