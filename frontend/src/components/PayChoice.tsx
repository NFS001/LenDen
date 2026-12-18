import {asset} from '../asset';
import {useState} from 'react';
import {useLocale} from '../locale';

const logos={bKash:'bkash.png',Nagad:'nagad.png',Rocket:'rocket.svg',Visa:'visa.png',Mastercard:'master.png'};
export function PayChoice({busy}:{busy:boolean}){
  const {t}=useLocale();
  const [channel,choose]=useState('');
  return <div>
    <strong>{t('Payment method')}</strong>
    <div className="payment-logos">
      {Object.entries(logos).map(([name,file])=><button type="button" key={name} disabled={busy}
        aria-pressed={name===channel} onClick={()=>choose(name)}>
        <img {...asset('/payments/'+file)} alt=""/>{name}
      </button>)}
    </div>
    {channel&&<div key={channel} className="grid gap-3 p-3 bg-white border rounded-xl">
      <input type="hidden" name="channel" value={channel}/>
      <b>{channel} · {t('Test account')}</b>
      <p>{t('Use the sample code below. Never enter bank or wallet credentials.')}</p>
      <label>{t('Sample code')} · LD42<input required pattern="LD42" maxLength={4} autoComplete="off" placeholder="LD42"/></label>
      <button className="confirm" disabled={busy}>{t('Confirm payment')}</button>
    </div>}
  </div>
}
