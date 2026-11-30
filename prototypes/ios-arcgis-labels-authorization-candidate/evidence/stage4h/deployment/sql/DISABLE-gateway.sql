-- Later owner-approved emergency action on the ISOLATED gateway database only.
BEGIN;
SET LOCAL lock_timeout='750ms';
SET LOCAL statement_timeout='2000ms';
SELECT label_pilot.pilot_disable();
COMMIT;
-- Also set both runtime enable flags false, close ingress and fence provider egress.
