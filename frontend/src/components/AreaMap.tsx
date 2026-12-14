import {useEffect,useRef} from 'react';
import type {AreaDemandBucket} from '../api';

// Approximate public locality centres. Never derive positions from a shop pin.
const locations:Record<string,[number,number]>={
  dhaka:[23.81,90.41], mirpur:[23.807,90.368], gulshan:[23.792,90.416],
  dhanmondi:[23.747,90.375], banani:[23.794,90.404], uttara:[23.876,90.38],
  mohammadpur:[23.767,90.36], badda:[23.78,90.426], motijheel:[23.733,90.418],
  chattogram:[22.36,91.81], chittagong:[22.36,91.81], sylhet:[24.89,91.87],
  khulna:[22.84,89.54], rajshahi:[24.37,88.6], rangpur:[25.74,89.25],
  barishal:[22.7,90.35], gazipur:[24,90.42], narayanganj:[23.62,90.5],
  cumilla:[23.46,91.18], mymensingh:[24.75,90.41],
};
function point(area:AreaDemandBucket){
  const key=area.area.toLowerCase().split(',')[0].trim();
  return !area.suppressed && Object.hasOwn(locations,key)?locations[key]:null;
}

export function AreaMap({areas}:{areas:AreaDemandBucket[]}){
  const host=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    let disposed=false;
    let cleanup=()=>{};
    if(!host.current)return;
    void Promise.all([import('leaflet'),import('leaflet/dist/leaflet.css')]).then(([L])=>{
      if(disposed||!host.current)return;
      const map=L.map(host.current,{scrollWheelZoom:false});
      cleanup=()=>map.remove();
      L.tileLayer(import.meta.env.VITE_MAP_TILE_URL||'https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
        attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
      const bounds=L.latLngBounds([]);
      for(const area of areas){
        const coords=point(area);
        if(!coords)continue;
        bounds.extend(coords);
        const strength=area.intensity||0;
        const label=document.createElement('span');
        label.textContent=area.area+' · '+area.total_units_sold+' units';
        L.circleMarker(coords,{radius:9+strength*22,color:'#174d39',weight:1,
          fillColor:strength>.66?'#145439':strength>.33?'#71a65c':'#efd077',fillOpacity:.79})
          .addTo(map).bindTooltip(label);
      }
      if(bounds.isValid())map.fitBounds(bounds,{padding:[42,42],maxZoom:12});
    });
    return ()=>{disposed=true;cleanup()};
  },[areas]);
  return areas.some(point)?<figure>
    <div ref={host} style={{height:280,borderRadius:14,isolation:'isolate'}} aria-label="Area sales map"/>
    <figcaption className="text-xs mt-2">Larger, darker circles indicate higher sales. Approximate area centres only. Unmapped areas remain in the list.</figcaption>
  </figure>:null;
}
