import {asset} from '../asset';
import {Handoff} from './Handoff';
import {PayChoice} from './PayChoice';
import {code,openSummary,methods,money} from './orderTools';
import {useEffect,useState,useRef} from 'react';
import type {ReactNode} from 'react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {LiveDelivery} from './LiveDelivery';
import {ChatButton} from './DeliveryChat';
import {X, ArrowUpRight, Phone} from 'lucide-react';
import './orderSheet.css';

type Row=Record<string,any>;
export function OrderLink({id,children,invoice=false}:{id:number|string;invoice?:boolean;children?:ReactNode}){
  return <button type="button" className="order-link" onClick={e=>{e.stopPropagation();openSummary(id,invoice)}}>{children||code(id)} <ArrowUpRight size={14}/></button>
}

function CashAmount({due,role}:{due:number;role:string}) {
  const {t}=useLocale();
  const full=due.toFixed(2);
  const [value,setValue]=useState(full);
  const input=useRef<HTMLInputElement>(null);
  const partial=value==='' || (Number(value)>0 && Number(value)<due);
  const supplier=role==='supplier';
  return <>
    <label>{t(role==='driver'?'Cash collected':supplier?'Cash received':'Cash paid')} (BDT)
      <input ref={input} type="number" inputMode="decimal" name="amount" step=".01" min="0.01"
        max={full} value={value} readOnly={supplier} required
        onFocus={e=>e.currentTarget.select()} onChange={e=>setValue(e.target.value)}/>
    </label>
    {!supplier && <label className="partial-cash">
      <input type="checkbox" name="partial" checked={partial} onChange={e=>{
        setValue(e.target.checked?'':full);
        if(e.target.checked)input.current?.focus();
      }}/>
      <span>{t('Partial cash payment')}</span>
    </label>}
  </>;
}

