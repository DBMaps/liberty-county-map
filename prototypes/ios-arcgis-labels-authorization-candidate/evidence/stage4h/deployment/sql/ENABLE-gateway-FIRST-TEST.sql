-- DO NOT RUN IN STAGE 4H. Isolated gateway database only, after all owner gates.
BEGIN;
SET LOCAL lock_timeout='750ms';
SET LOCAL statement_timeout='2000ms';
-- Refuse to silently broaden the reviewed one-tile test budget.
DO $$ BEGIN
 IF NOT EXISTS(SELECT FROM label_pilot.control WHERE id AND daily_limit=1 AND oauth_limit=1 AND active_limit=1)
 THEN RAISE EXCEPTION 'one_tile_budget_required';END IF;
END $$;
SELECT label_pilot.set_enabled(true);
COMMIT;
