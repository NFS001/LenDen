import { useEffect, useRef, useState } from 'react'
import { Brand } from "./Brand"
import { Code2, MessagesSquare, ListChecks, ShoppingBag, ZoomIn, X, ChevronDown, ArrowDown, ArrowUpRight, Globe2, MapPin, Store, Truck, Warehouse, ShieldCheck, Sunrise, ArrowUp } from 'lucide-react'
import { useLanguage } from './useLanguage'
import './landing.css'

const photos = [
  ['Bangladeshi grocery shop in Zinjira, Keraniganj', 'Marufish', '2.0'],
  ['Shopkeeper attending counter at Khulna market', 'TanvirSdq','4.0'],
  ['Kawran Bazar market 130','Wasiul Bahar','4.0'],
  ['Rickshaw on the road at night, Dhaka','Nasir Khan Saikat','3.0','JPG'],
  ['Man at retail grocery shop counter Khulna','TanvirSdq','4.0'],
  ['Village grocery store 2','5h4m6u','4.0'],
]

const sizes:Record<string,[number,number]>={
  basket:[732,376],reorder:[728,680],admin:[1000,900],chat:[1432,1140],
  route:[1362,813],sales:[1425,783],confirmation:[780,1070],
}
function Shot({file,alt}:{file:string,alt:string}) {
  const [width,height]=sizes[file]??[1430,930]
  const mobile=file==='sales'||file==='route'
  return <picture>
    {mobile && <source media="(max-width:600px)" srcSet={'/story/'+file+'-mobile.webp'} width={file==='sales'?732:648} height={file==='sales'?1270:1208}/>}
    {file==='browse' && <source media="(max-width:520px)" srcSet="/story/phone.webp" width="390" height="844"/>}
    <img className="ld-shot" loading="lazy" width={width} height={height} src={'/story/'+file+'.webp'} alt={alt}/>
  </picture>
}

function Screen({file,label,full=file,compact=false}:{file:string,label:string,full?:string,compact?:boolean}){
  return <a className="ld-screen" aria-label={label} href={'/story/'+full+'.webp'} data-screen={label} target="_blank" rel="noreferrer">
    <Shot file={file} alt={label}/>
    {!compact && <span><ZoomIn size={17}/>{label}</span>}
  </a>
}

function Evidence({file,label}:{file:string,label:string}){
  return <details><summary>{label}<ChevronDown size={18}/></summary><Screen file={file} label={label} compact/></details>
}

function BottleCount({bn}:{bn:boolean}){
  return <figure className="ld-bottles">
    <div aria-hidden="true">
      {Array.from({length:24},(_,index)=><svg key={index} viewBox="0 0 16 36">
        <path d="M5 1h6v3H5zM5 6h6v4c0 3 4 5 4 9v13q0 3-3 3H4q-3 0-3-3V19c0-4 4-6 4-9Z"/>
        {index===23 && <path d="m4.5 21 7 7m0-7-7 7" stroke="#39200b" strokeWidth="2.4"/>}
      </svg>)}
    </div>
    <figcaption>
      <span>{bn?'২৩টি বিক্রির উপযোগী':'23 sellable'}</span>
      <span>{bn?'১টি ক্ষতিগ্রস্ত':'1 damaged'}</span>
    </figcaption>
  </figure>
}

function Bill({bn}:{bn:boolean}){
  const bill=useRef<HTMLDivElement>(null)
  const [progress,setProgress]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver ? 1 : 0)
  useEffect(()=>{
    const el=bill.current!
    const motion=matchMedia('(prefers-reduced-motion: reduce)')
    if(motion.matches || !window.IntersectionObserver)return
    let frame=0
    const observer=new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting)return
      observer.disconnect()
      const start=performance.now()
      const tick=(time:number)=>{
        const value=motion.matches?1:Math.min(1,Math.max(0,(time-start)/1350))
        setProgress(value)
        if(value<1)frame=requestAnimationFrame(tick)
      }
      frame=requestAnimationFrame(tick)
    },{threshold:.35})
    observer.observe(el)
    return ()=>{observer.disconnect();cancelAnimationFrame(frame)}
  },[])
  const fmt=new Intl.NumberFormat(bn?'bn-BD':'en')
  const paid=Math.round(200*Math.min(1,Math.max(0,(progress-.25)*1.5)))
  return <div className="ld-bill" ref={bill}>
    <span>{bn?'প্রাণ · ২ প্যাক × ২৪০ টাকা':'PRAN · 2 packs × ৳240'}</span>
    {(bn?['মোট বিল','পরিশোধ','বাকি']:['Invoice total','Amount paid','Still due']).map((label,i)=>
      <div key={label}>{label}<strong><span className="sr-only">৳{fmt.format([480,200,280][i])}</span>
        <b aria-hidden="true">{i===1?'− ':''}৳{fmt.format([480,paid,480-paid][i])}</b></strong></div>)}
  </div>
}

