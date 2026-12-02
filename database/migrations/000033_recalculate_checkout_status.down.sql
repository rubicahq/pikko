-- The previous checkout flag was derived from merchant settings and cannot be
-- restored reliably. Reverting this migration leaves reconciled flags intact.
SELECT 1;
