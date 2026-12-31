export const BOOKING_ACCESS = ['booking:view', 'booking:create', 'booking:manage', 'client:authorise']

/** Every page, with the permissions that open it (none means any signed-in user). */
export const NAV_ITEMS = [
  { to: '/', label: 'Overview' },
  { to: '/knowledge', label: 'Knowledge' },
  { to: '/inspections', label: 'Inspections', permissions: ['inspection:view'] },
  { to: '/bookings', label: 'Bookings', permissions: BOOKING_ACCESS },
  { to: '/specialists', label: 'Specialists', permissions: BOOKING_ACCESS },
  { to: '/reports', label: 'Reports', permissions: ['report:executive'] },
  { to: '/people', label: 'People and access', permissions: ['identity:inspect'] },
  { to: '/audit', label: 'Audit log', permissions: ['audit:read'] },
]
