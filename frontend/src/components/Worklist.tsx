import { Download, RefreshCw, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocale } from '../locale';
import { downloadCsv } from './workspaceTools';

type Props={
  summary?:ReactNode; empty?:boolean; title:string; hint:string; query:string; search:(v:string)=>void;
  filter:string; choose:(v:string)=>void; filters:[string,string,number][];
  sort:string; order:(v:string)=>void; sorts:[string,string][];
  rows:Record<string,unknown>[]; refresh:()=>void; children?:ReactNode;
};

export function Worklist({summary,empty,title,hint,query,search,filter,choose,filters,sort,order,sorts,rows,refresh,children}:Props){
  const {t}=useLocale();
  return <>
    <div className="desk-heading">
      <h2>{t(title)}</h2>
      <div>
        <button type="button" onClick={refresh}><RefreshCw size={15}/>{t('Refresh')}</button>
        {!empty && <button type="button" className="desk-primary" disabled={!rows.length}
          onClick={()=>downloadCsv(title.toLowerCase().replaceAll(' ','-'),rows)}>
          <Download size={16}/>{t('Export CSV')}
        </button>}
      </div>
    </div>
    {summary}
    {!empty&&<div className="worklist">
      <div className="desk-filters" role="group" aria-label={t('Filter results')}>
        {filters.map(([id,label,count])=><button type="button" key={id} aria-pressed={id===filter}
          onClick={()=>choose(id)}>{t(label).replaceAll("_"," ").replace(/^[a-z]/,c=>c.toUpperCase())} <span>{count}</span></button>)}
      </div>
      <div className="desk-tools">
        <label><Search size={17}/><input type="search" placeholder={t(hint)} aria-label={t(hint)}
          value={query} onChange={e=>search(e.target.value)}/></label>
        {children}
        <select value={sort} aria-label={t('Sort by')} onChange={e=>order(e.target.value)}>
          {sorts.map(([key,label])=><option value={key} key={key}>{t(label)}</option>)}
        </select>
      </div>
      <small role="status">{t('{} shown · CSV includes these results',rows.length)}</small>
    </div>}
  </>;
}
