-- Later owner-approved emergency action; never restore assertion counters.
BEGIN;
SET LOCAL lock_timeout='750ms';
SET LOCAL statement_timeout='2000ms';
UPDATE labels_auth.integration_control SET enabled=false,valid_until='-infinity',remaining=0 WHERE id;
ALTER ROLE labels_authority_runtime NOLOGIN;
REVOKE labels_auth_verifier FROM labels_authority_runtime;
COMMIT;
-- Terminate only new dedicated labels sessions, after closing ingress.
SELECT pg_catalog.pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity
 WHERE usename='labels_authority_runtime' AND pid<>pg_catalog.pg_backend_pid();
-- Preserve all subscription grants and all committed counters.
