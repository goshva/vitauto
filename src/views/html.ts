import { tryGetContext } from 'hono/context-storage';
import { roleOf } from '../auth.ts';
import { icon } from './icons.ts';
export { icon };
import { UI_SCRIPT } from './ui-script.ts';
import { navItems } from './nav.ts';

// Каркас HTML и экранирование.
//
// HTMX выбран заказчиком (решение Q2): сервер отдаёт готовые фрагменты, браузер
// их подставляет. Никакого сборщика, никакого состояния на клиенте — то, что
// нельзя собрать в 200 строк на сервере, не должно попадать в АРМ.
//
// Экранирование обязательно: данные приходят из заявок клиентов, где встречаются
// кавычки, угловые скобки и амперсанды. Без экранирования список ломается на первой
// же строке с "<" — в legacy это был реальный дефект.
//
// ОБОЛОЧКА перенесена из legacy ("pwa/src/App.vue" + "style.css"): боковая панель
// с брендом, пунктами и профилем, верхняя панель с заголовком, область контента.
// На телефоне панель превращается в нижнюю навигацию — то же правило "900px", что
// и в legacy. Панель сворачивается кнопкой, состояние переживает перезагрузку.

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const esc = (v: unknown): string =>
  v === null || v === undefined ? '' : String(v).replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** Пустое значение показываем прочерком, а не пустой ячейкой: пустота читается как «нет данных». */
export const cell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v).trim();
  return s === '' ? '<span class="empty">—</span>' : esc(s);
};


export interface LayoutProps {
  title: string;
  documentTitle?: string;
  /** Содержимое страницы. */
  body: string;
  /** Идентификатор страницы для Playwright. */
  testId: string;
  /** Ключ раздела для подсветки пункта меню. Без него панель просто без подсветки. */
  active?: string;
  /** Кто работает. В прототипе роль приходит заголовком "X-Role". */
  role?: string;
}

const ROLE_TITLES: Record<string, string> = {
  admin: 'Администратор',
  municipality: 'Муниципалитет',
  manager: 'Менеджер',
  mechanic: 'Механик',
  storekeeper: 'Кладовщик',
};

/**
 * Сворачивание панели и тема.
 *
 * Оба состояния применяются ДО отрисовки: скрипт стоит в "<head>", до "<body>".
 * Иначе при тёмной теме страница мигает белым, а свёрнутая панель разворачивается
 * на мгновение при каждой загрузке — и это заметно на каждом переходе.
 *
 * В "localStorage" пишем и читаем в "try": в приватном режиме браузера хранилище
 * может быть недоступно, и падение скрипта оставило бы страницу без оболочки.
 */

