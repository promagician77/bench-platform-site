// Who may do what. Participant roles are always limited to their own company;
// that check is done in the API on every request, not in the browser.

export const ROLES = {
  admin: 'Association admin',
  analyst: 'Association analyst (read only)',
  company_lead: 'Company lead',
  company_contributor: 'Company contributor',
};

export const PERMISSIONS = {
  'survey.fill': ['company_lead', 'company_contributor'],
  'survey.submit': ['company_lead'],
  'benchmarks.view': ['company_lead', 'company_contributor', 'admin', 'analyst'],
  'reports.download': ['company_lead', 'company_contributor', 'admin', 'analyst'],
  'admin.view': ['admin', 'analyst'],
  'surveys.manage': ['admin'],
  'submissions.view': ['admin', 'analyst'],
  'submissions.edit': ['admin'],
  'users.manage': ['admin'],
  'benchmarks.publish': ['admin'],
  'settings.manage': ['admin'],
  'data.export': ['admin', 'analyst'],
  'audit.view': ['admin'],
};

export function can(user, permission) {
  return !!user && user.active === 1 && (PERMISSIONS[permission] || []).includes(user.role);
}

export const isCompanyRole = (role) => role === 'company_lead' || role === 'company_contributor';
