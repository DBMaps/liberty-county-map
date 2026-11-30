-- Candidate only. Apply once as the reviewed migration principal in one transaction.
BEGIN;
CREATE ROLE gridly_labels_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA gridly_labels_state AUTHORIZATION gridly_labels_owner;
SET LOCAL ROLE gridly_labels_owner;
REVOKE ALL ON SCHEMA gridly_labels_state FROM PUBLIC;
CREATE TABLE gridly_labels_state.control (
 singleton boolean PRIMARY KEY CHECK(singleton), enabled boolean NOT NULL DEFAULT false,
 until_at timestamptz NOT NULL DEFAULT '-infinity', capability_hash bytea CHECK(octet_length(capability_hash)=32),
 month_id date, tile_count bigint NOT NULL DEFAULT 0, tile_limit bigint NOT NULL DEFAULT 0 CHECK(tile_limit>=0),
 oauth_count bigint NOT NULL DEFAULT 0, oauth_limit integer NOT NULL DEFAULT 0 CHECK(oauth_limit>=0),
 minute_id timestamptz, checks integer NOT NULL DEFAULT 0, checks_limit integer NOT NULL DEFAULT 0 CHECK(checks_limit>=0),
 device_minute_limit integer NOT NULL DEFAULT 0 CHECK(device_minute_limit>=0),
 active_limit integer NOT NULL DEFAULT 0 CHECK(active_limit>=0));
INSERT INTO gridly_labels_state.control(singleton) VALUES(true);
CREATE TABLE gridly_labels_state.devices (
 device text PRIMARY KEY, id uuid UNIQUE NOT NULL, spki text NOT NULL, expires_at timestamptz NOT NULL,
 minute_id timestamptz, used integer NOT NULL DEFAULT 0);
CREATE INDEX ON gridly_labels_state.devices(expires_at);
CREATE TABLE gridly_labels_state.requests (
 id uuid PRIMARY KEY, lease uuid NOT NULL, expires_at timestamptz NOT NULL, active_until timestamptz NOT NULL);
CREATE INDEX ON gridly_labels_state.requests(active_until);
CREATE INDEX ON gridly_labels_state.requests(expires_at);

