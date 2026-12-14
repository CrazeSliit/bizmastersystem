-- CreateTable
CREATE TABLE "jobs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "record_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "scheduled_at" TIMESTAMPTZ(6) NOT NULL,
    "lease_until" TIMESTAMPTZ(6),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attachments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "record_id" UUID NOT NULL,
    "uploaded_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "filename" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "byte_size" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,

    CONSTRAINT "attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "record_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "body" TEXT NOT NULL,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "jobs_status_scheduled_at_idx" ON "jobs"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "jobs_organization_id_record_id_idx" ON "jobs"("organization_id", "record_id");

-- CreateIndex
CREATE UNIQUE INDEX "jobs_organization_id_dedupe_key_key" ON "jobs"("organization_id", "dedupe_key");

-- CreateIndex
CREATE UNIQUE INDEX "attachments_organization_id_record_id_checksum_key" ON "attachments"("organization_id", "record_id", "checksum");

-- CreateIndex
CREATE INDEX "comments_organization_id_record_id_created_at_idx" ON "comments"("organization_id", "record_id", "created_at");

-- AddForeignKey
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organization_id_record_id_fkey" FOREIGN KEY ("organization_id", "record_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_organization_id_uploaded_by_fkey" FOREIGN KEY ("organization_id", "uploaded_by") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_organization_id_record_id_fkey" FOREIGN KEY ("organization_id", "record_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_organization_id_author_id_fkey" FOREIGN KEY ("organization_id", "author_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_organization_id_record_id_fkey" FOREIGN KEY ("organization_id", "record_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE jobs ADD CONSTRAINT valid_job_state CHECK (
    attempts >= 0 AND status IN ('queued','running','completed','cancelled','failed')
    AND (status='running') = (lease_until IS NOT NULL)
);
ALTER TABLE attachments ADD CONSTRAINT attachment_length CHECK (byte_size=octet_length(content) AND byte_size BETWEEN 1 AND 4194304);
ALTER TABLE comments ADD CONSTRAINT comment_text CHECK (length(trim(body)) BETWEEN 1 AND 2000);
CREATE TRIGGER keep_comments BEFORE UPDATE OR DELETE OR TRUNCATE ON comments FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();
CREATE TRIGGER keep_attachments BEFORE UPDATE OR DELETE OR TRUNCATE ON attachments FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();
