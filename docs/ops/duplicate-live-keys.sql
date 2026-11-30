-- Read-only: counts owners with more than one LIVE row (deleted_at IS NULL) per key, for the
-- three types the server now keeps unique (server/src/middlewares/document/live-key-unique.ts).
-- Safe to run on production: SELECTs only, no locks beyond a normal read. Run it inside a
-- read-only transaction if your client allows:  BEGIN READ ONLY; ... ; ROLLBACK;
--
-- Each row: the type, how many (owner, key) groups are duplicated, and how many extra rows they hold.
-- All zeros: nothing to clean up. Any non-zero: existing duplicates stay as they are (the rule only
-- refuses NEW creates and updates that would add one), so the deploy is unaffected either way.

SELECT 'day_offs.local_date' AS key, count(*) AS duplicated_groups, coalesce(sum(n - 1), 0) AS extra_rows
FROM (
  SELECT l.user_id, d.local_date, count(*) AS n
  FROM day_offs d
  JOIN day_offs_owner_lnk l ON l.day_off_id = d.id
  WHERE d.deleted_at IS NULL AND d.local_date IS NOT NULL
  GROUP BY l.user_id, d.local_date
  HAVING count(*) > 1
) g
UNION ALL
SELECT 'weight_entries.external_id', count(*), coalesce(sum(n - 1), 0)
FROM (
  SELECT l.user_id, w.external_id, count(*) AS n
  FROM weight_entries w
  JOIN weight_entries_owner_lnk l ON l.weight_entry_id = w.id
  WHERE w.deleted_at IS NULL AND w.external_id IS NOT NULL AND w.external_id <> ''
  GROUP BY l.user_id, w.external_id
  HAVING count(*) > 1
) g
UNION ALL
SELECT 'check_ins.week_of', count(*), coalesce(sum(n - 1), 0)
FROM (
  SELECT l.user_id, c.week_of, count(*) AS n
  FROM check_ins c
  JOIN check_ins_owner_lnk l ON l.check_in_id = c.id
  WHERE c.deleted_at IS NULL AND c.week_of IS NOT NULL
  GROUP BY l.user_id, c.week_of
  HAVING count(*) > 1
) g;
