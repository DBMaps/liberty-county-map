-- OWNER REVIEW ONLY. No production execution is authorized in Stage 4H.
-- Run AFTER the byte-pinned certified labels-auth.sql, in the authoritative database.
BEGIN;
SET LOCAL lock_timeout='750ms';
SET LOCAL statement_timeout='5000ms';
DO $$ BEGIN
 IF current_user<>'postgres' OR to_regclass('labels_auth.challenges') IS NULL
 OR to_regclass('subscription_ops.apple_app_attest_keys') IS NULL
 OR to_regclass('labels_auth.integration_control') IS NOT NULL THEN
  RAISE EXCEPTION 'labels_integration_prerequisite_mismatch';
 END IF;
END $$;
CREATE ROLE labels_authority_runtime NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT labels_auth_verifier TO labels_authority_runtime WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
CREATE TABLE labels_auth.integration_control (
 id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false,
 valid_until timestamptz NOT NULL DEFAULT '-infinity', remaining integer NOT NULL DEFAULT 0 CHECK(remaining BETWEEN 0 AND 2)
);
INSERT INTO labels_auth.integration_control DEFAULT VALUES;
CREATE TABLE labels_auth.request_replays (id uuid PRIMARY KEY, expires_at timestamptz NOT NULL);
CREATE INDEX ON labels_auth.request_replays(expires_at);
ALTER TABLE labels_auth.integration_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE labels_auth.request_replays ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON labels_auth.integration_control,labels_auth.request_replays FROM PUBLIC,anon,authenticated,service_role,labels_auth_verifier,labels_authority_runtime;
CREATE FUNCTION labels_auth.integration_enabled() RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 SELECT enabled AND valid_until>pg_catalog.clock_timestamp() FROM labels_auth.integration_control WHERE id
$$;
CREATE FUNCTION labels_auth.claim_request(p_id uuid,p_expires_ms bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='750ms' AS $$
DECLARE t timestamptz;e timestamptz;counted integer;
BEGIN
 IF p_id IS NULL OR p_expires_ms IS NULL THEN RETURN false; END IF;
 PERFORM 1 FROM labels_auth.integration_control WHERE id FOR UPDATE;
 t:=pg_catalog.clock_timestamp();e:=pg_catalog.to_timestamp(p_expires_ms/1000.0);
 IF e<=t OR e>t+interval '5 seconds' OR NOT EXISTS(SELECT FROM labels_auth.integration_control WHERE id AND enabled AND valid_until>t AND remaining>0) THEN RETURN false; END IF;
 DELETE FROM labels_auth.request_replays WHERE id IN (SELECT id FROM labels_auth.request_replays WHERE expires_at<=t ORDER BY expires_at LIMIT 500);
 IF (SELECT count(*) FROM labels_auth.request_replays)>=1024 THEN RETURN false; END IF;
 INSERT INTO labels_auth.request_replays VALUES(p_id,e) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS counted=ROW_COUNT;IF counted<>1 THEN RETURN false;END IF;
 UPDATE labels_auth.integration_control SET remaining=remaining-1 WHERE id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION labels_auth.integration_enabled(),labels_auth.claim_request(uuid,bigint) FROM PUBLIC,anon,authenticated,service_role,labels_authority_runtime;
GRANT EXECUTE ON FUNCTION labels_auth.integration_enabled(),labels_auth.claim_request(uuid,bigint) TO labels_auth_verifier;
COMMIT;
