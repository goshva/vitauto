import { createHmac, timingSafeEqual } from 'node:crypto';

// Сессия: кто вошёл и в какой роли.
//
// Подпись защищает идентификатор, роль, срок и версию сессии.
// Перед доступом к данным session-guard сверяет их с действующей учётной записью.
//
// Подпись обязательна. Без неё куку можно переписать руками и стать администратором:
// тогда весь смысл учётных записей пропадает, и мы вернулись бы к заголовку `X-Role`,
// только с иллюзией защиты.

const COOKIE = 'arm_session';

/**
 * Срок жизни сессии — 12 часов. ОН ЖЕ В ПОДПИСИ, а не только в атрибуте куки.
 *
 * Атрибут `maxAge` ограничивает только БРАУЗЕР: куку можно переслать руками, и сервер
 * примет её сколь угодно долго. Пока в подписи не было срока, отозвать сессию было
 * нечем (находка B7, `docs/production-readiness.md`).
 */
export const SESSION_TTL_SECONDS = 60 * 60 * 12;

/**
 * Ключ подписи. Берётся из окружения; если не задан — генерируется на запуск.
 *
 * Сгенерированный ключ означает, что после перезапуска сервера все сессии
 * разлогинятся. Это ЧЕСТНЕЕ, чем вшитый в код ключ-по-умолчанию: такой ключ
 * выглядит защитой, но известен каждому, кто читал исходники.
 *
 * В БОЮ СЕКРЕТ ОБЯЗАТЕЛЕН. Случайный ключ на процесс там означал бы, что при каждом
 * перезапуске (в том числе при выкатке) всех выкидывает на вход, а при нескольких
 * экземплярах — что сессия, выданная одним, не принимается другим. Поэтому при
 * `NODE_ENV=production` без ключа приложение не стартует: лучше отказ на старте, чем
 * «работает, но странно».
 */
export const SESSION_SECRET: string = (() => {
  const fromEnv = process.env.SESSION_SECRET;
  if (fromEnv && fromEnv.length >= 32) return fromEnv;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'SESSION_SECRET не задан или короче 32 символов. В бою он обязателен: '
      + 'иначе сессии не переживают перезапуск и не работают между экземплярами.',
    );
  }
  return crypto.randomUUID() + crypto.randomUUID();
})();

export const SESSION_COOKIE = COOKIE;

interface Session {
  userId: string;
  role: string;
  sessionVersion?: number;
}

const sign = (payload: string): string =>
  createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');

/** Подписывает сессию в значение куки. Срок — часть подписанных данных. */
export function encodeSession(s: Session): string {
  const until = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `${s.userId}:${s.role}:${until}:${s.sessionVersion ?? 0}`;
  return `${Buffer.from(payload, 'utf8').toString('base64url')}.${sign(payload)}`;
}

/**
 * Разбирает куку. Возвращает `null` на любой непонятности: битая кука — это
 * «не вошёл», а не ошибка сервера. Истёкшая — тоже «не вошёл».
 */
export function decodeSession(raw: string | undefined): Session | null {
  if (!raw) return null;

  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;

  const body = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);

  let payload: string;
  try {
    payload = Buffer.from(body, 'base64url').toString('utf8');
  } catch {
    return null;
  }

  const expected = sign(payload);
  // Сравнение с постоянным временем: обычное `===` на подписи — это подсказка
  // атакующему о том, сколько байт он угадал.
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  const first = payload.indexOf(':');
  const second = payload.indexOf(':', first + 1);
  if (first <= 0 || second <= first) return null;

  const [expires,version,...extra]=payload.slice(second+1).split(':');
  if(extra.length || !/^\d+$/.test(version??'')) return null;
  const until = Number(expires);
  if (!Number.isFinite(until) || until * 1000 <= Date.now()) return null;

  return { userId: payload.slice(0, first), role: payload.slice(first + 1, second), sessionVersion:Number(version) };
}

export type { Session };
