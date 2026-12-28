-- Add pure master classification to MF_G_ACTIVITY_CODE
ALTER TABLE "MF_G_ACTIVITY_CODE"
  ADD COLUMN IF NOT EXISTS "code_type" TEXT NOT NULL DEFAULT 'MASTER',
  ADD COLUMN IF NOT EXISTS "is_active" BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "MF_G_ACTIVITY_CODE_code_type_idx" ON "MF_G_ACTIVITY_CODE"("code_type");
CREATE INDEX IF NOT EXISTS "MF_G_ACTIVITY_CODE_is_active_idx" ON "MF_G_ACTIVITY_CODE"("is_active");

-- Classify existing non-00-00-00-00 global codes as STANDALONE
UPDATE "MF_G_ACTIVITY_CODE"
SET "code_type" = 'STANDALONE'
WHERE "code" !~ '^\d{2}-\d{2}-\d{2}-\d{2}$';

-- Create import batch audit table for project-level Excel uploads & assignments
CREATE TABLE IF NOT EXISTS "MF_L_ACTIVITY_IMPORT_BATCH" (
  "import_batch_id" TEXT NOT NULL,
  "project_id" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "uploaded_by_id" TEXT,
  "uploaded_by_name" TEXT,
  "uploaded_by_role" TEXT NOT NULL DEFAULT 'admin',
  "source" TEXT NOT NULL DEFAULT 'MONITORING_EXCEL',
  "status" TEXT NOT NULL DEFAULT 'COMMITTED',
  "total_rows" INTEGER NOT NULL DEFAULT 0,
  "inserted_count" INTEGER NOT NULL DEFAULT 0,
  "updated_count" INTEGER NOT NULL DEFAULT 0,
  "failed_count" INTEGER NOT NULL DEFAULT 0,
  "error_summary" JSONB,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MF_L_ACTIVITY_IMPORT_BATCH_pkey" PRIMARY KEY ("import_batch_id"),
  CONSTRAINT "MF_L_ACTIVITY_IMPORT_BATCH_project_id_fkey"
    FOREIGN KEY ("project_id") REFERENCES "MF_PROJECT"("project_id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "MF_L_ACTIVITY_IMPORT_BATCH_project_id_created_at_idx"
  ON "MF_L_ACTIVITY_IMPORT_BATCH"("project_id", "created_at");

-- Add source, export_mode, status, import_batch_id, updated_at to MF_L_ACTIVITY_CODE
ALTER TABLE "MF_L_ACTIVITY_CODE"
  ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'ERP_MASTER',
  ADD COLUMN IF NOT EXISTS "export_mode" TEXT NOT NULL DEFAULT 'SELF',
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "import_batch_id" TEXT,
  ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE INDEX IF NOT EXISTS "MF_L_ACTIVITY_CODE_project_id_status_idx"
  ON "MF_L_ACTIVITY_CODE"("project_id", "status");
CREATE INDEX IF NOT EXISTS "MF_L_ACTIVITY_CODE_import_batch_id_idx"
  ON "MF_L_ACTIVITY_CODE"("import_batch_id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'MF_L_ACTIVITY_CODE_import_batch_id_fkey'
  ) THEN
    ALTER TABLE "MF_L_ACTIVITY_CODE"
      ADD CONSTRAINT "MF_L_ACTIVITY_CODE_import_batch_id_fkey"
      FOREIGN KEY ("import_batch_id") REFERENCES "MF_L_ACTIVITY_IMPORT_BATCH"("import_batch_id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

-- Backfill existing site-created custom sub-activities so ERP rollup stays identical:
-- derived rows whose own code does NOT exist in MF_G_ACTIVITY_CODE roll up to parent.
UPDATE "MF_L_ACTIVITY_CODE" p
SET "source" = 'SITE_CUSTOM',
    "export_mode" = 'ROLLUP_PARENT'
WHERE (p."is_derived" = true OR p."parent_activity_id" IS NOT NULL)
  AND NOT EXISTS (
    SELECT 1 FROM "MF_G_ACTIVITY_CODE" g
    WHERE UPPER(TRIM(g."code")) = UPPER(TRIM(p."code"))
  );
