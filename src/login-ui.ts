import { loginReturnPath } from './login-return.ts';
import { Hono } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';
import { pool } from './db.ts';
import { esc } from './views/html.ts';
import { actorOf } from './auth.ts';
import { encodeSession, SESSION_COOKIE, SESSION_TTL_SECONDS } from './session.ts';

// Вход и выход.
//
// Учётные записи заказчик задал сам: Administrator/admin123, Manager/manager123,
// Storagekeeper/store123, Mechanic/mechanic123. Логин — короткий (`store`, а не
// `storekeeper`), потому что его набирают руками каждый день.
//
// ДЕМОНСТРАЦИОННЫЙ ВХОД ОДНИМ НАЖАТИЕМ. Прототип показывают заказчику и проверяющему, и
// каждый раз набирать логин с паролем руками — потеря времени и повод ошибиться. Поэтому
// рядом с формой стоят кнопки по ролям: нажатие входит под этой ролью.
//
// ЭТО НЕ ОСЛАБЛЕНИЕ ЗАЩИТЫ: кнопка отправляет ТЕ ЖЕ логин и пароль в ту же форму, и
// проверка пароля остаётся на месте. Она лишь избавляет от набора — а в рабочем контуре
// её быть не должно, и это сказано на экране.

export const loginUi = new Hono();

/**
 * Демонстрационные учётные записи: логин, пароль и подпись роли.
 *
 * Список в одном месте, а не в разметке: по нему и рисуются кнопки, и проверяется вход.
 * Разойдись он с сидом — кнопка предлагала бы учётку, которой нет.
 */
const DEMO = [
  { login: 'manager', password: 'manager123', title: 'Менеджер', testId: 'demo-manager' },
  { login: 'store', password: 'store123', title: 'Кладовщик', testId: 'demo-store' },
  { login: 'mechanic', password: 'mechanic123', title: 'Механик', testId: 'demo-mechanic' },
  { login: 'admin', password: 'admin123', title: 'Администратор', testId: 'demo-admin' },
] as const;

/**
 * Показывать ли демонстрационные кнопки входа.
 *
 * ОНИ С ПАРОЛЯМИ НА ЭКРАНЕ, и это нормально только для показа. В рабочем контуре
 * (`NODE_ENV=production`) блока нет вовсе: иначе вход в систему — одно нажатие по
 * опубликованным учёткам (находка B2 аудита, `docs/production-readiness.md`).
 */
const demoEnabled = (): boolean => Bun.env.NODE_ENV !== 'production';

