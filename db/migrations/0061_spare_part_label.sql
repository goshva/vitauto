-- Меняем только исходное название, сохраняя пользовательские правки справочника.
update service_kind set name='Запчасть', version=version+1
where kind='line-type' and code='2' and name='Товар' and version=1 and deleted_at is null;
