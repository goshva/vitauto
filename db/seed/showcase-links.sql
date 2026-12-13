-- Сопоставление по UUID генератора витрины. Ручные связи не заменяем.
update line l set supplier_order_id=d.id, version=l.version+1, updated_at=now()
from supplier_order d
where l.supplier_order_id is null and not l.deleted and d.deleted_at is null
  and l.internal_order_number like 'ВИТ-%' and d.number=l.internal_order_number
  and l.id::text like 'd0000000-0000-0000-0000-%'
  and d.id=('f3' || substr(l.id::text,3))::uuid;

update line l set shipment_doc_id=d.id, version=l.version+1, updated_at=now()
from shipment d
where l.shipment_doc_id is null and not l.deleted and d.deleted_at is null
  and l.internal_order_number like 'ВИТ-%' and d.number=l.internal_order_number
  and l.id::text like 'd0000000-0000-0000-0000-%'
  and d.id=('f2' || substr(l.id::text,3))::uuid;

update line l set receipt_id=d.id, version=l.version+1, updated_at=now()
from receipt d
where l.receipt_id is null and not l.deleted and d.deleted_at is null
  and l.internal_order_number like 'ВИТ-%' and d.number=l.internal_order_number
  and l.id::text like 'd0000000-0000-0000-0000-%'
  and d.id=('f1' || substr(l.id::text,3))::uuid;

update return_order d set kind=case when l.process_id='return_internal' then 'internal' else 'supplier' end,
  operation=case when l.process_id='return_internal' then 'sale' else 'purchase' end,
  counterparty_id=case when l.process_id='return_internal' then l.customer_id else l.supplier_id end
from line l where l.return_id is null and not l.deleted and d.deleted_at is null and d.status='new'
  and l.process_id in ('return_internal','return_mgr','cancel_supplier')
  and l.internal_order_number like 'ВИТ-%' and d.number=l.internal_order_number
  and l.id::text like 'd0000000-0000-0000-0000-%'
  and d.id=('f4' || substr(l.id::text,3))::uuid;

update line l set return_id=d.id, version=l.version+1, updated_at=now()
from return_order d
where l.return_id is null and not l.deleted and d.deleted_at is null
  and l.internal_order_number like 'ВИТ-%' and d.number=l.internal_order_number
  and l.id::text like 'd0000000-0000-0000-0000-%'
  and d.id=('f4' || substr(l.id::text,3))::uuid;
