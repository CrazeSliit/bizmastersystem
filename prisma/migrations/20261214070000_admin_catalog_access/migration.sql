INSERT INTO role_permissions (organization_id, role_id, permission_key, scope_type)
SELECT r.organization_id, r.id, p.key, 'org'
FROM roles r
CROSS JOIN permissions p
WHERE r.is_system AND r.name = 'System administrator'
  AND p.key IN (
    'packages.view', 'packages.create', 'packages.update',
    'price-lists.view', 'price-lists.create', 'price-lists.update'
  )
ON CONFLICT (organization_id, role_id, permission_key, scope_type) DO NOTHING;
