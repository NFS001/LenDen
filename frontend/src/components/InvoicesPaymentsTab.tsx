import {watchFinance} from './financeRefresh';
import {useStatement} from './useStatement';
import {money as currency} from './orderTools';
import {CashDesk} from './Journal';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {OrderLink} from './OrderSheet';
import {code, openSummary} from './orderTools';
import { useEffectEvent, useEffect, useState, useRef } from 'react';
import { allPages } from './workspaceTools';
import type { InvoiceStatus, InvoiceView, PaymentRecordSummary } from '../api';
import {
  applyInvoiceAdjustment,

  downloadReceiptPdf,
  fetchInvoice,
  fetchInvoices,
  fetchUnmatchedPayments,
  issueInstalmentReceipt,
  reconcileInvoice,
} from '../api';

interface Props {
  token: string;
  role: string;
}

const STATUS_FILTERS: { key: InvoiceStatus | ''; label: string }[] = [
  { key: '', label: 'All' },
  { key: 'unpaid', label: 'Unpaid' },
  { key: 'partially_paid', label: 'Partially paid' },
  { key: 'paid', label: 'Paid' },
  { key: 'overpaid', label: 'Overpaid' },
];

const STATUS_STYLE: Record<InvoiceStatus, string> = {
  unpaid: 'bg-slate-100 text-slate-700',
  partially_paid: 'bg-amber-100 text-amber-800',
  paid: 'bg-emerald-100 text-emerald-800',
  overpaid: 'bg-sky-100 text-sky-800',
};

function formatDate(value: string | null, lang='en') {
  return value ? new Date(value).toLocaleDateString(lang==='bn'?'bn-BD':'en-GB',{timeZone:'Asia/Dhaka'}) : '—';
}

