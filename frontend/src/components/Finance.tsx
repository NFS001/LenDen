import { PasswordField } from './PasswordField';
import {OrderLink} from './OrderSheet';
import {code} from './orderTools';
import { useEffect, useState, useRef } from 'react';
import type {FormEvent} from 'react';
import { apiRequest } from '../api';
import { allPages } from './workspaceTools';
import './finance.css';

type Props = { token:string; role:string; demo:boolean };
const money=(n:unknown)=>'৳'+Number(n).toLocaleString('en-BD',{minimumFractionDigits:2,maximumFractionDigits:2});
const day=(date:string)=>date?new Date(date).toLocaleDateString('en-GB',{timeZone:'Asia/Dhaka'}):'—';
const statuses=(s:string)=>s.replaceAll('_',' ');
type Data=Record<string,any>;

export function Finance({token,role,demo,initial}:Props & {initial:string}){
  const retail=role==='retailer', agent=role==='agent', admin=role==='admin';
  const business=retail||role==='supplier';
  const [orders,setOrders]=useState<Data[]>([]);
  const [entries,setEntries]=useState<Data[]>([]);
  const [terms,setTerms]=useState<Data>();
  const [issues,setIssues]=useState<Data[]>([]);
  const [agents,setAgents]=useState<Data[]>([]);
  const [rating,setRating]=useState<Data>();
  const [id,select]=useState(initial);
  const [version,refresh]=useState(0);
  useEffect(()=>{const update=()=>refresh(v=>v+1);window.addEventListener('lenden-finance',update);return ()=>window.removeEventListener('lenden-finance',update)},[]);
  const [message,setMessage]=useState('');
  const [err,error]=useState('');
  const [busy,working]=useState(false);
  const [overdue,filter]=useState(false);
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
      }
      if(business){
        const [list,ledger,rep]=await Promise.all([allPages('/'+role+'/orders',token),allPages('/ledger',token),apiRequest('/account/standing',{token})]);
        if(active){setOrders(list);setEntries(ledger);setRating(rep)}
      }else if(agent){
        const assigned=await allPages('/agent/inspections',token);
        if(active)setOrders(assigned.map(id=>({id})));
      }else if(admin){
        const people=await apiRequest('/admin/inspection-agents',{token});
        if(active)setAgents(people);
      }
    }
    load().catch(e=>{if(active)error(e.message)});
    return ()=>{active=false};
  },[token,role,version,business,admin,agent]);
  function choose(value:string){select(value);error('');setMessage('')}
  async function send(path:string,body:Data,ok:string,method='POST'){
    working(true);error('');setMessage('');
    try{
      await apiRequest(path,{token,method,body:JSON.stringify(body)});
      refresh(v=>v+1);window.dispatchEvent(new Event("lenden-finance"));setMessage(ok);
    }catch(e:any){error(e.message)}finally{working(false)}
  }
  const selected=orders.find(o=>String(o.id)===id);
  return <section className="finance desk">
    <div className="desk-heading"><h2>{business?'Credit ledger':'Delivery inspections'}</h2>
      <button onClick={()=>refresh(v=>v+1)}>Refresh</button></div>
    {business && <div className="fin-summary">
      <div>Outstanding<strong>{money(entries.reduce((a,r)=>a+Number(r.outstanding),0))}</strong></div>
      <div>Overdue<strong>{money(entries.reduce((a,r)=>a+Number(r.overdue_amount),0))}</strong></div>
      {rating && <div>Account rating<strong>{rating.rating} / 100 · {rating.flag}</strong>{rating.warning}</div>}
    </div>}
    {terms && <details><summary>Payment terms · {terms.advance_percent}% advance · {terms.credit_days} days</summary>
      <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void send('/supplier/terms',{advance_percent:Number(data.get('percent')),credit_days:Number(data.get('days'))},'Terms saved for future orders.','PUT')}}>
        <label>Advance (%)<input type="number" required min={1} max={99} name="percent" defaultValue={terms.advance_percent}/></label>
        <label>Credit days<input type="number" required min={1} max={90} name="days" defaultValue={terms.credit_days}/></label>
        <button disabled={busy}>Save terms</button>
      </form></details>}
    {issues.map(r=><div key={r.id} className="fin-demo"><strong>Cash discrepancy · <OrderLink id={r.id}/></strong>
      {['driver','retailer','supplier'].map(k=>r.cash[k]!=null && <p key={k}>{k} · {money(r.cash[k])}</p>)}
      <form onSubmit={e=>{e.preventDefault();void send('/admin/orders/'+r.id+'/cash-review',{reason:new FormData(e.currentTarget).get('reason')},'Previous statements archived. Collect fresh confirmations.')}}>
        <label>Review notes<input required minLength={5} name="reason"/></label><button disabled={busy}>Request fresh confirmations</button></form>
    </div>)}
    {admin && <details><summary>Create inspection agent</summary>
      <form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;void send('/admin/inspection-agents',Object.fromEntries(new FormData(form)),'Agent created.');form.reset()}}>
        <label>Name<input name="name" required/></label><label>Email<input type="email" name="email" required/></label>
        <PasswordField label="Password" autoComplete="new-password" name="password" minLength={12} required/>
        <button disabled={busy}>Create agent</button></form></details>}
    <div className="fin-panel"><h3>{business?'Order details':'Inspect an order'}</h3>
      {business && <p>Select an order to pay, confirm delivery or request a correction.</p>}
      {admin?<form onSubmit={e=>{e.preventDefault();choose(String(new FormData(e.currentTarget).get('order')))}}><label>Order ID<input type="number" name="order" min={1} required/></label><button>Open order</button></form>:
        <select aria-label="Select order" value={id} onChange={e=>choose(e.target.value)}>
          <option value="">Select order</option>{orders.map(o=><option key={o.id} value={o.id}>{code(o.id)} {o.items?.map((r:Data)=>r.product_name).join(', ')} {o.status&&' · '+statuses(o.status)}</option>)}</select>}
      {id && <OrderPanel key={id+'-'+version} {...{token,role,demo,id,agents,selected,busy,send}}/>}
    </div>
    {err && <p role="alert">{err}</p>}{message && <p role="status">{message}</p>}
    {business && <div className="fin-panel"><div className="desk-heading"><h3>Invoices · {entries.length}</h3>
      <button aria-pressed={overdue} onClick={()=>filter(!overdue)}>{overdue?'All invoices':'Overdue only'}</button></div>
      {!entries.length && <p>Invoices appear here when the shop confirms delivery.</p>}
      {entries.filter(r=>!overdue||Number(r.overdue_amount)>0).map(r=><div className="fin-line" key={r.invoice_id}>
        <div><OrderLink id={r.order_id}>{r.invoice_number}</OrderLink> · <OrderLink id={r.order_id}/><p>{Number(r.outstanding)>0?'Due '+day(r.next_unpaid_deadline||r.original_deadline)+' · '+statuses(r.status):'Paid in full'} {r.overdue_days>0?' · '+r.overdue_days+' days late':''}</p></div>
        <div>{Number(r.outstanding)>0?money(r.outstanding)+' due':'Settled'}<p>{money(Number(r.verified_paid)+Number(r.simulation_paid||r.cash_paid||0))} paid</p></div>
        <button onClick={()=>{choose(String(r.order_id));window.scrollTo(0,0)}}>Review order</button></div>)}</div>}
  </section>
}

