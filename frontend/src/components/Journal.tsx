import {useState} from 'react';

import {useLocale} from '../locale';
import {money,code} from './orderTools';
import {OrderLink} from './OrderSheet';

type Row=Record<string,any>;
const day=(v:string|number)=>new Date(new Date(v).getTime()+21600000).toISOString().slice(0,10);
import {useStatement} from './useStatement';
export function CashDesk({statement}:{statement?:Row}){
  const {lang,t}=useLocale();
  const rows=statement?.cash?.filter((r:Row)=>!r.settled)||[];
  if(!rows.length)return null;
  return <section className="journal-panel cash-desk"><h3>{t('Cash on delivery')} · {rows.length}</h3>
    {rows.map((r:Row)=><div className="j-row" key={r.order}>
      <OrderLink id={r.order}/><span>{r.name}<small>{t(r.review?'Cash discrepancy':r.matched?'Cash confirmed · awaiting handover':r.driver?'Driver collected cash':'Retailer reported payment')}</small></span>
      <b>{money(r.amount,lang==='bn')}</b></div>)}</section>
}

export function Journal({token,retail}:{token:string;retail:boolean}){
  const {t,lang}=useLocale(),bn=lang==='bn';
  const s=useStatement(token);
  const [from,start]=useState(''),[to,end]=useState(''),[type,choose]=useState('');
  if(!s||s.error)return <p role="status">{t(s?'Could not load statement':'Loading…')}</p>;
  const format=(n:any)=>n==null?'—':money(n,bn);
  const entries:Row[]=s.entries;
  const period=entries.filter(r=>(!from||day(r.at)>=from)&&(!to||day(r.at)<=to)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  const sum=(rows:Row[],key:string)=>rows.reduce((v,r)=>v+Number(r[key]||0),0);
  const sales=period.filter(r=>r.kind==='Sales');
  const cards:[string,number][]=[['Sales',sum(sales,'amount')],['Refunds',sum(period.filter(r=>r.kind==='Refund'),'amount')]];
  if(retail)cards.push(['Purchases',sum(period.filter(r=>r.kind.includes('urchases')),'amount')],['Estimated gross profit',sum(sales,'profit')]);
  else cards.push(['Payments received',sum(period.filter(r=>r.flow>0),'flow')],['Discounts',sum(period,'discount')]);
  const months:Record<string,number[]>={};
  for(const r of period){
    const bucket=months[day(r.at).slice(0,7)]??=[0,0];
    bucket[r.flow<0?1:0]+=Math.abs(Number(r.flow));
  }
  const max=Math.max(1,...Object.values(months).flat());
  const rows:Row[]=[];
  for(const r of period)if(!type||r.kind===type)rows.push({...r,running:(rows.at(-1)?.running||0)+Number(r.flow)});
  const running=rows.at(-1)?.running||0;
  function csv(){
    const cell=(v:any)=>{
      let text=String(v??'');
      if(typeof v==='string'&&/^\s*[=+@-]/.test(text))text="'"+text;
      return '"'+text.replaceAll('"','""')+'"';
    };
    const content=[['Date','Type','Description','Order','Amount','Money in','Money out','Net movement'].map(k=>t(k)),
      ...rows.map(r=>[day(r.at),t(r.kind),r.name,r.order?code(r.order):'',r.amount==null?'':Number(r.amount),Math.max(0,r.flow),Math.max(0,-r.flow),r.running.toFixed(2)])];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+content.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='LenDen-'+day(Date.now())+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  return <div className="journal">
    {s.pending && (Number(s.pending.held)>0||Number(s.pending.cash)>0) &&
      <section className="journal-panel">
        <h3>{t('Before delivery')}</h3>
        <div className="fin-summary">
          {Number(s.pending.held)>0&&<div>{t('Online payment held')}<strong>{format(s.pending.held)}</strong></div>}
          {Number(s.pending.cash)>0&&<div>{t(retail?'Cash advance paid':'Cash advance received')}<strong>{format(s.pending.cash)}</strong></div>}
          <div>{t('Remaining order balance')}<strong>{format(s.pending.remaining)}</strong></div>
        </div>
        <small>{t('The remaining balance becomes outstanding when delivery is confirmed.')}</small>
      </section>}
    <CashDesk statement={s}/>
    {!!s.warnings.length&&<div className="journal-panel cash-desk"><h3>{t('Needs attention')}</h3>{s.warnings.map((w:Row)=><p key={w.order+w.reason}><OrderLink id={w.order}/> · {t(w.reason)}</p>)}</div>}
    <section className="journal-panel">
      <h3>{t('Current balances')}</h3>
      {retail?<details><summary>{t('Estimated inventory value')} · {format(sum(s.stock,'value'))} · {s.stock.length} {t('products')}</summary>
        {s.stock.map((r:Row,i:number)=><div key={i} className="j-row"><span>{r.name}</span><span>{Number(r.qty).toLocaleString(bn?'bn-BD':'en-GB')} {t(r.unit)}</span><b>{format(r.value)}</b></div>)}
        <small>{t('Uses latest recorded cost or catalogue price. Unknown costs are excluded.')}</small></details>:
        <p>{t('Cash with drivers')} · <b>{format(sum(s.cash.filter((r:Row)=>r.driver&&!r.settled&&!r.review),'amount'))}</b></p>}
      {s.partners.map((r:Row,i:number)=><div className="j-row" key={i}><span>{r.name}{r.flagged&&<small className="danger">{t('Verified delivery dispute')}</small>}</span>
        <span>{Number(r.late)>0&&<small className="danger">{t('Overdue')} {format(r.late)}</small>}{Number(r.disputed)>0&&<small>{t('Under review')} {format(r.disputed)}</small>}</span>
        <b>{format(r.due)}</b></div>)}
    </section>
    <div className="j-filter">
      <label>{t('From')}<input type="date" max={to} value={from} onChange={e=>start(e.target.value)}/></label>
      <label>{t('To')}<input type="date" min={from} value={to} onChange={e=>end(e.target.value)}/></label>
      {[1,7,30,0].map(n=><button key={n} onClick={()=>{start(n?day(Date.now()-(n-1)*86400000):'');end(n?day(Date.now()):'')}}>{n===0?t('All time'):n===1?t('Today'):n+' '+t('days')}</button>)}
    </div>
    <div className="fin-summary">{cards.map(([k,v])=><div key={k}>{t(k)}<strong>{format(v)}</strong></div>)}</div>
    {retail&&<small>{t('Profit uses priced sales only. Unpriced sales')} · {sales.filter(r=>r.profit==null).length}</small>}
    <section className="journal-panel"><h3>{t('Money in')} / {t('Money out')}</h3>
      {Object.entries(months).map(([month,v])=><div className="j-row" key={month}><b>{month}</b><div>{v.map((n,i)=><div key={i}><small>{t(i?'Money out':'Money in')} · {format(n)}</small><div style={{background:i?'#bd7414':'#186346',height:7,width:n/max*100+'%',borderRadius:4}}/></div>)}</div></div>)}
      {!period.length&&<p>{t('No transactions for these dates.')}</p>}
    </section>
    <section className="journal-panel"><div className="j-filter"><h3>{t('Transaction history')}</h3>
      <select aria-label={t('Type')} value={type} onChange={e=>choose(e.target.value)}><option value="">{t('All transactions')}</option>
        {[...new Set(entries.map(r=>r.kind))].map(k=><option key={k} value={k}>{t(k)}</option>)}</select>
      <button disabled={!rows.length} onClick={csv}>{t('Export CSV')}</button></div>
      <p>{t('Net movement')} · <b>{format(running)}</b></p>
      <small>{t('Invoices show purchases or sales. Only recorded payments change cash flow.')}</small>
      <div className="journal-list">{rows.reverse().map((r,i)=><div className="j-row" key={i}><span>{t(r.kind)}<small>{day(r.at)} {r.order?code(r.order):''}</small></span>
        <span>{r.name}<small>{r.ref} {r.qty&&'× '+Number(r.qty)}</small></span>
        <b className={r.flow<0?'danger':''}>{r.flow>0?'+':r.flow<0?'−':''}{format(r.amount)}</b></div>)}</div>
    </section>
  </div>
}
