import { useEffect, useRef, useState } from 'react';
import type { Map as LeafletMap, Marker } from 'leaflet';
import { Check, Crosshair, ExternalLink, MapPin, Search, X } from 'lucide-react';
import { useLocale } from '../locale';
import { apiRequest } from '../api';
import './location.css';

export type Pin = {latitude: number; longitude: number};
type Place = Pin & {label: string};

function mapUrl({latitude,longitude}: Pin) {
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(latitude + ',' + longitude);
}

function coords(pin: Pin) {
  return pin.latitude.toFixed(6) + ', ' + pin.longitude.toFixed(6);
}

export function PinMap({pin, onPick, route}: {route?:Pin[]; pin: Pin | null; onPick?: (pin: Pin) => void}) {
  const {t} = useLocale();
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const [failed,setFailed] = useState(false);
  const [ready,setReady] = useState(false);
  const editable = Boolean(onPick);
  useEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    void Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([L]) => {
      if (!host.current || disposed) return;
      const m = L.map(host.current, {trackResize:false,zoomAnimation:false,scrollWheelZoom:false, zoomControl:false, attributionControl:false});
      map.current = m;
      L.control.zoom({position:'topright'}).addTo(m);
      L.control.attribution({prefix:false}).addTo(m);
      L.tileLayer(import.meta.env.VITE_MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom:19, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).on('tileerror',()=>{if (!disposed) setFailed(true);})
        .on('tileload',()=>{if (!disposed) setFailed(false);}).addTo(m);
      const point = L.marker([0,0],{draggable:editable, keyboard:false,
        icon:L.divIcon({className:'entrance-marker',iconSize:[32,40],iconAnchor:[16,38],html:'<span></span>'})});
      marker.current = point;
      observer = new ResizeObserver(()=>{if(!disposed)m.invalidateSize({animate:false})});
      observer.observe(host.current);
      setReady(true);
    }).catch(()=>{if (!disposed) setFailed(true);});
    return () => { disposed = true; observer?.disconnect(); map.current?.remove(); map.current=null; marker.current=null; };
  },[editable]);

  useEffect(()=>{
    const m=map.current, point=marker.current;
    if (!ready || !m || !point) return;
    if (route?.length) {
      let active=true;
      let remove=()=>{};
      void import('leaflet').then(L=>{
        if(!active)return;
        const points=route.map(p=>L.latLng(p.latitude,p.longitude));
        const layer=L.layerGroup().addTo(m);
        remove=()=>{m.removeLayer(layer);};
        m.fitBounds(L.latLngBounds(points),{padding:[35,35],maxZoom:17,animate:false});
        L.polyline(points,{color:'#14563d',dashArray:'6 5',weight:3}).addTo(layer);
        const labels=new Map<string,string[]>();
        points.forEach((p,i)=>{
          const key=p.lat+','+p.lng;
          const group=labels.get(key) ?? [];
          group.push(String(i+1));
          labels.set(key,group);
        });
        labels.forEach((group,key)=>{
          const [lat,lng]=key.split(',').map(Number);
          const label=group.length>3?group[0]+' +'+(group.length-1):group.join(' · ');
          L.marker([lat,lng],{keyboard:false,icon:L.divIcon({
            className:'route-dot',html:label,iconSize:[Math.max(26,label.length*7+12),26]
          })}).addTo(layer);
        });
      });
      return ()=>{active=false;remove();};
    }
    if (pin) {
      point.setLatLng([pin.latitude,pin.longitude]).addTo(m);
      m.setView(point.getLatLng(),Math.max(m.getZoom() || 0,17),{animate:false});
    } else {
      point.remove();
      m.setView([23.79,90.405],12,{animate:false});
    }
  },[ready,pin,route]);

  useEffect(()=>{
    const m=map.current, point=marker.current;
    if (!ready || !m || !point || !onPick) return;
    const select = ({lat,lng}:{lat:number;lng:number}) =>
      onPick({latitude:+lat.toFixed(6),longitude:+lng.toFixed(6)});
    m.on('click',e=>select(e.latlng.wrap()));
    point.on('dragend',()=>select(point.getLatLng().wrap()));
    return ()=>{m.off('click');point.off('dragend');};
  },[ready,onPick]);

  return <div className="pin-frame">
    <div ref={host} className="pin-map" role="region" aria-label={t('Location map')} />
    {failed && <p role="status">{t('Map unavailable. Use coordinates or GPS.')}</p>}
  </div>;
}

