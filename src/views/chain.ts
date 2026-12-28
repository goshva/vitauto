import type { ShipmentPlan } from '../domain/shipment-plan.ts';
import { icon } from './icons.ts';
export interface MarkedLine extends ShipmentPlan {
  id: string;
  status: string;
  operation?:string;
  version?: number;
  orderKey?: string;
  activeCount?: number;
  label?: string;
  pending?: boolean;
  reserveNeeded?:boolean;
  receiptShipment?:string;
  receiptNumber?:string;
  nextStep?:number;
  purchaseReady?:boolean;
  organizations?:import('./purchase.ts').PurchaseOrganization[];
  vendors?:{id:string;name:string}[];
  vendorId?:string|null;
  vendorName?:string|null;
  purchaseId?:string;
  purchaseNumber?:string;
  draftReady?: boolean;
  draftId?: string;
  draftNumber?: string;
  shipmentSize?: number;
  issueId?: string;
  issueNumber?: string;
  position?: string;
  unseenTask?: string;
  checks?: string[];
  attachmentNeeded?: boolean;
  result?: string;
  intake?: boolean;
  processId?: string | null;
  processStep?: number | null;
}

export function printPanel(): string {
  const forms = [
    ['assembly_sheet','Сборочный лист'],
    ['shipment_sheet','Отгрузочная ведомость'],
    ['shipment_correction','Корректировка ведомости'],
  ];
  return `<details class="order-commands print-menu" data-testid="print-panel">
    <summary title="Печать"><span class="order-mini" aria-hidden="true">${icon('print')} ▾</span><span class="order-long">Печать ▾</span></summary>
    <div class="command-list">${forms.map(([kind,title]) =>
      `<a href="/print/${kind}" target="_blank" rel="noopener" data-testid="print-${kind}">${title}</a>`).join('')}
    </div></details>`;
}
