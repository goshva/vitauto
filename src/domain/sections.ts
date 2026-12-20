import { isAllowed, type Action } from './access.ts';
import { ROLES } from './roles.ts';

const rolesFor = (...actions: Action[]) =>
  Object.keys(ROLES).filter(role => actions.some(action => isAllowed(role, action)));

const warehouse = rolesFor('receipt.create');
export const documentRoles = {
  returns: rolesFor('return.create'),
  shipments: rolesFor('shipment.create'),
  'supplier-orders': rolesFor('purchase.create'),
  'work-orders': rolesFor('work.create'),
  picking: warehouse,
};

export const sectionRoles = {
  dashboard: rolesFor('dashboard.view'),
  manager: rolesFor('invoice.manage'),
  tasks: rolesFor('line.transition','work.execute'),
  audit: rolesFor('audit.read'),
  lines: rolesFor('request.view'),
  orders: rolesFor('request.view'),
  'client-import': rolesFor('request.create'),
  supply: rolesFor('purchase.create'),
  documents: Object.keys(ROLES).filter(role => Object.values(documentRoles).some(rs => rs.includes(role))),
  'mechanic-services': rolesFor('work.execute'),
  directories: rolesFor('fleet.edit','work.execute'),
  fleet: rolesFor('fleet.edit'),
  stock: warehouse,
  unidentified: warehouse,
  invoices: rolesFor('invoice.manage'),
  processes: rolesFor('line.transition', 'work.execute'),
};

export function firstDocument(role: string) {
  const first = Object.entries(documentRoles).find(([, roles]) => roles.includes(role));
  return first ? '/documents/' + first[0] : '/lines';
}

export function canOpenDocument(role: string, kind: string) {
  return Object.hasOwn(documentRoles, kind) && documentRoles[kind as keyof typeof documentRoles].includes(role);
}

// Применяем те же права к странице, её фрагментам, карточкам и печати.
export function sectionAllowed(role: string, path: string) {
  // Сверка на K1 — карточка и печать без закупочных цен, счетов и управления закупкой.
  if (role==='storekeeper' && /^\/documents\/supplier-orders\/[a-f0-9-]{36}(?:\/print)?$/i.test(path)) return true;
  const [section, child] = path.replace(/^\/(ui\/)?/, '').split('/');
  if (section === 'documents' && child && Object.hasOwn(documentRoles, child)) return canOpenDocument(role, child);
  if (section === 'lines' && ['paste-form','paste-preview','paste','template'].includes(child ?? ''))
    return sectionRoles['client-import'].includes(role);
  if (section && Object.hasOwn(sectionRoles, section))
    return sectionRoles[section as keyof typeof sectionRoles].includes(role);
  if ((path.startsWith('/ui/') || path === '/returns/find') && section && Object.hasOwn(documentRoles, section)) return canOpenDocument(role, section);
  return true;
}
