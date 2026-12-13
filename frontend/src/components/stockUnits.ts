export type StockUnit = 'piece' | 'kg' | 'litre';
export type Amount = { input: string; small: boolean };
export const one: Amount = {input:'1', small:false};

export function baseAmount(amount: Amount, unit: StockUnit) {
  const { input, small } = amount;
  const whole = unit === 'piece' || small;
  if (!(whole ? /^\d+$/ : /^\d*\.?\d{0,3}$/).test(input)) return 0;
  const value = Number(input) / (small ? 1000 : 1);
  return value > 0 && value <= 2147483647 ? value : 0;
}

export function unitLabel(unit: StockUnit) {
  return unit === 'kg' ? 'kg' : unit === 'litre' ? 'L' : 'pcs';
}
