import { useEffect, useRef, useState } from "react";
import { Icon } from "../landing/icons";
import { formatPaise, type CatalogPack, type ProductCategory } from "./residentApi";

/** Shopfront category order, matching the design's category rail. */
export const categories: Array<{ id: ProductCategory; label: string }> = [
  { id: "vegetables", label: "Vegetables" },
  { id: "fruits", label: "Fruits" },
  { id: "leafy", label: "Leafy Greens" },
  { id: "roots", label: "Root Vegetables" },
  { id: "herbs", label: "Herbs & Greens" },
  { id: "staples", label: "Staples" },
];

export interface Favourites {
  ids: Set<number> | null;
  toggle: (productId: number) => void;
}

export type CategoryFilter = ProductCategory | "all";

export interface ProductGroup {
  key: string;
  name: string;
  packs: CatalogPack[];
  lead: CatalogPack;
}

const fallbackImages: Array<[RegExp, string]> = [
  [/tomato/i, "/landing/produce-tomato.jpg"],
  [/okra|bhindi|ladies/i, "/landing/produce-okra.jpg"],
  [/mango|alphonso/i, "/landing/produce-mango.jpg"],
  [/pomegranate|anar/i, "/landing/produce-pomegranate.jpg"],
];

export function productImage(pack: CatalogPack) {
  if (pack.image_url) return pack.image_url;
  return fallbackImages.find(([pattern]) => pattern.test(pack.product_name))?.[1] ?? "/landing/produce.jpg";
}

function savings(pack: CatalogPack) {
  if (!pack.mrp_paise || pack.mrp_paise <= pack.price_paise) return 0;
  return Math.round((1 - pack.price_paise / pack.mrp_paise) * 100);
}

export function groupProducts(packs: CatalogPack[]): ProductGroup[] {
  const groups = new Map<string, CatalogPack[]>();
  for (const pack of packs) {
    const key = pack.product_id !== undefined ? "id:" + pack.product_id : "name:" + pack.product_name;
    groups.set(key, [...(groups.get(key) ?? []), pack]);
  }
  return [...groups].map(([key, items]) => {
    const sorted = [...items].sort((a, b) => a.price_paise - b.price_paise);
    // Lead with the cheapest pack that is in stock, so the card's Add button works.
    return { key, name: items[0].product_name, packs: sorted, lead: sorted.find((pack) => pack.available_packs > 0) ?? sorted[0] };
  });
}

function Badges({ pack }: { pack: CatalogPack }) {
  return (
    <>
      {pack.organic && <span className="shop-badge shop-badge--organic">Organic</span>}
      {pack.grade && <span className="shop-badge">Grade {pack.grade}</span>}
    </>
  );
}

function Price({ pack }: { pack: CatalogPack }) {
  const off = savings(pack);
  return (
    <span className="shop-price">
      <strong>{formatPaise(pack.price_paise)}</strong>
      {off > 0 && <><s aria-label={"MRP " + formatPaise(pack.mrp_paise!)}>{formatPaise(pack.mrp_paise!)}</s><span className="shop-save">Save {off}%</span></>}
    </span>
  );
}

export interface CartControls {
  quantity: (pack: CatalogPack) => number;
  change: (pack: CatalogPack, quantity: number) => void;
  canEdit: boolean;
}

/** A heart toggle, shown only when favourites are available for this account. */
export function FavouriteButton({ pack, favourites, className = "shop-heart" }: {
  pack: CatalogPack; favourites?: Favourites; className?: string;
}) {
  if (!favourites?.ids || pack.product_id === undefined) return null;
  const saved = favourites.ids.has(pack.product_id);
  return (
    <button type="button" className={className} aria-pressed={saved}
      aria-label={(saved ? "Remove " : "Save ") + pack.product_name + (saved ? " from favourites" : " to favourites")}
      onClick={() => favourites.toggle(pack.product_id!)}>
      <Icon name={saved ? "heart" : "heartOutline"} size={20} />
    </button>
  );
}

/** The Add button keeps one accessible name whether it reads "+ Add" or "+" in the stepper. */
export function AddControl({ pack, cart, wide = false }: { pack: CatalogPack; cart: CartControls; wide?: boolean }) {
  const count = cart.quantity(pack);
  if (!pack.available_packs) return <span className="shop-sold-out">Sold out</span>;
  const add = (
    <button type="button" className={count ? "shop-step" : wide ? "shop-add shop-add--wide" : "shop-add"} aria-label={"Add " + pack.name + " of " + pack.product_name}
      disabled={!cart.canEdit || count >= pack.available_packs} onClick={() => cart.change(pack, count + 1)}>
      {count ? "+" : wide ? "Add to cart — " + formatPaise(pack.price_paise) : "+ Add"}
    </button>
  );
  if (!count) return add;
  return (
    <span className="shop-stepper">
      <button type="button" className="shop-step" aria-label={"Decrease " + pack.name + " of " + pack.product_name}
        disabled={!cart.canEdit} onClick={() => cart.change(pack, count - 1)}>−</button>
      <span aria-live="polite" aria-label={count + " in cart"}>{count}</span>
      {add}
    </span>
  );
}

