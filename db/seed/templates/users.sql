-- Учётные записи АРМ. Файл СГЕНЕРИРОВАН (scripts/gen-users.ts):
-- хеши паролей зависят от соли и в шаблоне их не записать.
--
-- Пароли демонстрационные и совпадают с тем, что назвал заказчик. Хеш обязателен
-- всё равно: привычка хранить пароль как есть переносится в продакшн вместе с кодом.
--
-- Перегенерация: `bun run scripts/gen-users.ts`. Пароли не меняются, хеши — да:
-- у bcrypt своя соль на каждый запуск, и это правильно.
insert into app_user (id, login, password_hash, full_name, role) values
  ('11111111-aaaa-1111-1111-111111111101', 'admin', '$2b$10$rtsdxyp6wzOz/rIskEX1sOFal5l3s.uNNrk1mTJk2eJrsadsOj5d2', 'Администратор', 'admin'),
  ('11111111-aaaa-1111-1111-111111111102', 'manager', '$2b$10$.ZmnDh8jvGA/KebT6g8zm.VnGAgj5IkM/lAU2c3oM6DzyloHzd4sC', 'Менеджер', 'manager'),
  ('11111111-aaaa-1111-1111-111111111103', 'store', '$2b$10$k264ppI5/2fB8An1OWHa0.hrm9KU5LnKkqqtVBdjhyuSUDwDBSkSu', 'Кладовщик', 'storekeeper'),
  ('11111111-aaaa-1111-1111-111111111104', 'mechanic', '$2b$10$zdUXC6h883etLcLu38JGCu.6ZPRchOpHD0G.MuXY551GybWzI8eDu', 'Механик', 'mechanic')
on conflict (id) do update set login = excluded.login,
  password_hash = excluded.password_hash, full_name = excluded.full_name,
  role = excluded.role, active = true, deleted_at = null;
