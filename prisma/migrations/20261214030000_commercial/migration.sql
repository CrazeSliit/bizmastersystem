-- CreateTable
CREATE TABLE "document_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "unit" TEXT NOT NULL,
    "quantity" DECIMAL(19,4) NOT NULL,
    "price" DECIMAL(19,4) NOT NULL,
    "discount" DECIMAL(19,4) NOT NULL,
    "allocated" DECIMAL(19,4) NOT NULL,
    "tax_rate" DECIMAL(9,6) NOT NULL,
    "net" DECIMAL(19,4) NOT NULL,
    "tax" DECIMAL(19,4) NOT NULL,
    "total" DECIMAL(19,4) NOT NULL,
    "project_required" BOOLEAN NOT NULL DEFAULT false,
    "interval_months" INTEGER,

    CONSTRAINT "document_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "allocation_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "effective_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID NOT NULL,

    CONSTRAINT "allocation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contract_periods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "contract_id" UUID NOT NULL,
    "cycle" INTEGER NOT NULL,
    "start" DATE NOT NULL,
    "end_exclusive" DATE NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,

    CONSTRAINT "contract_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_items" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "commission_id" UUID NOT NULL,
    "released" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "payout_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "document_lines_organization_id_product_id_idx" ON "document_lines"("organization_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_lines_organization_id_document_id_position_key" ON "document_lines"("organization_id", "document_id", "position");

-- CreateIndex
CREATE INDEX "allocation_events_organization_id_invoice_id_effective_at_idx" ON "allocation_events"("organization_id", "invoice_id", "effective_at");

-- CreateIndex
CREATE UNIQUE INDEX "allocation_events_organization_id_payment_id_invoice_id_act_key" ON "allocation_events"("organization_id", "payment_id", "invoice_id", "action");

-- CreateIndex
CREATE UNIQUE INDEX "contract_periods_organization_id_contract_id_cycle_key" ON "contract_periods"("organization_id", "contract_id", "cycle");

-- CreateIndex
CREATE INDEX "payout_items_organization_id_commission_id_idx" ON "payout_items"("organization_id", "commission_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_items_organization_id_payout_id_commission_id_key" ON "payout_items"("organization_id", "payout_id", "commission_id");

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_organization_id_document_id_fkey" FOREIGN KEY ("organization_id", "document_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "document_lines" ADD CONSTRAINT "document_lines_organization_id_product_id_fkey" FOREIGN KEY ("organization_id", "product_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "allocation_events" ADD CONSTRAINT "allocation_events_organization_id_invoice_id_fkey" FOREIGN KEY ("organization_id", "invoice_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "allocation_events" ADD CONSTRAINT "allocation_events_organization_id_payment_id_fkey" FOREIGN KEY ("organization_id", "payment_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "allocation_events" ADD CONSTRAINT "allocation_events_organization_id_actor_id_fkey" FOREIGN KEY ("organization_id", "actor_id") REFERENCES "users"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "contract_periods" ADD CONSTRAINT "contract_periods_organization_id_contract_id_fkey" FOREIGN KEY ("organization_id", "contract_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_organization_id_payout_id_fkey" FOREIGN KEY ("organization_id", "payout_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "payout_items" ADD CONSTRAINT "payout_items_organization_id_commission_id_fkey" FOREIGN KEY ("organization_id", "commission_id") REFERENCES "entity_refs"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE document_lines ADD CONSTRAINT valid_document_amounts CHECK
 (quantity>0 AND price>=0 AND discount>=0 AND allocated>=0 AND net>=0 AND tax>=0
 AND tax_rate BETWEEN 0 AND 1 AND total=net+tax AND interval_months>0);
ALTER TABLE allocation_events ADD CONSTRAINT signed_allocation CHECK
 ((action='posted' AND amount>0) OR (action='reversed' AND amount<0));
ALTER TABLE contract_periods ADD CONSTRAINT contract_no_overlap EXCLUDE USING gist
 (contract_id WITH =, daterange(start,end_exclusive,'[)') WITH &&),
 ADD CONSTRAINT valid_period CHECK (cycle>=0 AND start<end_exclusive AND amount>=0);
CREATE UNIQUE INDEX payout_once ON payout_items(commission_id) WHERE NOT released;
CREATE UNIQUE INDEX one_order_per_quote ON entity_refs(source_id) WHERE kind='orders';
CREATE UNIQUE INDEX one_project_per_order ON entity_refs(source_id) WHERE kind='projects' AND status<>'cancelled';
CREATE UNIQUE INDEX one_contract_per_order ON entity_refs(source_id) WHERE kind='contracts' AND status<>'cancelled';
CREATE INDEX issued_invoices ON entity_refs(source_id) WHERE kind='invoices' AND status='issued';
CREATE UNIQUE INDEX one_accepted_quote ON entity_refs(source_id) WHERE kind='quotes' AND status='accepted';
CREATE UNIQUE INDEX one_payment_commission ON entity_refs(source_id) WHERE kind='commissions' AND status<>'rejected';
CREATE UNIQUE INDEX one_cycle ON entity_refs(source_id,(fields->>'cycle')) WHERE kind='renewals';
CREATE TRIGGER allocations_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON allocation_events FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();
CREATE TRIGGER periods_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON contract_periods FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();
CREATE FUNCTION lock_document_items() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM entity_refs WHERE id=OLD.document_id AND status<>'draft') THEN
   RAISE EXCEPTION 'Document lines are locked';
 END IF;
 RETURN OLD;
END;
$$;
CREATE TRIGGER immutable_lines BEFORE DELETE ON document_lines FOR EACH ROW EXECUTE FUNCTION lock_document_items();
CREATE TRIGGER immutable_line_updates BEFORE UPDATE ON document_lines FOR EACH STATEMENT EXECUTE FUNCTION reject_audit_change();
