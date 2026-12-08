import { useCallback, useEffect, useState, type FormEvent } from "react";
import { intakeRequest, units, type Unit } from "../api/intake";
import { formatRate, parseRate, staffError, writeStaff } from "../api/procurement";
import "./staffCatalog.css";

const catalogPath = "staff/catalog/";

interface Product {
  id: number;
  name: string;
  description: string;
  unit: Unit;
  category: string;
  organic: boolean;
  grade: string;
  origin: string;
  distance_km: number | null;
  storage_tip: string;
  image_url: string;
}

const categoryOptions = [
  ["vegetables", "Vegetables"], ["fruits", "Fruits"], ["leafy", "Leafy Greens"],
  ["roots", "Root Vegetables"], ["herbs", "Herbs & Greens"], ["staples", "Staples"],
] as const;

function shopfrontTerms(fields: FormData) {
  const distance = String(fields.get("distance_km") ?? "").trim();
  return {
    description: fields.get("description"),
    category: fields.get("category"),
    organic: fields.has("organic"),
    grade: fields.get("grade"),
    origin: String(fields.get("origin") ?? "").trim(),
    distance_km: distance ? Number(distance) : null,
    storage_tip: String(fields.get("storage_tip") ?? "").trim(),
    image_url: String(fields.get("image_url") ?? "").trim(),
  };
}

