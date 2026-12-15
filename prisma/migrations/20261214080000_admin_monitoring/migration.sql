INSERT INTO role_permissions (organization_id, role_id, permission_key, scope_type)
SELECT r.organization_id, r.id, p.key, 'org'
FROM roles r
CROSS JOIN permissions p
WHERE r.is_system AND r.name = 'System administrator'
  AND p.key IN (
    'customers.view', 'prospects.view', 'leads.view', 'activities.view', 'followups.view',
    'quotes.view', 'orders.view', 'invoices.view', 'payments.view', 'credit-notes.view',
    'projects.view', 'contracts.view', 'renewals.view', 'commissions.view', 'payouts.view',
    'targets.view', 'evaluations.view', 'reports.view'
  )
ON CONFLICT (organization_id, role_id, permission_key, scope_type) DO NOTHING;
