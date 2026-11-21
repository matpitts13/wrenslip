// Turns rows into orders. Exports differ: one row per item (Etsy, TikTok),
// an order row followed by item rows (eBay), or item rows with the order
// number only on the first (Shopify). All are handled the same way.

const MASKED = /\*{2,}/; // TikTok hides addresses it ships itself: "J*** S***"

/**
 * @typedef {object} Item
 * @property {number} quantity
 * @property {string} name
 * @property {string} variation
 * @property {string} sku
 * @property {Record<string,string>} extras chosen extra columns
 */

/**
 * @typedef {object} Order
 * @property {string} id
 * @property {string} date
 * @property {string} buyer
 * @property {string} note
 * @property {string[]} address lines, empty when there is none
 * @property {boolean} addressHidden the marketplace masked it
 * @property {Item[]} items
 */

/**
 * @param {{headers:string[], rows:string[][]}} table
 * @param {Record<string, string|null>} mapping field id → heading
 * @param {string[]} [extraColumns] headings to show beside each item
 * @returns {{orders: Order[], skipped: number}}
 */
export function groupOrders(table, mapping, extraColumns = []) {
  const col = Object.fromEntries(Object.entries(mapping).map(([k, h]) => [k, h ? table.headers.indexOf(h) : -1]));
  const extraIdx = extraColumns.map((h) => [h, table.headers.indexOf(h)]).filter(([, i]) => i >= 0);
  const get = (row, key) => (col[key] >= 0 ? row[col[key]] ?? "" : "");
  /** @type {Map<string, Order>} */
  const byId = new Map();
  /** @type {Order[]} */
  const orders = [];
  let current = null;
  let skipped = 0;

  table.rows.forEach((row, i) => {
    let id = get(row, "orderId");
    // Some exports put a row of column descriptions under the headings
    // ("Platform unique order ID."): long text where an order number belongs.
    if (i === 0 && id && /\s/.test(id) && id.length > 15) {
      skipped++;
      return;
    }
    if (col.orderId < 0) id = `${i + 1}`; // no order column: every row is its own order
    if (!id) {
      if (!current) {
        skipped++;
        return;
      }
    } else {
      current = byId.get(id) ?? null;
      if (!current) {
        current = { id, date: "", buyer: "", note: "", address: [], addressHidden: false, items: [] };
        byId.set(id, current);
        orders.push(current);
      }
    }
    fillOrder(current, row, get);
    const name = get(row, "item");
    const sku = get(row, "sku");
    if (name || sku) {
      current.items.push({
        quantity: parseQuantity(get(row, "quantity")),
        name,
        variation: tidyOptions(get(row, "variation")),
        sku,
        extras: Object.fromEntries(extraIdx.map(([h, j]) => [h, row[j] ?? ""])),
      });
    }
  });
  // Footer lines such as "3 record(s) downloaded" become orders with nothing in them.
  const real = orders.filter((o) => o.items.length || o.address.length || o.buyer);
  return { orders: real, skipped: skipped + orders.length - real.length };
}

/**
 * "2", "2.0", "2,00", " 3 " → whole units; anything unreadable or below 1 → 1.
 * @param {string} s
 */
export function parseQuantity(s) {
  const t = s.trim();
  // "1,000" is a thousands separator; "2,00" is a decimal comma.
  const n = Number.parseFloat(/^\d{1,3}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(/^(\d+),(\d+)$/, "$1.$2"));
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 1;
}

/**
 * "Scent:Lavender,Size:4 oz" (Etsy) → "Scent: Lavender, Size: 4 oz".
 * @param {string} s
 */
export function tidyOptions(s) {
  if (!/^[^:,]+:[^:]/.test(s)) return s;
  return s.replace(/\s*:\s*/g, ": ").replace(/\s*,\s*(?=[^,:]+:)/g, ", ");
}

/**
 * Drops the time of day from a date ("11/18/2026 9:14:02 AM" → "11/18/2026").
 * @param {string} s
 */
export function tidyDate(s) {
  return s.replace(/[ T]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*([AP]M)?(\s*[+-]\d{2}:?\d{2}|Z)?$/i, "").trim();
}

/** The first non-empty value of each order-level field wins. */
function fillOrder(o, row, get) {
  o.date ||= tidyDate(get(row, "date"));
  o.buyer ||= get(row, "buyer");
  o.note ||= get(row, "note");
  if (o.address.length || o.addressHidden) return;
  const name = get(row, "shipName");
  const line1 = get(row, "address1");
  const line2 = get(row, "address2");
  const place = [get(row, "city"), [get(row, "state"), get(row, "zip")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const country = get(row, "country");
  const lines = [name, line1, line2, place, country].filter(Boolean);
  if (!lines.length) return;
  if (lines.some((l) => MASKED.test(l))) o.addressHidden = true;
  else o.address = lines;
}


/** Total units in an order. @param {Order} o */
export const unitCount = (o) => o.items.reduce((s, it) => s + it.quantity, 0);
