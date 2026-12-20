import { test,expect } from 'bun:test';
import { reviewProcess } from '../../src/process-review.ts';
import { PROCESSES } from '../../src/domain/process-map.ts';
import { stepAt } from '../../src/domain/step-move.ts';

test('Предпросмотр совпадает с картой всех маршрутов и не предлагает переход после последнего шага',()=>{
  for (const p of PROCESSES) for (const step of p.steps) {
    const status=stepAt(p.id,step.n)!.status;
    const r=reviewProcess(p.id,step.n,status,{});
    expect(r.current?.nodes).toEqual(step.nodes);
    expect(r.next?.nodes).toEqual(p.steps[step.n]?.nodes);
  }
});

test('Черновики не заменяют оплату, проведение, расход, подпись и закрытие',()=>{
  expect(reviewProcess('happy',5,'ordered',{supplier:'a'}).level).toBe('blocked');
  expect(reviewProcess('happy',5,'ordered',{supplier:'a',supplier_state:'confirmed',paid:'b'}).level).toBe('warning');
  expect(reviewProcess('happy',8,'acceptance',{receipt:'x',posted:'false'}).level).toBe('blocked');
  expect(reviewProcess('happy',14,'ready_to_ship',{shipment_state:'shipped'}).level).toBe('blocked');
  expect(reviewProcess('happy',16,'shipped',{shipment_state:'closed'}).level).toBe('blocked');
  expect(reviewProcess('happy',16,'closed',{shipment_state:'closed',signed:'x'}).result).toBe('closed');
  expect(reviewProcess('repair_stock',9,'assembly',{work_state:'in_work'}).level).toBe('blocked');
});

test('После приёмки движение по узлам сохраняет фактический статус склада',()=>{
  const receipt={posted:'true',receipt:'x'};
  expect(reviewProcess('happy',8,'to_stock',receipt).result).toBe('to_stock');
  expect(reviewProcess('happy',9,'to_stock',receipt).result).toBe('to_stock');
  expect(reviewProcess('happy',10,'to_stock',receipt).result).toBe('assembly');
  const facts={return_state:'accepted',return_kind:'client',expense:'true'};
  const r=reviewProcess('return',2,'to_stock',facts);
  expect(r.blocks).toEqual([]);
  expect(r.result).toBe('to_stock');
  expect(reviewProcess('return',5,'to_stock',facts).level).toBe('blocked');
});

test('N2a сохраняет статус строки, закрытую отгрузку повторно подтвердить нельзя',()=>{
  const facts={shipment:'doc',shipment_state:'shipped',expense:'true'};
  const issued=reviewProcess('happy',16,'shipped',facts);
  expect(issued.blocks).toEqual([]);
  expect(issued.result).toBe('shipped');
  const closed=reviewProcess('happy',16,'closed',{...facts,shipment_state:'closed',signed:'x'});
  expect(closed.level).toBe('blocked');
  expect(closed.result).toBe('closed');
  expect(closed.warnings.join(' ')).not.toContain('Статус изменится');
});
