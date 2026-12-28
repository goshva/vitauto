// Только поля и таблицы из этого списка участвуют в запросах.
export interface Field {
  key: string;
  label: string;
  required?: boolean;
  type?: 'date' | 'integer' | 'decimal' | 'email' | 'plate';
  ref?: string;
  options?: Record<string,string>;
}
export interface Directory {
  key: string;
  title: string;
  singular: string;
  table: string;
  fields: Field[];
  admin?: boolean;
  filter?: string;
  fixed?: Record<string, string | boolean>;
}

const text = (key:string,label:string,required=false):Field => ({key,label,required});
const ref = (key:string,label:string,source:string,required=false):Field => ({key,label,ref:source,required});
const code = text('code','Код');
const name = text('name','Наименование',true);
const full = text('full_name','Полное наименование');
const details = [name,text('inn','ИНН'),text('kpp','КПП'),full,code];
const org = ref('organization_id','Организация','organizations');
const dept = ref('department_id','Подразделение','departments');
const integer = (key:string,label:string):Field => ({key,label,type:'integer'});
const decimal = (key:string,label:string):Field => ({key,label,type:'decimal'});
const date = (key:string,label:string):Field => ({key,label,type:'date'});

export const catalogs: Directory[] = [
  {key:'customers',title:'Заказчики',singular:'заказчика',table:'counterparty',
    filter:'is_customer',fixed:{is_customer:true},fields:[...details,text('short_name','Сокращённое наименование'),
      text('ogrn','ОГРН'),text('bik','БИК'),text('bank_account','Номер счёта'),text('legal_address','Юридический адрес')]},
  {key:'contracts',title:'Договоры заказчиков',singular:'договор',table:'contract',
    filter:"(kind='customer' or kind is null)",fixed:{kind:'customer'},
    fields:[name,ref('counterparty_id','Заказчик','customers',true),date('contract_date','Дата договора'),
      date('valid_until','Действует до'),decimal('amount','Сумма'),text('ikz','ИКЗ'),org,code,
      {key:'inactive',label:'Активность',options:{false:'Активен',true:'Неактивен'}}]},
  {key:'suppliers',title:'Поставщики',singular:'поставщика',table:'counterparty',
    filter:'is_supplier',fixed:{is_supplier:true},fields:details},
  {key:'supplier-contracts',title:'Договоры поставщиков',singular:'договор',table:'contract',
    filter:"kind='supplier'",fixed:{kind:'supplier'},
    fields:[name,ref('counterparty_id','Поставщик','suppliers',true),text('contract_no','Номер договора'),date('contract_date','Дата договора'),org,code]},
  {key:'client-cars',title:'Клиентские авто',singular:'автомобиль клиента',table:'car',filter:'customer_id is not null',
    fields:[name,ref('customer_id','Заказчик','customers',true),{key:'plate',label:'Госномер',type:'plate'},
      text('brand','Марка'),text('model','Модель'),text('vin','VIN (ХТС)'),integer('year','Год выпуска'),
      text('aggregate','Агрегат'),text('chassis','№ Шасси'),text('engine','Двигатель'),code]},
  {key:'fleet',title:'Автопарк',singular:'автомобиль',table:'car',filter:'customer_id is null',
    fields:[name,{key:'plate',label:'Госномер',type:'plate'},text('vin','VIN'),integer('year','Год выпуска'),
      integer('mileage','Пробег, км'),dept,ref('employee_id','Закреплён за сотрудником','employees'),
      text('brand','Марка'),text('model','Модель'),text('aggregate','Агрегат'),
      text('chassis','№ Шасси'),text('engine','Двигатель'),code]},
  {key:'nomenclature',title:'Номенклатура',singular:'позицию',table:'nomenclature',
    fields:[name,text('additional_name','Дополнительное наименование'),
      {key:'kind',label:'Тип',options:{good:'Товар',service:'Услуга'},required:true},full,code,
      ref('brand_id','Бренд','brands'),text('origin_country','Страна происхождения'),
      text('article','Артикул'),text('ext_code','Код поставщика'),
      text('manufacturer_article','Артикул производителя'),text('additional_article','Доп. артикул'),
      text('cross_article','Кросс-артикул'),text('analog_code','Код аналога'),
      ref('unit_id','Единица измерения','units',true),
      {key:'stock_enabled',label:'Используется на складе',options:{true:'Да',false:'Нет'}},
      {key:'divisible',label:'На развес',options:{true:'Да',false:'Нет'}},
      ref('package_type_id','Тип упаковки','package-types'),text('package_quantity','Объём упаковки'),
      ref('package_unit_id','Ед. изм. упаковки','units'),ref('storage_cell_id','Место хранения','cells'),
      text('affiliation','Принадлежность'),text('applicability_fact','Применяемость ФАКТ')]},
  {key:'package-types',title:'Упаковки',singular:'тип упаковки',table:'package_type',fields:[name]},
  {key:'units',title:'Единицы измерения',singular:'единицу измерения',table:'unit',
    fields:[name,full,text('intl_code','Международный код'),code]},
  {key:'brands',title:'Бренды',singular:'бренд',table:'brand',fields:[name,text('country','Страна'),code]},
  {key:'payments',title:'Формы оплаты',singular:'форму оплаты',table:'payment_form',fields:[name,code]},
  {key:'line-types',title:'Виды услуг',singular:'вид услуги',table:'service_kind',filter:"kind='line-type'",
    fixed:{kind:'line-type'},fields:[name,code]},
  {key:'services',title:'Виды работ по нарядам',singular:'вид работы',table:'service_kind',filter:"kind='general'",
    fixed:{kind:'general'},fields:[name,code]},
  {key:'batches',title:'Партии',singular:'партию',table:'batch',
    fields:[name,text('batch_no','Номер партии'),ref('supplier_id','Поставщик','suppliers'),date('expires_at','Годен до'),code]},
  {key:'warehouses',title:'Склады',singular:'склад',table:'warehouse',admin:true,fields:[name,org,code]},
  {key:'zones',title:'Складские зоны',singular:'зону',table:'warehouse_zone',admin:true,
    fields:[name,code,text('purpose','Назначение'),integer('sort','Порядок')]},
  {key:'cells',title:'Ячейки',singular:'ячейку',table:'storage_cell',admin:true,
    fields:[text('code','Код ячейки',true),ref('warehouse_id','Склад','warehouses',true),
      ref('zone_id','Зона','zones',true),decimal('capacity','Вместимость')]},
  {key:'organizations',title:'Организации',singular:'организацию',table:'organization',admin:true,
    fields:[...details,text('ogrn','ОГРН')]},
  {key:'departments',title:'Подразделения',singular:'подразделение',table:'department',admin:true,fields:[name,code]},
  {key:'employees',title:'Сотрудники',singular:'сотрудника',table:'employee',admin:true,
    fields:[text('full_name','ФИО',true),dept,text('position','Должность'),
      {key:'role',label:'Роль',required:true,options:{manager:'Менеджер',mechanic:'Механик',storekeeper:'Кладовщик',admin:'Администратор'}},
      text('phone','Телефон'),{key:'email',label:'Электронная почта',type:'email'}]},

];

export const byKey = (key: string) => catalogs.find(d => d.key === key);
// Обе формы сохраняют свои поля и правила доступа, список у них общий.
export const vehicleColumns = ['name','plate','brand','model','vin','customer_id','employee_id','department_id',
  'year','mileage','aggregate','chassis','engine','code'].map(key=>
    [...byKey('client-cars')!.fields,...byKey('fleet')!.fields].find(f=>f.key===key)!);
export const activity = (d:Directory) => d.table==='service_kind' ? 'active' : 'not inactive';
export const condition = (d:Directory,all=false) => 'deleted_at is null' + (d.filter ? ' and '+d.filter : '')
  + (all ? '' : ' and '+activity(d));
