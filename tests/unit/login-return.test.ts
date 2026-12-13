import { expect,test } from 'bun:test';
import { loginLocation,loginReturnPath } from '../../src/login-return.ts';

test('Вход сохраняет путь, параметры и якорь открытой страницы',()=>{
  const path='/documents/supplier-orders/abc?view=full&n=2#billing';
  expect(loginLocation('http://localhost/ui/lines/panel','http://localhost'+path))
    .toBe('/login?returnTo='+encodeURIComponent(path));
  expect(loginReturnPath(path)).toBe(path);
  expect(loginLocation('http://localhost/lines','https://other.invalid/doc')).toBe('/login');
});

test('После авторизации допустима только внутренняя страница',()=>{
  for (const path of ['https://other.invalid','//other.invalid','/\\other.invalid','/a/..//other.invalid',
    '/login','/logout?x=1','/ui/lines','/api/whoami','/lines\r\n',null]) {
    expect(loginReturnPath(path)).toBeNull();
  }
});
