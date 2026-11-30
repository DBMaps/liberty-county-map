-- OWNER REVIEW ONLY. Separate isolated gateway database, never the production registry.
-- Prerequisites: unchanged certified foundation and edge-state SQL.
BEGIN;
SET LOCAL lock_timeout='750ms';
SET LOCAL statement_timeout='5000ms';
DO $$ BEGIN
 IF current_user<>'postgres' OR to_regclass('label_pilot.control') IS NULL
 OR to_regclass('subscription_ops.apple_app_attest_keys') IS NOT NULL THEN
  RAISE EXCEPTION 'isolated_gateway_database_required';
 END IF;
END $$;
CREATE TABLE label_pilot.response_replays (id uuid PRIMARY KEY,expires_at timestamptz NOT NULL);
CREATE INDEX ON label_pilot.response_replays(expires_at);
ALTER TABLE label_pilot.response_replays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON label_pilot.response_replays FROM PUBLIC,label_pilot_gateway,label_pilot_runtime;
CREATE FUNCTION label_pilot.claim_response(p_id uuid,p_expires_ms bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='750ms' AS $$
DECLARE t timestamptz;e timestamptz;n integer;
BEGIN
 IF p_id IS NULL OR p_expires_ms IS NULL THEN RETURN false;END IF;
 PERFORM 1 FROM label_pilot.control WHERE id AND enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN false;END IF;
 t:=pg_catalog.clock_timestamp();e:=pg_catalog.to_timestamp(p_expires_ms/1000.0);
 IF e<=t OR e>t+interval '5 seconds' THEN RETURN false;END IF;
 DELETE FROM label_pilot.response_replays WHERE id IN (SELECT id FROM label_pilot.response_replays WHERE expires_at<=t ORDER BY expires_at LIMIT 500);
 IF (SELECT count(*) FROM label_pilot.response_replays)>=1024 THEN RETURN false;END IF;
 INSERT INTO label_pilot.response_replays VALUES(p_id,e) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;RETURN n=1;
END $$;
REVOKE ALL ON FUNCTION label_pilot.claim_response(uuid,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION label_pilot.claim_response(uuid,bigint) TO label_pilot_gateway;
-- Preserve disabled default. Limits cap the eventual FIRST test to ONE tile dispatch.
UPDATE label_pilot.control SET enabled=false,daily_limit=1,installation_limit=1,lineage_limit=1,
 minute_limit=1,installation_active_limit=1,active_limit=1,oauth_limit=1,ingress_limit=3 WHERE id;
COMMIT;