export function OrderSheet({token,role,go}:{token:string;role:string;go:(page:string,ref:string)=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  const [id,select]=useState('');
  const [row,setRow]=useState<Row>();
  const [busy,working]=useState(false);
  const [note,say]=useState('');
  const [version,reload]=useState(0);
  const {lang,t}=useLocale();
  const bn=lang==='bn', driver=role==='driver', retailer=role==='retailer';
  const base=(driver?'/driver':'')+'/orders/'+id;
  const jumpToBill=useRef(false);
  const request=useRef(crypto.randomUUID());
  useEffect(()=>{
    function show(e:Event){
      const detail=(e as CustomEvent).detail;
      jumpToBill.current=!!detail.invoice;
      request.current=crypto.randomUUID();select(String(detail.id??detail));say('');setRow(undefined);reload(x=>x+1);
      dialog.current?.showModal();dialog.current?.scrollTo(0,0)
    }
    window.addEventListener('lenden-order',show);
    return ()=>window.removeEventListener('lenden-order',show)
  },[]);
  useEffect(()=>{
    if(!id)return;
    let active=true;
    let loading=false;
    async function update(){
      if(loading)return;
      loading=true;
      try{
        const data=await apiRequest(base+'/summary',{token});
        if(active)setRow(data);
      }catch(e:any){if(active)say(e.message)}
      finally{loading=false}
    }
    void update();
    const interval=window.setInterval(()=>{if(!document.hidden)void update()},8000);
    window.addEventListener('focus',update);
    window.addEventListener('lenden-updated',update);window.addEventListener('lenden-finance',update);
    return ()=>{active=false;clearInterval(interval);window.removeEventListener('focus',update);window.removeEventListener('lenden-updated',update);window.removeEventListener('lenden-finance',update)}
  },[base,id,token,version]);
  useEffect(()=>{
    if(!row || !jumpToBill.current)return;
    jumpToBill.current=false;
    const section=dialog.current?.querySelector<HTMLElement>('#current-invoice');
    if(section){section.focus({preventScroll:true});section.scrollIntoView({block:'start'})}
    else say(t('No invoice yet for this order.'));
  },[row,t]);
  const sending=useRef(false);
  async function send(path:string,body:Row){
    if(sending.current)return;
    if((path.endsWith('/cash')||path.endsWith('/payments')||path.endsWith('/refund-received')||path.endsWith('/cash-advance'))&&
      !window.confirm(t('Confirm this transaction?')+' '+amount(body.amount??row?.adjustment?.refund??row?.payment?.target)))return;
    sending.current=true;
    working(true);say('');
    try{
      const data=await apiRequest(path,{token,method:'POST',body:JSON.stringify(body)});
      say(data.review&&path.endsWith("/cash")?t('Amounts differ. Sent for review.'):t('Record saved'));
      request.current=crypto.randomUUID();setRow(undefined);reload(x=>x+1);window.dispatchEvent(new Event('lenden-finance'));window.dispatchEvent(new Event('lenden-stock'));
    }catch(e:any){say(e.message)}finally{sending.current=false;working(false)}
  }
  const o=row?.order, p=row?.payment, inv=row?.invoice;
  const cod=row?.method==='cod'||row?.method==='advance_cod';
  const cash=cod ? row.cash : undefined;
  const awaitingCash=cash&&!cash.matched&&!cash.review&&(cash.retailer!=null||cash.driver!=null);
  const held=Number(p?.held||0);
  const pendingRelease=!!inv&&held>0;
  const cashRequest=p?.phase==='advance'&&p.cash_request;
  const stage=row?.delivery.stage;
  const refunded=Number(row?.balance?.refunded||0);
  const descriptions:Record<string,string>={shortage_adjusted:'Adjusted delivery',refund_received:'Refund received',inventory_received:'Added to stock',order_placed:'Order placed',fulfilment_recorded:'Supplier confirmed quantities',pending:'Waiting for supplier',partially_fulfilled:'Partially accepted',delivered_in_inspection:'Delivered · awaiting confirmation',on_route:'On the way',arrived:'At the shop',replacement_pending:'Replacement proposed',receipt_confirmed:'Receipt confirmed',not_dispatched:'Awaiting dispatch'};
  const describe=(v:string)=>t(descriptions[v]||v).replaceAll('_',' ');
  const amount=(v:unknown)=>money(v,bn);
  const date=(v:string)=>new Date(v).toLocaleDateString(bn?'bn-BD':'en-GB',{timeZone:'Asia/Dhaka',day:'numeric',month:'short',year:'numeric'});
  const price=p?.phase==='advance' && p.method!=='flex'?p.target:p?.remaining;
  const canCash=cash && Number(row?.collect)>0 && !cash.settled && ['arrived','delivered_in_inspection'].includes(stage) && !cash.review && !(role in cash) &&
    (driver || retailer || (role==='supplier' && cash.matched && row?.confirmed));
  const supplier=role==='supplier';
  function jump(page:string,ref=id){dialog.current?.close();go(page,ref)}
  function guide(){
    if(!row||!o||(!supplier&&!retailer))return null;
    function next(label:string,page?:string,ref?:string){
      return <section className="next-guide"><strong>{t('Next step')}</strong>
        {page?<button className="confirm" onClick={()=>jump(page,ref)}>{t(label)} →</button>:<p>{t(label)}</p>}</section>
    }
    if(row.delivery.issue_id)return next('Review reported issue','complaints',String(row.delivery.issue_id));
    if(['rejected','cancelled'].includes(o.status))return null;
    if(o.status==='replacement_pending')return next(retailer?'Review the replacement below.':'Waiting for retailer approval');
    if(o.status==='pending')return supplier?next('Review order','incoming'):next('Waiting for supplier confirmation');
    if(cashRequest)return next(supplier?'Confirm receipt of cash below.':'Waiting for supplier to confirm cash.');
    if(p?.phase==='advance'&&p.method!=='flex')return next(retailer?'Choose a payment method below.':'Waiting for payment before dispatch.');
    if(stage==='not_dispatched'&&!row.plan)return supplier?next('Assign to delivery driver','delivery'):next('Waiting for driver assignment');
    if(stage==='arrived'&&retailer)return next('Check the goods and generate a delivery code below.');
    if(stage!=='delivered_in_inspection')return next('Track delivery','delivery');
    if(!inv){
      if(row.delivery.receipt_state==='witnessed'&&retailer)return next('Complete inspection','finance');
      if(row.delivery.receipt_state==='review')return next('Waiting for inspection');
      return retailer?null:next('Waiting for the shop to confirm delivery.');
    }
    if(pendingRelease&&!cash?.review)return next('Advance awaiting reconciliation. Do not pay it again.');
    if(canCash)return <section className="next-guide"><button className="confirm" onClick={()=>document.getElementById('cash-record')?.scrollIntoView({block:'center'})}>{t('Review cash details')} ↓</button></section>;
    if(retailer&&p?.phase==='balance')return next('Choose a payment method below.');
    if(row.adjustment?.refund&&!row.adjustment.received_at&&retailer)return next('Confirm the refund below once you receive it.');
    if(inv&&Number(row.balance?.outstanding)===0&&!cash?.review&&!awaitingCash&&(!supplier||!cash||cash.settled)){
      return <section className="next-guide complete-guide"><strong>✓ {t('Order complete')}</strong>
        <p>{t('Delivery and payment confirmed')}</p>
        <button className="confirm" onClick={()=>document.getElementById('current-invoice')?.scrollIntoView({block:'start'})}>{t('View invoice')} ↓</button></section>
    }
    if(inv&&supplier&&Number(row.balance.outstanding)>0&&cash?.settled)return next('Waiting for the remaining payment');
    if(awaitingCash)return next(cash.retailer!=null?'Waiting for the driver to confirm cash.':'Waiting for the shop to confirm cash.');
    if(cash)return next(cash.review?'Amounts differ. Sent for review.':cash.matched?'Cash confirmed · awaiting handover':'Awaiting cash confirmation');
    return inv?<section className="next-guide"><strong>{t('Balance due')} · {amount(row.balance.outstanding)}</strong>
      <button className="confirm" onClick={()=>document.getElementById('current-invoice')?.scrollIntoView({block:'start'})}>{t('View invoice')} ↓</button></section>:null;
  }
  function canClose(){
    return !busy&&(!dialog.current?.querySelector('form[data-unsaved]')||window.confirm(t('Discard unsaved changes?')));
  }
  return <dialog onCancel={e=>{if(!canClose())e.preventDefault()}} className="order-sheet" ref={dialog} aria-label={t('Order details')} onClose={()=>select('')}>
    <div className="sheet-title"><h2>{t('Order details')} · {code(id)}</h2><button type="button" onClick={()=>{if(canClose())dialog.current?.close()}} aria-label={t('Close')}><X/></button></div>
    {!row && !note && <p>{t('Loading…')}</p>}
    {row && <>
      {(supplier||retailer) && /^\+8801\d{9}$/.test(row.driver_phone) &&
        <section className="driver-contact">
          <strong>{row.driver || t('Driver')} <bdi dir="ltr">{row.driver_phone}</bdi></strong>
          <a href={'tel:'+row.driver_phone}><Phone size={17}/>{t('Call driver')}</a>
          {row.can_message_driver && <ChatButton id={Number(id)} open={()=>jump('messages')}/>}
        </section>}
      {driver&&row.can_message_driver&&<ChatButton id={Number(id)} open={()=>jump('messages')}/>}
      {(supplier||retailer)&&<LiveDelivery order={Number(id)}/>}
      {o&&!['cancelled','rejected'].includes(o.status)&&<ol className="order-progress order-steps">
        {[
          ['Order placed',true],['Accepted',!['pending','replacement_pending'].includes(o.status)],
          ['Dispatched',stage!=='not_dispatched'],['Delivered',!!row.delivery.proof],
          ...(row.delivery.issue_id||row.adjustment?[[row.adjustment?'Adjusted delivery':'Under review',!!row.adjustment&&!row.delivery.issue_id]]:[]),
          ['Receipt confirmed',!!inv],['Paid',!!inv&&Number(row.balance?.outstanding)===0&&!held&&!cash?.review&&!awaitingCash],
          ...(row.adjustment?.refund?[[row.adjustment.received_at?'Refund received':'Refund awaiting receipt',!!row.adjustment.received_at]]:[])
        ].map(([label,done])=><li key={String(label)} data-done={!!done}>{t(String(label))}</li>)}
      </ol>}
      {guide()}
      {awaitingCash&&cash.retailer!=null&&retailer&&<div className="count-list" role="status">
        <strong>{t('Cash awaiting confirmation')} · {amount(cash.retailer)}</strong>
        {inv&&Number(cash.retailer)>Number(row.balance?.outstanding)&&<p>{t('Potential refund')} · {amount(Number(cash.retailer)-Number(row.balance.outstanding))}</p>}
        <p>{t('You already reported this cash. Wait for driver confirmation before paying again.')}</p>
      </div>}
      {row.adjustment&&<section className="next-guide">
        <strong>{t('Adjusted delivery')}</strong>
        {(row.adjustment.lines||[row.adjustment]).map((part:Row)=><span key={part.line+'-'+part.product}>
          {part.name} · {part.received} / {part.expected} {t('units')}</span>)}
        <p>{t('Invoice reduction')} · {amount(row.adjustment.reduction)}</p>
        {row.adjustment.refund&&<>
          <p>{t(row.adjustment.received_at?'Refund received':'Refund processed')} · {amount(row.adjustment.refund)} · {row.adjustment.reference}</p>
          {retailer&&!row.adjustment.received_at&&<button className="confirm" disabled={busy} onClick={()=>send('/retailer'+base+'/refund-received',{})}>{t('Confirm refund received')}</button>}
        </>}
      </section>}
      {retailer&&inv&&<p className="stock-done">✓ {t(o.history.some((entry:Row)=>entry.event==='inventory_received')?'Added to stock':'Receipt confirmed')}</p>}
      {retailer&&!row.delivery.issue_id&&!inv&&stage==='delivered_in_inspection'&&!row.inspection&&row.delivery.receipt_state!=='review'&&
        <section className="receive-box"><strong>{t('Check delivered quantities')}</strong>
          {row.delivery.proof?.quantities?.map((q:Row)=><p key={q.line_id+'-'+q.product_id}>{o.items.flatMap((i:Row)=>[i,i.replacement]).find((i:Row)=>i?.product_id===q.product_id)?.product_name} · {q.units} {t('units')}</p>)}
          <button className="confirm" disabled={busy} onClick={()=>send('/retailer'+base+'/confirm-delivery',{})}>{t('Confirm delivery & add stock')}</button>
          <small>{t('Only confirm if everything arrived. Report missing or damaged items below.')}</small>
        </section>}
      {retailer&&<Handoff key={id} token={token} id={Number(id)} stage={stage} issue={row.delivery.issue_id} refresh={()=>reload(x=>x+1)}/>}
      <section><h3>{row.supplier} → {row.shop}</h3>
        <p>{o&&date(o.created_at)} {o?.retailer_area} · {t(methods[row.method])}</p>
        <strong>{describe(row.confirmed?'Receipt confirmed':row.delivery.receipt_state==='review'?'Review required':row.inspection&&stage==='delivered_in_inspection'?'Delivered, awaiting inspection':stage==='not_dispatched'?(o?.status||'Awaiting dispatch'):stage)}</strong>
        {o && row.method.includes('credit') && <p>{t('Payment due {} days after invoice',o.credit_days)}</p>}
        {o && row.method.startsWith('advance') && <p>{t('Advance')} · {o.advance_percent}%</p>}
        {row.plan && <p>{code(row.plan,'DLV')} · {row.driver} · {o?.expected_delivery && date(o.expected_delivery)}</p>}
        {row.delivery.proof && <p>{t('Received by')} {row.delivery.proof.recipient} · {date(row.delivery.proof.delivered_at)}</p>}
      </section>

      {o && <section><h3>{t('Ordered products')}</h3>
        {o.items.map((i:Row)=><div key={i.id} className="bill-row">
          {row.products[i.product_id]?.image && <img {...asset(row.products[i.product_id].image)} alt=""/>}
          <div><b>{bn&&row.products[i.product_id]?.bn||i.product_name}</b>
            {i.offer_label&&<small className="text-emerald-800">{i.offer_label} · {i.offer_percent}%</small>}
            <p>{Number(i.list_price)>Number(i.unit_price)&&<del>{amount(i.list_price)} </del>} {i.quantity} × {amount(i.unit_price)} · {i.pack_label}</p>
            {o.status!=='pending' && <p>{t('Confirmed packs')} · {i.confirmed_packs}</p>}
            {i.replacement && <div className="rounded-lg bg-amber-50 p-3 mt-2">
              <strong>{t('Replacement')} · {i.replacement.product_name}</strong>
              <p>{i.replacement.quantity} × {amount(i.replacement.unit_price)} · {i.replacement.pack_label}</p>
              {i.replacement.status==='pending' ? retailer ? <>
                <p>{t('Choose before delivery can start.')}</p>
                <div className="flex flex-wrap gap-2">
                  {['approve','reject'].map(decision=><button key={decision} disabled={busy} className={decision==='approve'?'confirm':'border rounded-lg p-2'}
                    onClick={()=>send('/retailer'+base+'/replacements/'+i.replacement.id+'/decision',{decision})}>
                    {t(decision==='approve'?'Accept replacement':'Decline replacement')}</button>)}
                </div></> : <p>{t('Waiting for retailer approval')}</p> : <p>{t(i.replacement.status)}</p>}
            </div>}
          </div><b>{amount(Number(i.unit_price)*i.quantity)}</b></div>)}
        <div className="bill-row">{t(o.status==='replacement_pending'?'Original order total':'Order total')}<b>{amount(o.requested_total)}</b></div>
        {!['pending','replacement_pending'].includes(o.status)&&<div className="bill-row">{t('Confirmed value')}<b>{amount(o.confirmed_total)}</b></div>}
      </section>}
      {inv&&retailer&&<button type="button" className="order-link" onClick={()=>jump('finance')}>{t('Request a correction')} →</button>}
      {inv&&retailer&&<button className="order-link" onClick={()=>jump('returns')}>{t('Create Return Request')} →</button>}
      {o?.status==='replacement_pending' && <p>{t('Payment and delivery are paused until the retailer decides.')}</p>}
      {p && o?.status!=='replacement_pending' && <section className="pay-box">
        <h3>{t('Payment summary')}</h3>
        {p.payments.some((payment:Row)=>payment.status==='Held') && !p.review && <p className="hold-note">{t(row.delivery.issue_id?'Payment held during review. Confirm the agreed quantity to release it.':'The online payment is held until the shop confirms complete delivery.')}</p>}
        {inv?.adjustments.filter((a:Row)=>a.refund_method).map((a:Row)=><p key={a.id} className="font-semibold text-emerald-900">
          {t('Refunded')} · {t(a.refund_method)} · {amount(a.refund_amount)} · {a.return_settlement_reference}</p>)}
        {p.payments.map((v:Row)=><details key={v.reference}><summary>{v.channel?t(v.channel):t('Online')} · {t(v.phase==='advance'&&row.method==='online'?'Full payment':v.phase)} · {amount(v.amount)} · <strong className="payment-state" data-status={v.status}>{t(v.status)}</strong></summary>{v.reference.replace(/^SIM-/,'PAY-')}</details>)}
        {held>0&&<div className="bill-row">{t('Awaiting settlement')}<b>{amount(held)}</b></div>}
        {awaitingCash&&<div className="bill-row">{t('Cash awaiting confirmation')}<b>{amount(cash.retailer??cash.driver)}</b></div>}
        <div className="bill-row">{t('Remaining balance')}<b>{amount(p.remaining)}</b></div>
        {p.phase==='balance'&&retailer&&<small>{t('Pay part or all of the remaining balance online.')}</small>}
        {inv && Number(row.balance.outstanding)===0 && <strong className="paid-note">{t('Paid in full')}</strong>}
        {o.status==='pending' && p.method!=='flex' && <p>{t('Waiting for supplier confirmation')}</p>}
        {p.review && <p>{t('Payment needs review')}</p>}
        {cashRequest&&<div className="grid gap-2">
          <strong>{t('Cash advance')} · {amount(p.cash_request.amount)}</strong>
          {supplier&&<><button className="confirm" disabled={busy} onClick={()=>send('/supplier'+base+'/cash-advance',{received:true})}>{t('I received this cash')}</button>
          <button disabled={busy} onClick={()=>send('/supplier'+base+'/cash-advance',{received:false})}>{t('Cash not received')}</button></>}
        </div>}
        {retailer && !cashRequest && !pendingRelease && p.phase && <form key={p.phase+":"+price} onSubmit={e=>{
          e.preventDefault();const form=new FormData(e.currentTarget);
          if(!form.get('channel')||busy)return;
          void send('/demo'+base+'/payments',{phase:p.phase,amount:form.get('amount'),channel:form.get('channel'),request_id:request.current,outcome:'success'})
        }}>
          <label>{t(p.phase==='advance'&&p.method!=='online'?'Advance':'Pay now')} (BDT)<input name="amount" type="number" required min=".01" step=".01" max={price} inputMode="decimal" onFocus={e=>e.currentTarget.select()} defaultValue={Number(price).toFixed(2)} readOnly={p.phase==='advance'&&p.method!=='flex'}/></label>
          <PayChoice busy={busy}/>
          {p.phase==='advance'&&['advance_cod','advance_credit'].includes(p.method)&&
            <button type="button" className="border rounded-lg p-3" disabled={busy} onClick={()=>send('/retailer'+base+'/cash-advance',{})}>
              {t('I paid the supplier in cash')} · {amount(price)}</button>}
        </form>}
      </section>}
      {cash && (canCash||cash.review||cash.matched||awaitingCash) && <section id="cash-record"><h3>{t('Cash on delivery')} · {amount(row.collect)}</h3>
        <p>{t(cash.settled?'Cash settled':cash.matched?'The shop has paid. The driver still needs to hand over the cash.':'Both the shop and driver must confirm the amount.')}</p>
        <p>{t(cash.review?'Amounts differ. Sent for review.':cash.settled?'Supplier received cash':cash.matched?'Cash confirmed · awaiting handover':'Awaiting cash confirmation')}</p>
        {['driver','retailer','supplier'].map(k=>cash[k]!=null && <p key={k}>{t(k)} · {amount(cash[k])}</p>)}
        {canCash && <form onSubmit={e=>{e.preventDefault();void send(base+'/cash',{amount:new FormData(e.currentTarget).get('amount'),partial:new FormData(e.currentTarget).has('partial')})}}>
          <CashAmount key={id+':'+role+':'+row.collect} role={role} due={Number(supplier?cash.driver:row.collect)}/>
          <button disabled={busy} className="confirm">{t(driver?'Confirm cash collected':retailer?'Confirm cash paid':'Confirm driver handover')}</button></form>}
      </section>}
      {inv && <section id="current-invoice" tabIndex={-1} aria-label={t("Invoice")}>
        <h3>{t('Invoice')} · {inv.invoice_number}</h3>{Number(row.balance.outstanding)>0 && <p>{t('Payment deadline')} · {inv.due_date?date(inv.due_date):"—"}</p>}
        {inv.items.map((v:Row)=><div className="bill-row" key={v.id}><span>{bn&&row.products[v.product_id]?.bn||v.product_name} · {Number(v.received_units).toLocaleString(bn?"bn-BD":"en-BD")} {t('units')}
          <small className="block">{Number(v.discount_amount)>0&&<><del>{amount(v.list_pack_price)}</del> → </>}{amount(v.unit_pack_price)} / {v.pack_label}
          {Number(v.discount_amount)>0&&<strong className="block text-emerald-800">{t('Discount')} −{amount(v.discount_amount)}</strong>}</small></span><b>{amount(v.line_total)}</b></div>)}
        {[[t('Subtotal'),inv.gross_amount],[t('Discount'),inv.discount_amount],[t('Adjustments'),inv.adjustment_total],[t('Corrections'),inv.quantity_correction_total],[t('Total'),inv.net_total],[t('Refunded'),refunded],[t('Net paid'),Number(inv.paid_amount)],[t('Balance due'),row.balance.outstanding]].filter(([k,v])=>Number(v)||[t('Total'),t('Balance due')].includes(k)).map(([k,v])=><div className="bill-row" key={k}>{k}<b>{k===t('Discount')?'−':''}{amount(v)}</b></div>)}
        <div className="bill-row">{['en','bn'].map(l=><button key={l} type="button" className="confirm" onClick={()=>import('./billPdf').then(m=>m.downloadBill(row,l==='bn')).catch(e=>say(e.message))}>{l==='bn'?'বাংলা PDF':'English PDF'}</button>)}</div>
      </section>}
      {row.cargo && <section><h3>{t('Ordered products')}</h3>{row.cargo.map((r:Row,i:number)=><p key={i}>{r.product_name} · {r.packs} × {r.pack_label}</p>)}</section>}
      {o && <details className="journal-panel"><summary>{t('Order history')} · {o.history.length}</summary>{o.history.map((v:Row,i:number)=><p key={i}>{date(v.at)} · {describe(v.event)} · {v.actor_name}</p>)}</details>}
    </>}
    {note && <p className="sheet-note" role="status">{note}</p>}
  </dialog>
}
