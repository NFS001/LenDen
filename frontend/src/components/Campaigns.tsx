import {useEffect,useRef,useState} from 'react';
import {apiRequest} from '../api';
import {localDate,growth} from './salesDates';
import {useLocale} from '../locale';

type Offer={fixed_price?:string|null;id:number;code:string;label:string;percent_off:string;minimum_packs:number;target_areas:string[];starts_at:string|null;expires_at:string};
export type CampaignProduct={price_per_pack?:number|string;id:number;name:string;category:string;brand_id:number;offers:Offer[]};
type Props={products:CampaignProduct[];token:string;initial?:string;area?:string;refresh:()=>Promise<void>};
const status=(o:Offer)=>Date.parse(o.expires_at)<=Date.now()?'Ended':o.starts_at&&Date.parse(o.starts_at)>Date.now()?'Scheduled':'Active';
const format=(s:string)=>new Date(s).toLocaleDateString('en-GB',{timeZone:'Asia/Dhaka',day:'numeric',month:'short',year:'numeric'});

export function OfferForm({products,token,initial,area,refresh}:Props){
  const {t}=useLocale();
  const [id,setId]=useState(initial||String(products[0]?.id||''));
  const [targets,setTargets]=useState<string[]>(area?[area]:[]);
  const [choices,setChoices]=useState<string[]>([]);
  const [editing,edit]=useState<Offer>();
  const [draft,setDraft]=useState<{code?:string;title?:string;discount:string;packs:string;variant:number}>({discount:'10',packs:'4',variant:0});
  const [busy,setBusy]=useState(false);
  const [error,fail]=useState('');
  const [notice,say]=useState('');
  const [revision,reset]=useState(0);
  const product=products.find(p=>String(p.id)===id);
  const [fixed,setFixed]=useState('');
  const percent=fixed&&Number(product?.price_per_pack)>0?Math.max(.01,Number((100*(1-Number(fixed)/Number(product?.price_per_pack))).toFixed(2))):Number(draft.discount)||0;
  const where=targets.length===1?targets[0]:targets.length?'Selected areas':'All areas';
  const short=(s:string)=>s.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,16);
  const region=targets.length===1?short(where):targets.length?'LOCAL':'ALL';
  const item=product?.name||'Product';
  const prefix=short(item.split(' ').slice(0,2).join(''))||'SAVE';
  const suffix=String(percent).replace('.','P');
  const reserved=new Set(product?.offers.filter(o=>o.id!==editing?.id).map(o=>o.code.trim().toUpperCase()));
  function suggest(base:string){
    let code=base;
    for(let i=2;reserved.has(code);i++)code=base+'-'+i;
    return code;
  }
  const examples=[region,prefix,prefix+'-'+region].map(s=>suggest(s+suffix));
  const place=targets.length===1?' in '+where:targets.length?' in selected areas':'';
  const titles=[`Save ${percent}% on ${item}${place}`,`Buy ${draft.packs} packs and save ${percent}%${place}`,`${where} · ${percent}% off ${item}`].map(v=>v.slice(0,100));
  const code=draft.code??examples[draft.variant];
  const title=draft.title??titles[draft.variant];
  const duplicate=reserved.has(code.trim().toUpperCase());
  const started=!!editing && status(editing)!=='Scheduled';
  const locked=started && !!editing.target_areas.length;
  useEffect(()=>{
    apiRequest('/locations/neighbourhoods').then(data=>setChoices(Object.keys(data))).catch(e=>fail(e.message));
  },[]);
  function start(o?:Offer){
    setFixed(o?.fixed_price??'');
    setDraft({code:o?.code,title:o?.label,discount:String(o?.percent_off??10),packs:String(o?.minimum_packs??4),variant:0});
    edit(o);setTargets(o?.target_areas|| (area?[area]:[]));fail('');say('');reset(n=>n+1);
  }
  async function send(path:string,method:string,body?:object){
    setBusy(true);fail('');say('');
    try{
      await apiRequest('/supplier/products/'+id+'/promotions'+path,{token,method,body:body&&JSON.stringify(body)});
      await refresh();start();say(method==='DELETE'?'Offer stopped.':method==='PUT'?'Offer updated.':'Offer saved.');
    }catch(e:any){fail(e.message)}finally{setBusy(false)}
  }
  function submit(event:React.FormEvent<HTMLFormElement>){
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const begin=String(form.get('begin'));
    const expiry=String(form.get('expiry'));
    if(duplicate){fail('This code is already used on this product.');return}
    if(!started&&begin>expiry){fail('Choose an end date on or after the start date.');return}
    if(targets.some(a=>!choices.includes(a))){fail('Choose a supported neighbourhood or all areas.');return}
    const unchangedStart=editing?.starts_at && localDate(0,Date.parse(editing.starts_at))===begin;
    const fields=locked?{code:editing.code,label:editing.label,minimum_packs:editing.minimum_packs,percent_off:editing.percent_off}:{
      code:form.get('code'),label:form.get('label'),minimum_packs:Number(form.get('packs')),percent_off:percent,fixed_price:fixed||null,
      starts_at:started?editing.starts_at:unchangedStart?editing.starts_at:begin+'T00:00:00+06:00'
    };
    void send(editing?'/'+editing.id:'',editing?'PUT':'POST',{...fields,target_areas:targets,
      expires_at:expiry+'T23:59:59.999+06:00'});
  }
  return <form data-draft id="supplier-promo-form" className="campaign-form" onSubmit={submit}>
    <label>{t('Product')}<select required value={id} onChange={e=>{setId(e.target.value);if(editing)start();else {say('');fail('')}}}>
      <option value="">{t('Select product')}</option>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    {!area&&product?.offers.map(o=><div className="existing-offer" key={o.id}>
      <span>{o.label} · {o.fixed_price!=null?'৳'+o.fixed_price:Number(o.percent_off)+'%'} · {o.target_areas.join(', ')||t('All areas')} · {t(status(o))}</span>
      {!(o.target_areas.length && status(o)==='Ended')&&<>
      <button type="button" disabled={busy} onClick={()=>start(o)}>{t('Edit')}</button>
      <button type="button" disabled={busy} onClick={()=>{if(confirm(t('Remove this offer?')))void send('/'+o.id,'DELETE')}}>{o.target_areas.length&&status(o)==='Active'?t('End offer'):t('Remove')}</button></>}
    </div>)}
    <div key={revision}>
      <fieldset disabled={locked||busy}>
        <legend>{t('Eligible shops')}</legend>
        <div className="target-list">
          <button type="button" aria-pressed={!targets.length} onClick={()=>setTargets([])}>{t('All areas')}</button>
          {choices.map(a=><button key={a} type="button" disabled={started} aria-pressed={targets.includes(a)}
            onClick={()=>setTargets(old=>old.includes(a)?(old.length===1?old:old.filter(x=>x!==a)):[...old,a])}>{a}</button>)}
        </div>
        {started&&!locked&&<p>{t('Create a new promotion to target a different area.')}</p>}
        <div className="campaign-fields">
          <label>{t('Fixed pack price (optional)')}<input value={fixed} type="number" min="0.01" step=".01" max={product?.price_per_pack?Number(product.price_per_pack)-.01:undefined} onChange={e=>setFixed(e.target.value)}/></label>
          <label>{t('Discount')} (%)<input disabled={!!fixed} required name="discount" type="number" min=".01" max="100" step=".01" value={fixed?percent:draft.discount} onChange={e=>setDraft({...draft,discount:e.target.value})}/></label>
          <label>{t('Minimum packs')}<input required name="packs" type="number" min="1" value={draft.packs} onChange={e=>setDraft({...draft,packs:e.target.value})}/></label>
        </div>
        <div className="offer-copy">
          <label>{t('Offer code')}<input required name="code" placeholder={t('Code')} maxLength={64} value={code} onChange={e=>setDraft({...draft,code:e.target.value})}/></label>
          <p>{t('Tracks this promotion. The discount applies automatically.')}</p>
          {duplicate&&<p role="alert">{t('Choose another code for this product.')}</p>}
          {!locked&&<div className="target-list">{examples.map((v,i)=><button type="button" key={i} onClick={()=>setDraft({...draft,code:v})}>{v}</button>)}</div>}
          <label>{t('Offer title')}<input required name="label" placeholder={t('Label')} maxLength={100} value={title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
          <p>{t('Shown to eligible retailers in the catalogue.')}</p>
          {!locked&&<details><summary>{t('Suggested titles')}</summary>{titles.map((v,i)=><button type="button" key={i} onClick={()=>setDraft({...draft,title:v})}>{v}</button>)}</details>}
          {!locked&&<button type="button" onClick={()=>setDraft({...draft,variant:(draft.variant+1)%3,code:undefined,title:undefined})}>↻ {t('Regenerate both fields')}</button>}
          <div className="offer-sample"><small>{t('Retailer preview')} · {where}</small><strong>{title}</strong><span>{draft.packs}+ packs · {percent}% off · {code}</span></div>
        </div>
      </fieldset>
      {locked&&<p>{t('Only the end date can change once an area campaign starts.')}</p>}
      <div className="campaign-fields">
        <label>{t('Starts · Dhaka')}<input required type="date" name="begin" disabled={started} min={editing?'':localDate()}
          defaultValue={editing?.starts_at?localDate(0,Date.parse(editing.starts_at)):localDate()}/></label>
        <label>{t('Ends · Dhaka')}<input required type="date" name="expiry" min={localDate()}
          defaultValue={editing?localDate(0,Date.parse(editing.expires_at)):localDate(30)}/></label>
      </div>
    </div>
    <p>{t('Applies to {}. Only the best eligible discount applies.',targets.join(', ')||t('All areas'))}</p>
    {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{t(notice)}</p>}
    <button className="publish-offer" disabled={busy||!product||!choices.length}>{editing?t('Save offer'):area?t('Publish offer'):t('Add Promotion')}</button>
    {editing&&<button type="button" onClick={()=>start()}>{t('Cancel Edit')}</button>}
  </form>
}

