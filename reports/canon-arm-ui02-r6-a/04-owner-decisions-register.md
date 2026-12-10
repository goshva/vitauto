# 04 — Реестр решений владельца (R6-A Gate C)

## Метод
Реестр восстановлен из (1) runtime-контракта `src/domain/od-arm-contract.ts` (`OD_ARM_DECISIONS`, версия `od-arm-2026-12-08.ui02` — OD-ARM-01..08), (2) исторического реестра неразрешённых вопросов `spec/canon/unresolved.json` (CANON-A2-001..013), (3) отчёта R5 `14-owner-decisions.md` (OD-ARM-02 PARTIAL_BLOCKED), (4) кода и чистых тестов для C1.1–C1.5. Существующие идентификаторы сохранены. Для C3-позиций без идентификатора созданы **технические** audit-ID (`AUDIT-*`) — они НЕ выдают предположение за утверждённое решение владельца.

## Сводка
| Класс | Количество | Идентификаторы |
|---|---:|---|
| Решения владельца (контракт) | 8 | OD-ARM-01..08 |
| Канон-реестр (исторический) | 5 использовано | CANON-A2-001/002/003/004 (+ упоминания 005..013 как источники строк) |
| Технические audit-ID (не решения владельца) | 7 | AUDIT-FIN-001/002, AUDIT-DOC-001/002, AUDIT-PROC-001, AUDIT-PROV-001/002 |
| Фабрикованные решения | **0** | — |

## Ключевые решения
- **OD-ARM-01** (все 58 заголовков видимы; защита сервера, не CSS) — IMPLEMENTED / чистый PASS INT-ARM-02/03/07/08, SV-C01.
- **OD-ARM-02** (doc_signed_original снимает только доп.защиту подписания) — IMPLEMENTED, **PARTIAL_BLOCKED**: полный перечень пост-подписных защищённых полей не установлен → CONFLICT-DOC-02/Q-07.
- **OD-ARM-03** (sale_price = rrc×coefficient, база rrc, не себестоимость; markup%=(coef−1)×100) — IMPLEMENTED, pure PASS (E2/E5, SQL-текст `round(rrc*$2,2)`). Закрывает противоречие формулы ФИН-01; остаток: ветка «себестоимость×коэффициент при отсутствии розничной цены» из ФТ v2 не реализована (Q-01 владельца).
- **OD-ARM-04** (товар qty×price; услуга norm_hours×price; бизнес-признак service_kind.kind, не наличие норм-часов) — IMPLEMENTED, pure PASS E5/SV-F03.
- **OD-ARM-05** (АРМ администратора, 58 заголовков, без новых ролей) — IMPLEMENTED, статически 7 ролей/58×15.
- **OD-ARM-06** (ФАКТ vs номенклатура раздельно) — IMPLEMENTED, pure PASS E3/SV-E03.
- **OD-ARM-07** (available=on_hand−reserved; агрегаты запрещены к прямой правке) — IMPLEMENTED, pure PASS INT-ARM-15; транзакции/конкуренция — R6-B.
- **OD-ARM-08** (состояния VALUE/NULL/RESTRICTED/NOT_IMPLEMENTED/UNAVAILABLE; 0 не подменяет) — IMPLEMENTED, pure PASS OD-ARM-08.

## Вопросы владельца (НЕ решаются R6-A; сведены в единый реестр)
Q-01 ветка формулы при rrc NULL (ФТ v2 two-branch) · Q-02 paid_status/invoice↔line семантика · Q-03 УПД vs invoice · Q-04 delivery_term · Q-05 имена режимов ACL · Q-06 построчный lifecycle документов (CANON-A2-004 UNRESOLVED) · Q-07 исчерпывающий пост-подписной перечень (OD-ARM-02) · Q-08 даты процессных событий.

## Gate C
PASS = доказательный учёт решений и противоречий выполнен. **PASS не означает, что все бизнес-противоречия разрешены** — каждое неразрешённое имеет собственный статус и зависимые работы (06-canon-conflicts.json: 6 unresolved + 2 duplicate-refs; 7 owner questions; 0 fabricated).