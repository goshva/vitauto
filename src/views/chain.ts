export interface MarkedLine {
  id: string;
  status: string;
  version?: number;
  orderKey?: string;
  activeCount?: number;
  label?: string;
  pending?: boolean;
  purchaseReady?:boolean;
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
    <summary>Печать ▾</summary>
    <div class="command-list">${forms.map(([kind,title]) =>
      `<a href="/print/${kind}" target="_blank" rel="noopener" data-testid="print-${kind}">${title}</a>`).join('')}
    </div></details>`;
}
