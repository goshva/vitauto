# 14 · Браузерный smoke (B8) — готовность и блокер исполнения

## Что подготовлено (исполняемый контур, не «отсутствие браузера»)
- Бинарник: системный Google Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe` установлен; интерактивная сессия владельца уже держит ~17 процессов `chrome.exe` (браузер живой на машине).
- Playwright: `@playwright/test` 1.65.0 в node_modules; bundled Chromium НЕ установлен (ms-playwright — только `.settings`) — это не блокер: разрешённый путь `channel:'chrome'`/`executablePath` на системный Chrome (§B1.3, «при наличии системного Chrome допускается Playwright с channel: chrome»).
- `playwright.config.ts` не менялся; дополнительные браузеры не ставились.
- Скрипт: `reports/demo-01/phase-b/evidence/b8-browser-smoke.cjs` (разрешённый каталог, относительные импорты не нужны — чистый CJS + `require('@playwright/test')` из node_modules репозитория). Сценарий: 1920×1080, headless Chrome, для admin/manager/storekeeper — открыть /login, заполнить login-name/login-password, нажать Войти, дождаться /lines и `[data-testid="lines-table"]`, снять состав nav и чекбокса/счётчика, клик отметки строки, скриншот `evidence/screenshots/b8-<role>.png`, logout через `[data-testid="logout"]` → /login. Сбор консольных ошибок (pageerror/console error/HTTP 5xx).

## Что фактически произошло (доказательство блокера, не тихий пропуск)
1. Playwright `chromium.launch({executablePath: chrome.exe})` → **spawn EPERM**. Профиль Playwright создаётся (dsh-temp), процесс Chrome не стартует.
2. Прямой `Start-Process chrome.exe --headless=new --no-sandbox --dump-dom http://127.0.0.1:18190/health` → **Access is denied** (и crashpad: `OpenProcess: Отказано в доступе (0x5)`).
3. Из той же сессии `bun.exe`/`node.exe`/`postgres.exe` (наш кластер) стартуют — запрет точечный по `chrome.exe`, не общий запрет spawn. → ENVIRONMENT_BLOCKER политики запуска процессов текущей сессии, не дефект приложения и не «браузеров нет».

## Что НЕ выдано за браузерную проверку
- HTML страницы `/lines` ролей получен через HTTP (`Accept: text/html`) и сохранён (`evidence/b8-b9-manager-lines-page.html`, `evidence/b7-b8-storekeeper-lines-page.html`): полная разметка рабочего места (таблица cannon-58 с data-role=роль сессии, чекбокс `mark-*` на POST /ui/lines/:id/toggle, счётчик `mark-count`, фильтры, навигация, цепочки, печать). Это DOM-рендер с сервера, **не** «браузер открыл рабочее место». Скриншотов нет — по причине BLOCKED_ENV (каталог `evidence/screenshots/` создан, пуст).
- Результат B8 = **BLOCKED_ENV** (точно: spawn chrome.exe запрещён политикой сессии; путь разблокировки описан в 14-browser-smoke.json). Зарегистрирован в 17 (блокер № BROWSER-SPAWN-POLICY, P2, ENVIRONMENT_BLOCKER), со ссылкой на готовый скрипт и живой контур.

## Связь с B9 (выбор строки)
Визуальный клик чекбокса/счётчика и скриншот отметки — та же BLOCKED_ENV. Механизм выбора исполнен другим доказуемым путём (тот же маршрут UI POST /ui/lines/:id/toggle через HTTP, SQL line_selection по actor_id, изоляция двух сессий) — см. 15-selection-runtime-verification.md. API-маршрут не выдан за UI-PASS: в 15 явно разделены «исполнение механизма (PASS)» и «экранный клик (NOT_VERIFIED/BLOCKED_ENV)».

**Gate B8: BLOCKED_ENV** (AC-B19 — BLOCKED_ENV по фактическому запрету spawn; подготовленный воспроизводимый скрипт + DOM-доказательство рендера страницы не подменяют исполнение).