// МЕНЮ ПОЛЬЗОВАТЕЛЯ: имя роли, выход и смена роли.
//
// РАНЬШЕ ЗДЕСЬ БЫЛА ТОЛЬКО НАДПИСЬ, и ВЫЙТИ БЫЛО НЕОТКУДА: маршрут "/logout" в коде был,
// а добраться до него из интерфейса — нет. Роль в прототипе меняют часто (её и показывают
// заказчику), и каждый раз править адресную строку руками — не работа.
//
// РАСКРЫТИЕ СДЕЛАНО НА "details", БЕЗ СКРИПТА: меню должно открываться и там, где скрипт
// ещё не загрузился, и это надёжнее обработчика на клиенте. Закрывается повторным нажатием
// и переходом по ссылке внутри.
export function layout({ title, documentTitle = title, body, testId, active, role }: LayoutProps): string {
  const context = tryGetContext();
  const who = context ? roleOf(context) : role;
  const whoTitle = who ? (ROLE_TITLES[who] ?? who) : '…';

  const items = navItems(active, who);

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#2563eb">
  <title>${esc(documentTitle)}</title>
  <link rel="manifest" href="/static/manifest.webmanifest">
  <link rel="icon" href="/static/icon.svg" type="image/svg+xml">
  <script>${UI_SCRIPT}</script>
  <link rel="stylesheet" href="/static/app.css?v=work-38">
  ${active === 'tasks' ? '<link rel="stylesheet" href="/static/manager.css">' : ''}
  ${active === 'processes' ? '<link rel="stylesheet" href="/static/processes.css">' : ''}
  <script src="/static/login-return.js" defer></script>
  <script src="/static/registerSW.js" defer></script>
  <script src="/static/htmx.min.js" defer></script>
  <script src="/static/ui-feedback.js?v=progress-10" defer></script>
  ${active === 'directories' || active === 'client-import' ? '<link rel="stylesheet" href="/static/directories.css?v=vehicles-2">' : ''}
  ${active==='directories'||active==='client-import'?'<script src="/static/customer-details.js?v=1" defer></script>':''}
  ${active === 'client-import' ? '<link rel="stylesheet" href="/static/order-parties.css?v=edit-2"><script defer src="/static/order-parties.js?v=edit-3"></script><script defer src="/static/manual-order.js?v=unified-1"></script>' : ''}
  ${['lines','unidentified','supply'].includes(active ?? '')?'<script src="/static/catalog-label.js" defer></script>':''}
  ${(active === 'unidentified'||active==='supply') ? '<script src="/static/part-search.js?v=stock-1" defer></script>' : ''}
  ${active === 'supply' ? '<script src="/static/supply.js?v=compact-5" defer></script>' : ''}
  ${(active === 'lines' || (active === 'unidentified' && who === 'admin')) ? '<script src="/static/line-confirm.js?v=route-11" defer></script><script src="/static/line-offers.js" defer></script><script src="/static/order-grid.js?v=card-15" defer></script><script src="/static/line-catalog.js?v=analogs-5" defer></script><link rel="stylesheet" href="/static/inline-catalog.css?v=cars-1"><script src="/static/inline-catalog.js?v=analogs-3" defer></script><script src="/static/line-process.js?v=work-28" defer></script><script src="/static/line-services.js" defer></script><script src="/static/line-card.js?v=cars-1" defer></script>' : ''}
  <link rel="stylesheet" href="/static/action-icons.css">
  <link rel="stylesheet" href="/static/section-filters.css">
  <script defer src="/static/section-filters.js?v=vehicles-1"></script>
  <script defer src="/static/action-icons.js?v=vehicles-2"></script>
</head>
<body data-testid="${esc(testId)}">
<template id="section-filter-toggle"><button type="button" class="section-filter-toggle" title="Фильтры">${icon('filter')} Фильтры <span></span></button></template>
<div id="request-progress" class="request-progress" aria-hidden="true"><span></span></div>
<div class="app">
  <nav class="navbar" aria-label="Разделы">
    <div class="brand"><span class="logo">А</span><span class="label">АРМ</span></div>
    <button type="button" class="nav-toggle" id="nav-toggle" onclick="armNav()"
      data-testid="nav-toggle" aria-expanded="true" title="Свернуть меню" aria-label="Свернуть меню">
      <span class="pill">${icon('collapse')}</span><span class="label">Свернуть</span>
    </button>
    ${items}
    ${who && ['admin','manager','storekeeper'].includes(who)?`<a href="/order-actions" title="Операции и напоминания" data-testid="nav-order-actions">
      <span class="pill">${icon('tasks')}</span><span class="label">Напоминания<span hx-get="/order-actions/due" hx-trigger="load, every 60s"></span></span></a>`:''}
    <div class="spacer"></div>
    <button type="button" onclick="armTheme()" data-testid="theme-toggle"
      title="Сменить тему" aria-label="Сменить тему">
      <span class="pill">${icon('theme')}</span><span class="label">Тема</span>
    </button>
    <button type="button" class="who" data-testid="user-menu"
      onclick="armMenu()" aria-haspopup="dialog" title="Пользователь: выход и смена роли">
      <span class="who-icon">${icon('user')}</span>
      <span class="who-text"><b data-testid="user-menu-role-name">${esc(whoTitle)}</b><span class="muted" data-testid="user-menu-role-code">${esc(who ?? '')}</span></span>
    </button>
  </nav>

  <div class="content">
    <header class="appbar">
      <div class="title">${esc(title)}</div>
    </header>
    <main class="main">
      <div class="page">
${body}
      </div>
    </main>
  </div>
</div>

${/*
  МОДАЛЬНОЕ ОКНО ПОЛЬЗОВАТЕЛЯ — В КОНЦЕ СТРАНИЦЫ, А НЕ В ШАПКЕ.
  
  Здесь был раскрывающийся список в углу шапки, и заказчик его не видел: он появлялся сбоку,
  в узкой колонке навигации, и выход в нём приходилось искать.
  
  Взят НАТИВНЫЙ `<dialog>` С `showModal()`. Он даёт сразу всё, что нужно: окно ПО ЦЕНТРУ
  экрана, подложку, закрытие по ESC и — главное — TOP LAYER: окно рисуется поверх всей
  страницы независимо от того, где лежит в разметке.
  
  ПОЧЕМУ ЭТО ВАЖНО ЗДЕСЬ. У шапки есть `backdrop-filter`, а он создаёт containing block для
  потомков с `position: fixed`. Обычное модальное окно внутри шапки встало бы НЕ по центру
  экрана, а по центру шапки, — и это выяснилось бы только на живом экране. Top layer от
  этого не зависит вовсе.
  
  ОКНО ЛЕЖИТ В КОНЦЕ СТРАНИЦЫ, а не рядом с кнопкой: так его не задевают стили шапки, и
  видно, что это отдельный слой, а не часть навигации.
*/''}
<dialog id="user-modal" class="modal" data-testid="user-modal">
  <header><h2 data-testid="user-modal-title">Пользователь</h2>
    <form method="dialog"><button type="submit" class="dialog-close" data-testid="user-modal-close" aria-label="Закрыть" title="Закрыть">×</button></form>
  </header>
  <p class="hint" data-testid="user-menu-role">Вы вошли как
    <b data-testid="user-menu-role-name">${esc(whoTitle)}</b>
    (<span data-testid="user-menu-role-code">${esc(who ?? '')}</span>)</p>

  ${active === 'lines' ? '<button type="button" id="restore-line-warnings" hidden>Вернуть предупреждения</button>' : ''}
  <a href="/account/password" class="modal-secondary">Сменить пароль</a>
  <form method="post" action="/logout" data-testid="logout-form">
    <button type="submit" data-testid="logout" class="modal-primary">Выйти</button>
  </form>
  <a href="/login" data-testid="switch-role" class="modal-secondary">Войти под другой ролью</a>

</dialog>
</body>
</html>`;
}
