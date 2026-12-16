import {useLocale} from '../locale';
import {useEffect,useRef,useState} from 'react';
import type {AreaDemandBucket} from '../api';
import type {Map as LeafletMap} from 'leaflet';
import {LocateFixed} from 'lucide-react';
import './areaSales.css';

function colour(n:number){
  return n>.8?'#105537':n>.6?'#679d39':n>.4?'#d8a217':n>.2?'#dd7627':'#bd4936';
}

type Props={areas:AreaDemandBucket[];selected:string;heat:boolean;setHeat:(on:boolean)=>void;onSelect:(row:AreaDemandBucket)=>void};

export function AreaMap({areas,selected,onSelect,heat,setHeat}:Props){
  const {t,lang}=useLocale();
  const unit=t('units');
  const host=useRef<HTMLDivElement>(null);
  const mapRef=useRef<LeafletMap|null>(null);
  const reset=useRef(()=>{});
  const [offline,setOffline]=useState(false);
  const current=useRef(selected);
  const select=useRef(onSelect);
  useEffect(()=>{select.current=onSelect},[onSelect]);
  const mapped=areas.filter(a=>a.centre && !a.suppressed);
  const available=mapped.length>0;
  useEffect(()=>{
    if(!available)return;
    let disposed=false;
    void Promise.all([import('leaflet'),import('leaflet/dist/leaflet.css')]).then(([L])=>{
      if(disposed||!host.current)return;
      const map=L.map(host.current,{trackResize:false,zoomAnimation:false,scrollWheelZoom:false,zoomSnap:.25});
      mapRef.current=map;
      const tile=L.tileLayer(import.meta.env.VITE_MAP_TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
        attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
      tile.on('tileerror',()=>{if(!disposed)setOffline(true)});
      const bounds=L.latLngBounds([]);
      const canvas=L.DomUtil.create('canvas','demand-glow',map.getPane('overlayPane'));
      function draw(){
        if(disposed)return;
        const size=map.getSize();
        canvas.width=size.x;canvas.height=size.y;
        L.DomUtil.setPosition(canvas,map.containerPointToLayerPoint([0,0]));
        const ctx=canvas.getContext('2d');
        if(!ctx)return;
        for(const row of areas){
          if(!row.centre||row.suppressed)continue;
          const {x,y}=map.latLngToContainerPoint(row.centre);
          const strength=row.intensity||0;
          const radius=28+strength*36;
          const shade=ctx.createRadialGradient(x,y,0,x,y,radius);
          shade.addColorStop(0,colour(strength)+'da');
          shade.addColorStop(.46,colour(strength)+'75');
          shade.addColorStop(1,colour(strength)+'00');
          ctx.fillStyle=shade;
          ctx.fillRect(x-radius,y-radius,radius*2,radius*2);
        }
      }
      for(const row of areas){
        if(!row.centre||row.suppressed)continue;
        bounds.extend(row.centre);
        const dot=document.createElement('span');
        dot.style.background=colour(row.intensity||0);
        dot.dataset.area=row.area;
        dot.classList.toggle('active',row.area===current.current);
        const title=row.area+' · '+row.total_units_sold?.toLocaleString(lang==='bn'?'bn-BD':'en-GB')+' '+unit;
        const tip=document.createElement('span');tip.textContent=title;
        L.marker(row.centre,{title,icon:L.divIcon({className:'sales-pin',html:dot,iconSize:[24,24]})})
          .addTo(map).bindTooltip(tip,{direction:'top'}).on('click',()=>select.current(row));
      }
      reset.current=()=>{map.fitBounds(bounds,{padding:[35,35],maxZoom:13,animate:false})};
      map.on('moveend resize',draw);
      reset.current();draw();
      const resize=new ResizeObserver(()=>{if(!disposed)map.invalidateSize({animate:false})});
      resize.observe(host.current);
      map.on('unload',()=>resize.disconnect());
    });
    return ()=>{disposed=true;mapRef.current?.off("moveend resize");mapRef.current?.remove();mapRef.current=null;reset.current=()=>{}};
  },[areas,available,unit,lang]);

  useEffect(()=>{
    current.current=selected;
    host.current?.querySelectorAll<HTMLElement>('.sales-pin span').forEach(dot=>dot.classList.toggle('active',dot.dataset.area===selected));
    const centre=areas.find(a=>a.area===selected)?.centre;
    if(centre && mapRef.current)mapRef.current.panInside(centre,{padding:[42,42]});
  },[selected,areas]);

  if(!available)return <p>{t('No mapped areas with enough sales yet.')}</p>;
  return <div className="sales-geo" data-heat={heat}>
    <div className="map-actions">
      {['Heatmap','Markers'].map((label,i)=><button key={label} aria-pressed={heat===(i===0)} onClick={()=>setHeat(i===0)}>{t(label)}</button>)}
      <button onClick={()=>reset.current()}><LocateFixed size={16}/> {t('Fit areas')}</button>
    </div>
    <div className="sales-map" aria-label={t('Area sales map')} ref={host}/>
    <div className="sales-key">{t('Low')} {[.1,.3,.5,.7,1].map(n=><i key={n} style={{background:colour(n)}}/>)} {t('High')} <span>{t('Relative units sold · Area centres')}</span></div>
    {offline && <small>{t('Some map tiles are unavailable. You can still select an area below.')}</small>}
  </div>;
}
