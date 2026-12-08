# 10 — Итоговый вердикт

## Восстановлено (факт, в коммите)
- Пять исходников (`src/lines.ts`, `src/lines-ui.ts`, `src/lines-query.ts`, `src/lines-fields.ts`,
  `src/supply-options.ts`) изменены явно (git diff HEAD --name-status: 5 M, ничего иного в src).
- Цепочки реально достижимы через маршруты (проверка кодом, не импортом) — см. 03:
  GET /lines HTML → lines-ui.linesPanel → canonTableHtml (views/canon-lines) → projectCanonLine
  (canon-projection) → effectiveCell (cell-policy); загрузка строк через canonLoadRows (lines-query,
  LIST_SQL один пакет, 58 колонок, без N+1);
  GET /lines JSON → lines.ts listRoute → stripRestrictedRow (canon-projection) → hideColumns (ФТ v2 п.5);
  PATCH /lines/:id/fields/:field → guards (closed|shipped|return 409; DIRECT_FORBIDDEN_FIELDS 400,
  canon-auth) + sale_price=round(rrc×coefficient) (OD-ARM-03, не себестоимость);
  оба supply-endpoint → costVisible(roleOf(c)) price=null для storekeeper/mechanic (admin видит).
- Первопричины после применения патча исправлены адресно: BOM lines-query.ts:1, дублирующий
  импорт canonTableHtml (TS2300), мёртвый canonLoadRows (стал вызовом из маршрута), отсутствующий
  импорт STATUSES (TS2552), arity problemResponse 3→2 (TS2554), блок stripRestrictedRow до
  объявления rows (TS2448/2454), неиспользуемые CanonCell/linesTable/stripPrice2, ключ-дубль price
  (TS1117), `(x: any)` не добавлялся, файлы ≥200 строк обрезаны до 192/195 (arch rule).

## Статические гейты (Gate C, фактически измерено)
install/typecheck/lint/build: exit 0; lock SHA256 до/после идентичен
(D6486B8A419BEE8C4366AEE40D922FD3126EAA02B7C16A15C297ED5BE8DC98DB); bun.lock не менялся;
openapi.json перегенерирован (verify:contract exit 0 — дрейф baseline устранён коммитом по списку);
verify:architecture exit 1 — 4 предсуществующих нарушения «экспорты канона >5» (замороженный канон
da1da979 не тронут; внесённые патчем 206/201-строк нарушения устранены — в списке отсутствуют);
verify:generated/verify:migration exit 1 — предписанные скриптами «НЕ фабриковать» отсутствия
(baseline, не внесены).

## Тесты (Gate D)
tests/canon-arm: 22 pass / 0 fail / 1884 expect(), exit 0. Unit-ядро: 6 (не 12 — фиксировано).
Маршрутные проверки INT-ARM-01/02/03/04/09/10/12: BLOCKED (БД 55432 остановлена) — честная метка,
не PASS. Чистые (05/06/07/08/11/13/14/15): PASS.

## БД/runtime (Gate E/F)
БД недоступна с этого хоста: 55432 down, 5433 запрещён, 5434 down, DATABASE_URL не задан.
db:migrate/verify/seed НЕ запускались (мутации без доказанной изоляции запрещены; изоляция не
доказуема из остановленного кластера). Runtime DOM 58/реальный admin/скриншоты: НЕ ВЫПОЛНЕНЫ
(инфра-блокер; 07-runtime-dom.json; минимальная команда владельцу в 06).
Gate F (независимый клон из GitHub): с этого хоста невыполним (Schannel SEC_E_NO_CREDENTIALS,
exit 128 — TLS-контур заблокирован, не чинено, «не пытаться повторно устранить Schannel»);
Gate H локальный чистый клон итогового коммита — исполняется после коммита (09).

## Публикация (Gate G/H)
HISTORY_SECURITY: PASS, PERSONAL_DATA_AUDIT: SYNTHETIC_ONLY (08), PUBLICATION_ALLOWED: true
(условие BLOCKED не сработало; реальных секретов и персональных данных нет).
Push: НЕ ВЫПОЛНЯЛСЯ (запрет задачи: «Не выполнять push»; публикацию делает владелец после аудита).
force-push/push --all/--mirror: не применялись. Старые репозитории: не изменялись.

## Вердикты (допустимые)
- CANONICAL_ARM_INTEGRATION_RESTORED — ДА: необходимые связи восстановлены (03, проверено кодом),
  изменения в коммите task/10-19-ui02-r4 (Gate H), статические проверки и тесты Gate C/D пройдены
  (кроме честных BLOCKED по инфре; verify:* baseline отмечен).
- TARGET_RUNTIME_58_VERIFIED — НЕ ПРИСВАИВАЕТСЯ: реальный авторизованный браузер с этого хоста
  не исполнялся (БД остановлена). Статически 58 подтверждено (INT-ARM-06, VERIFY_REGISTRY,
  SV-D01; маршрутный HTML 58 заголовков ждёт доступности БД, INT-ARM-02/03/04).
- PUBLICATION_READY — НЕ ПРИСВАИВАЕТСЯ: Gate F (клон именно из GitHub) не исполняем с этого
  хоста; push владельцу. PUBLICATION_ALLOWED (аудит) — true.
- INTEGRATION_NOT_ACCEPTED — НЕ присваивается (критических дефектов восстановленной интеграции
  не осталось; первопричины исправлены; обязательные доказательства 01–09 собраны, 07/09 —
  честные инфра-ограничения).

## Не объявлено
Функциональная приёмка UI.02 НЕ объявлялась (нужны: 40 функциональных, 24 негативных, WebSocket
security, backup, полная регрессия — записаны в Gate G для владельца).
CANONICAL_ADMIN_ARM_ACCEPTED / STANDALONE_ACCEPTED / UI.03 не объявлялись. recovery-пакет не создан.
История не переписывалась; коммит — обычный (не force).