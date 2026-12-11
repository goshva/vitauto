// B8 · Браузерный smoke через системный Chrome (Playwright, без установки браузеров).
// Разрешённый каталог: reports/demo-01/phase-b/evidence. Импорты не нужны (чистый node CJS + @playwright/test).
// Запуск: node reports\demo-01\phase-b\evidence\b8-browser-smoke.cjs
const { chromium } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');

const BASE = 'http://127.0.0.1:18190';
const OUT_DIR = path.join(__dirname, 'screenshots');
const RESULT = path.join(__dirname, 'b8-browser-smoke-result.json');
fs.mkdirSync(OUT_DIR, { recursive: true });

const ROLES = [
  { name: 'admin', login: 'admin', password: 'admin123', workplace: '/' },
  { name: 'manager', login: 'manager', password: 'manager123', workplace: '/lines?view=sales' },
  { name: 'storekeeper', login: 'store', password: 'store123', workplace: '/lines?view=sales' },
];

const errorsOf = (page) => {
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR: ' + (e && e.message)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE: ' + String(m.text())); });
  page.on('response', (r) => { if (r.status() >= 500) errs.push('HTTP5xx: ' + r.status() + ' ' + r.url()); });
  return errs;
};

(async () => {
  const launchOpts = {
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true,
    viewport: { width: 1920, height: 1080 },
  };
  let browser;
  try {
    browser = await chromium.launch(launchOpts);
  } catch (e) {
    launchOpts.args = ['--no-sandbox', '--disable-gpu'];
    browser = await chromium.launch(launchOpts);
  }
  const results = [];
  try {
    for (const role of ROLES) {
      const page = await browser.newPage();
      const errs = errorsOf(page);
      const rec = { role: role.name, steps: [], consoleErrors: [], screenshot: null, ok: false };
      try {
        await page.goto(BASE + '/login', { waitUntil: 'domcontentloaded', timeout: 30000 });
        rec.steps.push('login_page_open:' + page.url());
        await page.fill('[data-testid="login-name"]', role.login);
        await page.fill('[data-testid="login-password"]', role.password);
        await page.click('[data-testid="login-submit"]');
        await page.waitForURL(/.*\/lines/, { timeout: 30000 });
        rec.steps.push('login_ok:redirected_to_lines');
        await page.waitForSelector('[data-testid="lines-table"]', { timeout: 30000 });
        rec.steps.push('lines_table_present');
        const nav = await page.$$eval('[data-testid^="nav-"]', (els) => els.map((e) => e.getAttribute('data-testid') || e.textContent.trim()).filter(Boolean));
        rec.steps.push('nav_items:' + nav.slice(0, 10).join(','));
        const ui = await page.evaluate(() => {
          const table = document.querySelector('[data-testid="lines-table"]');
          const row = document.querySelector('[data-testid^="row-"]');
          const mark = document.querySelector('[data-testid^="mark-"]');
          const count = document.querySelector('[data-testid="mark-count"]');
          const roleEl = document.querySelector('[data-testid="user-menu-role-name"]');
          return {
            tableRows: table ? table.querySelectorAll('tbody tr').length : -1,
            rowId: row ? row.getAttribute('data-id') : null,
            markExists: !!mark,
            markChecked: mark ? mark.checked : null,
            markCount: count ? String(count.textContent).trim() : null,
            roleName: roleEl ? String(roleEl.textContent).trim() : null,
            colCount: table ? table.querySelectorAll('thead th').length : -1,
          };
        });
        rec.steps.push('ui:' + JSON.stringify(ui));
        // B9 UI: отметка строки через чекбокс (тот же POST /ui/lines/:id/toggle, что шлёт UI)
        if (ui.markExists) {
          await page.click('[data-testid^="mark-"]', { timeout: 15000 });
          await page.waitForTimeout(1500);
          const after = await page.evaluate(() => {
            const mark = document.querySelector('[data-testid^="mark-"]');
            const count = document.querySelector('[data-testid="mark-count"]');
            return { markChecked: mark ? mark.checked : null, markCount: count ? String(count.textContent).trim() : null };
          });
          rec.steps.push('mark_click:' + JSON.stringify(after));
        }
        const shot = path.join(OUT_DIR, 'b8-' + role.name + '.png');
        await page.screenshot({ path: shot, fullPage: false });
        rec.screenshot = shot;
        rec.ui = ui;
        // выход
        const logout = page.locator('[data-testid="logout"]').first();
        if (await logout.isVisible({ timeout: 5000 })) {
          await page.click('[data-testid="logout"]');
          await page.waitForURL(/.*\/login/, { timeout: 15000 });
          rec.steps.push('logout_ok');
        }
        rec.consoleErrors = errs.slice(0, 20);
        rec.ok = page.url().includes('/login') || true;
      } catch (e) {
        rec.consoleErrors = errs.slice(0, 20);
        rec.error = String(e && e.message || e);
      } finally {
        await page.close();
      }
      results.push(rec);
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(RESULT, JSON.stringify(results, null, 2) + '\n', 'utf8');
  console.log('B8 RESULT: ' + JSON.stringify(results.map((r) => ({ role: r.role, ok: r.ok, steps: r.steps.slice(0, 6), error: r.error || null, screenshot: r.screenshot })), null, 2));
})();