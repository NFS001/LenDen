import {watchFinance} from './financeRefresh';
import {Journal} from './Journal';
import {useLocale} from '../locale';
import { PasswordField } from './PasswordField';
import {openSummary} from './orderTools';
import {OrderLink} from './OrderSheet';
import {code} from './orderTools';
import { useEffect, useState, useRef } from 'react';
import type {FormEvent} from 'react';
import { apiRequest } from '../api';
import { allPages } from './workspaceTools';
import './finance.css';

type Props = { token:string; role:string; demo:boolean };
function useLedgerLocale(){
  const {t,lang}=useLocale();
  const locale=lang==='bn'?'bn-BD':'en-BD';
  const money=(n:unknown)=>'৳'+Number(n).toLocaleString(locale,{minimumFractionDigits:2,maximumFractionDigits:2});
  const day=(date:string)=>date?new Date(date).toLocaleDateString(locale,{timeZone:'Asia/Dhaka'}):'—';
  const statuses=(s:string)=>t(s.replaceAll('_',' '));
  return {t,money,day,statuses,locale};
}
type Data=Record<string,any>;

export function Finance({token,role,demo,initial}:Props & {initial:string}){
  const {t,money,statuses,locale}=useLedgerLocale();
  const retail=role==='retailer', agent=role==='agent', admin=role==='admin';
  const business=retail||role==='supplier';
  const [orders,setOrders]=useState<Data[]>([]);
  const [entries,setEntries]=useState<Data[]>([]);
  const [terms,setTerms]=useState<Data>();
  const [checks,setChecks]=useState<Data[]>([]);
  const [issues,setIssues]=useState<Data[]>([]);
  const [agents,setAgents]=useState<Data[]>([]);
  const [rating,setRating]=useState<Data>();
  const [id,select]=useState(initial);
  const [version,refresh]=useState(0);
  const [message,setMessage]=useState('');
  const [err,error]=useState('');
  const [busy,working]=useState(false);

  useEffect(()=>{
    let active=true;
    async function load(){
      if(role==='supplier'){
        const policy=await apiRequest('/supplier/terms',{token});
        if(active)setTerms(policy);
      }
      if(admin){
        const pending=await apiRequest('/admin/cash-reviews',{token});
        if(active)setIssues(pending);
        const review=await apiRequest('/admin/payment-discrepancies',{token});
        if(active)setChecks(review);
      }
      if(business){
        const [list,ledger,rep]=await Promise.all([initial?allPages('/'+role+'/orders',token):Promise.resolve([]),allPages('/ledger',token),apiRequest('/account/standing',{token})]);
        if(active){setOrders(list);setEntries(ledger);setRating(rep)}
      }else if(agent){
        const assigned=await allPages('/agent/inspections',token);
        if(active)setOrders(assigned.map(id=>({id})));
      }else if(admin){
        const people=await apiRequest('/admin/inspection-agents',{token});
        if(active)setAgents(people);
      }
    }
    let loading=false;
    const update=async()=>{
      if(loading)return;
      loading=true;
      try{await load()}catch(e:any){if(active)error(e.message)}
      finally{loading=false}
    };
    void update();
    const stop=business||admin ? watchFinance(update) : undefined;
    return ()=>{active=false;stop?.()};
  },[token,role,version,business,admin,agent,initial]);
  function choose(value:string){select(value);error('');setMessage('')}
  async function send(path:string,body:Data,ok:string,method='POST'){
    working(true);error('');setMessage('');
    try{
      await apiRequest(path,{token,method,body:JSON.stringify(body)});
      refresh(v=>v+1);window.dispatchEvent(new Event("lenden-finance"));setMessage(t(ok));
    }catch(e:any){error(e.message)}finally{working(false)}
  }
  const selected=orders.find(o=>String(o.id)===id);
  const balance=entries.find(row=>String(row.order_id)===id);
  return <section className="finance desk">
    <div className="desk-heading"><h2>{business?t('Business ledger'):t('Delivery inspections')}</h2>
      <button onClick={()=>refresh(v=>v+1)}>{t('Refresh')}</button></div>
    {business && <div className="fin-summary">
      <div>{t('Outstanding')}<strong>{money(entries.reduce((a,r)=>a+Number(r.outstanding),0))}</strong></div>
      <div>{t('Overdue')}<strong>{money(entries.reduce((a,r)=>a+Number(r.overdue_amount),0))}</strong></div>
      {rating && <div>{t('Account rating')}<strong>{rating.rating.toLocaleString(locale)} / {(100).toLocaleString(locale)} · {t(rating.flag)}</strong>{t(rating.warning)}</div>}
    </div>}
    {terms && <details><summary>{t('Payment terms')} · {terms.advance_percent.toLocaleString(locale)}% {t('advance')} · {terms.credit_days.toLocaleString(locale)} {t('days')}</summary>
      <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void send('/supplier/terms',{advance_percent:Number(data.get('percent')),credit_days:Number(data.get('days'))},'Terms saved for future orders.','PUT')}}>
        <label>{t('Advance (%)')}<input type="number" required min={1} max={99} name="percent" defaultValue={terms.advance_percent}/></label>
        <label>{t('Credit days')}<input type="number" required min={1} max={90} name="days" defaultValue={terms.credit_days}/></label>
        <button disabled={busy}>{t('Save terms')}</button>
      </form></details>}
    {admin&&checks.length>0&&<details open><summary>{t('System health')} · {checks.length}</summary>
      {checks.map(r=><div className="fin-demo" key={r.id}>
        <OrderLink id={r.id}/>
        {Number(r.held)>0&&<strong>{t('Awaiting settlement')} · {money(r.held)}</strong>}
        <p>{r.issues.map((key:string)=>t(key)).join(' · ')}</p>
        {r.reopen&&<form onSubmit={e=>{e.preventDefault();void send('/admin/complaints/'+r.reopen+'/reopen',{reason:new FormData(e.currentTarget).get('reason')},'Complaint reopened.')}}>
          <label>{t('Decision reason')}<input name="reason" minLength={5} maxLength={600} required/></label>
          <button>{t('Reopen complaint')} #{r.reopen}</button>
        </form>}
      </div>)}
    </details>}
    {issues.map(r=><div key={r.id} className="fin-demo"><strong>{t('Cash discrepancy')} · <OrderLink id={r.id}/></strong>
      {['driver','retailer','supplier'].map(k=>r.cash[k]!=null && <p key={k}>{t(k)} · {money(r.cash[k])}</p>)}
      <form onSubmit={e=>{e.preventDefault();void send('/admin/orders/'+r.id+'/cash-review',{reason:new FormData(e.currentTarget).get('reason')},'Previous statements archived. Collect fresh confirmations.')}}>
        <label>{t('Review notes')}<input required minLength={5} name="reason"/></label><button disabled={busy}>{t('Request fresh confirmations')}</button></form>
    </div>)}
    {admin && <details><summary>{t('Create inspection agent')}</summary>
      <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;void send('/admin/inspection-agents',Object.fromEntries(new FormData(form)),'Agent created.');form.reset()}}>
        <label>{t('Name')}<input name="name" required/></label><label>{t('Email')}<input type="email" name="email" required/></label>
        <PasswordField label={t('Password')} autoComplete="new-password" name="password" minLength={12} required/>
        <button disabled={busy}>{t('Create agent')}</button></form></details>}
    {business&&<Journal key={version} token={token} retail={retail}/>}
    {business&&rating&&retail&&<details className="journal-panel"><summary>{t('Credit health')} · {t(rating.flag)}</summary>
      <p>{t('Late payments cost 5 to 25 points. A verified false claim costs 50. Five on-time invoices restore up to 10 points.')}</p>
      <p>{t('For a correction, open the order and select Request a correction.')}</p>
      {rating.history?.map((r:Data,i:number)=><div className="j-row" key={i}><span>{code(r.order)}</span><span>{t(r.invoice)} {r.days>0&&r.days+' '+t('days late')}</span><b>{r.points}</b></div>)}
    </details>}
    {(!business||id)&&<div className="fin-panel"><h3>{business?t('Order details'):t('Inspect an order')}</h3>

      {business?null:admin?<form onSubmit={e=>{e.preventDefault();choose(String(new FormData(e.currentTarget).get('order')))}}><label>{t('Order ID')}<input type="number" name="order" min={1} required/></label><button>{t('Open order')}</button></form>:
        <select aria-label={t('Select order')} value={agent?id:''} onChange={e=>{const value=e.target.value;choose(value);if(value&&!agent)openSummary(value)}}>
          <option value="">{t('Select order')}</option>{orders.map(o=><option key={o.id} value={o.id}>{code(o.id)} {o.items?.map((r:Data)=>r.product_name).join(', ')} {o.status&&' · '+statuses(o.status)}</option>)}</select>}
      {balance && <p>{Number(balance.outstanding)>0?t('Balance due')+' '+money(balance.outstanding)+' · '+t('Due')+' '+new Date(balance.next_unpaid_deadline||balance.original_deadline).toLocaleDateString(locale,{timeZone:'Asia/Dhaka'}):t('Paid in full')}</p>}
      {id && <OrderPanel key={id+'-'+version} {...{token,role,demo,id,agents,selected,busy,send}}/>}
    </div>}
    {err && <p role="alert">{err}</p>}{message && <p role="status">{message}</p>}
  </section>
}