export default function Landing() {
  const {lang,toggle}=useLanguage()
  const bn=lang==='bn'
  const say=(en:string,bt:string)=>bn?bt:en
  const [chapter,setChapter]=useState('shop-story')
  const viewer=useRef<HTMLDialogElement>(null)
  const [preview,setPreview]=useState({src:'',title:''})
  const [imageState,setImageState]=useState<'loading'|'ready'|'error'>('loading')
  const [zoom,setZoom]=useState(false)
  const root=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    const el=root.current!
    const sections=Array.from(el.querySelectorAll<HTMLElement>('main > section[id]:not(#receipt-story)'))
    const stops=el.querySelectorAll('.ld-road span')
    const road=el.querySelector<HTMLElement>('.ld-road')!
    const update=()=>{
      let current='shop-story'
      for(const section of sections)if(section.getBoundingClientRect().top<innerHeight*.42)current=section.id
      setChapter(current==='team-story'?'build-story':current)
      const rect=road.getBoundingClientRect()
      const phase=(innerHeight*.75-rect.top)/(rect.height+innerHeight*.15)
      stops.forEach((stop,i)=>stop.classList.toggle('lit',phase>=i/3))

      const progress=window.scrollY / Math.max(1,document.documentElement.scrollHeight-innerHeight)
      el.style.setProperty('--read',String(Math.min(1, Math.max(0,progress))))
      el.classList.toggle('ld-scrolled',scrollY>40)
      el.classList.toggle('ld-reading',sections[0].getBoundingClientRect().top<innerHeight*.66)
    }
    const resize=new ResizeObserver(update)
    resize.observe(el)
    update()
    window.addEventListener('scroll',update,{passive:true})
    window.addEventListener('resize',update)
    const target=document.getElementById(location.hash.slice(1))
    if (target && el.contains(target)) target.scrollIntoView({behavior:'instant'})
    return ()=>{resize.disconnect();window.removeEventListener('scroll',update);window.removeEventListener('resize',update)}
  },[])
  useEffect(()=>{
    const el=root.current!
    let disposed=false
    let revert:(()=>void)|undefined
    const motion=matchMedia('(min-width: 960px) and (min-height: 650px) and (prefers-reduced-motion: no-preference)')
    async function animate(){
      revert?.()
      if(!motion.matches)return
      const [{gsap},{ScrollTrigger}]=await Promise.all([import('gsap'),import('gsap/ScrollTrigger')])
      if(disposed || !motion.matches)return
      gsap.registerPlugin(ScrollTrigger)
      const ctx=gsap.context(()=>{
        gsap.to('.ld-hero-photo',{scale:1.1,yPercent:7,ease:'none',scrollTrigger:{trigger:'.ld-hero',start:'top top',end:'bottom top',scrub:true}})
        el.querySelectorAll('.ld-reveal').forEach(node=>{
          gsap.from(node,{y:26,opacity:0,duration:.6,scrollTrigger:{trigger:node,start:'top 94%',once:true}})
        })
        gsap.fromTo('.ld-trail',{strokeDashoffset:1},{strokeDashoffset:0,ease:'none',scrollTrigger:{trigger:'#route-story',start:'top 75%',end:'bottom 60%',scrub:true}})
      },el)
      const refresh=()=>ScrollTrigger.refresh()
      el.addEventListener('toggle',refresh,true)
      revert=()=>{el.removeEventListener('toggle',refresh,true);ctx.revert()}
      ScrollTrigger.refresh()
    }
    const start=()=>{void animate().catch(()=>el.classList.add('ld-static'))}
    start()
    motion.addEventListener('change',start)
    return ()=>{disposed=true;motion.removeEventListener('change',start);revert?.()}
  },[lang])

  const login=say('Sign in','প্রবেশ করুন'),register=say('Register','নিবন্ধন')
  const links=[['shop-story',say('Story','গল্প')],['retailer-story',say('Retailer','দোকানদার')],['supplier-story',say('Supplier','সরবরাহকারী')],['delivery-story',say('Delivery','ডেলিভারি')],['payment-story',say('Payment','পরিশোধ')],['build-story',say('Code & team','কোড ও টিম')]]

  return <div className="ld" ref={root} lang={lang} id="story-top">
    <a href="#shop-story" className="ld-skip">{say('Skip to the story','গল্পে চলে যান')}</a>
    <dialog ref={viewer} className="ld-viewer" onClose={()=>setPreview({src:'',title:''})} aria-labelledby="ld-caption"
      onClick={e=>{if(e.target===e.currentTarget)viewer.current?.close()}}>
      <div>
        <strong id="ld-caption">{preview.title}</strong>
        <button disabled={imageState!=='ready'} onClick={()=>setZoom(!zoom)} aria-pressed={zoom}><ZoomIn size={18}/>{zoom?say('Fit','ছোট করুন'):say('Zoom','বড় করুন')}</button>
        <button aria-label={say('Close','বন্ধ করুন')} onClick={()=>viewer.current?.close()}><X/></button>
      </div>
      {preview.src && <div className="ld-canvas" data-wide={/\/(cart2|stock|demand|invoice|ledger|case|driver|supplier|prices|proof)\.webp$/.test(preview.src)} key={preview.src} tabIndex={0}>
        {imageState==='loading' && <p role="status">{say('Loading screenshot…','স্ক্রিনশট লোড হচ্ছে…')}</p>}
        {imageState==='error' ? <div className="ld-retry">
          <p role="alert">{say('The screenshot couldn’t load.','স্ক্রিনশট লোড করা যায়নি।')}</p>
          <button onClick={()=>setImageState('loading')}>{say('Try again','আবার চেষ্টা করুন')}</button>
          <a href={preview.src} target="_blank" rel="noreferrer">{say('Open image','ছবি খুলুন')} <ArrowUpRight size={16}/></a>
        </div> : <img src={preview.src} alt={preview.title} className={zoom?'ld-zoom':''}
          onLoad={()=>setImageState('ready')} onError={()=>setImageState('error')}/>}
      </div>}
    </dialog>
    <header className="ld-header">
      <a href="#story-top" className="wordmark" aria-label="LenDen"><Brand /></a>
      <nav aria-label={say('Story chapters','গল্পের অংশ')}>{links.map(([id,label])=><a key={id} aria-current={chapter===id?'location':undefined} href={'#'+id}>{label}</a>)}</nav>
      <div className="ld-actions">
        <button onClick={toggle} aria-label={bn?'Switch to English':'বাংলায় দেখুন'}><Globe2 size={17}/>{bn?'English':'বাংলা'}</button>
        <a href="/login">{login}</a>
        <a href="/register" className="ld-pill">{register}<ArrowUpRight size={17}/></a>
      </div>
      <select className="ld-chapters" aria-label={say('Go to chapter','অংশ বেছে নিন')} value={chapter} onChange={event=>{location.hash=event.target.value}}>
        {links.map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
    </header>
    <main onClick={event=>{
      if(!(event.target instanceof Element) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)return
      const link=event.target.closest<HTMLAnchorElement>('a[data-screen]')
      if(!link || !viewer.current?.showModal)return
      event.preventDefault()
      const image=link.querySelector('img')
      const src=image?.currentSrc.endsWith('-mobile.webp') || image?.currentSrc.endsWith('/phone.webp') ? image.currentSrc : link.href
      setImageState('loading')
      setPreview({src,title:link.dataset.screen!})
      setZoom(false)
      viewer.current.showModal()
      viewer.current.querySelector('.ld-canvas')?.scrollTo(0,0)
    }}>
      <section className="ld-hero">
        <picture><source media="(max-aspect-ratio: 7/10) and (max-width: 520px)" type="image/avif" srcSet="/story/portrait.avif"/><source media="(max-aspect-ratio: 7/10)" srcSet="/story/portrait.webp"/><img className="ld-hero-photo" alt="" fetchPriority="high" src="/story/shop.webp" srcSet="/story/shop-sm.webp 960w, /story/shop.webp 1920w" sizes="(max-aspect-ratio: 3/2) 151svh, 100vw"/></picture>
        <div className="ld-hero-copy">
          <div className="ld-kicker"><Sunrise size={21}/>{say('Wholesale grocery ordering','মুদি পণ্যের পাইকারি অর্ডার')}</div>
          <h1>{say('One cart.','এক কার্টে')}<br/><em>{say('Multiple suppliers.','একাধিক সরবরাহকারী।')}</em></h1>
          <p>{say('See how a grocery shop in Bangladesh orders stock, tracks deliveries and settles bills with LenDen.','একসঙ্গে একাধিক সরবরাহকারীর কাছে অর্ডার দিন। ডেলিভারি থেকে দোকানের মজুত, সব হিসাব রাখুন লেনদেনে।')}</p>
          <div className="ld-preview" role="group" aria-label={say('Sample cart','নমুনা কার্ট')}>
            <div><span>{say('PRAN · 2 packs','প্রাণ · ২ প্যাক')}</span><strong>{say('৳480','৳৪৮০')}</strong></div>
            <div><span>{say('ACI · 1 pack','এসিআই · ১ প্যাক')}</span><strong>{say('৳729','৳৭২৯')}</strong></div>
            <div><span>{say('Cart total','মোট')}</span><strong>{say('৳1,209','৳১,২০৯')}</strong></div>
          </div>
          <div className="ld-cta"><a href="#shop-story" className="ld-pill">{say('Explore LenDen','লেনদেন ঘুরে দেখুন')}<ArrowDown size={19}/></a><a className="ld-cart-link" href="#cart-story">
              <ShoppingBag size={21} aria-hidden="true"/>
              <span>{say('See the cart','কার্ট দেখুন')}</span>
              <ArrowDown size={16} aria-hidden="true"/>
            </a></div>
          <div className="ld-footline"><span><i/>{say('No login needed','লগইন লাগবে না')}</span><a href="#build-story"><Code2 size={17}/>{say('Code & team','কোড ও টিম')}</a><span><MapPin size={16}/>{say('Keraniganj, Bangladesh','কেরানীগঞ্জ, বাংলাদেশ')}</span></div>
        </div>
      </section>
      <section id="shop-story" className="ld-intro">
        <img src="/story/counter.webp" loading="lazy" alt={say('Grocery counter in Khulna','খুলনার মুদি দোকান')}/>
        <div><h2>{say('“Any Frooto left?”','“ভাই, ফ্রুটো আছে?”')}</h2>
        <p>{say('Two bottles left. Flour is running low too. The shopkeeper can restock both without calling two suppliers.','দুই বোতল বাকি। আটাও প্রায় শেষ। দুই সরবরাহকারীকে ফোন না করেই দুটো পণ্য আনা যায়।')}</p>
        <Evidence file="browse" label={say('See the catalogue','ক্যাটালগ দেখুন')}/></div>
      </section>
      <section id="retailer-story" className="ld-shop">
        <article className="ld-reveal">
          <div><span className="ld-kicker">{say('Retailer · Stock','দোকানদার · মজুত')}</span>
          <h2>{say('Time to reorder','আবার অর্ডারের সময়')}</h2>
          <p>{say('After 12 bottles sell, only two remain. With a two-day lead time, LenDen suggests two packs.','১২টি বিক্রির পর বাকি দুই বোতল। পণ্য আসতে দুই দিন লাগে। তাই লেনদেন দুই প্যাক কেনার পরামর্শ দেয়।')}</p></div>
          <Screen file="reorder" label={say('Restock recommendation','পুনরায় অর্ডারের পরামর্শ')}/>
        </article>
        <article id="cart-story" className="ld-reveal">
          <div><span className="ld-kicker">{say('Retailer · Checkout','দোকানদার · অর্ডার')}</span>
          <h2>{say('One checkout, two orders','একবারেই দুটি অর্ডার')}</h2>
          <p>{say('PRAN gets the ৳480 drinks order. ACI gets the ৳729 flour order. Each sees only its own items. Follow PRAN’s delivery below.','প্রাণ পায় ৪৮০ টাকার ফ্রুটোর অর্ডার, এসিআই পায় ৭২৯ টাকার আটার অর্ডার। প্রত্যেকে শুধু নিজের অর্ডার দেখে। এবার চলুন প্রাণের ডেলিভারি দেখি।')}</p></div>
          <Screen file="basket" full="cart2" label={say('Full cart · ৳1,209','পুরো কার্ট · ১,২০৯ টাকা')}/>
        </article>
      </section>
      <section className="ld-split ld-supply" id="supplier-story">
        <div className="ld-reveal"><span className="ld-kicker">{say('Supplier · Sales heatmap','সরবরাহকারী · বিক্রির মানচিত্র')}</span>
          <h2>{say('PRAN confirms both packs', 'প্রাণ দুই প্যাকের অর্ডার নিশ্চিত করে')}</h2>
          <p>{say('PRAN assigns a driver to deliver the drinks to Rahman General Store in Banani.','বনানীর রহমান জেনারেল স্টোরে ফ্রুটো পৌঁছে দিতে প্রাণ একজন চালক নিয়োগ করে।')}</p>
          <p>{say('Where should PRAN run its next offer? The sales map shows Banani in dark green, with 1,740 units sold across four shops.','পরের অফারটি কোথায় দেবে প্রাণ? বিক্রির মানচিত্রে গাঢ় সবুজ রঙে দেখা যাচ্ছে বনানী। এখানকার চার দোকানে বিক্রি হয়েছে ১,৭৪০টি পণ্য।')}</p>
          <Evidence file="supplier" label={say('Review the incoming order','অর্ডার যাচাই দেখুন')}/>
          <Evidence file="demand" label={say('Full sales dashboard','বিক্রির পুরো ড্যাশবোর্ড')}/>
          <Evidence file="prices" label={say('See prices and stock','দাম ও মজুত দেখুন')}/>
        </div>
        <Screen file="sales" label={say('Sales heatmap · Banani','বিক্রির মানচিত্র · বনানী')}/>
      </section>
      <div className="ld-road" id="route-story">
        <img src="/story/street.webp" alt="" loading="lazy"/>
        <svg viewBox="0 0 1000 180" preserveAspectRatio="none" aria-hidden="true"><path className="ld-trail" d="M0 150 C180 180 200 30 350 85 S600 190 700 90 S880 30 1000 25" strokeDasharray="1" pathLength="1"/></svg>
        <div>{(bn?['চালক নির্ধারণ','রওনা','হস্তান্তর','প্রাপ্তি নিশ্চিত']:['Assigned','On the road','Handed over','Receipt confirmed']).map(x=><span key={x}>{x}</span>)}</div>
      </div>
      <section id="delivery-story" className="ld-split ld-driver">
        <Screen file="route" label={say('Driver’s route · 3 stops','চালকের রুট · ৩টি দোকান')}/>
        <div><span className="ld-kicker">{say('Driver · Banani','চালক · বনানী')}</span>
        <h2>{say('First stop, Rahman General Store','প্রথম গন্তব্য রহমান জেনারেল স্টোর')}</h2>
        <p>{say('Numbered stops guide the driver to each shop. The retailer and supplier can follow the shared location and message the driver.','সংখ্যাগুলো ডেলিভারির ক্রম দেখায়। চালক দোকানের প্রবেশপথের দিকনির্দেশ পান। যাত্রাপথে দোকানদার ও সরবরাহকারী চালকের শেয়ার করা অবস্থান দেখতে আর বার্তা পাঠাতে পারেন।')}</p>
        <Evidence file="chat" label={say('Read the delivery chat','ডেলিভারির বার্তা দেখুন')}/>
        <Evidence file="driver" label={say('View driver dashboard','চালকের ড্যাশবোর্ড দেখুন')}/></div>
      </section>
      <section className="ld-receipt" id="receipt-story">
        <img className="ld-backdrop" src="/story/cartons.webp" loading="lazy" alt=""/>
        <div><span className="ld-kicker">{say('Shopkeeper · Handover','দোকানদার · পণ্য গ্রহণ')}</span>
          <h2>{say('24 bottles. One broken seal.', '২৪টি বোতল। একটির সিল ভাঙা।')}</h2>
          <BottleCount bn={bn}/>
          <p>{say('The shopkeeper receives 24 bottles and records one as damaged. That leaves 23 from this delivery for sale.','দোকানদার ২৪টি বোতল গ্রহণ করে একটি ক্ষতিগ্রস্ত হিসেবে নথিভুক্ত করেন। এই চালানের ২৩টি বোতল বিক্রি করা যাবে।')}</p>
          <p>{say('Filing a complaint leaves the ৳480 bill unchanged. When the shopkeeper confirms the replacement, one bottle goes back into stock.','অভিযোগ করলেও ৪৮০ টাকার বিল একই থাকে। বদলি বোতল পাওয়া নিশ্চিত করলে মজুতে আবার একটি বোতল যোগ হয়।')}</p>
          <a className="ld-enlarge" data-screen={say('Damaged bottle','ক্ষতিগ্রস্ত বোতল')} href="/story/case.webp" target="_blank" rel="noreferrer">{say('View the complaint','অভিযোগ দেখুন')}<ZoomIn size={16}/></a>
        </div>
        <Screen file="confirmation" full="proof" label={say('Receipt confirmed','পণ্য গ্রহণ নিশ্চিত')}/>
      </section>
      <section className="ld-split ld-pay" id="payment-story">
        <Bill bn={bn}/>
        <div className="ld-reveal"><span className="ld-kicker">{say('Closing the books','দিনের হিসাব')}</span>
          <h2>{say('Every taka accounted for.', 'কত দিলেন, কত বাকি?')}</h2>
          <p>{say('After a ৳200 payment, both sides see ৳280 due. The ledger flags repeated late payments.','প্রাণের ৪৮০ টাকার বিলে ২০০ টাকা দিলে দুই পক্ষের খাতাতেই বাকি দেখাবে ২৮০ টাকা। বারবার দেরি হলে খাতায় সতর্কতা আসে।')}</p>
          <small>{say('Online payments and escrow are simulated. No real money moves.','এটি অনলাইন পেমেন্ট ও এসক্রোর সিমুলেশন। আসল টাকা লেনদেন হয় না।')}</small>
          <Evidence file="invoice" label={say('Original invoice','মূল বিল')}/><Evidence file="ledger" label={say('Ledger before payment','পরিশোধের আগের খাতা')}/>
        </div>
      </section>
      <section className="ld-about" id="team-story">
        <h2>{say('Four roles. One order.','এক অর্ডারে চার ভূমিকা।')}</h2>
        <ol>{[Store,Warehouse,Truck,ShieldCheck].map((Icon,i)=>{
          const title=(bn?['দোকানদার','সরবরাহকারী','চালক','অ্যাডমিন']:['Retailer','Supplier','Driver','Administrator'])[i]
          const action=(bn?['মজুতের নমুনা','বিক্রির মানচিত্রের নমুনা','চ্যাটের নমুনা','যাচাইয়ের নমুনা']:['Inventory preview','Sales map preview','Chat preview','Verification preview'])[i]
          return <li key={i}><a data-screen={title+' · '+action} href={'/story/'+['stock','sales','chat','admin'][i]+'.webp'} target="_blank" rel="noreferrer">
            <Icon size={28}/><h3>{title}</h3><span>{action} <ZoomIn size={14}/></span>
          </a></li>})}</ol>
      </section>
      <section id="build-story" className="ld-build" aria-labelledby="ld-build-title">
        <div className="ld-build-heading">
          <h2 id="ld-build-title">{say('Behind the product','নির্মাণের নেপথ্যে')}</h2>
          <a className="ld-pill" href="https://github.com/NFS001/LenDen" target="_blank" rel="noreferrer">
            {say('View code on GitHub','GitHub-এ কোড দেখুন')} <ArrowUpRight size={18}/>
          </a>
        </div>
        <dl>
          <div>
            <dt><Code2/>{say('Architecture','কাঠামো')}</dt>
            <dd>{say('React and TypeScript power the interface. FastAPI checks each user’s permissions and saves orders in PostgreSQL.','ইন্টারফেসটি React ও TypeScript দিয়ে তৈরি। FastAPI ব্যবহারকারীর অনুমতি যাচাই করে PostgreSQL-এ অর্ডার সংরক্ষণ করে।')}</dd>
          </div>
          <div>
            <dt><MessagesSquare/>{say('Live messaging','লাইভ বার্তা')}</dt>
            <dd>{say('The shop, supplier and driver share a delivery chat. While open, it checks for new messages every six seconds.','দোকানদার, সরবরাহকারী ও চালক একই ডেলিভারি চ্যাটে কথা বলেন। চ্যাট খোলা থাকলে প্রতি ছয় সেকেন্ডে নতুন বার্তা খোঁজা হয়।')}</dd>
          </div>
          <div>
            <dt><ListChecks/>{say('Testing','পরীক্ষা')}</dt>
            <dd>{say('pytest checks stock and invoice calculations. Playwright tests sign-in, delivery chat and mobile layouts in the browser.','pytest দিয়ে মজুত ও বিলের হিসাব পরীক্ষা করা হয়। Playwright দিয়ে ব্রাউজারে লগইন, ডেলিভারি চ্যাট ও মোবাইলের লেআউট যাচাই করা হয়।')}</dd>
          </div>
        </dl>
      </section>
      <section className="ld-close">
        <img className="ld-backdrop" alt="" src="/story/night.webp" loading="lazy"/>
        <h2>{say('One order. Everyone connected.', 'একটি অর্ডার। সবাই একসাথে।')}</h2>
        <p>{say('From the shopkeeper’s first order to the supplier’s final payment.','দোকানদারের প্রথম অর্ডার থেকে সরবরাহকারীর পাওনা পর্যন্ত।')}</p>
        <div className="ld-cta"><a className="ld-pill" href="/register">{register}<ArrowUpRight size={18}/></a><a href="/login">{login}</a></div>
      </section>
    </main>
    <footer className="ld-footer">
      <div className="ld-signature">
        <div className="wordmark"><Brand /></div>
        <p>{say('BRAC University','ব্র্যাক বিশ্ববিদ্যালয়')}</p>
        <p>{say('16 features · 4 roles · 2 languages','১৬টি ফিচার · ৪টি ভূমিকা · ২টি ভাষা')}</p>
      </div>
      <div className="ld-team">
        <h2>{say('Built by','নির্মাতা')}</h2>
        <ul>
          {[
            {name:'Nafis Uddin Chowdhury',profile:'https://www.linkedin.com/in/nafis-uddin-chowdhury-49bb71348',work:say('Inventory & reorder alerts','মজুত ও পুনরায় অর্ডারের সতর্কতা'),file:'InventoryTab'},
            {name:'Syed Kawnain Tahmid Billah',profile:'https://www.linkedin.com/in/syed-kawnain-tahmid-billah-725768337/',work:say('Catalogue & ordering','ক্যাটালগ ও অর্ডার'),file:'CatalogueOrdersTab'},
            {name:'Md. Ashfaquzzaman',work:say('Area sales heatmap','এলাকাভিত্তিক বিক্রির মানচিত্র'),file:'AnalyticsHeatmapTab'},
            {name:'Sabik Rahman',work:say('Business verification','ব্যবসা যাচাই'),file:'VerificationTab'},
          ].map(({name,profile,work,file})=><li key={file}>
            {profile?<a lang="en" href={profile} target="_blank" rel="noopener noreferrer" aria-label={name+' · LinkedIn'}>{name} <ArrowUpRight size={16} aria-hidden="true"/></a>:<span lang="en">{name}</span>}
            <a className="ld-source" href={'https://github.com/NFS001/LenDen/blob/main/frontend/src/components/'+file+'.tsx'} target="_blank" rel="noreferrer" aria-label={work+say(' · View code on GitHub',' · গিটহাবে কোড দেখুন')}><Code2 size={16} aria-hidden="true"/>{work}</a>
          </li>)}
        </ul>
      </div>
      <a className="ld-top" href="#story-top">{say('Back to top','উপরে ফিরুন')} <ArrowUp size={17} aria-hidden="true"/></a>
      <details>
        <summary>{say('Photography credits','ছবির কৃতজ্ঞতা')} <ChevronDown size={16} aria-hidden="true"/></summary>
        <p>{say('Documentary images illustrate the setting. People shown are not presented as customers. Cropped and resized WebP and AVIF versions retain their original licences.','এলাকার পরিবেশ দেখাতে ছবিগুলো ব্যবহার করা হয়েছে। ছবির মানুষদের লেনদেনের গ্রাহক হিসেবে দেখানো হয়নি। কেটে ও আকার বদলে WebP এবং AVIF করা ছবিতে মূল লাইসেন্স প্রযোজ্য।')}</p>
        {photos.map(([name,author,version,ext])=><p key={name}><a href={'https://commons.wikimedia.org/wiki/File:'+encodeURIComponent(name.replaceAll(' ','_'))+'.'+(ext||'jpg')}>{name}</a> · {author} · <a href={'https://creativecommons.org/licenses/by-sa/'+version+'/'}>CC BY-SA {version}</a></p>)}
      </details>
    </footer>
  </div>
}
