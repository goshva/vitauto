import { firstDocument, sectionRoles } from '../domain/sections.ts';
import { esc } from './html.ts';
import { icon } from './icons.ts';

export const NAV = ([
  { key: 'dashboard', href: '/', title: 'Сводка', icon: 'summary', testId: 'nav-dashboard' },
  { key: 'lines', href: '/lines', title: 'Строки', icon: 'lines', testId: 'nav-lines' },
  { key: 'orders', href: '/lines?mode=orders&view=sales', title: 'Список заказов', icon: 'orders', testId: 'nav-orders' },
  { key: 'tasks', href: '/tasks', title: 'Задачи', icon: 'tasks', testId: 'nav-tasks' },
  { key: 'client-import', href: '/ui/lines/paste-form', title: 'Новый заказ', icon: 'documents', testId: 'nav-client-import' },
  { key: 'supply', href: '/supply', title: 'Снабжение', icon: 'supply', testId: 'nav-supply' },
  { key: 'documents', href: '/documents/returns', title: 'Документы', icon: 'documents',
    testId: 'nav-documents' },
  { key: 'directories', href: '/directories', title: 'Справочники', icon: 'directories', testId: 'nav-directories' },
  { key: 'stock', href: '/stock', title: 'Склад', icon: 'stock', testId: 'nav-stock' },
  { key: 'unidentified', href: '/unidentified', title: 'Неопознанные', icon: 'unidentified',
    testId: 'nav-unidentified' },
  { key: 'invoices', href: '/invoices', title: 'Счета', icon: 'invoices', testId: 'nav-invoices' },
  { key: 'processes', href: '/processes', title: 'Карта процессов', icon: 'processes',
    testId: 'nav-process' },
  { key: 'audit', href: '/audit', title: 'Журнал действий', icon: 'audit', testId: 'nav-audit' },
] as const).map(item => ({ ...item, roles: sectionRoles[item.key] }));

export function navItems(active?: string, role = ""): string {
  return NAV.filter(n => n.roles.includes(role)).map((n) => `<a href="${n.key === 'documents' ? firstDocument(role) : n.href}" data-testid="${n.testId}"
      title="${esc(n.title)}" aria-label="${esc(n.title)}"${
    n.key === active ? ' class="active"' : ''}>
      <span class="pill">${icon(n.icon)}</span><span class="label">${esc(n.title)}</span>
    </a>`).join('\n    ');
}
