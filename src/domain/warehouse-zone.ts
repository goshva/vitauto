import { stepAt } from './step-move.ts';

// Канон задаёт назначение зон, но не прямую связь с шагами.
// Здесь выбирается место партии, без создания движений для будущих шагов.
export function storageZone(name:string) {
  return /^(масло(?: |$)|жидкость|антифриз|тосол|радиатор|бампер|капот|дверь|крыло|шина |колесо |стекло лобовое|аккумулятор|двигатель |мост |коробка передач|бак |рессора)/iu.test(name.trim()) ? 'BG' : 'SM';
}

export function warehouseZone(route: string, step: number, name: string, placed = false) {
  const current = stepAt(route, step);
  if (!current) throw Error(`Неизвестный шаг ${route}/${step}`);
  const [node] = current.nodes;
  const repair = route === 'repair_stock' || route === 'car_repair_in';
  const storage = storageZone(name);
  switch (node) {
    case 'K1': return 'REC';
    case 'K2': return placed ? storage : 'REC';
    case 'M8': return storage;
    case 'M3': case 'M9': case 'K3': return 'ASM';
    case 'M11': return repair ? 'REP' : 'PACK';
    case 'M12': case 'K5': case 'N2a': return 'SHP';
    case 'M15': return route === 'return_mgr' ? 'SUP' : 'SHP';
    case 'G3': case 'G4': case 'G9': return 'WO';
    case 'M16': case 'P3': return 'SUP';
    case 'K6': return route === 'return_mgr' || (route === 'return' && stepAt(route,step-1)?.nodes.includes('M16')) ? 'SUP' : 'UNK';
    case 'N3': case 'M19': case 'M10': case 'M18': case 'G8': return 'UNK';
    case 'A1': case 'A2': return 'ADM';
    // В смешанной закупке до прихода поставки есть только ранее созданный резерв.
    default: return route === 'mixed_order' || route === 'car_repair_in' ? 'ASM' : storage;
  }
}
