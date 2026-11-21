// Which column fills which part of the slip. Any file works: the column
// names below are only used to pre-select the dropdowns, and the user can
// pick any heading for any field. No DOM or Electron.

/**
 * @typedef {object} Field
 * @property {string} id
 * @property {string} label shown next to the dropdown
 * @property {string[]} names known column names, best first (matched ignoring case, spaces and punctuation)
 * @property {"order"|"ship"|"item"} group
 */

/** @type {Field[]} */
export const FIELDS = [
  { id: "orderId", label: "Order number", group: "order", names: ["Order ID", "Order Number", "Order No", "Order #", "Sales Record Number"] },
  { id: "date", label: "Order date", group: "order", names: ["Sale Date", "Created Time", "Order Date", "Created at", "Paid On Date", "Date Paid", "Paid Time"] },
  { id: "buyer", label: "Buyer", group: "order", names: ["Buyer Username", "Buyer", "Buyer Name", "Customer Name", "Customer", "Billing Name"] },
  { id: "note", label: "Note from buyer", group: "order", names: ["Buyer Message", "Buyer Note", "Message from buyer", "Note", "Notes", "Gift Message"] },
  { id: "shipName", label: "Ship to: name", group: "ship", names: ["Ship To Name", "Ship Name", "Recipient", "Recipient Name", "Shipping Name", "Full Name"] },
  { id: "address1", label: "Ship to: address", group: "ship", names: ["Ship To Address 1", "Ship Address1", "Street 1", "Address Line 1", "Detail Address", "Shipping Address1", "Shipping Street", "Address 1", "Address"] },
  { id: "address2", label: "Ship to: address line 2", group: "ship", names: ["Ship To Address 2", "Ship Address2", "Street 2", "Address Line 2", "Additional address information", "Shipping Address2", "Address 2"] },
  { id: "city", label: "Ship to: city", group: "ship", names: ["Ship To City", "Ship City", "Shipping City", "City"] },
  { id: "state", label: "Ship to: state", group: "ship", names: ["Ship To State", "Ship State", "Shipping Province", "Shipping State", "State", "Province", "County"] },
  { id: "zip", label: "Ship to: ZIP code", group: "ship", names: ["Ship To Zip", "Ship Zipcode", "Ship To Postcode", "Shipping Zip", "Zipcode", "Zip", "ZIP Code", "Postal Code", "Postcode"] },
  { id: "country", label: "Ship to: country", group: "ship", names: ["Ship To Country", "Ship Country", "Shipping Country", "Country"] },
  { id: "item", label: "Item name", group: "item", names: ["Item Title", "Item Name", "Product Name", "Lineitem name", "Product", "Title", "Item"] },
  { id: "variation", label: "Item option (size, colour…)", group: "item", names: ["Variation Details", "Variations", "Variation", "Variant", "Options"] },
  { id: "sku", label: "SKU", group: "item", names: ["Custom Label", "SKU", "Seller SKU", "Lineitem sku"] },
  { id: "quantity", label: "Quantity", group: "item", names: ["Quantity", "Qty", "Lineitem quantity"] },
];

/** @param {string} s */
export const normalise = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Pre-selects a column for each field from its known names. Each column is
 * used for at most one field, earlier fields first.
 * @param {string[]} headers
 * @returns {Record<string, string|null>} field id → heading (or null)
 */
export function guessMapping(headers) {
  const byNorm = new Map(headers.map((h) => [normalise(h), h]));
  const used = new Set();
  /** @type {Record<string, string|null>} */
  const out = {};
  for (const f of FIELDS) {
    out[f.id] = null;
    for (const name of f.names) {
      const h = byNorm.get(normalise(name));
      if (h && !used.has(h)) {
        out[f.id] = h;
        used.add(h);
        break;
      }
    }
  }
  return out;
}

/**
 * Keeps a saved or user-chosen mapping to headings that exist in this file.
 * @param {unknown} m
 * @param {string[]} headers
 * @param {Record<string, string|null>} fallback
 */
export function cleanMapping(m, headers, fallback) {
  const src = /** @type {any} */ (m && typeof m === "object" ? m : {});
  /** @type {Record<string, string|null>} */
  const out = {};
  for (const f of FIELDS) {
    const v = src[f.id];
    out[f.id] = v === null ? null : typeof v === "string" && headers.includes(v) ? v : fallback[f.id];
  }
  return out;
}

/**
 * A short key for "this kind of file", so a mapping the user fixed is
 * remembered for the next export with the same headings.
 * @param {string[]} headers
 */
export function headerKey(headers) {
  let h = 2166136261;
  for (const c of headers.map(normalise).join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h.toString(36);
}

/**
 * Which marketplace a file probably came from (shown to the user only).
 * @param {string[]} headers
 */
export function detectSource(headers) {
  const has = (n) => headers.some((h) => normalise(h) === normalise(n));
  if (has("Sales Record Number") || has("Ship To Name")) return "eBay";
  if (has("Transaction ID") && has("Listing ID")) return "Etsy";
  if (has("Ship Name") && has("Ship Address1")) return "Etsy";
  if (has("SKU ID") || has("Order Substatus") || has("Seller SKU")) return "TikTok Shop";
  if (has("Lineitem name")) return "Shopify";
  return "";
}
