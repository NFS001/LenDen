export const day=86400000;
export function localDate(offset=0,now=Date.now()){
  return new Date(now+6*3600000+offset*day).toISOString().slice(0,10)
}
export function range(days:number){
  const end_date=localDate();
  return {start_date:days?localDate(1-days):end_date.slice(0,8)+'01',end_date}
}
export function growth(now:number|null,prior?:number|null){
  if(!prior||now==null)return '—';
  const pct=(now-prior)*100/prior;
  return (pct>0?'+':'')+pct.toFixed(1)+'%';
}
