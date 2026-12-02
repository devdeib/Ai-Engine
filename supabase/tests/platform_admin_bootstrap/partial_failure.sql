-- Expect this script to abort. The event insert is forced to fail after the
-- admin insert inside the same bootstrap transaction. The caller checks that
-- disconnect rolls the transaction back and leaves no admin or audit row.
BEGIN;

INSERT INTO auth.users (id)
VALUES ('cccccccc-cccc-4ccc-8ccc-cccccccccccc');

CREATE OR REPLACE FUNCTION public.fail_bootstrap_event()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'forced event failure'
    USING ERRCODE = 'check_violation';
END;
$$;

CREATE TRIGGER fail_bootstrap_event
  BEFORE INSERT ON public.platform_admin_events
  FOR EACH ROW EXECUTE FUNCTION public.fail_bootstrap_event();

SELECT public.bootstrap_first_platform_admin(
  'cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid
);

COMMIT;