export function ProductCard({ group, cart, open, favourites }: {
  group: ProductGroup; cart: CartControls; open: (group: ProductGroup) => void; favourites?: Favourites;
}) {
  const { lead } = group;
  return (
    <li className={"shop-card" + (lead.available_packs ? "" : " shop-card--sold-out")}>
      <div className="shop-card-media">
        <img src={productImage(lead)} alt="" loading="lazy" />
        {lead.origin && <span className="shop-origin">{lead.origin}</span>}
        <FavouriteButton pack={lead} favourites={favourites} />
      </div>
      <div className="shop-card-body">
        <div className="shop-badges"><Badges pack={lead} /></div>
        <h3><button type="button" className="shop-card-open" onClick={() => open(group)}>{group.name}</button></h3>
        <p className="shop-muted">{lead.name}{group.packs.length > 1 && ` · ${group.packs.length} sizes`}</p>
        {lead.description && <p className="shop-muted shop-card-description">{lead.description}</p>}
      </div>
      <div className="shop-card-foot">
        <Price pack={lead} />
        <AddControl pack={lead} cart={cart} />
      </div>
    </li>
  );
}

function ProductDetails({ group, related, cart, delivery, open, close, favourites }: {
  group: ProductGroup;
  related: ProductGroup[];
  cart: CartControls;
  delivery: string;
  open: (group: ProductGroup) => void;
  close: () => void;
  favourites?: Favourites;
}) {
  const [packId, setPackId] = useState(group.lead.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const pack = group.packs.find((item) => item.id === packId) ?? group.lead;
  const category = categories.find(({ id }) => id === group.lead.category)?.label;
  useEffect(() => heading.current?.focus(), [group.key]);
  return (
    <article className="shop-details" aria-labelledby="shop-details-title">
      <nav className="shop-breadcrumb" aria-label="Breadcrumb">
        <button type="button" className="shop-back" onClick={close}>← Back to produce</button>
        <ol>
          <li>Shop</li>
          {category && <li>{category}</li>}
          <li aria-current="page">{group.name}</li>
        </ol>
      </nav>
      <div className="shop-details-grid">
        <div className="shop-details-media">
          <img src={productImage(pack)} alt="" />
        </div>
        <div className="shop-details-body">
          <div className="shop-badges">
            <Badges pack={pack} />
            {pack.distance_km != null && <span className="shop-badge">{pack.distance_km} km sourced</span>}
          </div>
          <div className="shop-details-title">
            <h2 id="shop-details-title" tabIndex={-1} ref={heading}>{group.name}</h2>
            <FavouriteButton pack={pack} favourites={favourites} className="shop-heart shop-heart--inline" />
          </div>
          <Price pack={pack} />
          {group.packs.length > 1 && (
            <fieldset className="shop-sizes">
              <legend>Select pack size</legend>
              {group.packs.map((item) => (
                <label key={item.id} className={item.id === pack.id ? "is-selected" : undefined}>
                  <input type="radio" name="pack-size" value={item.id} checked={item.id === pack.id} onChange={() => setPackId(item.id)} />
                  {item.name} – {formatPaise(item.price_paise)}{!item.available_packs && " · sold out"}
                </label>
              ))}
            </fieldset>
          )}
          {pack.description && <p>{pack.description}</p>}
          <dl className="shop-facts">
            <div><dt>Freshness &amp; delivery</dt><dd>Harvested for your order · {delivery}</dd></div>
            {pack.origin && (
              <div><dt>Regional sourcing</dt><dd>{pack.origin}{pack.distance_km != null && ` · ${pack.distance_km} km from your city`}</dd></div>
            )}
            {pack.storage_tip && <div><dt>Storage</dt><dd>{pack.storage_tip}</dd></div>}
            <div><dt>Availability</dt><dd>{pack.available_packs ? pack.available_packs + " packs left" : "Sold out for now"}</dd></div>
          </dl>
          <div className="shop-details-cta">
            <AddControl pack={pack} cart={cart} wide />
            {cart.quantity(pack) > 0 && <p className="shop-muted">{formatPaise(pack.price_paise * cart.quantity(pack))} in your cart</p>}
          </div>
        </div>
      </div>
      {related.length > 0 && (
        <section aria-labelledby="shop-related-title" className="shop-related">
          <h3 id="shop-related-title">Related produce</h3>
          <ul className="shop-grid">
            {related.map((item) => <ProductCard key={item.key} group={item} cart={cart} open={open} favourites={favourites} />)}
          </ul>
        </section>
      )}
    </article>
  );
}

type Sort = "recommended" | "price-low" | "price-high" | "name";

const filterLabels = { organic: "Organic", graded: "Grade A & above", stock: "In stock" } as const;
type Filter = keyof typeof filterLabels;

export default function ShopCatalog({ packs, cart, delivery, category, onCategory, favourites, openKey, onOpen }: {
  packs: CatalogPack[];
  cart: CartControls;
  delivery: string;
  category: CategoryFilter;
  onCategory: (category: CategoryFilter) => void;
  favourites?: Favourites;
  openKey: string | undefined;
  onOpen: (key: string | undefined) => void;
}) {
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<Set<Filter>>(() => new Set());
  const [sort, setSort] = useState<Sort>("recommended");
  const products = groupProducts(packs);
  const term = search.trim().toLocaleLowerCase();
  const present = categories.filter(({ id }) => products.some((group) => group.lead.category === id));
  const visible = products.filter((group) =>
    (category === "all" || group.lead.category === category) &&
    (!filters.has("organic") || group.packs.some((pack) => pack.organic)) &&
    (!filters.has("graded") || group.packs.some((pack) => pack.grade === "A" || pack.grade === "A+")) &&
    (!filters.has("stock") || group.packs.some((pack) => pack.available_packs > 0)) &&
    group.packs.some((pack) => [pack.product_name, pack.name, pack.description, pack.origin ?? ""]
      .some((text) => text.toLocaleLowerCase().includes(term))));
  if (sort === "price-low") visible.sort((a, b) => a.lead.price_paise - b.lead.price_paise);
  if (sort === "price-high") visible.sort((a, b) => b.lead.price_paise - a.lead.price_paise);
  if (sort === "name") visible.sort((a, b) => a.name.localeCompare(b.name));
  const opened = products.find((group) => group.key === openKey);

  if (opened) {
    const related = products.filter((group) => group.key !== opened.key && group.lead.category === opened.lead.category).slice(0, 4);
    return <ProductDetails key={opened.key} group={opened} related={related} cart={cart} delivery={delivery} favourites={favourites}
      open={(group) => onOpen(group.key)} close={() => onOpen(undefined)} />;
  }

  function toggle(filter: Filter) {
    setFilters((current) => {
      const next = new Set(current);
      if (next.has(filter)) next.delete(filter); else next.add(filter);
      return next;
    });
  }

  return (
    <>
      {packs.length === 0 && <p>No packs are listed right now.</p>}
      {packs.length > 0 && (
        <div className="shop-toolbar">
          <label className="shop-search">
            <span className="sr-only">Search produce</span>
            <Icon name="search" size={20} />
            <input type="search" value={search} placeholder="Search fresh fruits & vegetables…" onChange={(event) => setSearch(event.currentTarget.value)} />
          </label>
          {present.length > 1 && (
            <div className="shop-categories" role="group" aria-label="Categories">
              <button type="button" aria-pressed={category === "all"} onClick={() => onCategory("all")}>All</button>
              {present.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={category === id} onClick={() => onCategory(id)}>{label}</button>
              ))}
            </div>
          )}
          <div className="shop-refine">
            <div className="shop-filters" role="group" aria-label="Filters">
              {(Object.keys(filterLabels) as Filter[]).map((filter) => (
                <button key={filter} type="button" aria-pressed={filters.has(filter)} onClick={() => toggle(filter)}>{filterLabels[filter]}</button>
              ))}
            </div>
            <label className="shop-sort">
              Sort by
              <select value={sort} onChange={(event) => setSort(event.currentTarget.value as Sort)}>
                <option value="recommended">Recommended</option>
                <option value="price-low">Price: low to high</option>
                <option value="price-high">Price: high to low</option>
                <option value="name">Name</option>
              </select>
            </label>
          </div>
          <p className="shop-count" role="status">{visible.length} {visible.length === 1 ? "product" : "products"}</p>
        </div>
      )}
      {packs.length > 0 && visible.length === 0 && <p role="status">No packs match your search.</p>}
      <ul className="shop-grid">
        {visible.map((group) => <ProductCard key={group.key} group={group} cart={cart} favourites={favourites} open={(next) => onOpen(next.key)} />)}
      </ul>
    </>
  );
}
