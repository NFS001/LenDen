import {asset} from '../asset';
import "./aisle.css";
import { ArrowRight, Package } from "lucide-react";
import { useLocale } from "../locale";

export interface AisleBrandOption {
  id?: number;
  name: string;
}

interface AisleFilterStripProps {
  categories: string[];
  brands: AisleBrandOption[];
  selectedCategory: string;
  selectedBrand: string;
  hasOtherFilters: boolean;
  onSelectCategory: (category: string) => void;
  onSelectBrand: (brandKey: string) => void;
  onClear: (jumpToResults?: boolean) => void;
}

const TILE_PASTELS = ["#edf2e4", "#f4ebe5", "#f3efe0", "#e9f0ec"];

const CATEGORY_IMAGES: Record<string, string> = {
  "Rice & Grains": "/products/market/muri.jpeg",
  "Cooking Oil": "/products/market/oil.webp",
  "Salt & Sugar": "/products/market/sugar.webp",
  "Flour & Baking": "/products/market/atta.webp",
  "Biscuits & Snacks": "/products/potata.png",
  "Sauces": "/products/market/tomato.webp",
  "Spices": "/products/market/turmeric.jpeg",
  "Noodles": "/products/market/maggi4.webp",
  "Tea & Coffee": "/products/market/coffee.webp",
  "Drinking Water": "/products/market/water.webp",
  "Personal Care": "/products/market/lux.webp",
  "Hygiene": "/products/market/lifebuoy.webp",
  "Laundry": "/products/rin-500g.png",
  Snacks: "/categories/snacks.png",
  Household: "/categories/household.png",
  Beverages: "/categories/beverages.png",
};

const INGREDIENTS: Record<string, string> = {
  "Cooking oils": "0% 0%", Grains: "100% 0%", Pulses: "0% 100%", Tea: "100% 100%",
};

const BRAND_IMAGES: Record<string, string> = {
  "PRAN": "/api/market-logos/pran.png",
  "Unilever": "/api/market-logos/unilever.png",
  "Fresh": "/api/market-logos/fresh.webp",
  "ACI": "/api/market-logos/aci.webp",
  "Square": "/api/market-logos/square.png",
  "TEER": "/api/market-logos/teer.png",
  "Nestlé": "/api/market-logos/nestle.png",
  "Akij": "/api/market-logos/akij.png",
  "Bombay Sweets": "/api/market-logos/bombay.png",
  "Ispahani": "/api/market-logos/ispahani.jpeg",
  "Bashundhara": "/api/market-logos/bashundhara.png",
  "Orchard": "/brands/orchard.svg",
  "Harvest": "/brands/harvest.svg",
  "River Pop": "/brands/river-pop.svg",

  Uthan: "/brands/uthan.png",
  Shonar: "/brands/shonar.png",
  Bombay: "/brands/bombay.png",

};

export function AisleFilterStrip({
  categories,
  brands,
  selectedCategory,
  selectedBrand,
  hasOtherFilters,
  onSelectCategory,
  onSelectBrand,
  onClear,
}: AisleFilterStripProps) {
  const { t } = useLocale();

  return (
    <section className="aisles space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-bold text-slate-900 tracking-tight">
          {t("What's on your list?")}
        </h3>
        <button
          type="button"
          onClick={() => onClear(true)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-emerald-800"
        >
          {t("All products")}
          <ArrowRight size={14} />
        </button>
      </div>

      {/* Category Aisle Tiles */}
      <div className="aisle-rail">
        {["", ...categories].map((cat, idx) => {
          const active = selectedCategory === cat && !selectedBrand && (cat !== "" || !hasOtherFilters);
          const img = cat ? CATEGORY_IMAGES[cat] : "/categories/pantry.png";
          return (
            <button
              key={cat || "__all__"}
              type="button"
              aria-pressed={active}
              onClick={event => {
                const tile = event.currentTarget;
                const rail = tile.parentElement!;
                const bounds = tile.getBoundingClientRect();
                const view = rail.getBoundingClientRect();
                if (bounds.left < view.left) rail.scrollLeft += bounds.left - view.left;
                else if (bounds.right > view.right) rail.scrollLeft += bounds.right - view.right;
                if (cat) onSelectCategory(active ? "" : cat);
                else onClear();
              }}
              className="aisle-tile"
            >
              <span className="aisle-image" style={{ backgroundColor: TILE_PASTELS[idx % TILE_PASTELS.length] }}>
                {INGREDIENTS[cat] ? (
                  <span className="aisle-crop">
                    <img className="aisle-sprite" {...asset('/categories/ingredients.png')} alt=""
                      style={{transformOrigin: INGREDIENTS[cat]}}/>
                  </span>
                ) : img ? (
                  <img {...asset(img)} alt=""/>
                ) : <Package size={30}/>}
              </span>
              <span>{t(cat || "All products")}</span>
            </button>
          );
        })}
      </div>

      {/* Uniform Brand Logo Chips */}
      <div className="aisle-brands flex flex-wrap items-center gap-2 pt-1" hidden={!brands.length}>
        <span className="text-xs font-semibold text-slate-500 mr-1">{t("Brands")}:</span>
        {brands.map((b) => {
          const key = b.id !== undefined ? String(b.id) : b.name;
          const active = selectedBrand === key || selectedBrand === b.name;
          const img = BRAND_IMAGES[b.name];
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectBrand(active ? "" : key)}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
                active
                  ? "bg-emerald-50 border-emerald-700 text-emerald-900 inset-ring-2 inset-ring-emerald-700"
                  : "bg-white border-slate-200 text-slate-700 hover:border-emerald-600"
              }`}
            >
              <span className="w-8 h-6 flex items-center justify-center shrink-0">
                {img ? (
                  <img {...asset(img)} alt="" className="max-w-full max-h-full object-contain" />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-emerald-800 text-[#fffae8] flex items-center justify-center text-[10px] font-bold">
                    {b.name.trim().charAt(0).toUpperCase()}
                  </span>
                )}
              </span>
              <span>{b.name.replace(/^LenDen Demo /, "")}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
