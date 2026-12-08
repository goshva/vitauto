// Версионируемый runtime-контракт утверждённых решений владельца OD-ARM-01..08 (TASK UI.02).
// Отдельный слой от замороженного канона (spec/canon/* не тронут). Приоритет над историческими предположениями.
export const OD_ARM_CONTRACT_VERSION = 'od-arm-2026-12-08.ui02';

export const OD_ARM_DECISIONS = {
  'OD-ARM-01': 'Все 58 заголовков видимы всем ролям; закрытые значения защищены на сервере (не CSS).',
  'OD-ARM-02': 'doc_signed_original=true снимает ТОЛЬКО дополнительную защиту подписания, не ACL/авторство/writable/состояние документа/закрытие/инварианты/переходы/валидацию/аудит; не глобальное `if (signed) return true`.',
  'OD-ARM-03': 'sale_price = rrc × coefficient (множитель 1,15; не процент; база rrc, не себестоимость); markup_percent=(coefficient−1)×100.',
  'OD-ARM-04': 'товар sale_sum=quantity×sale_price; услуга sale_sum=norm_hours×sale_price; тип — подтверждённый бизнес-признак (catalog service_kind.kind), НЕ наличие norm_hours и НЕ название.',
  'OD-ARM-05': 'Полноценное АРМ администратора; 58 заголовков для существующих ролей; без новых ролей; municipality≠client, mechanic≠chief_mechanic.',
  'OD-ARM-06': 'ФАКТ (name/article/qty/unit + исходные) и опознанная номенклатура (name/article/code_aa/рабочие qty/unit) разделены; запрет factName??nomenclature как единственного значения.',
  'OD-ARM-07': 'В наличии = on_hand (receipt+return−expense−write_off); reserved=reserve−unreserve; available=on_hand−reserved; колонки «В наличии»/«В резерве» показывают on_hand/reserved; проверка резервирования — по available; прямые правки агрегатов запрещены.',
  'OD-ARM-08': 'Все 58 колонок сразу; состояния VALUE/NULL/RESTRICTED/NOT_IMPLEMENTED/UNAVAILABLE различимы; 0 не подменяет неизвестное; редактор не активен при отсутствии источника.',
} as const;

// Финансовые роли, которым cost-поля закрыты (ФТ v2 п.5 — сохраняем, не ослабляем; OD-ARM-01 «не расширять разрешения остальных ролей»).
export const COST_HIDDEN_ROLES = ['storekeeper', 'mechanic'] as const;
// Кому цены видны (admin/manager по текущей модели access.ts; не добавляем новых ролей).
export const costVisible = (role: string): boolean => !COST_HIDDEN_ROLES.includes(role as any);

// Бизнес-признак услуги для OD-ARM-04: service_kind.kind === 'repair-labor' (каталог, не название и не наличие norm_hours).
export const isServiceKindLabor = (kind: string | null): boolean => kind === 'repair-labor';