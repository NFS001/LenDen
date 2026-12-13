import { useLocale } from '../locale';

import { baseAmount, unitLabel, type StockUnit, type Amount } from './stockUnits';

export function StockUnitSelect({value, onChange, disabled=false}: {
  value: string; onChange: (unit: StockUnit) => void; disabled?: boolean;
}) {
  const {t} = useLocale();
  return <select aria-label={t('Selling unit')} disabled={disabled} value={value}
    className="rounded-lg border border-slate-300 bg-white text-sm px-3 py-2"
    onChange={e=>onChange(e.target.value as StockUnit)}>
    <option value="piece">{t('Piece')}</option>
    <option value="kg">{t('Kilogram (kg)')}</option>
    <option value="litre">{t('Litre (L)')}</option>
  </select>;
}

export function StockAmount({amount, unit, label, onChange}: {
  amount: Amount; unit: StockUnit; label: string; onChange: (amount: Amount) => void;
}) {
  const {t} = useLocale();
  const value = baseAmount(amount, unit);
  const whole = unit === 'piece' || amount.small;
  return <div className="stock-amount">
    <input aria-label={label} type="number" inputMode={whole ? 'numeric' : 'decimal'}
      min={whole ? 1 : 0.001} step={whole ? 1 : 0.001}
      aria-invalid={!value} value={amount.input}
      onChange={e=>onChange({...amount,input:e.target.value})}/>
    {unit === 'piece' ? <span>{t('pcs')}</span> :
      <select aria-label={t('Display unit')} value={amount.small ? 'small' : 'base'}
        onChange={e=>{
          const small = e.target.value === 'small';
          onChange({small, input:value ? String(small ? Math.round(value*1000) : value) : ''});
        }}>
        <option value="base">{t(unitLabel(unit))}</option>
        <option value="small">{t(unit === 'kg' ? 'g' : 'ml')}</option>
      </select>}
  </div>;
}
