-- AlterTable
ALTER TABLE "audit_events" ADD COLUMN     "target_record_id" UUID;

-- CreateTable
CREATE TABLE "entity_refs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "team_id" UUID,
    "kind" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "source_id" UUID,
    "customer_id" UUID,
    "code" TEXT,
    "due_at" TIMESTAMPTZ(6),
    "effective_at" TIMESTAMPTZ(6),
    "amount" DECIMAL(19,4),
    "currency" VARCHAR(3) NOT NULL DEFAULT 'LKR',
    "fields" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" UUID NOT NULL,
    "updated_by" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "entity_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "record_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "record_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "reason" TEXT,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snapshot" JSONB NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "record_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contacts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "addresses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_sequences" (
    "organization_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "counter" INTEGER NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("organization_id","kind","year")
);

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "organization_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "key" UUID NOT NULL,
    "hash" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("organization_id","actor_id","key")
);

-- CreateIndex
CREATE INDEX "entity_refs_organization_id_kind_branch_id_status_idx" ON "entity_refs"("organization_id", "kind", "branch_id", "status");

-- CreateIndex
CREATE INDEX "entity_refs_organization_id_kind_owner_id_status_due_at_idx" ON "entity_refs"("organization_id", "kind", "owner_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "entity_refs_organization_id_kind_team_id_status_idx" ON "entity_refs"("organization_id", "kind", "team_id", "status");

-- CreateIndex
CREATE INDEX "entity_refs_organization_id_kind_created_at_idx" ON "entity_refs"("organization_id", "kind", "created_at");

-- CreateIndex
CREATE INDEX "entity_refs_organization_id_source_id_idx" ON "entity_refs"("organization_id", "source_id");

-- CreateIndex
CREATE INDEX "entity_refs_organization_id_customer_id_idx" ON "entity_refs"("organization_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "entity_refs_organization_id_id_key" ON "entity_refs"("organization_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "entity_refs_organization_id_kind_number_key" ON "entity_refs"("organization_id", "kind", "number");

-- CreateIndex
CREATE UNIQUE INDEX "entity_refs_organization_id_kind_code_key" ON "entity_refs"("organization_id", "kind", "code");

-- CreateIndex
CREATE INDEX "record_history_organization_id_occurred_at_idx" ON "record_history"("organization_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "record_history_organization_id_record_id_version_key" ON "record_history"("organization_id", "record_id", "version");

-- CreateIndex
CREATE INDEX "contacts_organization_id_customer_id_idx" ON "contacts"("organization_id", "customer_id");

-- CreateIndex
CREATE INDEX "contacts_organization_id_email_idx" ON "contacts"("organization_id", "email");

-- CreateIndex
CREATE INDEX "contacts_organization_id_phone_idx" ON "contacts"("organization_id", "phone");

-- CreateIndex
CREATE INDEX "addresses_organization_id_customer_id_idx" ON "addresses"("organization_id", "customer_id");

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_target_record_id_fkey" FOREIGN KEY ("organization_id", "target_record_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_branch_id_fkey" FOREIGN KEY ("organization_id", "branch_id") REFERENCES "branches"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_owner_id_fkey" FOREIGN KEY ("organization_id", "owner_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_created_by_fkey" FOREIGN KEY ("organization_id", "created_by") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_updated_by_fkey" FOREIGN KEY ("organization_id", "updated_by") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_branch_id_team_id_fkey" FOREIGN KEY ("organization_id", "branch_id", "team_id") REFERENCES "teams"("organization_id", "branch_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_source_id_fkey" FOREIGN KEY ("organization_id", "source_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "entity_refs" ADD CONSTRAINT "entity_refs_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "record_history" ADD CONSTRAINT "record_history_organization_id_actor_id_fkey" FOREIGN KEY ("organization_id", "actor_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "record_history" ADD CONSTRAINT "record_history_organization_id_record_id_fkey" FOREIGN KEY ("organization_id", "record_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "addresses" ADD CONSTRAINT "addresses_organization_id_customer_id_fkey" FOREIGN KEY ("organization_id", "customer_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_organization_id_actor_id_fkey" FOREIGN KEY ("organization_id", "actor_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TRIGGER bump_record_version BEFORE UPDATE ON entity_refs FOR EACH ROW EXECUTE FUNCTION bump_record_version();
CREATE TRIGGER history_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON record_history FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();
CREATE UNIQUE INDEX one_primary_contact ON contacts(customer_id) WHERE is_primary;
CREATE UNIQUE INDEX one_default_address ON addresses(customer_id,type) WHERE is_default;
CREATE UNIQUE INDEX converted_once ON entity_refs(organization_id, source_id) WHERE kind='leads' AND source_id IS NOT NULL;
ALTER TABLE entity_refs ADD CONSTRAINT positive_value CHECK (amount >= 0),
 ADD CONSTRAINT valid_customer CHECK (kind <> 'leads' OR customer_id IS NOT NULL),
 ADD CONSTRAINT requires_source CHECK (kind NOT IN ('activities','followups') OR source_id IS NOT NULL),
 ADD CONSTRAINT valid_task CHECK (kind <> 'followups' OR due_at IS NOT NULL);
ALTER TABLE audit_events ADD CONSTRAINT record_target_exclusive CHECK (
 target_record_id IS NULL OR num_nonnulls(target_branch_id, target_team_id, target_user_id, target_team_membership_id,
 target_role_id, target_user_role_assignment_id, target_invitation_id, target_auth_session_id)=0);
CREATE FUNCTION enforce_customer_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.customer_id IS NOT NULL AND NOT EXISTS(
 SELECT 1 FROM entity_refs WHERE organization_id=NEW.organization_id AND id=NEW.customer_id AND kind='customers'
 ) THEN RAISE EXCEPTION 'Invalid customer' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER valid_customer BEFORE INSERT OR UPDATE OF customer_id ON entity_refs FOR EACH ROW EXECUTE FUNCTION enforce_customer_link();
CREATE TRIGGER valid_contact BEFORE INSERT OR UPDATE OF customer_id ON contacts FOR EACH ROW EXECUTE FUNCTION enforce_customer_link();
CREATE TRIGGER valid_address BEFORE INSERT OR UPDATE OF customer_id ON addresses FOR EACH ROW EXECUTE FUNCTION enforce_customer_link();