export function LaunchOffer(props:Props){
  const {t}=useLocale();
  const ref=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  return <><button className="publish-offer" onClick={()=>{setOpen(true);ref.current?.showModal()}}>{t('Create area offer')}</button>
    <dialog className="campaign-dialog" ref={ref} onClose={()=>setOpen(false)}>
      <header><h3>{t('New offer')} · {props.area}</h3><button onClick={()=>ref.current?.close()}>{t('Close')}</button></header>
      {open&&<OfferForm {...props}/>}
    </dialog></>
}

type Report={status:string;start:string;end:string;previous_start:string;participating_shops:number;packs_ordered:number;
  matched_areas:string[];units_before:number|null;units_during:number|null};
export function CampaignReport({products,token}:Pick<Props,'products'|'token'>){
  const {t}=useLocale();
  const offers=products.flatMap(p=>p.offers.filter(o=>o.starts_at).map(o=>({...o,product:p.name}))).sort((a,b)=>b.id-a.id);
  const [choice,setChoice]=useState(0);
  const selected=offers.find(o=>o.id===choice)||offers[0];
  const id=selected?.id;
  const [result,setReport]=useState<{id:number;data:Report}>();
  const report=result&&result.id===id?result.data:undefined;
  const [error,fail]=useState('');
  const [version,reload]=useState(0);
  useEffect(()=>{
    if(!id)return;
    let active=true;

    apiRequest('/supplier/analytics/campaigns/'+id,{token}).then(data=>{if(active){setReport({id,data});fail('')}}).catch(e=>{if(active)fail(e.message)});
    return ()=>{active=false};
  },[token,id,version]);
  return <section className="insight-box">
    <header><h3>{t('Campaign performance')}</h3>{selected&&<button className="outline-act" onClick={()=>reload(n=>n+1)}>{t('Refresh report')}</button>}</header>
    {!selected?<p>{t('Publish an offer to track orders and retail sales. Older offers without a recorded start date are excluded.')}</p>:<>
      <select aria-label={t('Campaign')} value={id} onChange={e=>setChoice(+e.target.value)}>
        {offers.map(o=><option key={o.id} value={o.id}>{o.product} · {o.code} · {t(status(o))}</option>)}
      </select>
      <p>{selected.target_areas.join(', ')||t('All areas')} · {format(selected.starts_at!)} – {format(selected.expires_at)} · {Number(selected.percent_off)}% off</p>
      {error&&<p role="alert">{error}</p>}
      {report?.status==='scheduled'?<p>{t('Results will appear after the start date.')}</p>:report?.start&&<>
        <div className="sales-overview"><div>{t('Ordering shops')}<b>{report.participating_shops}</b></div><div>{t('Packs ordered')}<b>{report.packs_ordered}</b></div>
          <div>{t('Retail units before')}<b>{report.units_before??'—'}</b></div><div>{t('Retail units during')}<b>{report.units_during??'—'}</b></div></div>
        <p>{t('Orders using this offer exclude cancellations and rejections. Retail sales compare equal periods from {} to {} and from launch to {}.',format(report.previous_start),format(report.start),format(report.end))}</p>
        {report.matched_areas.length?<p><b>{growth(report.units_during,report.units_before)} {t('observed change')}</b> · {report.matched_areas.join(', ')}. {t('Other factors may affect sales.')}</p>:<p>{t('Comparison needs two reporting shops per area in both periods.')}</p>}
      </>}
    </>}
  </section>
}
