export const CATEGORIES = ['doctor', 'pmu', 'mehendi', 'makeup', 'salon'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_INFO: Record<Category, { label: string; description: string }> = {
  doctor: { label: 'Doctors & Clinics', description: 'Patients, consultations, prescriptions and follow-ups' },
  pmu: { label: 'PMU Artists & Academies', description: 'Clients, procedures, before/after photos and touch-ups' },
  mehendi: { label: 'Mehendi Artists', description: 'Bridal and event bookings, packages and artist allocation' },
  makeup: { label: 'Makeup Artists & Studios', description: 'Bridal bookings, trials, packages and event scheduling' },
  salon: { label: 'Salons & Beauty Studios', description: 'Stylists, memberships, packages, loyalty and inventory' },
};

export const GOALS = [
  'Customer Management', 'Lead Management', 'Appointment Booking', 'Staff Management',
  'Payments & Billing', 'Marketing Leads', 'Business Analytics', 'Complete Business Management',
] as const;

/** Master sidebar module list (spec section 23). `phase` is the delivery phase; `built` flips as phases land. */
export const MODULES = [
  { key: 'dashboard', group: 'MAIN', phase: 1, built: true },
  { key: 'ai_assistant', group: 'MAIN', phase: 5, built: true },
  { key: 'leads', group: 'MAIN', phase: 2, built: true },
  { key: 'customers', group: 'MAIN', phase: 2, built: true },
  { key: 'appointments', group: 'MAIN', phase: 2, built: true },
  { key: 'calendar', group: 'MAIN', phase: 2, built: true },
  { key: 'services', group: 'WORKSPACE', phase: 2, built: true },
  { key: 'professionals', group: 'WORKSPACE', phase: 2, built: true },
  { key: 'staff', group: 'WORKSPACE', phase: 2, built: true },
  { key: 'branches', group: 'WORKSPACE', phase: 2, built: true },
  { key: 'payments', group: 'WORKSPACE', phase: 3, built: true },
  { key: 'invoices', group: 'WORKSPACE', phase: 3, built: true },
  { key: 'memberships', group: 'WORKSPACE', phase: 3, built: true },
  { key: 'inventory', group: 'WORKSPACE', phase: 3, built: true },
  { key: 'automations', group: 'WORKSPACE', phase: 6, built: true },
  { key: 'reports', group: 'WORKSPACE', phase: 3, built: true },
  { key: 'integrations', group: 'WORKSPACE', phase: 4, built: true },
  { key: 'notifications', group: 'WORKSPACE', phase: 3, built: true },
  { key: 'settings', group: 'ACCOUNT', phase: 1, built: true },
  { key: 'subscription', group: 'ACCOUNT', phase: 1, built: true },
] as const;
export type ModuleKey = (typeof MODULES)[number]['key'];

type Labels = Partial<Record<ModuleKey, string>>;
const BASE_LABELS: Record<ModuleKey, string> = {
  dashboard: 'Dashboard', ai_assistant: 'AI Assistant', leads: 'Leads', customers: 'Customers',
  appointments: 'Appointments', calendar: 'Calendar', services: 'Services', professionals: 'Professionals',
  staff: 'Staff', branches: 'Branches', payments: 'Payments', invoices: 'Invoices', memberships: 'Memberships',
  inventory: 'Inventory', automations: 'Automations', reports: 'Reports', integrations: 'Integrations',
  notifications: 'Notifications', settings: 'Settings', subscription: 'Subscription',
};

/** Profession-specific vocabulary and which modules are relevant. */
export const PROFILES: Record<Category, { labels: Labels; hidden: ModuleKey[] }> = {
  doctor: { labels: { customers: 'Patients', professionals: 'Doctors', appointments: 'Consultations' }, hidden: ['memberships', 'inventory'] },
  pmu: { labels: { customers: 'Clients', professionals: 'Artists', appointments: 'Procedures' }, hidden: ['memberships', 'inventory'] },
  mehendi: { labels: { customers: 'Customers', professionals: 'Artists', appointments: 'Bookings', services: 'Packages' }, hidden: ['memberships', 'inventory'] },
  makeup: { labels: { customers: 'Clients', professionals: 'Makeup Artists', appointments: 'Bookings', services: 'Packages' }, hidden: ['memberships', 'inventory'] },
  salon: { labels: { customers: 'Customers', professionals: 'Stylists' }, hidden: [] },
};

/** Dashboard engine: profession widgets (spec section 4). `source` shows which delivery phase supplies the data. */
export const WIDGETS: Record<Category, { title: string; phase: number }[]> = {
  doctor: [
    ['Total Patients', 2], ["Today's Appointments", 2], ['Doctors', 2], ['Departments', 2], ['Patient Records', 2],
    ['Consultation History', 2], ['Treatment Records', 2], ['Prescription Documents', 2], ['Payments', 3],
    ['Pending Payments', 3], ['Follow-ups', 2], ['Branch Reports', 3],
  ].map(([title, phase]) => ({ title: title as string, phase: phase as number })),
  pmu: [
    ['Total Clients', 2], ["Today's Appointments", 2], ['Procedure History', 2], ['Before & After Photos', 2],
    ['Treatment Records', 2], ['Follow-up Schedule', 2], ['Touch-up Appointments', 2], ['Advance Payments', 3],
    ['Pending Payments', 3], ['Client Consent Forms', 2],
  ].map(([title, phase]) => ({ title: title as string, phase: phase as number })),
  mehendi: [
    ['Total Customers', 2], ['Bridal Bookings', 2], ['Event Bookings', 2], ['Event Calendar', 2], ['Booking Advance', 3],
    ['Package Details', 2], ['Event Locations', 2], ['Artist Allocation', 2], ['Pending Payments', 3], ['Customer History', 2],
  ].map(([title, phase]) => ({ title: title as string, phase: phase as number })),
  makeup: [
    ['Total Clients', 2], ['Bridal Bookings', 2], ['Event Bookings', 2], ['Trial Sessions', 2], ['Makeup Packages', 2],
    ['Event Scheduling', 2], ['Artist Allocation', 2], ['Advance Payments', 3], ['Remaining Payments', 3], ['Customer History', 2],
  ].map(([title, phase]) => ({ title: title as string, phase: phase as number })),
  salon: [
    ['Total Customers', 2], ["Today's Appointments", 2], ['Stylists', 2], ['Services', 2], ['Customer Visits', 2],
    ['Memberships', 3], ['Service Packages', 3], ['Package Balances', 3], ['Loyalty Points', 3], ['Product Sales', 3],
    ['Inventory', 3], ['Stock Alerts', 3], ['Staff Revenue', 3], ['Daily Collections', 3],
  ].map(([title, phase]) => ({ title: title as string, phase: phase as number })),
};

export function modulesFor(category: Category, permissions: string[]) {
  const all = permissions.includes('*');
  const p = PROFILES[category];
  return MODULES.filter((m) => !p.hidden.includes(m.key))
    .filter((m) => all || permissions.includes(`${m.key}.view`))
    .map((m) => ({ ...m, label: p.labels[m.key] ?? BASE_LABELS[m.key] }));
}

// ------------------------------------------------------------------ roles (spec section 12)
const view = (...mods: ModuleKey[]) => mods.map((m) => `${m}.view`);
const manage = (...mods: ModuleKey[]) => mods.flatMap((m) => [`${m}.view`, `${m}.manage`]);

export const DEFAULT_ROLES: { key: string; name: string; permissions: string[] }[] = [
  { key: 'owner', name: 'Owner', permissions: ['*'] },
  {
    key: 'admin', name: 'Admin',
    permissions: manage('dashboard', 'ai_assistant', 'leads', 'customers', 'appointments', 'calendar', 'services', 'professionals',
      'staff', 'branches', 'payments', 'invoices', 'memberships', 'inventory', 'automations', 'reports', 'integrations',
      'notifications', 'settings').concat(view('subscription')),
  },
  { key: 'professional', name: 'Doctor / Professional', permissions: [...manage('customers', 'appointments', 'calendar'), ...view('dashboard', 'services', 'notifications')] },
  { key: 'receptionist', name: 'Receptionist', permissions: [...manage('leads', 'customers', 'appointments', 'calendar'), ...view('dashboard', 'services', 'professionals', 'notifications')] },
  { key: 'sales_executive', name: 'Sales Executive', permissions: [...manage('leads', 'customers'), ...view('dashboard', 'appointments', 'notifications')] },
  { key: 'accountant', name: 'Accountant', permissions: [...manage('payments', 'invoices'), ...view('dashboard', 'customers', 'reports', 'notifications')] },
  { key: 'stylist', name: 'Stylist', permissions: [...manage('appointments', 'calendar'), ...view('dashboard', 'customers', 'services', 'notifications')] },
  { key: 'makeup_artist', name: 'Makeup Artist', permissions: [...manage('appointments', 'calendar'), ...view('dashboard', 'customers', 'services', 'notifications')] },
];
