import type {Translate} from '../locale';

const names:Record<string,string>={
  open:'Open case', resolved:'Resolved', escalated:'Under admin review',
  pending:'Pending', approved:'Approved', handed_over:'Handed over',
  rejected:'Rejected', completed:'Completed', refund:'Refund',
  replacement:'Replacement', credit_note:'Credit note',
};

export function caseLabel(value:string,t:Translate){
  return value ? t(names[value] || value).replaceAll('_',' ') : '—';
}
