import {sql} from 'drizzle-orm';
import {date,numeric,pgTable,text,timestamp,uniqueIndex,uuid} from 'drizzle-orm/pg-core';
import {line} from './line.ts';
import {serviceKind} from './ref-auto.ts';
import {appUser} from './user.ts';

export const mechanicPlan=pgTable('mechanic_plan',{
  id:uuid('id').primaryKey().defaultRandom(),
  lineId:uuid('line_id').notNull().references(()=>line.id),
  serviceId:uuid('service_id').notNull().references(()=>serviceKind.id),
  mechanicId:uuid('mechanic_id').notNull().references(()=>appUser.id),
  plannedDate:date('planned_date').notNull(),
  serviceName:text('service_name').notNull(),
  normHours:numeric('norm_hours',{precision:7,scale:2}).notNull(),
  hourlyRate:numeric('hourly_rate',{precision:12,scale:2}).notNull(),
  customerPrice:numeric('customer_price',{precision:12,scale:2}).notNull(),
  createdAt:timestamp('created_at',{withTimezone:true}).notNull().defaultNow(),
  cancelledAt:timestamp('cancelled_at',{withTimezone:true}),
},t=>[uniqueIndex('mechanic_plan_open').on(t.lineId,t.serviceId).where(sql`${t.cancelledAt} is null`)]);
