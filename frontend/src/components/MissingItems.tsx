import {useLocale} from '../locale';

import type {ProductChoice} from './missingCounts';
export function MissingItems({products}:{products:ProductChoice[]}){
  const {t}=useLocale();
  return <fieldset className="missing-items">
    <legend>{t('Missing units')}</legend>
    <small>{t('Leave complete items blank.')}</small>
    {products.map(p=><label key={p.key}><span>{p.label}</span>
      <input name={'missing:'+p.key} inputMode="numeric" type="number" min={0} step={1} placeholder="0"/>
    </label>)}
  </fieldset>
}
