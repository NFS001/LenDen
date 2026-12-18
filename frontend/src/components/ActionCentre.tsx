import {useEffect,useState} from 'react';
import {ArrowUpRight, ListChecks} from 'lucide-react';
import {apiRequest} from '../api';
import {useLocale} from '../locale';
import {code,openSummary} from './orderTools';
import {watchFinance} from './financeRefresh';
import './actionCentre.css';

type Task={page:string;ref:number};
type Queue=Record<string,Task[]>;
type Health={id:number;issues:string[];held:string};

export function ActionCentre({token,admin,go}:{token:string;admin:boolean;go:(page:string,ref?:string)=>void}){
  const {t}=useLocale();
  const [groups,set]=useState<Queue>();
  const [failed,fail]=useState(false);
  const [selected,choose]=useState('');
  const [query,search]=useState('');
  useEffect(()=>{
    let live=true,running=false,again=false;
    async function update(){
      if(document.hidden)return;
      if(running){again=true;return}
      running=true;
      try{
        let queue:Queue={};
        if(admin){
          const rows=await apiRequest<Health[]>('/admin/payment-discrepancies',{token});
          for(const r of rows){
            for(const label of [...r.issues,...(Number(r.held)>0?['Awaiting settlement']:[])]){
              (queue[label]??=[]).push({page:'order',ref:r.id});
            }
          }
        }else queue=await apiRequest<Queue>('/workspace/actions',{token});
        if(live){set(queue);fail(false)}
      }catch{if(live)fail(true)}
      finally{running=false;if(live&&again){again=false;void update()}}
    }
    void update();
    const stop=watchFinance(update);
    return ()=>{live=false;stop()};
  },[token,admin]);
  function open(task:Task){
    if(task.page==='order')openSummary(task.ref);
    else go(task.page,String(task.ref));
  }
  if(!groups&&!failed)return null;
  const active=groups?.[selected]||[];
  const label=(task:Task)=>task.page==='inventory'?t('Stock item')+' #'+task.ref:
    task.page==='complaints'?t('Complaint')+' #'+task.ref:task.page==='returns'?t('Return')+' #'+task.ref:code(task.ref);
  return <section className="action-centre">
    <header><ListChecks size={18}/><h2>{t(admin?'System health':'Your next steps')}</h2>
      {admin&&<button onClick={()=>go('finance')}>{t('Review payments')} <ArrowUpRight size={14}/></button>}
    </header>
    {failed?<p role="status">{t('Could not refresh. Retrying…')}</p>:!Object.keys(groups||{}).length?<p>{t('No pending tasks')}</p>:null}
    <div className="task-options">
      {Object.entries(groups||{}).map(([key,items])=><button type="button" key={key} aria-expanded={active.length>0&&selected===key}
        onClick={()=>{search('');if(items.length===1)open(items[0]);else choose(selected===key?'':key)}}>
        <b>{items.length}</b>{t(key)}{items.length===1&&<ArrowUpRight size={14}/>}
      </button>)}
    </div>
    {active.length>1&&<div className="task-list">
      <input type="search" aria-label={t('Search by number')} placeholder={t('Search by number')} value={query} onChange={e=>search(e.target.value)}/>
      {active.filter(task=>label(task).toLowerCase().includes(query.trim().toLowerCase())).map(task=>
        <button key={task.page+task.ref} onClick={()=>open(task)}>{label(task)} <ArrowUpRight size={14}/></button>)}
    </div>}
  </section>
}