export function LocationPicker({value, onConfirm, onCancel}: {
  value:Pin|null; onConfirm:(pin:Pin)=>void; onCancel?:()=>void;
}) {
  const {t}=useLocale();
  const [draft,setDraft]=useState(value);
  const [query,setQuery]=useState('');
  const [results,setResults]=useState<Place[]>([]);
  const [notice,setNotice]=useState('');
  const [pending,setPending]=useState(false);
  const sequence=useRef(0);
  useEffect(()=>()=>{sequence.current++;},[]);
  function pick(pin: Pin) {
    sequence.current++;
    setPending(false);
    setDraft({latitude:pin.latitude,longitude:pin.longitude});
    setQuery('');
    setNotice('');
    setResults([]);
  }
  function locate(){
    if (!navigator.geolocation) return setNotice('Location unavailable. Tap the map instead.');
    const id=++sequence.current;
    setPending(true);
    setResults([]);
    setNotice('Finding your location…');
    navigator.geolocation.getCurrentPosition(({coords:c})=>{
      if(id!==sequence.current) return;
      pick({latitude:+c.latitude.toFixed(6),longitude:+c.longitude.toFixed(6)});
      setNotice('Check the pin and drag it to the entrance.');
    },()=>{
      if(id!==sequence.current) return;
      setPending(false);
      setNotice('Location unavailable. Tap the map instead.');
    },{enableHighAccuracy:true,timeout:10000});
  }
  async function search(){
    const q=query.trim().replace(/[০-৯]/g,d=>String(d.charCodeAt(0)-2534));
    const pair=q.match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
    if(pair && Math.abs(+pair[1])<=90 && Math.abs(+pair[2])<=180)
      return pick({latitude:+pair[1],longitude:+pair[2]});
    if(q.length<3 || /^[\s+.,\d-]+$/.test(q) || q.includes('://'))
      return setNotice('Enter a public place or valid latitude, longitude.');
    const id=++sequence.current;
    setPending(true);
    setResults([]);
    setNotice('Searching…');
    try{
      const places=await apiRequest<Place[]>('/locations/search?q='+encodeURIComponent(q));
      if(id!==sequence.current) return;
      setResults(places);
      setNotice(places.length?'':'No places found. Tap the map or use GPS.');
    }catch{
      if(id===sequence.current) setNotice('Search unavailable. Tap the map or use GPS.');
    }finally{if(id===sequence.current) setPending(false);}
  }
  return <div className="pin-picker">
    <div className="pin-search">
      <input aria-label={t('Find a public place')} maxLength={120} autoComplete="off"
        placeholder={t('Area, landmark or coordinates')} value={query}
        onChange={e=>{sequence.current++;setPending(false);setQuery(e.target.value);setResults([]);setNotice('');}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(!pending)void search();}}}/>
      <button type="button" aria-label={t('Find place')} disabled={pending || !query.trim()} onClick={search}><Search size={18}/></button>
    </div>
    {results.map(place=><button key={coords(place)+place.label} type="button" className="pin-result" onClick={()=>pick(place)}>{place.label}</button>)}
    <button type="button" className="pin-gps" disabled={pending} onClick={locate}><Crosshair size={17}/>{t('Use my current location')}</button>
    <PinMap pin={draft} onPick={pick}/>
    <p role="status">{t(notice || (draft?'Check the pin and drag it to the entrance.':'Tap the entrance on the map or paste coordinates from Google Maps.'))}</p>
    {draft && <a className="pin-coords" href={mapUrl(draft)} target="_blank" rel="noreferrer">{coords(draft)} <ExternalLink size={14}/></a>}
    <div className="pin-actions">
      <button type="button" className="pin-confirm" disabled={!draft || pending || !!query.trim()}
        onClick={()=>draft && onConfirm(draft)}><Check size={16}/>{t('Confirm shop entrance')}</button>
      {onCancel && <button type="button" aria-label={t('Cancel')} onClick={onCancel}><X size={17}/></button>}
    </div>
    <small>{t('Public place searches use OpenStreetMap. Keep private details out of search.')}</small>
  </div>;
}

export function SavedPin({pin}:{pin:Pin}) {
  const {t}=useLocale();
  return <a className="pin-coords" href={mapUrl(pin)} target="_blank" rel="noreferrer">
    <MapPin size={16}/>{coords(pin)}<ExternalLink size={14}/><span className="sr-only">{t('Open in Google Maps')}</span>
  </a>;
}
