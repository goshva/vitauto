import type { Details } from '../customer-details';
import { esc } from './html';

export function customerSections(customer?:{names:string[];details:Details}) {
  const data=customer?.details ?? {contacts:[],contracts:[]};
  return `<section class="customer-sections">
    <input type="hidden" name="customerDetails" value="${esc(JSON.stringify(data))}">
    <datalist id="customer-names">${(customer?.names??[]).map(name=>`<option value="${esc(name)}"></option>`).join('')}</datalist>
    <h3>Контактные лица</h3>
    <div data-rows="contacts"></div>
    <template id="contacts">
      <div class="customer-contact">
        <label>Должность<select data-key="position"><option value="">Выберите должность</option>
          ${['Директор','Генеральный директор','Главный механик','Ответственный','Бухгалтер','Менеджер','Представитель'].map(s=>`<option>${s}</option>`).join('')}
        </select></label>
        <label>ФИО<input data-key="fio" list="customer-names" maxlength="255" placeholder="Выберите или введите ФИО"></label>
        <button type="button" data-remove aria-label="Убрать контакт">×</button>
      </div>
    </template>
    <button type="button" data-append="contacts">Прикрепить ещё</button>
    <h3>Договоры</h3>
    <div data-rows="contracts"></div>
    <template id="contracts">
      <div class="customer-contract">
        <label>Наименование *<input data-key="name" required maxlength="255"></label>
        <label>Дата договора<input data-key="contract_date" type="date"></label>
        <label>Действует до<input data-key="valid_until" type="date"></label>
        <label>Сумма<input data-key="amount" inputmode="decimal" pattern="[0-9]{1,16}([.,][0-9]{1,2})?" placeholder="0,00"></label>
        <label>ИКЗ<input data-key="ikz" maxlength="255"></label>
        <label class="contract-active"><input type="checkbox" data-key="active" checked> Активен</label>
        <button type="button" data-remove>Убрать договор</button>
      </div>
    </template>
    <button type="button" data-append="contracts">Добавить договор</button>
  </section>`;
}