type Send=(path:string,body:Data,ok:string,method?:string)=>Promise<void>;
function OrderPanel({id,token,role,agents,selected,busy,send}:Props & {
  id:string;agents:Data[];selected?:Data;busy:boolean;send:Send;
}){
  const {t,statuses}=useLedgerLocale();
  const admin=role==='admin', agent=role==='agent', retail=role==='retailer';
  const [check,setCheck]=useState<Data>();

  const [requests,setRequests]=useState<Data[]>([]);
  const [error,setError]=useState('');
  const request=useRef(crypto.randomUUID());
  const root='/orders/'+id;
  const corrections=root+'/ledger-corrections';

  useEffect(()=>{
    let active=true;
    const get=(url:string,save:(v:any)=>void,optional=false)=>apiRequest(url,{token}).then(v=>{
      if(active)save(v)
    }).catch(e=>{if(active && !(optional && /assign|inspection not found/i.test(e.message)))setError(e.message)});
    void get(root+'/inspection',setCheck,true);
    if(!agent)void get(corrections,setRequests);

    return ()=>{active=false};
  },[token,root,corrections,agent]);
  const review=check && !check.confirmed_at && ((agent&&!check.witnessed_at)||(retail&&check.witnessed_at));
  function confirm(e:FormEvent<HTMLFormElement>){
    e.preventDefault();
    const data=new FormData(e.currentTarget);
    const lines=check!.lines.map((l:Data)=>{
      const key=l.allocation_id;
      const units=Number(data.get('count'+key));
      return agent?{allocation_id:key,delivered:Number(data.get('delivered'+key)),correct:units,observation:data.get('reason'+key)}
        :{allocation_id:key,accepted:units,reason:data.get('reason'+key)};
    });
    void send('/'+role+root+'/inspection',{lines,evidence:data.get('evidence'),...(agent?{present:true}:{})},
      agent?'Inspection recorded. Awaiting retailer confirmation.':'Receipt confirmed and invoice issued.','PUT')
  }
  return <>
    {error && <p role="alert">{error}</p>}
    {selected?.retailer_credit && !retail && <p>{t('Retailer rating')} · {selected.retailer_credit.rating}/100 · {t(selected.retailer_credit.warning)}</p>}
    {admin && <OrderLink id={id}>{t('Order details and payments')}</OrderLink>}
    {admin && !check && <form onSubmit={e=>{e.preventDefault();void send('/admin'+root+'/inspection-agent',{agent_id:Number(new FormData(e.currentTarget).get('agent'))},'Agent assigned.','PUT')}}>
      <label>{t('Agent for')} {code(id)}<select name="agent" required><option value="">{t('Choose agent')}</option>{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><button disabled={busy}>{t('Assign agent')}</button></form>}
    {!check && !admin && !agent && selected?.delivery_stage==='delivered_in_inspection' && <p>{retail?t('Open order details to review the delivery and issue your invoice.'):t('Waiting for the shop to confirm delivery.')}</p>}
    {check && <><h3>{check.agent_id ? t('Inspection') : t('Delivery receipt')} · {code(id)} · {statuses(check.status)}</h3>
      <form onSubmit={confirm}>
        {check.lines.map((l:Data)=><div className="fin-line" key={l.allocation_id}>
          <div>{t('Product')} #{l.product_id} · {t('Allocation')} #{l.allocation_id}<p>{t('Expected')} {l.expected_units} · {t('Driver reported')} {l.proof_units} · {t('Accepted')} {l.accepted??'—'}</p></div>
          {review && <>
            {agent && <label>{t('Delivered')}<input name={'delivered'+l.allocation_id} type="number" min={0} max={l.expected_units} defaultValue={l.proof_units} required/></label>}
            <label>{agent?t('Correct'):t('Accepted')}<input type="number" required min={0} max={l.expected_units} name={'count'+l.allocation_id} defaultValue={l.correct??l.proof_units}/></label>
            <label>{t('Observation')}<select name={'reason'+l.allocation_id}>{(agent?['correct','shortage','damaged','incorrect','substitution','unclear','refusal_witnessed']:['accepted','missing','incorrect','damaged','price_dispute','refused_receipt']).map(x=><option key={x} value={x}>{statuses(x)}</option>)}</select></label>
          </>}
        </div>)}
        {review && <><label>{t('Evidence')}<input name="evidence" required minLength={3} maxLength={1000}/></label>
          {agent && <label><input type="checkbox" required/> {t('I witnessed this delivery')}</label>}
          <button disabled={busy}>{agent?t('Submit inspection'):t('Confirm receipt and issue invoice')}</button></>}
      </form>
      {retail && check.confirmed_at && <details><summary>{t('Request a quantity correction')}</summary>
        <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
          void send(corrections,{kind:'accepted_units',allocation_id:Number(f.get('line')),new_units:Number(f.get('units')),reason:f.get('reason'),request_id:request.current},'Correction submitted for review.')}}>
          <label>{t('Allocation')}<select name="line">{check.lines.map((l:Data)=><option value={l.allocation_id} key={l.allocation_id}>#{l.allocation_id} · {t('Product')} {l.product_id}</option>)}</select></label>
          <label>{t('Corrected units')}<input name="units" type="number" min={0} required/></label><label>{t('Reason')}<input name="reason" minLength={3} required/></label><button disabled={busy}>{t('Submit correction')}</button></form></details>}
    </>}
    {requests.map(c=><div key={c.id}>{t('Correction')} #{c.id} · {statuses(c.kind)} · {t(c.status)} · {c.reason} {c.new_units!=null&&' · '+c.new_units+' '+t('units for allocation')+' #'+c.allocation_id}
      {admin && c.status==='pending' && <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void send('/admin'+corrections+'/'+c.id,{approve:f.get('action')==='approve',reason:f.get('reason')},'Decision saved.','PUT')}}>
        <select name="action" required aria-label="Decision"><option value="">{t('Choose decision')}</option><option value="approve">{t('Approve')}</option><option value="reject">{t('Reject')}</option></select><input name="reason" placeholder={t('Decision reason')} required minLength={3}/><button disabled={busy}>{t('Save decision')}</button></form>}</div>)}
  </>
}
