ALTER TABLE "ledgers" ADD COLUMN "subgroup" text;
UPDATE "ledgers"
SET "subgroup" = CASE
  WHEN lower(coalesce("group", '')) = 'customer' THEN 'Patients'
  WHEN lower(coalesce("group", '')) = 'supplier' THEN 'Suppliers'
  WHEN lower(coalesce("notes", '')) LIKE '%supplier%'
    OR lower(coalesce("notes", '')) LIKE '%vendor%'
    OR lower(coalesce("name", '')) LIKE 'supplier - %' THEN 'Suppliers'
  WHEN nullif(btrim(coalesce("group", '')), '') IS NULL THEN 'Other'
  ELSE initcap(replace(replace("group", '_', ' '), '-', ' '))
END
WHERE "subgroup" IS NULL;