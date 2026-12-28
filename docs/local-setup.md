# Локальный запуск ВИТАВТО в PowerShell

Нужны Git, Bun (проверено на 1.4.4) и Docker Desktop с Linux-контейнерами. Приложение запускается на компьютере, PostgreSQL 18 работает в отдельном контейнере. Для новой копии используются порты 55434 и 18190. Остановите предыдущий экземпляр приложения или измените PORT.

## 1. Скачать проект

```powershell
git clone --branch dev https://github.com/goshva/vitauto.git
Set-Location vitauto
bun install --frozen-lockfile
```

## 2. Создать отдельную базу

Выполните один раз в новой копии. Команды создают случайный пароль, сохраняют настройки в локальном файле .env и запускают PostgreSQL с постоянным томом. Существующий .env не перезаписывается.

```powershell
if (Test-Path .env) { throw 'Уже есть .env. Сначала проверьте настройки базы.' }
$password = [guid]::NewGuid().ToString('N')
docker run -d --name vitauto-local-pg -p 127.0.0.1:55434:5432 -e POSTGRES_PASSWORD=$password -e POSTGRES_DB=vitauto_local -v vitauto-local-data:/var/lib/postgresql postgres:18
if ($LASTEXITCODE -ne 0) { throw 'Не удалось создать контейнер PostgreSQL' }
@("DATABASE_URL=postgres://postgres:$password@127.0.0.1:55434/vitauto_local", "PORT=18190") | Set-Content .env -Encoding ascii
docker exec vitauto-local-pg pg_isready -h 127.0.0.1 -U postgres -d vitauto_local
```

Если вывод ещё не содержит `accepting connections`, повторите последнюю команду через несколько секунд. Проверьте, что переменная окружения DATABASE_URL текущего терминала не указывает на другую базу. В новой сессии PowerShell её можно убрать командой `Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue`, чтобы Bun прочитал .env.

При использовании установленного PostgreSQL контейнер не нужен. Создайте пустую базу, скопируйте .env.example в .env и укажите собственный DATABASE_URL. Для миграций требуется возможность создать расширение pg_trgm.

## 3. Первый запуск

Выполняйте по очереди. При ошибке остановитесь и проверьте подключение. Заполняйте демонстрационными данными только новую тестовую базу.

```powershell
bun run db:migrate
bun run db:seed
bun run start
```

Откройте [АРМ](http://127.0.0.1:18190/lines). Для локальной проверки доступны администратор `admin / admin123`, менеджер `manager / manager123`, кладовщик `store / store123` и механик `mechanic / mechanic123`. Данные с рабочего компьютера в новую базу не переносятся.

## Повторный запуск и обновление

Остановите сервер через Ctrl+C. Если контейнер остановлен, запустите его командой `docker start vitauto-local-pg`. После готовности базы выполните `bun run start`. Для разработки с перезапуском при изменениях используйте `bun run dev`.

При обновлении сохраните резервную копию нужных данных, выполните `git pull --ff-only origin dev` в ветке dev, затем `bun install --frozen-lockfile`, `bun run db:migrate` и `bun run start`. Повторный сид и сброс базы для обновления не нужны. Не запускайте интеграционные тесты на базе с нужными данными.