CREATE FUNCTION gridly_labels_state.run(op text,args jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' SET lock_timeout='500ms' AS $$
DECLARE c gridly_labels_state.control; d gridly_labels_state.devices; t timestamptz; m date; bucket timestamptz;
 cap text:=current_setting('request.headers',true)::jsonb->>'x-gridly-labels-cap'; expiry timestamptz;
BEGIN
 IF cap IS NULL OR cap !~ '^[a-zA-Z0-9_]{64}$' THEN RETURN 'false'; END IF;
 SELECT * INTO c FROM gridly_labels_state.control WHERE singleton;
 IF c.capability_hash IS NULL OR sha256(convert_to(cap,'UTF8'))<>c.capability_hash THEN RETURN 'false'; END IF;
 IF op NOT IN ('ready','get','verify','oauth','issue','reserve','finish') THEN RETURN 'false'; END IF;
 IF op NOT IN ('ready','get') THEN SELECT * INTO STRICT c FROM gridly_labels_state.control WHERE singleton FOR UPDATE; END IF;
 t:=clock_timestamp();
 IF c.capability_hash IS DISTINCT FROM sha256(convert_to(cap,'UTF8')) OR NOT c.enabled OR c.until_at<=t THEN RETURN 'false'; END IF;
 IF op='ready' THEN RETURN 'true'; END IF;
 IF op='get' THEN
   SELECT * INTO d FROM gridly_labels_state.devices WHERE id=(args->>'id')::uuid AND expires_at>t;
   IF NOT FOUND THEN RETURN 'null'; END IF;
   RETURN jsonb_build_object('spki',d.spki,'expiresAt',floor(extract(epoch FROM d.expires_at)*1000)::bigint,'revoked',false);
 END IF;
 m:=date_trunc('month',t AT TIME ZONE 'UTC')::date; bucket:=date_trunc('minute',t);
 IF c.month_id IS DISTINCT FROM m THEN
   UPDATE gridly_labels_state.control SET month_id=m,tile_count=0,oauth_count=0 WHERE singleton;
 END IF;
 IF op='verify' THEN
   UPDATE gridly_labels_state.control SET minute_id=bucket, checks=CASE WHEN minute_id=bucket THEN checks+1 ELSE 1 END
   WHERE singleton AND checks_limit>0 AND (minute_id IS DISTINCT FROM bucket OR checks<checks_limit);
   RETURN to_jsonb(FOUND);
 END IF;
 IF op='oauth' THEN
   UPDATE gridly_labels_state.control SET oauth_count=oauth_count+1 WHERE singleton AND oauth_count<oauth_limit;
   RETURN to_jsonb(FOUND);
 END IF;
 DELETE FROM gridly_labels_state.requests WHERE expires_at<=t;
 IF op='issue' THEN
   expiry:=to_timestamp((args->>'expiresAt')::bigint/1000.0);
   IF expiry IS NULL OR expiry<=t OR expiry>t+interval '5 minutes' OR length(args->>'spki')<>122 OR length(args->>'device')<>43 THEN RETURN 'false'; END IF;
   DELETE FROM gridly_labels_state.devices WHERE expires_at<=t AND minute_id IS DISTINCT FROM bucket;
   INSERT INTO gridly_labels_state.devices(device,id,spki,expires_at)
   VALUES(args->>'device',(args->>'id')::uuid,args->>'spki',least(expiry,c.until_at))
   ON CONFLICT(device) DO UPDATE SET id=excluded.id,spki=excluded.spki,expires_at=excluded.expires_at;
   RETURN 'true';
 END IF;
 SELECT * INTO d FROM gridly_labels_state.devices WHERE id=(args->>'id')::uuid AND expires_at>t;
 IF NOT FOUND THEN RETURN '"denied"'; END IF;
 IF op='finish' THEN
   UPDATE gridly_labels_state.requests SET active_until=t WHERE lease=d.id AND id=(args->>'request')::uuid;
   IF FOUND THEN RETURN '"ok"'; END IF; RETURN '"denied"';
 END IF;
 IF (d.minute_id=bucket AND d.used>=c.device_minute_limit) OR c.device_minute_limit=0 OR
   (SELECT count(*) FROM gridly_labels_state.requests WHERE active_until>t)>=c.active_limit THEN RETURN '"limited"'; END IF;
 IF EXISTS(SELECT FROM gridly_labels_state.requests WHERE id=(args->>'request')::uuid) THEN RETURN '"denied"'; END IF;
 UPDATE gridly_labels_state.control SET tile_count=tile_count+1 WHERE singleton AND tile_count<tile_limit;
 IF NOT FOUND THEN RETURN '"limited"'; END IF;
 INSERT INTO gridly_labels_state.requests VALUES((args->>'request')::uuid,d.id,d.expires_at,t+interval '30 seconds');
 UPDATE gridly_labels_state.devices SET minute_id=bucket,used=CASE WHEN minute_id=bucket THEN used+1 ELSE 1 END WHERE id=d.id;
 RETURN '"ok"';
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA gridly_labels_state FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION gridly_labels_state.run(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA gridly_labels_state TO anon;
GRANT EXECUTE ON FUNCTION gridly_labels_state.run(text,jsonb) TO anon;
RESET ROLE;
CREATE FUNCTION public.gridly_labels_state_v1(op text,args jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER
SET search_path='' AS $$ SELECT gridly_labels_state.run(op,args) $$;
REVOKE ALL ON FUNCTION public.gridly_labels_state_v1(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.gridly_labels_state_v1(text,jsonb) TO anon;
COMMIT;

