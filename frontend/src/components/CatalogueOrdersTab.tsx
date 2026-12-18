import {asset} from '../asset';
import {OrderLink} from './OrderSheet';
import {methods, code, openSummary} from './orderTools';
import { useEffectEvent, useEffect, useRef, useState } from "react";
import {
  Search,
  Package,
  Plus,
  Minus,
  Trash2,
  ShoppingBasket,
  RotateCcw,
  Store,
  Tag,
  Clock,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Sparkles,
} from "lucide-react";
import { useLocale } from "../locale";
import { apiRequest, parseJwtPayload } from "../api";
import { AisleFilterStrip } from "./AisleFilterStrip";

interface Props {
  focus?:string;
  token: string;
  role: string;
  view: 'catalogue' | 'cart' | 'orders';
  openLedger: (id:number)=>void;
  trackOrder: (id:number)=>void;
  navigate: (view: Props['view']) => void;
  onPackCount: (count: number) => void;
}

interface CartItem {
  product_id?: number;
  recommendation_id?: number;
  label: string;
  labelBn?: string;
  minimum: number;
  maximum: number;
  quantity: number;
  price?: number;
  offers?: { fixed_price?:string|null; minimum_packs: number; percent_off: number }[];
  supplier?: string;
  advance_percent?:number; credit_days?:number;
  image_path?: string | null;
}

