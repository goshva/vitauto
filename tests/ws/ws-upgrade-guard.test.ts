import { describe, expect, test } from 'bun:test';
import { encodeSession } from '../../src/session.ts';
import { wsRoleFromCookie } from '../../src/server.ts';

// Gate G4 — reproducer для guard'а upgrade /ws: анонимный/поддельный токен не получает роль;
// server.ts отказывает upgrade 401 до подписки на канал (проверяется кодом server.ts; здесь —
// чистая функция определения роли, исполняется без БД и без реального сервера).

const USERS: Record<string, string> = {
  admin: '11111111-aaaa-1111-1111-111111111101',
  manager: '11111111-aaaa-1111-1111-111111111102',
};
const cookieOf = (role: string): string => `arm_session=${encodeSession({ userId: USERS[role] ?? USERS.admin!, role })}`;

describe('Gate G4: guard upgrade /ws', () => {
  test('валидная кука admin/manager → роль известна', () => {
    expect(wsRoleFromCookie(cookieOf('admin'))).toBe('admin');
    expect(wsRoleFromCookie(cookieOf('manager'))).toBe('manager');
  });

  test('нет куки / поддельный токен / пустое значение → null (upgrade будет 401, подписки нет)', () => {
    expect(wsRoleFromCookie(null)).toBeNull();
    expect(wsRoleFromCookie('')).toBeNull();
    expect(wsRoleFromCookie('arm_session=not-a-token')).toBeNull();
    expect(wsRoleFromCookie('other=1; arm_session=; x=y')).toBeNull();
  });
});