/** Форма входа. `error` — причина, если вход не удался. */
function loginPage(error?: string, target?:string|null): string {
  const destination = `<input type="hidden" name="returnTo" value="${esc(target ?? '')}">`;
  const buttons = DEMO.map((d) => `<form method="post" action="/login" class="demo-login">
      ${destination}
      <input type="hidden" name="login" value="${esc(d.login)}">
      <input type="hidden" name="password" value="${esc(d.password)}">
      <button type="submit" data-testid="${esc(d.testId)}">
        ${esc(d.title)}<span class="demo-creds">${esc(d.login)} / ${esc(d.password)}</span>
      </button>
    </form>`).join('\n      ');

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Вход в АРМ · Vitauto</title>
  <link rel="icon" href="/static/icon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/static/login.css">
  <script defer src="/static/login-return.js"></script>
  <script defer src="/static/login.js"></script>
  <link rel="stylesheet" href="/static/action-icons.css">
  <script defer src="/static/action-icons.js"></script>
</head>
<body data-testid="page-login">
  <dialog class="login-card" open closedby="none" aria-labelledby="login-title" data-testid="login-modal">
    <header><img src="/static/icon.svg" width="36" height="36" alt="">Vitauto</header>
    <h1 id="login-title">Вход в АРМ</h1>
    ${error ? `<p role="alert" data-testid="login-error">${esc(error)}</p>` : ''}
    <form method="post" action="/login" data-testid="login-form" class="login-form">
      ${destination}
      <label>Логин
        <input name="login" data-testid="login-name" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
      </label>
      <div>
        <label for="password">Пароль</label>
        <div class="password">
          <input id="password" name="password" type="password" data-testid="login-password" autocomplete="current-password" required>
          <button type="button" hidden aria-label="Показать пароль" aria-controls="password">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>
              <path class="slash" d="M3 3L21 21"/>
            </svg>
          </button>
        </div>
      </div>
      <button type="submit" data-testid="login-submit">Войти</button>
    </form>
    ${demoEnabled() ? `<section class="demo-logins" data-testid="demo-logins">
      <h2>Демо-вход по роли</h2>
      <div class="roles">${buttons}</div>
      <p data-testid="demo-note">Вход в один клик · проверка пароля включена</p>
    </section>` : ''}
  </dialog>
</body>
</html>`;
}

// --- GET /login ----------------------------------------------------------------------
loginUi.get('/login', (c) => c.html(loginPage(undefined, loginReturnPath(c.req.query('returnTo')))));

// --- POST /login ---------------------------------------------------------------------
loginUi.post('/login', async (c) => {
  const form = await c.req.parseBody();
  const target = loginReturnPath(form.returnTo);
  const login = String(form.login ?? '').trim();
  const password = String(form.password ?? '');

  const r = await pool.query<{ id: string; role: string; password_hash: string }>(
    `select id, role, password_hash from app_user
      where lower(login) = lower($1) and active and deleted_at is null`,
    [login],
  );

  // Одна причина на оба случая — «неверный логин или пароль». Разные сообщения
  // подсказали бы, какие логины существуют.
  const wrong = 'Неверный логин или пароль.';
  const user = r.rows[0];
  if (!user) return c.html(loginPage(wrong,target), 401);

  const ok = await Bun.password.verify(password, user.password_hash);
  if (!ok) return c.html(loginPage(wrong,target), 401);

  setCookie(c, SESSION_COOKIE, encodeSession({ userId: user.id, role: user.role }), {
    httpOnly: true,           // из скрипта куку не прочесть: XSS не украдёт сессию
    sameSite: 'Lax',
    path: '/',
    // Срок берётся ОТТУДА ЖЕ, откуда его берёт подпись: два разных числа разошлись бы,
    // и браузер держал бы куку дольше, чем сервер её принимает.
    maxAge: SESSION_TTL_SECONDS,
    // По HTTPS кука не должна уходить по http: иначе сессию снимут с первого же
    // незашифрованного запроса. В разработке флага нет — там http.
    secure: Bun.env.NODE_ENV === 'production',
  });

  return c.redirect(target ?? '/lines');
});

// --- GET /api/whoami — кто вошёл -------------------------------------------------------
//
// Отвечает ИМЕНЕМ И РОЛЬЮ, а не «да/нет»: проверяющему и тесту нужно знать, ПОД КЕМ он
// вошёл, а не только что вход состоялся. Кнопка с перепутанным логином выглядит исправной
// и молча вводит не туда — а роль определяет права и закрытые колонки.
//
// Без входа отвечает 401, а не пустым объектом: «никто не вошёл» и «вошёл некто без роли» —
// разные состояния, и путать их нельзя.
loginUi.get('/api/whoami', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ authenticated: false }, 401);
  return c.json({ authenticated: true, fullName: user.fullName, role: user.role }, 200);
});

// --- POST /logout --------------------------------------------------------------------
loginUi.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.redirect('/login');
});

/** Кто вошёл — для верхней панели. */
export async function currentUser(c: Parameters<typeof actorOf>[0]): Promise<{
  fullName: string; role: string;
} | null> {
  const { userId } = actorOf(c);
  if (!userId) return null;

  const r = await pool.query<{ full_name: string; role: string }>(
    `select full_name, role from app_user where id = $1 and active and deleted_at is null`,
    [userId],
  );
  return r.rows[0] ? { fullName: r.rows[0].full_name, role: r.rows[0].role } : null;
}
