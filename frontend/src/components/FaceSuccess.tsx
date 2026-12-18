import {CircleCheck} from 'lucide-react';
import {useLocale} from '../locale';

export function FaceSuccess(){
  const {t}=useLocale();
  return <div role="status" className="flex items-center gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
    <CircleCheck size={40} aria-hidden className="shrink-0 fill-emerald-700 text-white"/>
    <div><strong className="block text-base">{t('Face matched')}</strong>
      <span className="text-sm">{t('Your camera scan matched the uploaded portrait.')}</span></div>
  </div>;
}