type Send=(path:string,body:Data,ok:string,method?:string)=>Promise<void>;
function OrderPanel({id,token,role,demo,agents,selected,busy,send}:Props & {
  id:string;agents:Data[];selected?:Data;busy:boolean;send:Send;
}){
  const admin=role==='admin', agent=role==='agent', retail=role==='retailer';
  const [check,setCheck]=useState<Data>();
  const [payment,setPayment]=useState<Data>();
  const [requests,setRequests]=useState<Data[]>([]);
  const [error,setError]=useState('');
  const request=useRef(crypto.randomUUID());
  const root='/orders/'+id;
  const corrections=root+'/ledger-corrections';
  const path='/demo'+root+'/payments';
  useEffect(()=>{
    let active=true;
    const get=(url:string,save:(v:any)=>void,optional=false)=>apiRequest(url,{token}).then(v=>{
      if(active)save(v)
    }).catch(e=>{if(active && !(optional && /assign|inspection not found/i.test(e.message)))setError(e.message)});
    void get(root+'/inspection',setCheck,true);
    if(!agent)void get(corrections,setRequests);
    if(demo && !admin && !agent)void get(path,setPayment);
    return ()=>{active=false};
  },[token,root,corrections,path,agent,admin,demo]);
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
    {selected?.retailer_credit && !retail && <p>Retailer rating · {selected.retailer_credit.rating}/100 · {selected.retailer_credit.warning}</p>}
    {!agent && <OrderLink id={id}>Order details & payments</OrderLink>}
    {payment?.method==="flex" && <div className="fin-demo"><h3>Payment summary</h3>
      <p>Remaining balance <strong>{money(payment.remaining)}</strong> {Number(payment.remaining)>0?(payment.deadline?' · Due '+day(payment.deadline):' · Due 14 days after invoicing'):' · Paid in full'}</p>
      {payment.payments.map((p:Data)=><div key={p.reference}><strong>{money(p.amount)} · {p.phase} · {p.status}</strong><p>{p.reference.replace(/^SIM-/,'PAY-')}</p></div>)}
      {payment.review && <p>Review required. No automatic release of held funds.</p>}
      {retail && payment.phase && <form onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);
        void send(path,{amount:f.get('amount'),outcome:'success',phase:payment.phase,request_id:request.current},
          'Payment recorded.');
      }}><label>{payment.phase==='advance'?'Advance (BDT)':'Balance payment (BDT)'}<input name="amount" type="number" min="0.01" step="0.01" required max={payment.remaining}/></label>
        <button disabled={busy}>Confirm payment</button></form>}
      {!payment.deadline && <p>The advance is held until the shop confirms delivery.</p>}
    </div>}
    {admin && !check && <form onSubmit={e=>{e.preventDefault();void send('/admin'+root+'/inspection-agent',{agent_id:Number(new FormData(e.currentTarget).get('agent'))},'Agent assigned.','PUT')}}>
      <label>Agent for {code(id)}<select name="agent" required><option value="">Choose agent</option>{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><button disabled={busy}>Assign agent</button></form>}
    {!check && !admin && !agent && selected?.delivery_stage==='delivered_in_inspection' && <p>{retail?'Open order details to review the delivery and issue your invoice.':'Waiting for the shop to confirm delivery.'}</p>}
    {check && <><h3>{check.agent_id ? "Inspection" : "Delivery receipt"} · {code(id)} · {statuses(check.status)}</h3>
      <form onSubmit={confirm}>
        {check.lines.map((l:Data)=><div className="fin-line" key={l.allocation_id}>
          <div>Product #{l.product_id} · Allocation #{l.allocation_id}<p>Expected {l.expected_units} · Driver reported {l.proof_units} · Accepted {l.accepted??'—'}</p></div>
          {review && <>
            {agent && <label>Delivered<input name={'delivered'+l.allocation_id} type="number" min={0} max={l.expected_units} defaultValue={l.proof_units} required/></label>}
            <label>{agent?'Correct':'Accepted'}<input type="number" required min={0} max={l.expected_units} name={'count'+l.allocation_id} defaultValue={l.correct??l.proof_units}/></label>
            <label>Observation<select name={'reason'+l.allocation_id}>{(agent?['correct','shortage','damaged','incorrect','substitution','unclear','refusal_witnessed']:['accepted','missing','incorrect','damaged','price_dispute','refused_receipt']).map(x=><option key={x} value={x}>{statuses(x)}</option>)}</select></label>
          </>}
        </div>)}
        {review && <><label>Evidence<input name="evidence" required minLength={3} maxLength={1000}/></label>
          {agent && <label><input type="checkbox" required/> I witnessed this delivery</label>}
          <button disabled={busy}>{agent?'Submit inspection':'Confirm receipt and issue invoice'}</button></>}
      </form>
      {retail && check.confirmed_at && <details><summary>Request a quantity correction</summary>
        <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);
          void send(corrections,{kind:'accepted_units',allocation_id:Number(f.get('line')),new_units:Number(f.get('units')),reason:f.get('reason'),request_id:request.current},'Correction submitted for review.')}}>
          <label>Allocation<select name="line">{check.lines.map((l:Data)=><option value={l.allocation_id} key={l.allocation_id}>#{l.allocation_id} · Product {l.product_id}</option>)}</select></label>
          <label>Corrected units<input name="units" type="number" min={0} required/></label><label>Reason<input name="reason" minLength={3} required/></label><button disabled={busy}>Submit correction</button></form></details>}
    </>}
    {requests.map(c=><div key={c.id}>Correction #{c.id} · {statuses(c.kind)} · {c.status} · {c.reason} {c.new_units!=null&&' · '+c.new_units+' units for allocation #'+c.allocation_id}
      {admin && c.status==='pending' && <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void send('/admin'+corrections+'/'+c.id,{approve:f.get('action')==='approve',reason:f.get('reason')},'Decision saved.','PUT')}}>
        <select name="action" required aria-label="Decision"><option value="">Choose decision</option><option value="approve">Approve</option><option value="reject">Reject</option></select><input name="reason" placeholder="Decision reason" required minLength={3}/><button disabled={busy}>Save decision</button></form>}</div>)}
  </>
}
