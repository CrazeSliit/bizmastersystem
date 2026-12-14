BEGIN;

INSERT INTO teams (organization_id, branch_id, name, code)
SELECT b.organization_id, b.id, team.name,
       CASE WHEN b.code = 'MAIN' THEN team.code ELSE b.id::text || '-' || team.code END
FROM branches b
CROSS JOIN (VALUES ('Tech Hub', 'TECH-HUB'), ('Creative Forge', 'CREATIVE-FORGE')) team(name, code)
WHERE b.status = 'active' AND b.archived_at IS NULL
ON CONFLICT (organization_id, code) DO NOTHING;

-- Keep the single-project rule for legacy work. Routed orders allow one per division.
CREATE UNIQUE INDEX one_project_per_order_division
ON entity_refs (source_id, (COALESCE(fields->>'operationsTeam', '')))
WHERE kind = 'projects' AND status <> 'cancelled';
DROP INDEX one_project_per_order;
COMMIT;