async function savePdf(download: { blob: Blob; filename: string }) {
  const url = URL.createObjectURL(download.blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = download.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function InvoicesPaymentsTab({ token, role }: Props) {
  const {t,lang}=useLocale();
  const money=(v:unknown)=>currency(v,lang==='bn');
  const [issued,setIssued]=useState<number[]>([]);
  const [allBills, setInvoices] = useState<InvoiceView[]>([]);
  const [status, setStatus] = useState<InvoiceStatus | ''>('');
  const [selected, setSelected] = useState<InvoiceView | null>(null);
  const [deliveredOrders, setDeliveredOrders] = useState<any[]>([]);

  const [unmatched, setUnmatched] = useState<PaymentRecordSummary[]>([]);
  const [selectedPayments, setSelectedPayments] = useState<number[]>([]);
  const [returnCaseId, setReturnCaseId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const [view,viewAs]=useState<'due'|'advance'|'history'>('due');
  const statement=useStatement(token);
  const [counts,count]=useState([0,0,0]);
  const [allAdvances,setAdvances]=useState<any[]>([]);
  const [allOnline,setOnline]=useState<{id:number;order_id:number;shop:string;amount:string;channel:string;at:string;phase:string;state:string}[]>([]);
  const latest=useRef(0);
  async function loadInvoices(nextStatus = status) {
    const request=++latest.current;
    setErr(null);
    try {
      const docs=await apiRequest('/payments/advance-invoices',{token});
      const onlineRows=role==='supplier'?await apiRequest('/supplier/payments/online',{token}):[];
      const page = await fetchInvoices(token, role, '' ,1,100);
      const rows = [...page.items];
      for(let n=2; rows.length<page.total; n++){
        const more = await fetchInvoices(token,role,'' ,n,100);
        if(!more.items.length)break;
        rows.push(...more.items);
      }
      const ledger=await allPages('/ledger',token);
      if(request!==latest.current)return;
      setOnline(onlineRows.filter((p:any)=>p.phase!=='advance'));
      const byInvoice=new Map(ledger.map((entry:any)=>[entry.invoice_id,entry]));
      const displayed=rows;
      const active=docs.filter((d:any)=>!d.cancelled&&!d.final&&Number(d.due)>0);
      const due=displayed.filter(d=>Number(d.balance_due)>0);
      const archived=docs.filter((d:any)=>!active.includes(d));
      setAdvances(view==='advance'?active:archived);
      setSelected(old=>old?displayed.find(r=>r.invoice_id===old.invoice_id)??old:null);
      count([due.length,active.length,archived.length+displayed.filter(d=>!Number(d.balance_due)).length]);
      const today=new Date(Date.now()+21600000).toISOString().slice(0,10);
      const end=new Date(Date.now()+21600000+6*86400000).toISOString().slice(0,10);
      const totals=[0,0,0];
      for(const row of displayed){
        const amount=Number(row.balance_due);
        if(!(amount>0))continue;
        totals[0]+=amount;
        if(!row.due_date)continue;
        if(row.due_date<today) totals[2]+=Number(byInvoice.get(row.invoice_id)?.overdue_amount??amount);
        else if(row.due_date<=end) totals[1]+=amount;
      }
      setBalances(totals);
      setIssued(displayed.map(row=>row.supplier_order_id));
      setInvoices(displayed.filter(row=>(view==='due'?Number(row.balance_due)>0:!Number(row.balance_due))&&(!nextStatus||row.status===nextStatus)));
    } catch (e: any) {
      if(request===latest.current)setErr(e.message);
    }
  }

  const [query,search]=useState('');
  const match=(values:unknown[])=>values.join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
  const invoices=allBills.filter(row=>match([row.invoice_number,code(row.supplier_order_id),row.retailer_name,row.supplier_name,...row.items.map(p=>p.product_name)]));
  const advances=allAdvances.filter(row=>match([row.number,code(row.order_id),row.shop,row.supplier,...(row.lines||[]).map((p:any)=>p.name)]));
  const online=allOnline.filter(row=>match([code(row.order_id),row.shop,row.channel]));
  const [balances,setBalances]=useState<number[]>();
  async function loadOrders() {
    try {
      const prefix = role === 'retailer' ? '/retailer' : '/supplier';
      const rows = await allPages(prefix+"/orders",token);
      setDeliveredOrders(
        rows.filter((o: any) => o.delivery_stage === 'delivered_in_inspection')
      );
    } catch {
      setDeliveredOrders([]);
    }
  }

  async function loadUnmatched() {
    try {
      setUnmatched(await fetchUnmatchedPayments(token, role));
    } catch {
      setUnmatched([]);
    }
  }

  const loadFinance = useEffectEvent(() => {
    loadInvoices();
    loadOrders();
    if (role === 'supplier') loadUnmatched();
  });
  useEffect(() => {
    const initial = window.setTimeout(loadFinance, 0);
    const stop=watchFinance(()=>loadFinance());
    const refresh=()=>{loadFinance();setSelected(null)};
    window.addEventListener('section-read',refresh);
    return () => {stop();clearTimeout(initial);window.removeEventListener('section-read',refresh);};
  }, [token, role,status,view]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await action();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function openInvoice(invoiceId: number) {
    await run(async () => {
      await refreshSelected(await fetchInvoice(token, invoiceId));
      setSelectedPayments([]);
      if (role === 'supplier') await loadUnmatched();
    });
  }

  async function refreshSelected(invoice: InvoiceView) {
    setSelected(invoice);
    const updated = allBills.map((row) =>
      row.invoice_id === invoice.invoice_id ? invoice : row
    );
    setInvoices(updated);
    await loadInvoices();
  }

  async function applyAdjustment() {
    if (!selected || !returnCaseId) return;
    const invoiceId = selected.invoice_id;
    await run(async () => {
      const invoice = await applyInvoiceAdjustment(token, invoiceId, Number(returnCaseId));
      await refreshSelected(invoice);
      setReturnCaseId('');
      setMsg(t('Return case #{} was applied to {}.',returnCaseId,invoice.invoice_number));
      await loadInvoices();
    });
  }

  async function reconcile(paymentIds: number[]) {
    if (!selected) return;
    const invoiceId = selected.invoice_id;
    await run(async () => {
      const invoice = await reconcileInvoice(token, invoiceId, paymentIds);
      await refreshSelected(invoice);
      setSelectedPayments([]);
      setMsg(t('Payment reconciliation updated {}.',invoice.invoice_number));
      await Promise.all([loadInvoices(), loadUnmatched()]);
    });
  }

  async function issueReceipt(paymentId: number) {
    if (!selected) return;
    const invoiceId = selected.invoice_id;
    await run(async () => {
      const receipt = await issueInstalmentReceipt(token, invoiceId, paymentId);
      setMsg(t('Receipt {} issued for payment #{}.',receipt.receipt_number,paymentId));
      await refreshSelected(await fetchInvoice(token, invoiceId));
    });
  }

  function togglePayment(paymentId: number) {
    setSelectedPayments((current) =>
      current.includes(paymentId)
        ? current.filter((id) => id !== paymentId)
        : [...current, paymentId]
    );
  }

  return (
    <div className="module-three space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-slate-900">
          {t('Invoices & payments')}
        </h2>
        <button
          onClick={() => {
            loadInvoices();
            loadOrders();
            if (role === 'supplier') loadUnmatched();
          }}
          className="px-3 py-1.5 text-xs bg-slate-100 hover:bg-slate-200 rounded-lg"
        >
          {t('Refresh')}
        </button>
      </div>

      {err && <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg">{err}</div>}
      {msg && <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm rounded-lg">{msg}</div>}

      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600">
        {t('Open an invoice to see payments or download a copy in English or Bangla.')}
      </div>

      {balances && <div className="pulse">{['Outstanding','Due in 7 days','Overdue'].map((label,i)=><div key={label} data-tone={balances[i]?['','amber','red'][i]:''}>{t(label)}<strong>{money(balances[i])}</strong></div>)}</div>}
      {view==='due'&&<CashDesk statement={statement}/>}
      <div className="flex flex-wrap gap-2" aria-label={t('Payment view')}>
        {([['due','Due payments'],['advance','Active advances'],['history','Payment history']] as const).map(([key,label])=>
          <button key={key} aria-pressed={view===key} onClick={()=>{search('');viewAs(key);setSelected(null);setStatus('');setInvoices([])}}
            className={`rounded-lg border px-4 py-2 text-sm font-semibold ${view===key?'bg-emerald-900 text-white':'bg-white text-emerald-900'}`}>
            {t(label)} · {counts[key==="due"?0:key==="advance"?1:2]}</button>)}
      </div>
      <input className="w-full border rounded-xl px-4 py-3 bg-white" type="search" value={query} onChange={e=>{search(e.target.value);setSelected(null)}} placeholder={t('Search by invoice, order, product or business')} aria-label={t('Search by invoice, order, product or business')}/>
      {view==='advance'&&!advances.length&&<p>{t('No advance payments yet.')}</p>}
      {view!=='due'&&advances.length>0&&<section className="bg-white rounded-xl p-4 border space-y-2">
        <h3 className="font-semibold">{t(view==='advance'?'Advance invoices':'Previous payments')}</h3>
        <div className="max-h-80 overflow-auto">{advances.map(a=><details className="advance-card" key={a.number}>
          <summary className="cursor-pointer">{a.number} · {role==='supplier'?a.shop:a.supplier} · {t(a.channel)} · {formatDate(a.at,lang)}
            <span className="flex flex-wrap gap-3 mt-1">
              <strong>{t(a.cancelled||a.final?'Paid':a.channel==='Cash'?(role==='supplier'?'Cash advance received':'Cash advance paid'):'Online payment held')} {money(a.paid)}</strong>
              <strong>{a.cancelled?t('Cancelled'):a.final?t('Final invoice')+' '+a.final:t('Remaining order balance')+' '+money(a.due)}</strong>
              <span>{t('Total')} {money(a.total)}</span>
            </span>
            <progress max={Math.max(1,Number(a.total))} value={Number(a.paid)} aria-label={t('Paid')}/>
          </summary>
          <OrderLink id={a.order_id}/>
          {a.lines.map((l:any,i:number)=><p key={i}>{l.name} {l.offer&&' · '+l.offer} · {l.pack} · {l.packs} × {Number(l.original)>Number(l.price)&&<del>{money(l.original)} </del>}{money(l.price)}</p>)}
          {a.lines.some((l:any)=>Number(l.original)>Number(l.price))&&<p className="font-semibold text-emerald-900">{t('Discount')} −{money(a.lines.reduce((v:number,l:any)=>v+(Number(l.original??l.price)-Number(l.price))*l.packs,0))}</p>}
          <p>{t('Balance at payment')} · {money(a.due)}</p>
          {!a.cancelled&&<div className="flex flex-wrap gap-2 mt-2">{['English','বাংলা'].map(l=>
            <button className="border rounded-lg px-3 py-2" key={l} onClick={()=>void run(async()=>{
              const {downloadAdvance}=await import('./billPdf');await downloadAdvance(a,l==='বাংলা');
            })} disabled={busy}>{l} PDF</button>)}</div>}
        </details>)}</div>
      </section>}
      {view==='history'&&role==='supplier' && status==="" && online.length>0 && <section className="bg-white p-4 rounded-xl border border-slate-200 space-y-2">
        <h3 className="font-semibold">{t('Online payments')}</h3>
        <p className="text-sm">{t('Held payments are released after delivery is confirmed.')}</p>
        <div className="max-h-64 overflow-auto">{online.map(p=><div key={p.id} className="flex flex-wrap justify-between gap-2 py-2 border-t text-sm">
          <div><OrderLink id={p.order_id}/> · {p.shop}<p>{formatDate(p.at,lang)} · {p.channel} · {t('Balance payment')}</p></div>
          <strong>{money(p.amount)} · {t(p.state)}</strong>
        </div>)}</div>
      </section>}
      {view!=='advance'&&<>
      {view==="due"&&status==="" && deliveredOrders.some(order=>!issued.includes(order.id)) && <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div>
          <h3 className="font-medium text-slate-800">{t('Awaiting delivery confirmation')}</h3>
          <p className="text-xs text-slate-500">
            {t('Final invoices are issued after delivery confirmation. Check each invoice for its payment deadline.')}
          </p>
        </div>

        {deliveredOrders.filter(order=>!issued.includes(order.id)).length === 0 ? (
          <p className="text-sm text-slate-500">
            {t('No delivered order is waiting for an invoice.')}
          </p>
        ) : (
          <div className="grid md:grid-cols-2 gap-2">
            {deliveredOrders.filter(order=>!issued.includes(order.id)).map((order) => (
              <div
                key={order.id}
                className="p-3 rounded-lg border border-slate-200 text-xs flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-semibold text-sm text-slate-900"><OrderLink id={order.id}/></div>
                  <div className="text-slate-500">
                    {order.items?.map((line:any)=>line.product_name).join(", ")} · {money(order.confirmed_total || 0)}
                  </div>
                </div>
                <button
                  disabled={busy}
                  onClick={() => openSummary(order.id)}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50"
                >
                  {t(role==='retailer'?'Review delivery':'View order')}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>}

      <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium text-slate-800">{t(view==='due'?'Due payments':'Final invoices')} ({invoices.length})</h3>
          <div className="flex gap-1 text-xs">
            {STATUS_FILTERS.filter(f=>view!=='due'||!['paid','overpaid'].includes(f.key)).map((filter) => (
              <button
                key={filter.key || 'all'}
                onClick={() => {
                  setStatus(filter.key);
                  setSelected(null);
                }}
                className={`px-2.5 py-1 rounded-lg ${
                  status === filter.key
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {t(filter.label)}
              </button>
            ))}
          </div>
        </div>

        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500">{t(advances.length?'No final invoices for this filter.':'No invoices for this filter.')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">{t('Invoice')}</th>
                  <th className="py-2 pr-3">{t('Order')}</th>
                  <th className="py-2 pr-3">{t('Counterparty')}</th>
                  <th className="py-2 pr-3">{t('Net')}</th>
                  <th className="py-2 pr-3">{t('Paid')}</th>
                  <th className="py-2 pr-3">{t('Balance')}</th>
                  <th className="py-2 pr-3">{t('Due')}</th>
                  <th className="py-2 pr-3">{t('Status')}</th>
                  <th className="py-2 text-right">{t('Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((invoice) => (
                  <tr key={invoice.invoice_id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-slate-700"><OrderLink invoice id={invoice.supplier_order_id}>{invoice.invoice_number}</OrderLink></td>
                    <td className="py-2.5 pr-3"><OrderLink id={invoice.supplier_order_id}/></td>
                    <td className="py-2.5 pr-3">
                      {role === 'retailer' ? invoice.supplier_name : invoice.retailer_name}
                    </td>
                    <td className="py-2.5 pr-3">{money(invoice.net_total)}</td>
                    <td className="py-2.5 pr-3">{money(invoice.paid_amount)}</td>
                    <td className="py-2.5 pr-3 font-semibold">{money(invoice.balance_due)}</td>
                    <td className="py-2.5 pr-3">{Number(invoice.balance_due)>0?formatDate(invoice.due_date,lang):t('Paid in full')}</td>
                    <td className="py-2.5 pr-3">
                      <span className={`px-2 py-0.5 rounded font-medium ${STATUS_STYLE[invoice.status]}`}>
                        {t(STATUS_FILTERS.find(f=>f.key===invoice.status)!.label)}
                      </span>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        onClick={() => openSummary(invoice.supplier_order_id)}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 rounded"
                      >
                        {t(role==='retailer'&&Number(invoice.balance_due)>0?'Pay now':'View details')}
                      </button>
                      <button type="button" className="ml-2 underline" onClick={()=>openInvoice(invoice.invoice_id)}>{t(Number(invoice.paid_amount)>0?'View receipt':'Accounting records')}</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      </>}
      {selected && (
        <div className="bg-white p-5 rounded-xl border border-slate-200 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-medium text-slate-900">
                {t('Accounting records')} · {selected.invoice_number}{' '}
                <span className={`ml-2 px-2 py-0.5 rounded text-xs font-medium ${STATUS_STYLE[selected.status]}`}>
                  {t(STATUS_FILTERS.find(f=>f.key===selected.status)?.label||selected.status)}
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                {code(selected.supplier_order_id)} • {t('Issued')} {formatDate(selected.issued_at,lang)} • {Number(selected.balance_due)>0?t('Due')+' '+formatDate(selected.due_date,lang):t('Paid in full')}
              </p>
            </div>
            <div className="flex gap-2">
              <button className="desk-primary" onClick={()=>openSummary(selected.supplier_order_id)}>English / বাংলা PDF</button>
              <button
                onClick={() => setSelected(null)}
                className="px-3 py-1.5 bg-slate-100 text-slate-700 text-xs rounded-lg"
              >
                {t('Close')}
              </button>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-700">{t('Supplier')}</div>
              <div className="text-slate-900">{selected.supplier_name}</div>
              <div className="text-slate-500">{selected.supplier_address || '—'}</div>
              <div className="text-slate-500">TIN: {selected.supplier_tin || '—'}</div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="font-semibold text-slate-700">{t('Retailer')}</div>
              <div className="text-slate-900">{selected.retailer_name}</div>
              <div className="text-slate-500">{selected.retailer_address || '—'}</div>
              <div className="text-slate-500">Area: {selected.retailer_area || 'Unknown'}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs">
            {[
              ['Gross', selected.gross_amount],
              ['Discount', selected.discount_amount],
              ['Adjustments', selected.adjustment_total],
              ['Corrections', selected.quantity_correction_total || '0'],
              ['Net total', selected.net_total],
              ['Refunded', selected.adjustments.reduce((s,a)=>s+Number(a.refund_amount||0),Number(selected.shortage_refund||0)).toFixed(2)],
              ['Net paid', selected.paid_amount],
              ['Balance due', selected.balance_due],
            ].filter(([label,value])=>Number(value)||['Net total','Balance due'].includes(String(label))).map(([label, value]) => (
              <div key={label} className="p-2.5 rounded-lg border border-slate-200">
                <div className="text-slate-500">{t(String(label))}</div>
                <div className="font-semibold text-slate-900">{money(value)}</div>
              </div>
            ))}
          </div>

          <div>
            <h4 className="text-sm font-medium text-slate-800 mb-2">{t('Invoice lines')}</h4>
            {selected.items.length === 0 ? (
              <p className="text-xs text-slate-500">{t('No receipted lines.')}</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">{t('Product')}</th>
                    <th className="py-2 pr-3">{t('Pack')}</th>
                    <th className="py-2 pr-3">{t('Units')}</th>
                    <th className="py-2 pr-3">{t('List price')}</th>
                    <th className="py-2 pr-3">{t('Unit price')}</th>
                    <th className="py-2 pr-3">{t('Discount')}</th>
                    <th className="py-2 text-right">{t('Line total')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2 pr-3">
                        {item.product_name}
                        {item.is_replacement && (
                          <span className="ml-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 text-[10px]">
                            {t('replacement')}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3">{item.pack_label} / {item.pack_size}</td>
                      <td className="py-2 pr-3">{item.received_units}</td>
                      <td className="py-2 pr-3">{money(item.list_pack_price)}</td>
                      <td className="py-2 pr-3">{Number(item.discount_amount)>0&&<del className="block">{money(item.list_pack_price)}</del>}{money(item.unit_pack_price)}</td>
                      <td className="py-2 pr-3">{Number(item.discount_amount)>0?'−'+money(item.discount_amount):'—'}</td>
                      <td className="py-2 text-right font-semibold">{money(item.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div>
            <h4 className="text-sm font-medium text-slate-800 mb-2">{t('Return adjustments')}</h4>
            {selected.adjustments.length === 0 ? (
              <p className="text-xs text-slate-500">{t('No return adjustment applied.')}</p>
            ) : (
              <div className="space-y-1.5">
                {selected.adjustments.map((row) => (
                  <div
                    key={row.id}
                    className="p-2 rounded border border-slate-200 text-xs flex justify-between"
                  >
                    <span>
                      {t('Case #')}{row.return_case_id} • {t(row.adjustment_type)} •{' '}
                      {row.return_settlement_reference || '—'}
                      {row.refund_method&&<span className="block text-emerald-900">{Number(row.refund_amount)>0?
                        t('Refunded')+' · '+row.refund_method+' · '+money(String(row.refund_amount)):t('Applied to balance due')}</span>}
                    </span>
                    <span className="font-semibold">-{money(row.amount)}</span>
                  </div>
                ))}
              </div>
            )}
            {role === 'supplier' && (
              <div className="flex flex-wrap items-end gap-2 mt-2 text-xs">
                <label className="flex flex-col gap-1">
                  <span className="text-slate-600">{t('Completed return case ID')}</span>
                  <input
                    type="number"
                    min={1}
                    value={returnCaseId}
                    onChange={(e) => setReturnCaseId(e.target.value)}
                    className="px-2 py-1.5 border border-slate-300 rounded-lg"
                  />
                </label>
                <button
                  disabled={busy || !returnCaseId}
                  onClick={applyAdjustment}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50"
                >
                  {t('Apply refund / credit note')}
                </button>
              </div>
            )}
          </div>

          <div>
            <h4 className="text-sm font-medium text-slate-800 mb-2">{t('Payments')}</h4>
            {selected.payments.length === 0 ? (
              <p className="text-xs text-slate-500">{t('No payment linked to this invoice.')}</p>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">{t('Reference')}</th>
                    <th className="py-2 pr-3">{t('Provider')}</th>
                    <th className="py-2 pr-3">{t('Phase')}</th>
                    <th className="py-2 pr-3">{t('Amount')}</th>
                    <th className="py-2 pr-3">{t('Confirmation')}</th>
                    <th className="py-2 pr-3">{t('Receipt')}</th>
                    <th className="py-2 text-right">{t('Action')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selected.payments.map((payment) => {
                    const live = !payment.is_test && payment.confirmation_status === 'verified';
                    return (
                      <tr key={payment.id} className={payment.is_test ? 'bg-amber-50/40' : ''}>
                        <td className="py-2 pr-3 font-mono">{payment.payment_reference.replace(/^SIM-/,'PAY-')}</td>
                        <td className="py-2 pr-3">{payment.provider==='lenden-simulator'?t('Online'):payment.provider}</td>
                        <td className="py-2 pr-3">{t(payment.payment_phase)}</td>
                        <td className="py-2 pr-3">{money(payment.amount)}</td>
                        <td className="py-2 pr-3">
                          {payment.is_test ? (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                              {t(payment.reconciled_at?'Released':'Pending')}
                            </span>
                          ) : (
                            <span
                              className={`px-2 py-0.5 rounded ${
                                live
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {t(payment.confirmation_status)}
                            </span>
                          )}
                        </td>
                        <td className="py-2 pr-3 text-slate-500">{payment.receipt_number || '—'}</td>
                        <td className="py-2 text-right">
                          {live && !payment.receipt_number && (
                            <button
                              disabled={busy}
                              onClick={() => issueReceipt(payment.id)}
                              className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded disabled:opacity-50"
                            >
                              {t('Issue receipt')}
                            </button>
                          )}
                          {live && payment.receipt_number && (
                            <button
                              disabled={busy}
                              onClick={() =>
                                run(async () =>
                                  savePdf(
                                    await downloadReceiptPdf(
                                      token,
                                      selected.invoice_id,
                                      payment.id,
                                      payment.receipt_number as string
                                    )
                                  )
                                )
                              }
                              className="px-2.5 py-1 bg-slate-800 text-white rounded disabled:opacity-50"
                            >
                              {t('Receipt PDF')}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {role === 'supplier' && (
            <div className="border-t border-slate-200 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-medium text-slate-800">
                    {t('Unmatched verified payments')} ({unmatched.length})
                  </h4>
                  <p className="text-xs text-slate-500">
                    {t('Only unmatched transactions appear here.')}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    disabled={busy || selectedPayments.length === 0}
                    onClick={() => reconcile(selectedPayments)}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs rounded-lg disabled:opacity-50"
                  >
                    {t('Link selected')}
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => reconcile([])}
                    className="px-3 py-1.5 bg-slate-800 text-white text-xs rounded-lg disabled:opacity-50"
                  >
                    {t('Auto-reconcile by order')}
                  </button>
                </div>
              </div>
              {unmatched.length === 0 ? (
                <p className="text-xs text-slate-500">{t('No verified payment is waiting for an invoice.')}</p>
              ) : (
                <div className="space-y-1.5">
                  {unmatched.map((payment) => (
                    <label
                      key={payment.id}
                      className="flex items-center justify-between gap-2 p-2 rounded border border-slate-200 text-xs"
                    >
                      <span className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={selectedPayments.includes(payment.id)}
                          onChange={() => togglePayment(payment.id)}
                        />
                        <span className="font-mono">{payment.payment_reference.replace(/^SIM-/,'PAY-')}</span>
                        <span className="text-slate-500">
                          {payment.provider==='lenden-simulator'?t('Online'):payment.provider} • {t(payment.payment_phase)} •{' '}
                          {payment.supplier_order_id ? code(payment.supplier_order_id) : t('No order')}
                        </span>
                      </span>
                      <span className="font-semibold">{money(payment.amount)}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
