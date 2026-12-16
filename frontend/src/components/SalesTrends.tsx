import {useLocale} from '../locale';
import type {CampaignProduct} from './Campaigns';
import {useState} from 'react';
import type {AreaDemandBucket as Area,DemandFilterOptions} from '../api';
import {downloadCsv} from './workspaceTools';
import './campaigns.css';

import {day,range,growth} from './salesDates';
export function Presets({onChange}:{onChange:(opts:DemandFilterOptions)=>void}){
  const {t}=useLocale();
  return <div className="period-choices">{[[1,'Today'],[7,'Last 7 days'],[30,'Last 30 days'],[90,'Last 90 days'],[0,'This month']].map(([n,label])=>
    <button key={label} type="button" onClick={()=>onChange(range(Number(n)))}>{t(String(label))}</button>)}</div>
}
const colours=['#13533c','#bb5c1c','#4263a1'];
export function SalesTrends({active,areas,filters,products}:{active:Area;areas:Area[];filters:DemandFilterOptions;products:CampaignProduct[]}){
  const {t}=useLocale();
  const [now]=useState(()=>Date.now());
  const live=products.filter(p=>(!filters.product_id||p.id===Number(filters.product_id))&&
    (!filters.brand_id||p.brand_id===Number(filters.brand_id))&&(!filters.category||filters.category===p.category))
    .flatMap(p=>p.offers).filter(o=>Date.parse(o.expires_at)>now&&(!o.starts_at||Date.parse(o.starts_at)<=now));
  const countOffers=(a:Area)=>live.filter(o=>!o.target_areas.length||o.target_areas.includes(a.area)).length;
  const [compare,setCompare]=useState<string[]>([]);
  const [hover,setHover]=useState<number>();
  const rows=[active,...areas.filter(a=>compare.includes(a.area)&&a.area!==active.area)];
  const start=Date.parse(filters.start_date||''),end=Date.parse(filters.end_date||'');
  const count=(end-start)/day+1;
  const dates=Array.from({length:count<=366?count:0},(_,i)=>new Date(start+i*day).toISOString().slice(0,10));
  const maximum=Math.ceil(Math.max(1,...rows.flatMap(a=>Object.values(a.daily||{})))/2)*2;
  const x=(i:number)=>dates.length===1?350:8+684*i/(dates.length-1);
  const y=(n:number)=>151-140*n/maximum;
  const index=Math.min(hover??(dates.length-1),dates.length-1);
  const date=dates[index];
  const units=active.total_units_sold||0;
  const prior=active.previous_units;
  const rank=areas.indexOf(active)+1;
  const average=units/(active.distinct_shop_count||1);
  const best=[...areas].sort((a,b)=>(b.total_units_sold||0)/(b.distinct_shop_count||1)-(a.total_units_sold||0)/(a.distinct_shop_count||1))[0];
  const percent=(a:Area)=>(a.total_units_sold||0)/(a.previous_units||1);
  const leaders=areas.filter(a=>a.previous_units&&percent(a)>1).sort((a,b)=>percent(b)-percent(a));
  const leader=leaders[0];
  return <section className="insight-box">
    <header><h3>{t('Sales trends')}</h3><button className="outline-act" onClick={()=>downloadCsv('area-sales',rows.map(a=>({
      Area:a.area,From:filters.start_date||'',To:filters.end_date||'',Units:a.total_units_sold,Shops:a.distinct_shop_count,
      Units_per_shop:((a.total_units_sold||0)/(a.distinct_shop_count||1)).toFixed(1),Live_offers:countOffers(a),Previous_units:a.previous_units,Change:growth(a.total_units_sold,a.previous_units)
    })))}>{t('Export CSV')}</button></header>
    <p className="sales-insight"><b>{active.area}</b> {t('ranks {} of {} by volume, averaging {} units per shop.',rank,areas.length,average.toFixed(1))}{' '}
      {prior===units?t('Sales were unchanged.'):prior?t(units>=prior?'Sales rose {}% from the previous period.':'Sales fell {}% from the previous period.',Math.abs((units-prior)*100/prior).toFixed(1)):''}{' '}
      {prior && units<prior*.9?t('Check availability before offering a discount.'):best===active?t('This area also leads in units per shop.'):t('{} leads in units per shop.',best.area)}
      {leader && leader!==active && ' '+t('{} has the fastest growth at {}.',leader.area,growth(leader.total_units_sold,leader.previous_units))}</p>
    <div className="compare-row">
      <select aria-label={t('Compare area')} disabled={rows.length>=3} value="" onChange={e=>{if(e.target.value)setCompare([...rows.slice(1).map(r=>r.area),e.target.value])}}>
        <option value="">+ {t('Compare area')}</option>{areas.filter(a=>!rows.includes(a)).map(a=><option key={a.area}>{a.area}</option>)}
      </select>
      {rows.map((a,i)=><button key={a.area} disabled={!i} style={{opacity:1,color:colours[i]}} onClick={()=>setCompare(compare.filter(n=>n!==a.area))}>
        ● {a.area} {date && (a.daily?.[date]??'—')} {i>0?' ×':''}</button>)}
    </div>
    {dates.length>0?<><div className="sales-plot">
      <svg viewBox="-36 0 736 160" role="img" aria-label={t('Daily sales by area')} onPointerMove={e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        setHover(Math.max(0,Math.min(dates.length-1,Math.round(((e.clientX-rect.left)*736/rect.width-44)/684*(dates.length-1)))));
      }}>
        {[0,.5,1].map(n=><g key={n}><text x="1" y={y(n*maximum)+4} fontSize="12" textAnchor="end" fill="#425f51">{n*maximum}</text><line x1="8" x2="692" y1={y(n*maximum)} y2={y(n*maximum)} stroke="#d6dfd3"/></g>)}
        <line x1={x(index)} x2={x(index)} y1="4" y2="152" stroke="#718074" strokeDasharray="4 4"/>
        {rows.map((a,k)=><g key={a.area} fill={colours[k]}>
          <path stroke={colours[k]} strokeWidth="2.5" fill="none" d={dates.map((d,i)=>a.daily?.[d]==null?'':(a.daily?.[dates[i-1]]==null?'M':'L')+x(i)+' '+y(a.daily[d])).join(' ')}/>
          {dates.map((d,i)=>a.daily?.[d]!=null&&<circle key={d} cx={x(i)} cy={y(a.daily[d])} r={i===index?5:2}><title>{a.area} · {d} · {a.daily[d]} units</title></circle>)}
        </g>)}
      </svg>
      <div><span>{dates[0]}</span><b>{date} · units</b><span>{dates.at(-1)}</span></div>
      <input type="range" aria-label={t('Inspect day')} min="0" max={dates.length-1} value={index} onChange={e=>setHover(+e.target.value)}/>
    </div><p>{t('Daily totals require two shops. Gaps indicate unavailable data. Changes compare with {} to {}.',new Date(start-count*day).toISOString().slice(0,10),new Date(start-day).toISOString().slice(0,10))}</p></>:<p>{t('Choose both dates within a 366-day period to see trends.')}</p>}
    <div className="sales-scroll"><table><thead><tr>{['Area','Units','Shops','Per shop','Previous','Change','Live offers'].map(label=><th key={label}>{t(label)}</th>)}</tr></thead>
      <tbody>{rows.map(a=><tr key={a.area}><th>{a.area}</th><td>{a.total_units_sold}</td><td>{a.distinct_shop_count}</td><td>{((a.total_units_sold||0)/(a.distinct_shop_count||1)).toFixed(1)}</td><td>{a.previous_units??'—'}</td><td>{growth(a.total_units_sold,a.previous_units)}</td><td>{countOffers(a)}</td></tr>)}</tbody>
    </table></div>
  </section>
}