export function CatalogueOrdersTab({ focus, token, role, view, navigate, openLedger, trackOrder, onPackCount }: Props) {
  const { lang, t } = useLocale();
  const [quantities,setQuantities]=useState<Record<number,number>>({});
  const [regulars,setRegulars]=useState<any[]>([]);
  const digits=(value:string|number)=>lang==='bn'?String(value).replace(/\d/g,d=>'০১২৩৪৫৬৭৮৯'[Number(d)]):String(value);
  const localUnit=(label:string)=>lang==='bn'?digits((label||"").replace(/\b(packet|bottle|piece|pack|kg|ml|litre|g|box|sachet|bar|roll|carton|ply)s?\b/gi,(_,unit)=>t(unit.toLowerCase()))):label;
  const dealLabel=(value:string)=>lang==='bn'?digits(value.replace(/^Save (.+)% on (\d+)\+ packs$/i,'$2 বা তার বেশি প্যাকে $1% ছাড়')):value;
  useEffect(()=>{
    if(view!=='catalogue'||role!=='retailer') return;
    let live=true;
    apiRequest('/retailer/orders?page=1&page_size=20',{token}).then(async data=>{
      const counts=new Map<number,{count:number;date:string}>();
      for(const order of data.items) {
        if(order.group==='closed') continue;
        for(const item of order.items) counts.set(item.product_id,{count:1+(counts.get(item.product_id)?.count||0),date:counts.get(item.product_id)?.date||order.created_at});
      }
      const rows=await Promise.all([...counts].sort((a,b)=>b[1].count-a[1].count).slice(0,4).map(async ([id,info])=>{
        const product=await apiRequest('/catalogue/products/'+id,{token}).catch(()=>null);
        return product && product.available_packs>=product.minimum_packs ? {...product,last:info.date}:null;
      }));
      if(live)setRegulars(rows.filter(Boolean));
    }).catch(()=>{if(live)setRegulars([])});
    return ()=>{live=false};
  },[token,view,role]);
  const [offerIdx, setOfferIdx] = useState(0);
  const [offerPaused, setOfferPaused] = useState(false);
  const [highlightedProductId, setHighlightedProductId] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  function offerTiming(expiresAt?: string) {
    if (!expiresAt) return { label: '', pct: 50 };
    const msLeft = Math.max(0, Date.parse(expiresAt) - now);
    const days = Math.floor(msLeft / 86400000);
    const hours = Math.floor((msLeft % 86400000) / 3600000);
    const label = lang==='bn' ? (msLeft===0?'শেষ':digits('বাকি '+(days?days+' দিন ':'')+Math.max(days?0:1,hours)+' ঘণ্টা')) : msLeft === 0 ? 'Ended' : days >= 1 ? `${days}d ${hours}h left` : `${Math.max(1, hours)}h left`;
    const pct = Math.min(100, Math.max(8, Math.round((msLeft / (14 * 86400000)) * 100)));
    return { label, pct };
  }
  const money = (value: number) =>
    new Intl.NumberFormat(lang === "bn" ? "bn-BD" : "en-BD", {
      style: "currency",
      currency: "BDT",
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: 2,
    }).format(value);
  const request = useRef(0);
  const [filterData, setFilterData] = useState<{
    brands: { id: number; name: string }[];
    suppliers: { id: number; name: string }[];
    service_areas: string[];
  }>({ brands: [], suppliers: [], service_areas: [] });
  const [brand, setBrand] = useState("");
  const [supplier, setSupplier] = useState("");
  const [area, setArea] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [products, setProducts] = useState<any[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState(focus||"");
  const [category, setCategory] = useState("");
  const [availableOnly, setAvailableOnly] = useState(false);

  const [recommendations, setRecommendations] = useState<any[]>([]);
  const account = parseJwtPayload(token)?.sub;
  const cartKey =
    account && role === "retailer" ? "lenden_basket_" + account : null;
  const [cart, setCart] = useState<CartItem[]>(() => {
    if (!cartKey) return [];
    try {
      const saved = JSON.parse(sessionStorage.getItem(cartKey) || "[]");
      return Array.isArray(saved)
        ? saved.filter(
            (item) =>
              item &&
              Number.isInteger(item.quantity) &&
              item.quantity > 0 &&
              typeof item.label === "string",
          )
        : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (cartKey) sessionStorage.setItem(cartKey, JSON.stringify(cart));
  }, [cart, cartKey]);
  const packCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  useEffect(() => {onPackCount(packCount);}, [packCount,onPackCount]);
  const groups = new Map<string, number[]>();
  cart.forEach((item, i) => {
    const supplier = item.supplier || "";
    groups.set(supplier, [...(groups.get(supplier) || []), i]);
  });

  const [orderPage, setOrderPage] = useState(1);
  const [orderTotal, setOrderTotal] = useState(0);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const orderRequest = useRef(0);
  const detailRequest = useRef(0);
  const [orders, setOrders] = useState<any[]>([]);
  const [orderGroup, setOrderGroup] = useState("");
  const [selectedOrder, setSelectedOrder] = useState<any>(null);
  const [deliveryInfo, setDeliveryInfo] = useState<any>(null);
  const [editQty, setEditQty] = useState<Record<number, number>>({});

  const [notice, setNotice] = useState<{page: Props["view"]; text: string} | null>(null);
  const msg = notice?.page === view ? notice.text : null;
  function setMsg(text: string | null, page = view) {
    setNotice(text ? {text, page} : null);
  }
  const [err, setErr] = useState<string | null>(null);

  async function loadCatalogue() {
    const version = ++request.current;
    setLoading(true);
    setErr(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (category) params.set("category", category);
      if (availableOnly) params.set("available", "true");
      if (brand) params.set("brand_id", brand);
      if (supplier) params.set("supplier_id", supplier);
      if (area) params.set("service_area", area);
      params.set("page", String(page));
      params.set("page_size", "24");
      const res = await apiRequest<any>(
        `/catalogue/products?${params.toString()}`,
        { token },
      );
      const items = res.items || [];
      if (version !== request.current) return;
      setProducts(items);
      setTotal(res.total);
    } catch (e: any) {
      if (version === request.current) setErr(e.message);
    } finally {
      if (version === request.current) setLoading(false);
    }
  }

  async function loadRetailerData() {
    if (role !== "retailer") return;
    const version = ++orderRequest.current;
    setLoadingOrders(true);
    try {
      const q = new URLSearchParams({page:String(orderPage),page_size:'20'});
      if (orderGroup) q.set('group',orderGroup);
      const ords = await apiRequest('/retailer/orders?' + q, {token});
      if (version !== orderRequest.current) return;
      setOrders(ords.items);
      setSelectedOrder((prev: any) => prev ? ords.items.find((o:any)=>o.id===prev.id) ?? null : null);
      setOrderTotal(ords.total);
    } catch (e: any) {
      if (version === orderRequest.current) setErr(e.message);
    } finally {
      if (version === orderRequest.current) setLoadingOrders(false);
    }
  }

  const refreshOrders = useEffectEvent(loadRetailerData);
  const refreshProducts = useEffectEvent(loadCatalogue);
  function cancelOrders() { orderRequest.current++; detailRequest.current++; }
  function cancelProducts() { request.current++; }
  useEffect(() => {
    if (view !== 'orders') return;
    const initial = window.setTimeout(refreshOrders, 0);
    const reload=()=>{setSelectedOrder(null);refreshOrders()};
    window.addEventListener('lenden-finance',reload);
    window.addEventListener('section-read',refreshOrders);window.addEventListener('focus',refreshOrders);
    return () => { clearTimeout(initial); cancelOrders();window.removeEventListener('lenden-finance',reload);window.removeEventListener('section-read',refreshOrders);window.removeEventListener('focus',refreshOrders); };
  }, [token, role, orderGroup, orderPage, view]);

  const cartProducts=cart.map(row=>row.product_id).filter(Boolean).join(',');
  useEffect(() => {
    if (view !== 'cart' || role !== 'retailer') return;
    let active = true;
    for(const id of cartProducts.split(',').filter(Boolean)){
      apiRequest('/catalogue/products/'+id,{token}).then(p=>{
        if(active)setCart(old=>old.map(line=>line.product_id===p.id?{...line,
          offers:p.offers,price:Number(p.price_per_pack),minimum:p.minimum_packs,maximum:p.available_packs}:line));
      }).catch(e=>{if(active)setErr(e.message)});
    }
    apiRequest('/retailer/recommendations', {token}).then(recs => {
      if (active) setRecommendations(Array.isArray(recs) ? recs : recs.items || []);
    }).catch(() => { if (active) setRecommendations([]); });
    return () => { active = false; };
  }, [token, role, view,cartProducts]);

  useEffect(() => {
    let active = true;
    apiRequest("/catalogue/filters", { token })
      .then((data) => {
        if (active) {
          setCategories(data.categories);
          setFilterData(data);
        }
      })
      .catch((e) => {
        if (active) setErr(e.message);
      });
    return () => {
      active = false;
    };
  }, [token]);
  useEffect(() => {
    const timer = setTimeout(() => void refreshProducts(), 150);
    return () => {
      clearTimeout(timer);
      cancelProducts();
    };
  }, [token, search, category, availableOnly, brand, supplier, area, page]);

  function addProductToCart(p: any, packs = p.minimum_packs) {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product_id === p.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = {
          ...copy[idx],
          quantity: Math.min(p.available_packs, copy[idx].quantity + packs),
        };
        return copy;
      }
      return [
        ...prev,
        {
          product_id: p.id,
          label: `${p.name} (${p.pack_label})`,
          labelBn: `${p.name_bn || p.name} (${p.pack_label})`,
          minimum: p.minimum_packs,
          maximum: p.available_packs,
          price: Number(p.price_per_pack),
          offers: p.offers,
          supplier: p.supplier, advance_percent:p.advance_percent, credit_days:p.credit_days,
          image_path: p.image_path,
          quantity: Math.max(
            p.minimum_packs,
            Math.min(p.available_packs, packs),
          ),
        },
      ];
    });
  }

  async function addRecToCart(r: any) {
    try {
      const product = await apiRequest("/catalogue/products/" + r.product_id, {
        token,
      });
      if (product.available_packs < product.minimum_packs) {
        setErr(t("Unavailable"));
        return;
      }
      setCart((prev) => [
        ...prev.filter(
          (row) =>
            row.product_id !== product.id && row.recommendation_id !== r.id,
        ),
        {
          product_id: product.id,
          recommendation_id: r.id,
          label: product.name,
          labelBn: product.name_bn,
          minimum: product.minimum_packs,
          maximum: product.available_packs,
          quantity: Math.max(
            product.minimum_packs,
            Math.min(r.suggested_packs, product.available_packs),
          ),
          price: Number(product.price_per_pack),
          offers: product.offers,
          supplier: product.supplier, advance_percent:product.advance_percent, credit_days:product.credit_days,
          image_path: product.image_path,
        },
      ]);
    } catch (e: any) {
      setErr(e.message);
    }
  }
  function discountedPackPrice(price:number,discount:number){
    return Math.round(Math.round(price*100)*(10000-Math.round(discount*100))/10000)/100;
  }
  function deal(price:number,o:any){return o.fixed_price!=null?Number(o.fixed_price):discountedPackPrice(price,Number(o.percent_off))}
  function linePricing(row: CartItem) {
    const price=row.price||0;
    const unitPrice=Math.min(price,...(row.offers||[]).filter(o=>row.quantity>=o.minimum_packs).map(o=>deal(price,o)));
    const discount=price?Number((100*(1-unitPrice/price)).toFixed(2)):0;
    return { discount, unitPrice, total: unitPrice * row.quantity };
  }
  const subtotal = cart.reduce((sum, row) => sum + linePricing(row).total, 0);

  const [placing, setPlacing] = useState(false);
  const [paymentMethod,chooseMethod]=useState("");
  const checkout = useRef({ items: "", id: "" });
  const retryKey = cartKey && cartKey + "_request";
  async function placeOrder() {
    if (cart.length === 0 || placing || !paymentMethod) return;
    setPlacing(true);
    setErr(null);
    setMsg(null);
    try {
      const items = cart.map((c) => ({expected_unit_price:linePricing(c).unitPrice.toFixed(2),
        ...(c.recommendation_id
          ? { recommendation_id: c.recommendation_id, quantity: c.quantity }
          : { product_id: c.product_id, quantity: c.quantity })}));
      const key = JSON.stringify([items,paymentMethod]);
      if (checkout.current.items !== key) {
        let previous;
        try {
          previous = JSON.parse(
            (retryKey && sessionStorage.getItem(retryKey)) || "null",
          );
        } catch {
          /* First attempt. */
        }
        checkout.current =
          previous?.items === key && typeof previous.id === "string"
            ? previous
            : { items: key, id: crypto.randomUUID() };
        if (retryKey)
          sessionStorage.setItem(retryKey, JSON.stringify(checkout.current));
      }
      const res = await apiRequest<any>("/retailer/orders", {
        method: "POST",
        token,
        body: JSON.stringify({
          request_id: checkout.current.id, payment_method: paymentMethod,
          items,
        }),
      });
      const created = Array.isArray(res) ? res : res.orders || [res];
      setMsg(
        t(
          "Created {} order(s): {}",
          created.length,
          created.map((o: any) => [code(o.id),o.supplier_name].filter(Boolean).join(" · ")).join(", "),
        ), "orders",
      );
      checkout.current = { items: "", id: "" };
      if (retryKey) sessionStorage.removeItem(retryKey);
      setCart([]);
      setOrderPage(1);
      setOrderGroup('');
      setSelectedOrder(null);
      chooseMethod('');
      navigate('orders');
      if(created.length===1)openSummary(created[0].id);
      void loadCatalogue();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setPlacing(false);
    }
  }

  async function openOrder(id: number) {
    const version = ++detailRequest.current;
    setSelectedOrder(null);
    setErr(null);
    setDeliveryInfo(null);
    try {
      const o = await apiRequest<any>(`/retailer/orders/${id}`, { token });
      if (version !== detailRequest.current) return;
      setSelectedOrder(o);
      const qtyMap: Record<number, number> = {};
      (o.items || []).forEach((it: any) => {
        qtyMap[it.id] = it.quantity;
      });
      setEditQty(qtyMap);
      const d = await apiRequest<any>(`/retailer/orders/${id}/delivery`, {
        token,
      }).catch(() => null);
      if (version === detailRequest.current) setDeliveryInfo(d);
    } catch (e: any) {
      if (version === detailRequest.current) setErr(e.message);
    }
  }

  async function buyAgain(order=selectedOrder) {
    if (!order) return;
    try {
      const listings = await Promise.all(
        order.items.map(async (item: any) => ({
          item,
          product: await apiRequest("/catalogue/products/" + item.product_id, {
            token,
          }),
        })),
      );
      if (
        listings.some(
          ({ product }: any) => product.available_packs < product.minimum_packs,
        )
      ) {
        setErr(
          t("An item is unavailable. Choose alternatives in the catalogue."),
        );
        return;
      }
      for (const { item, product } of listings)
        addProductToCart(product, item.quantity);
      setMsg(t("Review current pack quantities and prices in your cart."), "cart");
      navigate('cart');
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function saveOrderEdit() {
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const items = Object.entries(editQty).map(([item_id, quantity]) => ({
        item_id: Number(item_id),
        quantity: Number(quantity),
      }));
      const updated = await apiRequest(`/retailer/orders/${selectedOrder.id}`, {
        method: "PATCH",
        token,
        body: JSON.stringify({ items }),
      });
      setSelectedOrder(updated);
      setMsg(t("{} updated.", code(selectedOrder.id)));
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function cancelOrder() {
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const updated = await apiRequest(
        `/retailer/orders/${selectedOrder.id}/cancel`,
        {
          method: "POST",
          token,
        },
      );
      setSelectedOrder(updated);
      setMsg(t("{} cancelled.", code(selectedOrder.id)));
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  async function decideReplacement(
    replacementId: number,
    decision: "approve" | "reject",
  ) {
    if (!selectedOrder) return;
    setErr(null);
    setMsg(null);
    try {
      const updated = await apiRequest(
        `/retailer/orders/${selectedOrder.id}/replacements/${replacementId}/decision`,
        {
          method: "POST",
          token,
          body: JSON.stringify({ decision }),
        },
      );
      setSelectedOrder(updated);
      setMsg(t("Replacement #{} {}d.", replacementId, decision));
      loadRetailerData();
    } catch (e: any) {
      setErr(e.message);
    }
  }

  const activeOffers = products
    .flatMap((p) => (p.offers || []).map((o: any) => ({ product: p, offer: o })))
    .sort((a, b) => Date.parse(a.offer.expires_at || '') - Date.parse(b.offer.expires_at || ''));

  useEffect(() => {
    if (view !== "catalogue" || activeOffers.length <= 1 || offerPaused) return;
    const timer = window.setInterval(() => {
      setOfferIdx((i) => (i + 1) % activeOffers.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [activeOffers.length, offerPaused, view]);

  const currentSpotlight = activeOffers.length > 0 ? activeOffers[offerIdx % activeOffers.length] : null;

  function offerPoster(sku: string, fallback?: string | null) {
    if (sku.startsWith("LD-RIN")) return "/products/offer-rin.jpg";
    if (sku === "LD-POTATA") return "/products/offer-potata.jpg";
    if (sku === "LD-LIME") return "/products/offer-lime.jpg";
    return fallback || "/products/offer-lime.jpg";
  }

  function jumpToOfferProduct(productId: number) {
    setHighlightedProductId(productId);
    document.getElementById(`product-${productId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => {
      setHighlightedProductId((prev) => (prev === productId ? null : prev));
    }, 2600);
  }

  function statusLabel(status: string) {
    if (lang === 'bn') return t(status);
    return status.replaceAll('_', ' ').replace(/^./, c=>c.toUpperCase());
  }

  function changeOrderPage(next: number, group = orderGroup) {
    detailRequest.current++;
    setSelectedOrder(null);
    setOrderPage(next);
    setOrderGroup(group);
    setErr(null);
    setMsg(null);
    window.scrollTo(0, 0);
  }

  return (
    <div className={view === "catalogue" ? "space-y-4" : "space-y-6"}>
      {view !== 'catalogue' && <header className="shopping-title">
        <h2>{t(view === 'orders' ? 'My Orders' : 'My Cart')}</h2>
        <button className="language" onClick={()=>navigate('catalogue')}><ChevronLeft size={16}/>{t('Continue shopping')}</button>
      </header>}
      {err && (
        <p role="alert" className="notice">
          {err}
        </p>
      )}
      {msg && (
        <p role="status" className="notice">
          {msg}
        </p>
      )}
      {view === "catalogue" && <>
      <section className="shop-tools">
        <label className="search-box">
          <Search size={18} />
          <input
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder={t("Search products, brands or SKU")}
            aria-label={t("Search products, brands or SKU")}
          />
        </label>
        <div className="facets">
          <select
            aria-label={t("Brands")}
            value={brand}
            onChange={(e) => {
              setPage(1);
              setBrand(e.target.value);
            }}
          >
            <option value="">{t("Brands")}</option>
            {filterData.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Suppliers")}
            value={supplier}
            onChange={(e) => {
              setPage(1);
              setSupplier(e.target.value);
            }}
          >
            <option value="">{t("Suppliers")}</option>
            {filterData.suppliers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select
            aria-label={t("Area")}
            value={area}
            onChange={(e) => {
              setPage(1);
              setArea(e.target.value);
            }}
          >
            <option value="">{t("Area")}</option>
            {filterData.service_areas.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <label>
            <input
              type="checkbox"
              checked={availableOnly}
              onChange={(e) => {
                setPage(1);
                setAvailableOnly(e.target.checked);
              }}
            />{" "}
            {t("In stock")}
          </label>
        </div>
      </section>
      <AisleFilterStrip
        categories={categories}
        brands={filterData.brands}
        selectedCategory={category}
        selectedBrand={brand}
        hasOtherFilters={Boolean(search || supplier || area || availableOnly || page !== 1)}
        onSelectCategory={(cat) => {
          setPage(1);
          setBrand("");
          setCategory(cat);
        }}
        onSelectBrand={(id) => {
          setPage(1);
          setCategory("");
          setSearch("");
          setBrand(id);
        }}
        onClear={(jumpToResults) => {
          setPage(1);
          setCategory("");
          setBrand("");
          setSearch("");
          setSupplier("");
          setArea("");
          setAvailableOnly(false);
          setHighlightedProductId(null);
          if (jumpToResults) document.getElementById("catalogue-results")?.scrollIntoView({block:"start"});
        }}
      />
      {currentSpotlight ? (() => {
        const { product: sp, offer: so } = currentSpotlight;
        const origPrice = Number(sp.price_per_pack);
        const dealPrice = deal(origPrice,so);
        const timing = offerTiming(so.expires_at);
        const posterSrc = offerPoster(sp.sku, sp.image_path);
        return (
          <section
            className="offer-hero"
            role="button"
            tabIndex={0}
            aria-label={`${lang === "bn" ? localUnit(sp.name_bn || sp.name) : sp.name} · ${so.percent_off}% ${t("off")}`}
            onMouseEnter={() => setOfferPaused(true)}
            onMouseLeave={() => setOfferPaused(false)}
            onClick={() => jumpToOfferProduct(sp.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                jumpToOfferProduct(sp.id);
              }
            }}
          >
            <img key={posterSrc} {...asset(posterSrc)} alt="" className="offer-hero-bg offer-slide" />
            <div className="offer-hero-scrim" aria-hidden="true" />
            <div key={`${sp.id}-${so.code}`} className="offer-hero-content offer-slide">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#df782e] text-white text-xs font-bold shadow-xs">
                  <Tag size={12} />
                  {digits(Number(so.percent_off))}% {t("off")}
                </span>
                <span className="px-2.5 py-1 rounded-full bg-white/15 text-[#fffae8] text-xs font-medium">
                  {so.target_areas?.length ? t("Local offer")+" · " : ""}{digits(so.minimum_packs)}+ {t("packs")}
                </span>
                <span className="text-xs text-[#dbe7d8] font-mono">{so.code}</span>
              </div>

              <h1 className="text-lg sm:text-xl font-bold text-[#fffbed] tracking-tight mt-1">
                {lang === "bn" ? localUnit(sp.name_bn || sp.name) : sp.name}
              </h1>

              <div className="flex flex-wrap items-baseline gap-2">
                <s className="text-[#c5d7c1] text-sm">{money(origPrice)}</s>
                <strong className="text-[#ffcf87] text-lg font-bold">{money(dealPrice)} <small>/ {t("pack")}</small></strong>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#fffae8] text-[#194b38] text-xs font-bold shadow-xs">
                  {t("Order")} <ArrowRight size={13} />
                </span>
              </div>

              {timing.label && <span className="inline-flex items-center gap-1 text-xs text-[#e5efe2]">
                <Clock size={12} /> {timing.label}
              </span>}

              {activeOffers.length > 1 && (
                <div
                  className="offer-controls flex items-center gap-3"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1.5">
                    {activeOffers.map((item, idx) => (
                      <button
                        key={`${item.product.id}-${item.offer.code}`}
                        type="button"
                        aria-label={`Offer ${idx + 1}`}
                        onClick={() => setOfferIdx(idx)}
                        className={`h-2 rounded-full transition-all ${
                          idx === offerIdx % activeOffers.length
                            ? "w-6 bg-[#e6a35c]"
                            : "w-2 bg-white/40 hover:bg-white/70"
                        }`}
                      />
                    ))}
                  </div>
                  <div className="offer-arrows flex items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="Previous offer"
                      onClick={() => setOfferIdx((i) => (i - 1 + activeOffers.length) % activeOffers.length)}
                      className="p-1.5 rounded-full bg-black/25 hover:bg-black/45 text-[#fffbed] border border-white/20"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <button
                      type="button"
                      aria-label="Next offer"
                      onClick={() => setOfferIdx((i) => (i + 1) % activeOffers.length)}
                      className="p-1.5 rounded-full bg-black/25 hover:bg-black/45 text-[#fffbed] border border-white/20"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      })() : (
        <section className="shop-heading">
          <div>
            <h1>{t("Wholesale market")}</h1>
            <p>{t("Choose products across suppliers and order together.")}</p>
          </div>
        </section>
      )}
      {role==='retailer' && regulars.length>0 && !search && !brand && !supplier && !category && !area && !availableOnly && page===1 && <section className="repeat-stock">
        <h3>{t('Buy again')}</h3>
        <div>{regulars.map(p=><button key={p.id} onClick={()=>{addProductToCart(p);navigate('cart')}}>
          {p.image_path&&<img {...asset(p.image_path)} alt=""/>}
          <strong>{lang==='bn'?localUnit(p.name_bn||p.name):p.name}</strong>
          <small>{t('Last ordered')} · {new Date(p.last).toLocaleDateString(lang==='bn'?'bn-BD':'en-GB',{month:'short',day:'numeric'})}</small>
          <span>+ {t('Reorder')} · {digits(p.minimum_packs)} {t('packs')}</span>
        </button>)}</div>
      </section>}
      {loading && <p className="page-loading" role="status">{t("Loading…")}</p>}
      {!loading && !products.length && <p>{t("No matching products")}</p>}
      <div id="catalogue-results" className="shelf">
        {[...products]
          .sort(
            (a, b) =>
              Number(Boolean(b.image_path)) - Number(Boolean(a.image_path)),
          )
          .map((p) => {
            const remaining=p.available_packs-(cart.find(row=>row.product_id===p.id)?.quantity||0);
            const minimum=remaining===p.available_packs?p.minimum_packs:1;
            const chosen=Math.max(minimum,Math.min(remaining,quantities[p.id]??minimum));
            const selectedPacks=p.available_packs-remaining+Math.min(remaining,chosen);
            const bestOffer=(p.offers||[])
              .filter((offer:any)=>offer.minimum_packs<=selectedPacks)
              .reduce((best:any,offer:any)=>!best || deal(Number(p.price_per_pack),offer)<deal(Number(p.price_per_pack),best)?offer:best,null);
            const basePrice = Number(p.price_per_pack);
            const offerPrice = bestOffer
              ? deal(basePrice,bestOffer)
              : basePrice;
            const timedOffer=bestOffer||p.offers?.[0];
            const timing=timedOffer?offerTiming(timedOffer.expires_at):null;
            return (
              <article
                id={`product-${p.id}`}
                key={p.id}
                className={`product-card transition ${
                  highlightedProductId === p.id ? "ring-2 ring-amber-500 border-amber-500" : ""
                }`}
              >
                <div className="product-photo">
                  {p.image_path ? (
                    <img
                      loading="lazy"
                      {...asset(p.image_path)}
                      alt={lang === "bn" ? localUnit(p.name_bn || p.name) : p.name}
                    />
                  ) : (
                    <Package size={42} aria-hidden="true" />
                  )}
                </div>
                <div className="product-info">
                  <small>{p.brand}</small>
                  <h3>{lang === "bn" ? localUnit(p.name_bn || p.name) : p.name}</h3>
                  <p>
                    {localUnit(p.pack_label)} · {p.supplier}
                  </p>
                  {p.offers.map((o: any) => (
                    <small key={o.code} className="deal">
                      {dealLabel(o.label)} · {o.target_areas?.length ? t("Local offer")+" · " : ""}{digits(o.minimum_packs)}+ {t("packs")} · {digits(Number(o.percent_off))}% {t("off")}
                    </small>
                  ))}
                  {timing?.label && (
                    <div className="space-y-1 pt-0.5">
                      <div className="flex items-center justify-between text-[11px] text-amber-900 font-medium">
                        <span className="inline-flex items-center gap-1">
                          <Clock size={11} />
                          {timing.label}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-amber-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${timing.pct}%` }}
                        />
                      </div>
                    </div>
                  )}
                  <div className="pack-details">
                    <div className="pack-price">
                      <strong>{money(offerPrice)} <small>/ {t("pack")}</small></strong>
                      {bestOffer && <s>{money(basePrice)}</s>}
                    </div>
                    {Number(p.units_per_pack)>1&&<p>{money(offerPrice/Number(p.units_per_pack))} / {t(p.selling_label||p.unit||'piece')}</p>}
                    {p.retail_price && <p className="retail-price">{t('Suggested retail')} · {money(Number(p.retail_price))} / {t(p.selling_label)}</p>}
                    <p>{p.minimum_packs === 1 ? t("Minimum 1 pack") : t("Minimum {} packs", digits(p.minimum_packs))}</p>
                    <p>{p.available_packs === 1 ? t("1 pack available") : t("{} packs available", digits(p.available_packs))}</p>
                  </div>
                  {role === "retailer" && (
                    <><div className="pick-packs">
                      <button type="button" aria-label={t('Decrease packs')+' · '+p.name} disabled={chosen<=minimum} onClick={()=>setQuantities({...quantities,[p.id]:chosen-1})}>−</button>
                      <span>{digits(chosen)} {t(chosen===1?'pack':'packs')}</span>
                      <button type="button" aria-label={t('Increase packs')+' · '+p.name} disabled={chosen>=remaining} onClick={()=>setQuantities({...quantities,[p.id]:chosen+1})}>+</button>
                    </div><button
                      className="add"
                      disabled={
                        p.available_packs < p.minimum_packs ||
                        (cart.find((row) => row.product_id === p.id)?.quantity ||
                          0) >= p.available_packs
                      }
                      onClick={() => {addProductToCart(p, chosen);setQuantities({...quantities,[p.id]:1})}}
                    >
                      <Plus size={15} />
                      {t(
                        p.available_packs < p.minimum_packs
                          ? "Unavailable"
                          : "Add to cart",
                      )}
                    </button></>
                  )}
                </div>
              </article>
            );
          })}
      </div>
      {products.some((p) => p.image_path) && (
        <p className="photo-credit">

          <a href="/products/credits.html" target="_blank" rel="noreferrer">
            {t("Photo credits")}
          </a>
        </p>
      )}
      {total > 24 && (
        <div className="quick-links">
          <button disabled={page === 1} onClick={() => setPage(page - 1)}>
            {t("Previous")}
          </button>
          <span>
            {page} / {Math.ceil(total / 24)}
          </span>
          <button
            disabled={page * 24 >= total}
            onClick={() => setPage(page + 1)}
          >
            {t("Next")}
          </button>
        </div>
      )}
      </>}
      {view === 'cart' && role === 'retailer' && (
        <div className="cart-page">
          <div className="cart-lines space-y-4">
            <div className="flex items-center justify-between gap-2">
              <strong>{cart.length === 1 ? t('1 product') : t('{} products',cart.length)} · {packCount === 1 ? t('1 pack') : packCount+' '+t('packs')}</strong>
              {cart.length > 0 && <button className="language" disabled={placing} onClick={()=>setCart([])}>{t('Clear')}</button>}
            </div>
            {cart.length === 0 ? (
              <div className="p-6 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-1">
                <p className="text-sm font-medium text-slate-700">
                  {t("Add products from the catalogue or recommendations below.")}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {[...groups].map(([supplier, indices]) => {
                  const groupTotal = indices.reduce((s, i) => s + linePricing(cart[i]).total, 0);
                  return (
                    <section key={supplier} className="rounded-xl border border-slate-200 overflow-hidden bg-slate-50/60">
                      <div className="px-3.5 py-2 bg-emerald-50/80 border-b border-emerald-100 flex items-center justify-between text-xs">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                          <Store size={14} className="text-emerald-700" />
                          {supplier}
                        </span>
                        <span className="font-semibold text-emerald-900">{money(groupTotal)}</span>
                      </div>
                      <div className="divide-y divide-slate-200/80 bg-white">
                        {indices.map((i) => {
                          const c = cart[i];
                          const { discount, unitPrice, total } = linePricing(c);
                          const updateQty = (next: number) => {
                            const val = Math.min(c.maximum, Math.max(c.minimum, Math.trunc(next)));
                            setCart((prev) => prev.map((x, j) => (j === i ? { ...x, quantity: val } : x)));
                          };
                          const thumb =
                            c.image_path ??
                            products.find((p) => p.id === c.product_id)?.image_path;
                          return (
                            <div key={i} className="p-3 flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-44 flex-1">
                                {thumb ? (
                                  <img
                                    {...asset(thumb)}
                                    alt=""
                                    className="w-11 h-11 rounded-lg object-contain bg-white p-1 border border-slate-200 shrink-0"
                                  />
                                ) : (
                                  <span className="w-11 h-11 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-500 shrink-0">
                                    <Package size={18} />
                                  </span>
                                )}
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold text-slate-900">
                                    {lang === "bn" ? localUnit(c.labelBn || c.label) : c.label}
                                  </div>
                                  <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                    <span>{money(unitPrice)} / {t("pack")}</span>
                                    {discount > 0 && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-semibold">
                                        -{discount}%
                                      </span>
                                    )}
                                    <span>· {c.minimum === 1 ? t("Minimum 1 pack") : t("Minimum {} packs", c.minimum)}</span>
                                  </div>
                                </div>
                              </div>
                              <div className="inline-flex items-center border border-slate-300 rounded-lg bg-white overflow-hidden">
                                <button
                                  type="button"
                                  disabled={placing || c.quantity <= c.minimum}
                                  onClick={() => updateQty(c.quantity - 1)}
                                  className="px-2 py-1.5 hover:bg-slate-100 text-slate-700 disabled:opacity-40"
                                  aria-label="Decrease quantity"
                                >
                                  <Minus size={13} />
                                </button>
                                <input
                                  type="number"
                                  aria-label={t("packs") + " · " + c.label}
                                  min={c.minimum}
                                  max={c.maximum}
                                  disabled={placing}
                                  value={c.quantity}
                                  onChange={(e) => updateQty(Number(e.target.value))}
                                  className="w-12 text-center py-1 text-xs font-semibold border-x border-slate-200 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={placing || c.quantity >= c.maximum}
                                  onClick={() => updateQty(c.quantity + 1)}
                                  className="px-2 py-1.5 hover:bg-slate-100 text-slate-700 disabled:opacity-40"
                                  aria-label="Increase quantity"
                                >
                                  <Plus size={13} />
                                </button>
                              </div>
                              <div className="text-right min-w-20">
                                <div className="text-xs font-bold text-slate-900">{money(total)}</div>
                              </div>
                              <button
                                type="button"
                                disabled={placing}
                                onClick={() => setCart((prev) => prev.filter((_, j) => j !== i))}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                                aria-label={t("Remove")}
                                title={t("Remove")}
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
          <aside className="checkout-panel">
            {cart.length > 0 && <div className="checkout-summary">
              <h3>{t('Order summary')}</h3>
              {[...groups].map(([supplier,indices])=><p key={supplier}>
                <span>{supplier}
                  {paymentMethod.startsWith("advance") && cart[indices[0]].advance_percent && <small className="block">{t("Advance")} · {cart[indices[0]].advance_percent}%</small>}
                  {paymentMethod.includes("credit") && cart[indices[0]].credit_days && <small className="block">{t("Payment due {} days after invoice",cart[indices[0]].credit_days)}</small>}
                </span>
                <strong>{money(indices.reduce((sum,i)=>sum+linePricing(cart[i]).total,0))}</strong>
              </p>)}
              <p className="checkout-total"><strong>{t("Subtotal")}</strong><strong>{money(subtotal)}</strong></p>
              <div className="terms-choice"><label>{t("Payment terms")}
                <select value={paymentMethod} onChange={e=>chooseMethod(e.target.value)}><option value="">{t('Choose payment terms')}</option>{Object.entries(methods).filter(([k])=>k!=="flex").map(([key,label])=><option key={key} value={key}>{t(label)}</option>)}</select>
                </label><small>{t(!paymentMethod?'Choose payment terms':paymentMethod==="cod"?"Pay your driver when the order arrives.":paymentMethod==="credit"?"Pay by the invoice deadline.":paymentMethod==="advance_credit"?"Pay the advance first. Pay the rest online after delivery.":paymentMethod==="advance_cod"?"Pay the advance first. Pay the driver the rest in cash.":"Pay each supplier after they confirm your order.")}</small></div>
              <button disabled={placing||!paymentMethod} onClick={placeOrder} className="add">
                <ShoppingBasket size={17}/>{placing ? t('Placing Order...') : t('Place order')} · {money(subtotal)}
              </button>
            </div>}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="p-1.5 rounded-lg bg-amber-100 text-amber-800">
                    <Sparkles size={15} />
                  </span>
                  <h4 id="reorder" className="text-sm font-semibold text-slate-900">
                    {t("Reorder Recommendations (")}
                    {recommendations.length})
                  </h4>
                </div>
              </div>
              <div className="space-y-2.5 max-h-60 overflow-auto">
                {recommendations.map((r) => {
                  const prod = products.find((p) => p.id === r.product_id);
                  const prodName = prod
                    ? lang === "bn"
                      ? prod.name_bn || prod.name
                      : prod.name
                    : `${t("Product #")}${r.product_id}`;
                  const unitPrice = prod ? Number(prod.price_per_pack) : null;
                  const estCost = unitPrice !== null ? unitPrice * Number(r.suggested_packs || 0) : null;
                  const inCart = cart.some((c) => c.product_id === r.product_id);
                  return (
                    <div
                      key={r.id}
                      className="p-3 rounded-xl border border-amber-200 bg-amber-50/45 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        {prod?.image_path ? (
                          <img
                            {...asset(prod.image_path)}
                            alt=""
                            className="w-11 h-11 rounded-lg object-contain bg-white p-1 border border-amber-100 shrink-0"
                          />
                        ) : (
                          <span className="w-11 h-11 rounded-lg bg-white border border-amber-100 flex items-center justify-center text-amber-700 shrink-0">
                            <Package size={18} />
                          </span>
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-slate-900 truncate">{prodName}</div>
                          {prod && (
                            <div className="text-[11px] text-slate-600 truncate">
                              {localUnit(prod.pack_label)} · {prod.supplier}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-semibold">
                              {t("Suggested:")} {r.suggested_packs} {t("packs")}
                            </span>
                            {estCost !== null && (
                              <span className="font-semibold text-emerald-800">{money(estCost)}</span>
                            )}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={placing || inCart}
                        onClick={() => addRecToCart(r)}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold shrink-0 shadow-xs ${
                          inCart
                            ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-200"
                            : "bg-emerald-700 hover:bg-emerald-800 text-white"
                        }`}
                      >
                        {!inCart && <Plus size={13} />}
                        {inCart ? t("In cart") : t("Add")}
                      </button>
                    </div>
                  );
                })}
                {recommendations.length === 0 && (
                  <div className="p-4 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center text-xs text-slate-500">
                    {t("No published recommendations.")}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      )}
      {view === 'orders' && role === 'retailer' && (
        <div className="orders-page">
          <div className="order-filters">
            {['','pending','processing','delivered','closed'].map(group=>
              <button key={group} aria-pressed={orderGroup===group} onClick={()=>changeOrderPage(1,group)}>
                {group ? statusLabel(group) : t('All orders')}
              </button>)}
          </div>
          {loadingOrders && <p role="status">{t('Loading…')}</p>}
          {!loadingOrders && !orders.length && !err && <div className="orders-empty"><h3>{t(orderGroup?'No orders in this view.':'No orders yet')}</h3>
          <p>{t('Browse products from your suppliers to place an order.')}</p><button className="language" onClick={()=>navigate('catalogue')}>{t('Browse catalogue')} →</button></div>}
          <div className="order-list">
              {orders.map((o) => {
                const isSelected = selectedOrder?.id === o.id;
                const badgeStyle =
                  o.status === "accepted" || o.status === "delivered" || o.status === "completed"
                    ? "bg-emerald-100 text-emerald-800"
                    : o.status === "rejected" || o.status === "cancelled"
                      ? "bg-rose-100 text-rose-800"
                      : o.status === "partially_fulfilled" || o.status === "replacement_pending"
                        ? "bg-sky-100 text-sky-800"
                        : "bg-amber-100 text-amber-800";
                return (
                  <article className="order-row" key={o.id}>
                    <button className="order-summary" aria-expanded={isSelected}
                      onClick={()=>{
                        if (!isSelected) void openOrder(o.id);
                        openSummary(o.id);
                      }}>
                      <span className="order-identity">
                        <strong>{code(o.id)}</strong>
                        <small>{new Date(o.created_at).toLocaleDateString(lang==='bn'?'bn-BD':'en-GB',{day:'numeric',month:'short',year:'numeric'})}</small>
                      </span>
                      <span className="order-products">
                        <strong>{o.supplier_name || filterData.suppliers.find(s=>s.id===o.supplier_id)?.name || t("Supplier")}</strong>
                        <small>{o.items.map((item:any)=>item.replacement && item.replacement.status!=='rejected'?item.product_name+' → '+item.replacement.product_name:item.product_name).join(', ')}</small>
                      </span>
                      <span className={'order-status '+badgeStyle}>{o.status==='replacement_pending'?t('Review replacement'):statusLabel(o.status)}</span>
                      <strong className="order-price">{money(Number(['pending','replacement_pending'].includes(o.status)?o.requested_total:o.confirmed_total))}</strong>
                      <ChevronRight size={18} aria-hidden="true"/>
                    </button>
            {o.group!=='closed' && o.status!=='replacement_pending' && <div className="order-progress">
              {['Placed','Accepted','On the way','Delivered'].map((step,i)=><span key={step} data-done={i<=(o.group==='delivered'?3:o.delivery_stage!=='not_dispatched'?2:o.group==='processing'?1:0)}>{t(step)}</span>)}
            </div>}
            <div className="row-tools"><button onClick={()=>openSummary(o.id)}>{t('View details')}</button>
            {o.group==='processing' && o.status!=='replacement_pending' && <button onClick={()=>trackOrder(o.id)}>{t('Track delivery')}</button>}
            {!isSelected && <button onClick={()=>buyAgain(o)}>{t('Buy again')}</button>}</div>
            {isSelected && (
              <div className="order-detail space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-3">
                  <span className="text-sm font-semibold">
                    {" "}
                    <OrderLink id={o.id}/> {o.expected_delivery && ' · '+t('Expected delivery')+' '+o.expected_delivery}
                  </span>
                  <button className="language" onClick={()=>openLedger(o.id)}>{t('Ledger & payments')}</button>
                  <button className="language" onClick={()=>buyAgain()}>
                    <RotateCcw size={15} />
                    {t("Buy again")}
                  </button>
                  {selectedOrder.status === "pending" && (selectedOrder.allows_pending_edits || selectedOrder.allows_pending_cancellations) && (
                    <div className="flex gap-2">
                      <button
                        disabled={selectedOrder.allows_pending_edits === false}
                        onClick={saveOrderEdit}
                        className="px-2.5 py-1 bg-slate-800 text-white text-xs rounded"
                      >
                        {" "}
                        {t("Save quantities")}{" "}
                      </button>
                      <button
                        disabled={
                          selectedOrder.allows_pending_cancellations === false
                        }
                        onClick={cancelOrder}
                        className="px-2.5 py-1 border border-red-200 text-red-800 hover:bg-red-50 text-xs rounded"
                      >
                        {" "}
                        {t("Cancel Order")}{" "}
                      </button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  {(selectedOrder.items || []).map((it: any) => (
                    <div
                      key={it.id}
                      className="p-2 bg-slate-50 rounded border border-slate-200 text-xs space-y-1"
                    >
                      <div className="flex justify-between items-center">
                        <span className="font-medium">
                          {" "}
                          {it.product_name} · {localUnit(it.pack_label)} · {money(Number(it.unit_price))}
                        </span>
                        {selectedOrder.status === "pending" && selectedOrder.allows_pending_edits ? (
                          <input
                            type="number"
                            min={1}
                            aria-label={it.product_name}
                            value={editQty[it.id] ?? it.quantity}
                            onChange={(e) =>
                              setEditQty({
                                ...editQty,
                                [it.id]: Number(e.target.value),
                              })
                            }
                            className="w-16 px-1.5 py-0.5 border border-slate-300 rounded"
                          />
                        ) : (
                          <span>
                            {" "}
                            {t("Req:")} {it.quantity} {t("| Conf:")}{" "}
                            {it.confirmed_packs}
                          </span>
                        )}
                      </div>
                      {it.replacement && (
                        <div className="p-2 bg-amber-50 border border-amber-200 rounded flex justify-between items-center">
                          <span>
                            {" "}
                            {t("Replacement #")}
                            {it.replacement.id}: {it.replacement.product_name} ×{" "}
                            {it.replacement.quantity} @ ৳
                            {it.replacement.unit_price} (
                            {t(it.replacement.status)})
                          </span>
                          {it.replacement.status === "pending" && (
                            <div className="flex gap-1.5">
                              <button
                                onClick={() =>
                                  decideReplacement(
                                    it.replacement.id,
                                    "approve",
                                  )
                                }
                                className="px-2 py-0.5 bg-emerald-600 text-white rounded"
                              >
                                {" "}
                                {t("Approve")}{" "}
                              </button>
                              <button
                                onClick={() =>
                                  decideReplacement(it.replacement.id, "reject")
                                }
                                className="px-2 py-0.5 bg-red-600 text-white rounded"
                              >
                                {" "}
                                {t("Reject")}{" "}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {deliveryInfo && (
                  <div className="text-xs bg-slate-50 p-2.5 rounded border border-slate-200 space-y-1">
                    <div className="font-semibold text-slate-800">
                      {t("Delivery Tracking")}
                    </div>
                    <div className="text-slate-600">
                      {" "}
                      {t("Stage:")}{" "}
                      <span className="font-medium">
                        {deliveryInfo.receipt_state==="confirmed"?t("Delivered"):deliveryInfo.receipt_state==="ready"?t("Delivered · awaiting confirmation"):statusLabel((deliveryInfo.stage || "not_dispatched").replaceAll("_"," "))}
                      </span>
                      {deliveryInfo.proof?.driver_reference
                        ? ` • Driver: ${deliveryInfo.proof.driver_reference}`
                        : ""}
                      {deliveryInfo.proof?.delivered_at
                        ? ` • Delivered: ${new Date(deliveryInfo.proof.delivered_at).toLocaleString()}`
                        : ""}
                    </div>
                  </div>
                )}
              </div>
            )}
                  </article>
                );
              })}
          </div>
          {orderTotal > 20 && <div className="quick-links">
            <button disabled={orderPage===1} onClick={()=>changeOrderPage(orderPage-1)}>{t('Previous')}</button>
            <span>{orderPage} / {Math.ceil(orderTotal/20)}</span>
            <button disabled={orderPage*20>=orderTotal} onClick={()=>changeOrderPage(orderPage+1)}>{t('Next')}</button>
          </div>}
        </div>
      )}
    </div>
  );
}