/** Details residents see on product cards. They never change the price. */
function ShopfrontFields({ product }: { product?: Product }) {
  return (
    <>
      <label>Public description<textarea name="description" maxLength={600} rows={3} defaultValue={product?.description} /></label>
      <div className="intake-field-pair">
        <label>Shop category
          <select name="category" defaultValue={product?.category ?? "vegetables"}>
            {categoryOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Quality grade
          <select name="grade" defaultValue={product?.grade ?? ""}>
            <option value="">Not graded</option>
            <option value="A">Grade A</option>
            <option value="A+">Grade A+</option>
          </select>
        </label>
      </div>
      <div className="intake-field-pair">
        <label>Farm origin<input name="origin" maxLength={80} placeholder="e.g., Zaheerabad" defaultValue={product?.origin} /></label>
        <label>Distance from city (km)
          <input name="distance_km" type="number" min={0} max={500} inputMode="numeric" defaultValue={product?.distance_km ?? ""} />
        </label>
      </div>
      <label>Storage tip<input name="storage_tip" maxLength={300} placeholder="e.g., Refrigerate after 2 days" defaultValue={product?.storage_tip} /></label>
      <label>Photo link
        <input name="image_url" maxLength={500} placeholder="https://… or /landing/produce.jpg" defaultValue={product?.image_url} />
      </label>
      <label className="staff-catalog-check">
        <input name="organic" type="checkbox" defaultChecked={product?.organic} />
        Verified organic
      </label>
    </>
  );
}

interface Pack {
  id: number;
  product_id: number;
  product_name: string;
  name: string;
  unit: Unit;
  inventory_quantity: string;
  price_paise: number;
  mrp_paise: number | null;
  price_version: string;
  published: boolean;
  available_packs: number;
}

interface UnmappedLot {
  id: number;
  code: string;
  received_as: string;
  unit: Unit;
}

interface Catalog {
  products: Product[];
  packs: Pack[];
  unmapped_lots: UnmappedLot[];
}

function PackEditor({ catalog, pack, busy, submit, close }: {
  catalog: Catalog;
  pack?: Pack;
  busy: boolean;
  submit: (event: FormEvent<HTMLFormElement>, pack?: Pack) => void;
  close?: () => void;
}) {
  return (
    <form onSubmit={(event) => submit(event, pack)}>
      <fieldset className="intake-fields" disabled={busy}>
        {pack ? <p>{pack.product_name} · Base unit {pack.unit}</p> : (
          <label>Company product
            <select name="product_id" required defaultValue="">
              <option value="" disabled>Select a product</option>
              {catalog.products.map((product) => (
                <option key={product.id} value={product.id}>{product.name} ({product.unit})</option>
              ))}
            </select>
          </label>
        )}
        <label>Pack name<input name="name" required maxLength={120} defaultValue={pack?.name} /></label>
        <div className="intake-field-pair">
          <label>Inventory units per pack
            <input name="inventory_quantity" inputMode="decimal" required maxLength={13}
              pattern="[0-9]+([.][0-9]{1,3})?" defaultValue={pack?.inventory_quantity} />
          </label>
          <label>Price per pack (₹)
            <input name="price" inputMode="decimal" required maxLength={11}
              pattern="[0-9]+([.][0-9]{1,2})?" defaultValue={pack && (pack.price_paise / 100).toFixed(2)} />
          </label>
        </div>
        <label>MRP per pack (₹, optional)
          <input name="mrp" inputMode="decimal" maxLength={11} pattern="[0-9]+([.][0-9]{1,2})?"
            defaultValue={pack?.mrp_paise ? (pack.mrp_paise / 100).toFixed(2) : ""} />
        </label>
        <label className="staff-catalog-check">
          <input name="published" type="checkbox" defaultChecked={pack?.published} />
          Publish to eligible residents
        </label>
        <div className="intake-actions">
          <button type="submit">{pack ? "Save pack" : "Create pack"}</button>
          {close && <button type="button" className="staff-outline" onClick={close}>Cancel editing</button>}
        </div>
      </fieldset>
    </form>
  );
}

export default function StaffCatalog({ heading: Heading = "h1" }: { heading?: "h1" | "h2" }) {
  const [catalog, setCatalog] = useState<Catalog>();
  const [search, setSearch] = useState("");
  const [publication, setPublication] = useState("all");
  const [editingId, setEditingId] = useState<number>();
  const [editingProductId, setEditingProductId] = useState<number>();
  const [lotId, setLotId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoadError("");
    try {
      setCatalog(await intakeRequest<Catalog>(catalogPath));
    } catch {
      setLoadError("Could not load the catalog. Try again.");
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  async function change(event: FormEvent<HTMLFormElement>, action: (fields: FormData) => Promise<string>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const message = await action(new FormData(form));
      form.reset();
      setNotice(message);
      await refresh();
    } catch (cause) {
      setError(staffError(cause));
    } finally {
      setBusy(false);
    }
  }

  function submitProduct(event: FormEvent<HTMLFormElement>) {
    void change(event, async (fields) => {
      await writeStaff(catalogPath + "products/", {
        name: fields.get("name"), unit: fields.get("unit"), ...shopfrontTerms(fields),
      });
      return "Company product created.";
    });
  }

  function saveProduct(event: FormEvent<HTMLFormElement>, product: Product) {
    void change(event, async (fields) => {
      await writeStaff(catalogPath + "products/" + product.id + "/", { name: fields.get("name"), ...shopfrontTerms(fields) }, "PATCH");
      setEditingProductId(undefined);
      return "Product details saved.";
    });
  }

  function submitPack(event: FormEvent<HTMLFormElement>, pack?: Pack) {
    void change(event, async (fields) => {
      const terms = {
        name: fields.get("name"),
        inventory_quantity: fields.get("inventory_quantity"),
        price_paise: parseRate(String(fields.get("price"))),
        mrp_paise: String(fields.get("mrp") ?? "").trim() ? parseRate(String(fields.get("mrp"))) : null,
        published: fields.has("published"),
      };
      if (pack) {
        await writeStaff(catalogPath + "packs/" + pack.id + "/", terms, "PATCH");
        setEditingId(undefined);
        return "Pack updated.";
      }
      await writeStaff(catalogPath + "packs/", { ...terms, product_id: Number(fields.get("product_id")) });
      return "Pack created.";
    });
  }

  function submitMapping(event: FormEvent<HTMLFormElement>) {
    void change(event, async (fields) => {
      await writeStaff(catalogPath + "lot-mappings/", {
        lot_id: Number(fields.get("lot_id")), product_id: Number(fields.get("product_id")),
      });
      setLotId("");
      return "Stock lot mapped to the company product.";
    });
  }

  const selectedLot = catalog?.unmapped_lots.find((lot) => String(lot.id) === lotId);
  const searchTerm = search.trim().toLocaleLowerCase();
  const visiblePacks = catalog?.packs.filter((pack) => (
    (publication === "all" || pack.published === (publication === "published")) &&
    [pack.name, pack.product_name].some((name) => name.toLocaleLowerCase().includes(searchTerm))
  )) ?? [];

  return (
    <section className="intake staff-catalog">
      <div>
        <Heading>Company catalog</Heading>
        <p className="intake-muted">Create company products, review lot mappings, and publish packs with INR prices.</p>
      </div>
      <p role="status" className={notice ? "intake-success" : "sr-only"}>{notice || (busy ? "Saving catalog changes…" : "")}</p>
      {error && <p className="intake-error" role="alert">{error}</p>}
      {loadError && <div className="intake-error"><p role="alert">{loadError}</p><button onClick={() => void refresh()}>Retry</button></div>}
      {!catalog && !loadError && <p role="status">Loading catalog…</p>}
      {catalog && (
        <>
          <nav className="catalog-tools" aria-label="Catalog actions">
            <a href="#catalog-new-product">New product</a>
            <a href="#catalog-map-lot">Map stock</a>
            <a href="#catalog-new-pack">New pack</a>
          </nav>
          <div className="staff-catalog-columns">
            <section className="intake-card catalog-list">
              <h2>Pack listings</h2>
              {catalog.packs.length === 0 ? <p>There are no sellable packs yet.</p> : (
                <>
                  <div className="catalog-filters">
                    <label>Find a pack
                      <input type="search" placeholder="Product or pack name" value={search} onChange={(event) => setSearch(event.currentTarget.value)} />
                    </label>
                    <label>Publication status
                      <select value={publication} onChange={(event) => setPublication(event.currentTarget.value)}>
                        <option value="all">All packs</option>
                        <option value="published">Published</option>
                        <option value="draft">Draft</option>
                      </select>
                    </label>
                  </div>
                  {visiblePacks.length === 0 && <p role="status">No packs match these filters.</p>}
                  <ul className="staff-catalog-packs">
                    {visiblePacks.map((pack) => (
                      <li key={pack.id}>
                        <div className="intake-heading">
                          <div>
                            <h3>{pack.product_name}</h3>
                            <p>{pack.name} · {pack.inventory_quantity} {pack.unit} per pack</p>
                            <p className="intake-muted">{pack.available_packs} available for a single order line</p>
                          </div>
                          <strong className="catalog-price">{formatRate(pack.price_paise)}</strong>
                        </div>
                        <div className="intake-actions catalog-list-actions">
                          <span className={"intake-status" + (pack.published ? " intake-status--approved" : "")}>
                            {pack.published ? "Published" : "Draft"}
                          </span>
                          <button type="button" className="staff-outline" disabled={busy || editingId === pack.id}
                            aria-label={"Edit " + pack.name + " of " + pack.product_name} onClick={() => setEditingId(pack.id)}>Edit pack</button>
                        </div>
                        {editingId === pack.id && (
                          <PackEditor key={pack.price_version} catalog={catalog} pack={pack} busy={busy} submit={submitPack}
                            close={() => setEditingId(undefined)} />
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            <div className="catalog-editors">
              <section className="intake-card" aria-labelledby="catalog-new-product">
                <h2 id="catalog-new-product" tabIndex={-1}>Add a company product</h2>
                <form onSubmit={submitProduct}>
                  <fieldset className="intake-fields" disabled={busy}>
                    <label>Product name<input name="name" required maxLength={120} /></label>
                    <label>Base inventory unit
                      <select name="unit" defaultValue="kg">{units.map((unit) => <option key={unit}>{unit}</option>)}</select>
                    </label>
                    <ShopfrontFields />
                    <div><button type="submit">Create product</button></div>
                  </fieldset>
                </form>
              </section>
              {catalog.products.length > 0 && (
                <section className="intake-card" aria-labelledby="catalog-products">
                  <h2 id="catalog-products">Shopfront details</h2>
                  <p className="intake-muted">Category, origin, grade and photo shown to residents. Prices stay on the packs.</p>
                  <ul className="staff-catalog-products">
                    {catalog.products.map((product) => (
                      <li key={product.id}>
                        <div className="intake-heading">
                          <div>
                            <h3>{product.name}</h3>
                            <p className="intake-muted">
                              {categoryOptions.find(([value]) => value === product.category)?.[1] ?? product.category}
                              {product.origin && " · " + product.origin}{product.grade && " · Grade " + product.grade}{product.organic && " · Organic"}
                            </p>
                          </div>
                          <button type="button" className="staff-outline" disabled={busy || editingProductId === product.id}
                            aria-label={"Edit details of " + product.name} onClick={() => setEditingProductId(product.id)}>Edit details</button>
                        </div>
                        {editingProductId === product.id && (
                          <form onSubmit={(event) => saveProduct(event, product)}>
                            <fieldset className="intake-fields" disabled={busy}>
                              <label>Product name<input name="name" required maxLength={120} defaultValue={product.name} /></label>
                              <ShopfrontFields product={product} />
                              <div className="intake-actions">
                                <button type="submit">Save details</button>
                                <button type="button" className="staff-outline" onClick={() => setEditingProductId(undefined)}>Cancel editing</button>
                              </div>
                            </fieldset>
                          </form>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <section className="intake-card" aria-labelledby="catalog-map-lot">
                <h2 id="catalog-map-lot" tabIndex={-1}>Map a received lot</h2>
                <p className="intake-muted">Review the receipt label and choose the company product it represents.</p>
                {catalog.unmapped_lots.length === 0 ? <p>There are no unmapped lots.</p> : (
                  <form onSubmit={submitMapping}>
                    <fieldset className="intake-fields" disabled={busy}>
                      <label>Received lot
                        <select name="lot_id" required value={lotId} onChange={(event) => setLotId(event.target.value)}>
                          <option value="" disabled>Select a lot</option>
                          {catalog.unmapped_lots.map((lot) => (
                            <option key={lot.id} value={lot.id}>{lot.code} · {lot.received_as} ({lot.unit})</option>
                          ))}
                        </select>
                      </label>
                      <label>Matching company product
                        <select name="product_id" key={lotId} required disabled={!selectedLot} defaultValue="">
                          <option value="" disabled>Select a product</option>
                          {catalog.products.filter((product) => product.unit === selectedLot?.unit).map((product) => (
                            <option key={product.id} value={product.id}>{product.name} ({product.unit})</option>
                          ))}
                        </select>
                      </label>
                      {selectedLot && !catalog.products.some((product) => product.unit === selectedLot.unit) &&
                        <p>Create a company product with base unit {selectedLot.unit} before mapping this lot.</p>}
                      <div><button type="submit" disabled={!selectedLot}>Map lot</button></div>
                    </fieldset>
                  </form>
                )}
              </section>
              <section className="intake-card" aria-labelledby="catalog-new-pack">
                <h2 id="catalog-new-pack" tabIndex={-1}>Add a sellable pack</h2>
                {catalog.products.length ? <PackEditor catalog={catalog} busy={busy} submit={submitPack} /> :
                  <p>Create a company product before adding a pack.</p>}
              </section>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
