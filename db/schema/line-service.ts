import {pgTable,primaryKey,uuid} from 'drizzle-orm/pg-core';
import {line} from './line.ts';
import {serviceKind} from './ref-auto.ts';

export const lineService=pgTable('line_service',{
  lineId:uuid('line_id').notNull().references(()=>line.id,{onDelete:'cascade'}),
  serviceId:uuid('service_id').notNull().references(()=>serviceKind.id),
},t=>[primaryKey({columns:[t.lineId,t.serviceId]})]);
