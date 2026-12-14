BEGIN;

INSERT INTO role_permissions (organization_id, role_id, permission_key, scope_type)
SELECT r.organization_id, r.id, p.key, 'org'
FROM roles r
CROSS JOIN permissions p
WHERE r.is_system AND r.name = 'System administrator'
  AND p.key IN ('products.view', 'products.create', 'products.update')
ON CONFLICT (organization_id, role_id, permission_key, scope_type) DO NOTHING;

DELETE FROM role_permissions rp
USING roles r
WHERE rp.organization_id = r.organization_id AND rp.role_id = r.id
  AND rp.permission_key = 'products.create'
  AND r.is_system AND r.name IN ('Executive', 'Sales manager');

COMMIT;
