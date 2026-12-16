import {ChevronDown} from 'lucide-react';
import {useLocale} from '../locale';
import {code,money} from './orderTools';
import {caseLabel} from './caseLabel';
import './cases.css';

type Case = {
  id?:number; complaint_id?:number; order_id:number; product_name?:string;
  quantity?:number; status:string; description?:string; created_at?:string;
  replies?:unknown[]; requested_remedy?:string; remedy?:string; refund_amount?:number;
};

export function CaseRow({row,isReturn,expanded,next,actionable,toggle}:{
  row:Case;isReturn?:boolean;expanded:boolean;next:string;actionable:boolean;toggle:()=>void;
}){
  const {t,lang}=useLocale();
  const locale=lang==='bn'?'bn-BD':'en-GB';
  // Older reports may contain only free text. Always preserve the full report in details.
  const [headline,issue,count]=(row.description||'').split(/ · (?:Requested remedy|কী সমাধান চান) · /)[0].split(' — ');
  const summary=[headline,issue,count].filter(Boolean).map(v=>{
    if(['Missing items','Damaged items'].includes(v))return t(v);
    if(/^\d+ units?$/.test(v))return Number.parseInt(v).toLocaleString(locale)+' '+t('units');
    return v;
  }).join(' · ');
  const date=new Date(row.created_at||'');
  const remedy=['pending','rejected'].includes(row.status)?row.requested_remedy:row.remedy||row.requested_remedy;
  return <button type="button" className="case-row" aria-expanded={expanded}
    aria-controls={expanded?(isReturn?'return-detail':'complaint-detail'):undefined}
    onClick={toggle}>
    <span className="case-subject">
      <strong>{isReturn?row.product_name||t('Return request'):summary||t('Complaint details')}</strong>
      <span>{isReturn?t('Case #')+row.id:t('Complaint #')+row.complaint_id} · {code(row.order_id)}
        {isReturn && <> · {row.quantity?.toLocaleString(locale)} {t('units')} · {caseLabel(remedy||'',t)}</>}
        {!isReturn && Number.isFinite(date.getTime()) && <> · {date.toLocaleDateString(locale,{day:'numeric',month:'short',year:'numeric',timeZone:'Asia/Dhaka'})}</>}
        {!!row.replies?.length && <> · {row.replies.length===1?t('1 reply'):t('{} replies',row.replies.length)}</>}
      </span>
    </span>
    <span className="case-progress">
      <span className="case-state" data-stage={row.status}>{caseLabel(row.status,t)}</span>
      {next!==row.status && <span data-action={actionable}>{caseLabel(next,t)}</span>}
      {Number(row.refund_amount)>0 && <span>{t('Refunded')} · {money(row.refund_amount,lang==='bn')}</span>}
    </span>
    <ChevronDown size={18} aria-hidden="true"/>
  </button>
}
