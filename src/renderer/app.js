// Wrenslip window: load an order export, check which column is which, then
// print packing slips or save them as a PDF. Order data stays in memory only;
// just the settings and column choices are remembered.
import { decodeBytes, readTable } from "../shared/csv.js";
import { FIELDS, cleanMapping, detectSource, guessMapping, headerKey } from "../shared/mapping.js";
import { groupOrders, unitCount } from "../shared/orders.js";

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_LOGO_BYTES = 1024 * 1024;
const REQUIRED = ["item"]; // without item names there is nothing to put on a slip

/** Page layouts. Sizes in inches; "rows" is how many item rows fit on a bare slip. */
const LAYOUTS = {
  letter1: { name: "Letter paper, one slip per page", paper: "letter", w: 8.5, h: 11, perPage: 1, pad: "0.5in", text: "10.5pt", logo: "0.7in" },
  letter2: { name: "Letter paper, two slips per page (cut in half)", paper: "letter", w: 8.5, h: 11, perPage: 2, pad: "0.35in 0.45in", text: "9.5pt", logo: "0.5in" },
  a4: { name: "A4 paper, one slip per page", paper: "a4", w: 8.27, h: 11.69, perPage: 1, pad: "0.5in", text: "10.5pt", logo: "0.7in" },
  label4x6: { name: "4 × 6 in label (thermal label printer)", paper: "label4x6", w: 4, h: 6, perPage: 1, pad: "0.2in", text: "8pt", logo: "0.4in" },
};

const $ = (id) => /** @type {any} */ (document.getElementById(id));
const el = {
  drop: $("drop"),
  dropTitle: $("drop-title"),
  dropSub: $("drop-sub"),
  browse: $("browse"),
  file: $("file"),
  status: $("status"),
  columnsBox: $("columns-box"),
  columnsPill: $("columns-pill"),
  fields: $("fields"),
  extrasBox: $("extras-box"),
  extras: $("extras"),
  layout: $("layout"),
  shop: $("shop"),
  message: $("message"),
  logoPick: $("logo-pick"),
  logoRemove: $("logo-remove"),
  logoFile: $("logo-file"),
  showAddress: $("show-address"),
  showDate: $("show-date"),
  showSku: $("show-sku"),
  showNote: $("show-note"),
  ordersBox: $("orders-box"),
  orders: $("orders"),
  all: $("all"),
  none: $("none"),
  summary: $("summary"),
  pages: $("pages"),
  preview: $("preview"),
  save: $("save"),
  print: $("print"),
  veil: $("veil"),
  printRoot: $("print-root"),
};

// ---------- Settings (remembered between runs; never any order data) ----------

const saved = loadPrefs();
const settings = {
  layout: Object.hasOwn(LAYOUTS, saved.layout) ? saved.layout : "letter2",
  shop: typeof saved.shop === "string" ? saved.shop.slice(0, 80) : "",
  message: typeof saved.message === "string" ? saved.message.slice(0, 300) : "Thank you for your order! I hope you love it.",
  logo: typeof saved.logo === "string" && saved.logo.startsWith("data:image/") ? saved.logo : "",
  show: { address: saved.show?.address !== false, date: saved.show?.date !== false, sku: saved.show?.sku !== false, note: saved.show?.note !== false },
  /** Column choices per kind of file. @type {Record<string, {mapping: Record<string,string|null>, extras: string[]}>} */
  files: saved.files && typeof saved.files === "object" ? saved.files : {},
};

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem("wrenslip.prefs") ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function savePrefs() {
  try {
    localStorage.setItem("wrenslip.prefs", JSON.stringify(settings));
  } catch {
    // storage full or unavailable (a large logo): try again without the logo
    try {
      localStorage.setItem("wrenslip.prefs", JSON.stringify({ ...settings, logo: "" }));
    } catch {
      // settings just won't be remembered
    }
  }
}

// ---------- The loaded file ----------

const state = {
  /** @type {{name:string, headers:string[], rows:string[][], key:string, source:string}|null} */
  file: null,
  /** @type {Record<string, string|null>} */
  mapping: {},
  /** @type {string[]} */
  extras: [],
  /** @type {import("../shared/orders.js").Order[]} */
  orders: [],
  skipped: 0,
  /** Orders the user unticked. @type {Set<string>} */
  off: new Set(),
  busy: false,
};

/** @param {{name:string, bytes:Uint8Array}} f */
function loadFile(f) {
  if (f.bytes.length > MAX_FILE_BYTES) throw new Error(`${f.name} is larger than 100 MB.`);
  if (looksLikeSpreadsheet(f.bytes)) throw new Error(`${f.name} is an Excel file. In the marketplace, choose CSV when you export, or open it in Excel and use File > Save As > CSV.`);
  const table = readTable(decodeBytes(f.bytes));
  if (table.headers.length < 2 || !table.rows.length) throw new Error(`${f.name} doesn't look like an order export: it needs a row of column headings and at least one order.`);
  const key = headerKey(table.headers);
  const remembered = settings.files[key];
  const guess = guessMapping(table.headers);
  state.file = { name: f.name, headers: table.headers, rows: table.rows, key, source: detectSource(table.headers) };
  state.mapping = cleanMapping(remembered?.mapping, table.headers, guess);
  state.extras = (remembered?.extras ?? []).filter((h) => table.headers.includes(h));
  state.off = new Set();
  rebuild();
  renderColumns();
  const missing = REQUIRED.filter((k) => !state.mapping[k]);
  if (missing.length) el.columnsBox.open = true;
  setStatus(missing.length ? "Pick the column that holds the item names (under Columns) to see your slips." : "");
}

/** Excel workbooks are ZIP (xlsx) or OLE (xls) files, not text. @param {Uint8Array} b */
function looksLikeSpreadsheet(b) {
  return (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) || (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0);
}

/** Regroups the rows after any column change. */
function rebuild() {
  if (!state.file) return;
  const r = groupOrders(state.file, state.mapping, state.extras);
  state.orders = state.mapping.item ? r.orders : [];
  dataVersion++;
  state.skipped = r.skipped;
  for (const id of state.off) if (!state.orders.some((o) => o.id === id)) state.off.delete(id);
  render();
}

function remember() {
  if (!state.file) return;
  // A file without a heading row has customer details where headings belong;
  // never store those.
  if (state.file.headers.some((h) => h.length > 60 || /@|\d{5,}/.test(h))) return;
  settings.files = { ...settings.files, [state.file.key]: { mapping: state.mapping, extras: state.extras } };
  // Keep the 30 most recent kinds of file.
  const keys = Object.keys(settings.files);
  if (keys.length > 30) for (const k of keys.slice(0, keys.length - 30)) delete settings.files[k];
  savePrefs();
}

// ---------- Column controls ----------

function renderColumns() {
  const f = state.file;
  el.columnsBox.hidden = el.extrasBox.hidden = !f;
  if (!f) return;
  const groups = { order: "Order", ship: "Ship to", item: "Items" };
  const nodes = [];
  for (const [g, title] of Object.entries(groups)) {
    const h = document.createElement("p");
    h.className = "field-group";
    h.textContent = title;
    nodes.push(h);
    for (const field of FIELDS.filter((x) => x.group === g)) {
      const label = document.createElement("label");
      label.className = "row";
      const name = document.createElement("span");
      name.className = "row-label";
      name.textContent = field.label;
      const select = document.createElement("select");
      select.dataset.field = field.id;
      select.add(new Option("— not in this file —", ""));
      for (const head of f.headers) select.add(new Option(head, head));
      select.value = state.mapping[field.id] ?? "";
      label.classList.toggle("is-missing", REQUIRED.includes(field.id) && !state.mapping[field.id]);
      label.append(name, select);
      nodes.push(label);
    }
  }
  el.fields.replaceChildren(...nodes);
  const missing = REQUIRED.filter((k) => !state.mapping[k]).length;
  const matched = FIELDS.filter((x) => state.mapping[x.id]).length;
  el.columnsPill.textContent = missing ? "Needs a choice" : `${matched} matched`;
  el.columnsPill.classList.toggle("is-warn", missing > 0);
  renderExtras();
}

function renderExtras() {
  const used = new Set(Object.values(state.mapping).filter(Boolean));
  const free = state.file.headers.filter((h) => !used.has(h));
  el.extras.replaceChildren(
    ...free.map((h) => {
      const label = document.createElement("label");
      label.className = "check";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = h;
      box.checked = state.extras.includes(h);
      label.append(box, ` ${h}`);
      return label;
    }),
  );
}

el.fields.addEventListener("change", (e) => {
  const id = e.target.dataset?.field;
  if (!id) return;
  const head = e.target.value || null;
  // One column feeds one field: take it away from wherever else it was used.
  if (head) for (const k of Object.keys(state.mapping)) if (k !== id && state.mapping[k] === head) state.mapping[k] = null;
  state.mapping = { ...state.mapping, [id]: head };
  state.extras = state.extras.filter((h) => h !== head);
  remember();
  rebuild();
  renderColumns();
  const sel = el.fields.querySelector(`select[data-field="${id}"]`);
  sel?.focus();
  setStatus(state.mapping.item ? "" : "Pick the column that holds the item names to see your slips.");
});

el.extras.addEventListener("change", () => {
  state.extras = [...el.extras.querySelectorAll("input:checked")].map((i) => i.value);
  remember();
  rebuild();
});

// ---------- Orders list ----------

function renderOrderList() {
  el.ordersBox.hidden = !state.orders.length;
  el.orders.replaceChildren(
    ...state.orders.map((o) => {
      const li = document.createElement("li");
      li.className = "item";
      li.classList.toggle("is-off", state.off.has(o.id));
      const label = document.createElement("label");
      label.className = "check";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.value = o.id;
      box.checked = !state.off.has(o.id);
      const n = unitCount(o);
      const who = o.address[0] || o.buyer;
      label.append(box, ` #${o.id}${who ? ` · ${who}` : ""} · ${n} ${n === 1 ? "item" : "items"}`);
      li.append(label);
      return li;
    }),
  );
}

el.orders.addEventListener("change", (e) => {
  const id = e.target.value;
  if (e.target.checked) state.off.delete(id);
  else state.off.add(id);
  e.target.closest(".item")?.classList.toggle("is-off", !e.target.checked);
  renderPreview();
});
el.all.addEventListener("click", () => {
  state.off.clear();
  render();
});
el.none.addEventListener("click", () => {
  state.off = new Set(state.orders.map((o) => o.id));
  render();
});

// ---------- Slips ----------

const layout = () => LAYOUTS[settings.layout];
const chosenOrders = () => state.orders.filter((o) => !state.off.has(o.id));

// Slips are measured, not estimated: item names wrap, options and SKUs add
// lines, notes vary. Each slip is laid out off-screen at true size, and items
// move to a continuation slip until everything fits, so nothing is ever cut off.
const measurer = document.createElement("div");
measurer.className = "measurer";
measurer.setAttribute("aria-hidden", "true");
document.body.append(measurer);

/** @param {ReturnType<typeof slips>[number]} s @param {typeof LAYOUTS[keyof typeof LAYOUTS]} L */
function fits(s, L) {
  measurer.replaceChildren(buildPage([s], L));
  const box = /** @type {HTMLElement} */ (measurer.querySelector(".slip"));
  return box.scrollHeight <= box.clientHeight + 1;
}

let dataVersion = 0;
/** @type {{key:string, value:{order: import("../shared/orders.js").Order, items: import("../shared/orders.js").Item[], part:number, parts:number}[]}} */
let slipCache = { key: "", value: [] };

function slips() {
  const L = layout();
  const key = JSON.stringify([dataVersion, document.fonts.status, settings.layout, settings.shop, settings.message, settings.logo.length, settings.show, state.extras, [...state.off]]);
  if (slipCache.key === key) return slipCache.value;
  const out = [];
  for (const order of chosenOrders()) {
    /** @type {import("../shared/orders.js").Item[][]} */
    const parts = [];
    let start = 0;
    do {
      const remaining = order.items.length - start;
      const part = parts.length + 1;
      let n = Math.min(remaining, 60);
      const candidate = (count) => ({ order, items: order.items.slice(start, start + count), part, parts: start + count === order.items.length ? part : part + 1 });
      while (n > 1 && !fits(candidate(n), L)) n--;
      parts.push(order.items.slice(start, start + n));
      start += Math.max(n, 1);
    } while (start < order.items.length);
    parts.forEach((items, i) => out.push({ order, items, part: i + 1, parts: parts.length }));
  }
  measurer.replaceChildren();
  slipCache = { key, value: out };
  return out;
}

/** Groups slips onto pages (two per letter page in the half-sheet layout). */
function pages() {
  const L = layout();
  const all = slips();
  const out = [];
  for (let i = 0; i < all.length; i += L.perPage) out.push(all.slice(i, i + L.perPage));
  return out;
}

function render() {
  renderOrderList();
  renderPreview();
}

function renderPreview() {
  const L = layout();
  const chosen = chosenOrders();
  const ps = pages();
  const busy = state.busy;
  el.save.disabled = el.print.disabled = !ps.length || busy;
  el.summary.classList.remove("is-warn");
  if (!state.file) {
    el.summary.textContent = "Choose an order export to see your packing slips here.";
    el.pages.replaceChildren();
    return;
  }
  if (!state.mapping.item) {
    el.summary.textContent = "Pick the column with the item names under Columns to see your slips.";
    el.summary.classList.add("is-warn");
    el.pages.replaceChildren();
    return;
  }
  if (!state.orders.length) {
    el.summary.textContent = "No orders found with those columns. Check the Order number and Item name choices under Columns.";
    el.summary.classList.add("is-warn");
    el.pages.replaceChildren();
    return;
  }
  const n = chosen.length;
  const slipCount = ps.flat().length;
  const sheetWord = L.paper === "label4x6" ? "label" : "page";
  el.summary.textContent =
    `${n} of ${state.orders.length} ${state.orders.length === 1 ? "order" : "orders"} · ${slipCount} ${slipCount === 1 ? "slip" : "slips"} on ${ps.length} ${sheetWord}${ps.length === 1 ? "" : "s"}` +
    (slipCount > n ? " (long orders continue on a second slip)" : "") +
    (state.file.source ? ` · ${state.file.source} export` : "");
  el.pages.style.setProperty("--zoom", String(previewZoom(L)));
  // The preview shows the first 40 pages; printing always includes every page.
  el.pages.replaceChildren(...ps.slice(0, 40).map((p) => buildPage(p, L)));
  if (ps.length > 40) {
    const more = document.createElement("p");
    more.className = "summary";
    more.textContent = `…and ${ps.length - 40} more pages. All of them print.`;
    el.pages.append(more);
  }
}

/** Shows two letter pages side by side when the window is wide enough. */
function previewZoom(L) {
  const avail = Math.max(300, el.preview.clientWidth - 64);
  const pagePx = L.w * 96;
  const fitTwo = (avail - 48) / 2 / pagePx;
  return Math.min(L.w < 5 ? 0.9 : 0.6, Math.max(0.3, fitTwo));
}

/**
 * One page with its slip(s), in real inches (same markup for preview and print).
 * @param {ReturnType<typeof slips>} pageSlips
 * @param {typeof LAYOUTS[keyof typeof LAYOUTS]} L
 */
function buildPage(pageSlips, L) {
  const page = document.createElement("div");
  page.className = "page";
  page.classList.toggle("is-split", L.perPage > 1);
  page.style.setProperty("--page-w", `${L.w}in`);
  page.style.setProperty("--page-h", `${L.h}in`);
  page.style.setProperty("--slip-pad", L.pad);
  page.style.setProperty("--slip-text", L.text);
  page.style.setProperty("--logo-h", L.logo);
  for (const s of pageSlips) page.append(buildSlip(s));
  // A half-empty half-sheet page keeps its proportions.
  for (let i = pageSlips.length; i < L.perPage; i++) {
    const blank = document.createElement("section");
    blank.className = "slip";
    page.append(blank);
  }
  return page;
}

/** @param {ReturnType<typeof slips>[number]} s */
function buildSlip({ order, items, part, parts }) {
  const t = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const slip = t("section", "slip");

  const head = t("header", "slip-head");
  const brand = t("div", "slip-brand");
  if (settings.logo) {
    const img = t("img", "slip-logo");
    img.src = settings.logo;
    img.alt = "";
    brand.append(img);
  }
  if (settings.shop.trim()) brand.append(t("p", "slip-shop", settings.shop.trim()));
  const title = t("p", "slip-title");
  title.append(t("span", "slip-kind", "Packing slip"), t("span", "slip-order", `Order ${/^#/.test(order.id) ? "" : "#"}${order.id}`));
  if (settings.show.date && order.date) title.append(t("span", "slip-date", order.date));
  head.append(brand, title);
  slip.append(head);

  if (settings.show.address && part === 1) {
    if (order.address.length) {
      const to = t("address", "slip-to");
      to.append(t("span", "slip-label", "Ship to"));
      for (const line of order.address) to.append(t("span", "", line), document.createElement("br"));
      slip.append(to);
    } else if (order.buyer) {
      const to = t("p", "slip-to");
      to.append(t("span", "slip-label", "For"), t("span", "", order.buyer));
      slip.append(to);
    }
  }

  const table = t("table", "slip-items");
  const extras = state.extras;
  const hr = document.createElement("tr");
  hr.append(t("th", "tick", ""), t("th", "qty", "Qty"), t("th", "", "Item"), ...extras.map((h) => t("th", "", h)));
  table.append(t("thead"), t("tbody"));
  table.tHead.append(hr);
  for (const it of items) {
    const tr = document.createElement("tr");
    const tick = t("td", "tick");
    tick.append(t("span"));
    const cell = t("td");
    cell.append(t("span", "slip-item-name", it.name || it.sku));
    if (it.variation) cell.append(t("span", "slip-item-sub", it.variation));
    if (settings.show.sku && it.sku && it.name) cell.append(t("span", "slip-item-sub", `SKU ${it.sku}`));
    tr.append(tick, t("td", "qty", String(it.quantity)), cell, ...extras.map((h) => t("td", "", it.extras[h] ?? "")));
    table.tBodies[0].append(tr);
  }
  slip.append(table);

  if (part === parts) {
    const n = unitCount(order);
    slip.append(t("p", "slip-total", `${n} ${n === 1 ? "item" : "items"} in this order`));
    if (settings.show.note && order.note) {
      const note = t("p", "slip-note");
      note.append(t("span", "slip-label", "Your note"), document.createTextNode(order.note));
      slip.append(note);
    }
  }

  const foot = t("footer", "slip-foot");
  foot.append(t("p", "slip-thanks", part === parts ? settings.message.trim() : ""));
  if (parts > 1) foot.append(t("p", "slip-part", `Slip ${part} of ${parts}`));
  slip.append(foot);
  return slip;
}

// ---------- Print and save ----------

const pageRule = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, pageRule];

/** Builds every page at true size for printing or the PDF. */
async function preparePrint() {
  const L = layout();
  pageRule.replaceSync(`@page { size: ${L.w}in ${L.h}in; margin: 0; }`);
  el.printRoot.replaceChildren(...pages().map((p) => buildPage(p, L)));
  await Promise.all([document.fonts.ready, ...[...el.printRoot.querySelectorAll("img")].map((img) => img.decode().catch(() => {}))]);
  return L;
}

let queue = Promise.resolve();
/** Runs print/save one at a time. @param {() => Promise<void>} fn */
function enqueue(fn) {
  const run = queue.then(async () => {
    state.busy = true;
    renderPreview();
    try {
      await fn();
    } catch (err) {
      setStatus(`Something went wrong: ${err instanceof Error ? err.message : err}`, true);
    } finally {
      el.printRoot.replaceChildren();
      state.busy = false;
      renderPreview();
    }
  });
  queue = run;
  return run;
}

function canOutput() {
  return !state.busy && pages().length > 0;
}

function printSlips() {
  if (!canOutput()) return;
  return enqueue(async () => {
    const L = await preparePrint();
    setStatus(`Opening the print dialog… Choose your printer and keep the scale at 100% (Actual size)${L.paper === "label4x6" ? " with 4 × 6 in paper" : ""}.`);
    const r = await window.api.print(L.paper);
    setStatus(r.printed ? "Sent to the printer." : r.reason === "cancelled" ? "" : `Didn't print: ${r.reason}`, !r.printed && r.reason !== "cancelled");
  });
}

function saveSlips() {
  if (!canOutput()) return;
  return enqueue(async () => {
    const L = await preparePrint();
    const today = new Date().toISOString().slice(0, 10);
    const r = await window.api.savePdf(L.paper, `packing-slips-${today}`);
    setStatus(r.saved ? `Saved to ${r.path}` : "");
  });
}

function setStatus(text, isError = false) {
  el.status.textContent = text;
  el.status.classList.toggle("is-error", isError);
}

// ---------- Slip settings ----------

for (const [id, L] of Object.entries(LAYOUTS)) el.layout.add(new Option(L.name, id));
el.layout.value = settings.layout;
el.shop.value = settings.shop;
el.message.value = settings.message;
el.showAddress.checked = settings.show.address;
el.showDate.checked = settings.show.date;
el.showSku.checked = settings.show.sku;
el.showNote.checked = settings.show.note;

function showLogo() {
  el.logoRemove.hidden = !settings.logo;
  el.logoPick.querySelector("span").textContent = settings.logo ? "Change logo…" : "Add logo…";
}

el.layout.addEventListener("change", () => {
  settings.layout = Object.hasOwn(LAYOUTS, el.layout.value) ? el.layout.value : "letter2";
  savePrefs();
  renderPreview();
});
let typing = 0;
for (const key of ["shop", "message"]) {
  el[key].addEventListener("input", () => {
    settings[key] = el[key].value.slice(0, key === "shop" ? 80 : 300);
    savePrefs();
    clearTimeout(typing);
    typing = window.setTimeout(renderPreview, 200);
  });
}
for (const [box, key] of [
  [el.showAddress, "address"],
  [el.showDate, "date"],
  [el.showSku, "sku"],
  [el.showNote, "note"],
]) {
  box.addEventListener("change", () => {
    settings.show = { ...settings.show, [key]: box.checked };
    savePrefs();
    renderPreview();
  });
}
el.logoPick.addEventListener("click", () => el.logoFile.click());
el.logoFile.addEventListener("change", async () => {
  const f = el.logoFile.files?.[0];
  el.logoFile.value = "";
  if (!f) return;
  if (f.size > MAX_LOGO_BYTES) {
    setStatus("That logo is larger than 1 MB. Save a smaller copy (around 600 pixels wide is plenty) and try again.", true);
    return;
  }
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(f.type)) {
    setStatus("The logo must be a PNG, JPG, WebP or SVG picture.", true);
    return;
  }
  settings.logo = await new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  }).catch(() => "");
  savePrefs();
  showLogo();
  setStatus(settings.logo ? `Added ${f.name}.` : `${f.name} couldn't be read.`, !settings.logo);
  renderPreview();
});
el.logoRemove.addEventListener("click", () => {
  settings.logo = "";
  savePrefs();
  showLogo();
  renderPreview();
  el.logoPick.focus();
});

// ---------- Opening files ----------

/** @param {File|undefined} file */
async function openFile(file) {
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) {
    setStatus(`${file.name} is larger than 100 MB.`, true);
    return;
  }
  try {
    loadFile({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    showFile();
  } catch (err) {
    setStatus(err instanceof Error ? err.message : String(err), true);
  }
}

function showFile() {
  if (!state.file) return;
  el.dropTitle.textContent = state.file.name;
  const rows = state.file.rows.length;
  el.dropSub.textContent = `${state.file.source ? `${state.file.source} export · ` : ""}${state.file.headers.length} columns · ${rows} ${rows === 1 ? "row" : "rows"}`;
  el.browse.textContent = "Choose another file…";
}

el.browse.addEventListener("click", () => el.file.click());
el.file.addEventListener("change", () => {
  const f = el.file.files?.[0];
  el.file.value = "";
  openFile(f);
});
el.print.addEventListener("click", printSlips);
el.save.addEventListener("click", saveSlips);

// Feedback menu: the main process opens a ready-made email in the user's mail app.
const feedbackMenu = $("feedback-menu");
feedbackMenu.addEventListener("click", async (e) => {
  const kind = e.target.closest("[data-feedback]")?.dataset.feedback;
  if (!kind) return;
  feedbackMenu.hidePopover();
  try {
    await window.api.feedback(kind);
    setStatus("Opening your email app… If nothing opens, write to support@ravenburst.com.");
  } catch (err) {
    setStatus(`Couldn't open your email app. Write to support@ravenburst.com. (${err instanceof Error ? err.message : err})`, true);
  }
});

document.addEventListener("keydown", (e) => {
  if (!e.ctrlKey || e.altKey || e.shiftKey) return;
  const k = e.key.toLowerCase();
  if (k === "p") {
    e.preventDefault();
    printSlips();
  } else if (k === "s") {
    e.preventDefault();
    saveSlips();
  } else if (k === "o") {
    e.preventDefault();
    el.file.click();
  }
});

// A file can be dropped anywhere in the window.
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes("Files");
window.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (dragDepth++ === 0) {
    el.veil.hidden = false;
    el.drop.classList.add("is-over");
  }
});
window.addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
});
const endDrag = () => {
  dragDepth = 0;
  el.veil.hidden = true;
  el.drop.classList.remove("is-over");
};
window.addEventListener("dragleave", (e) => {
  if (!hasFiles(e)) return;
  if (--dragDepth <= 0) endDrag();
});
window.addEventListener("drop", (e) => {
  e.preventDefault();
  endDrag();
  openFile(e.dataTransfer?.files?.[0]);
});
let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(renderPreview, 150);
});

showLogo();
// Slips measured before the font arrived are measured again with it.
document.fonts.ready.then(() => renderPreview());
render();

// Test hooks for `npm run smoke`.
// @ts-ignore
window.__smokeReady = document.fonts.ready.then(() => true);
// @ts-ignore
window.__smokeLoad = async (name, data, layoutId, mapping) => {
  try {
    if (layoutId) settings.layout = layoutId;
    el.layout.value = settings.layout;
    if (!settings.shop) settings.shop = "Follicle Root";
    el.shop.value = settings.shop;
    loadFile({ name, bytes: new Uint8Array(data) });
    if (mapping) {
      state.mapping = cleanMapping(mapping, state.file.headers, state.mapping);
      rebuild();
      renderColumns();
    }
    showFile();
    await document.fonts.ready;
    return {
      orders: state.orders.length,
      slips: slips().length,
      source: state.file.source,
      missing: FIELDS.filter((f) => !state.mapping[f.id]).map((f) => f.id),
      error: el.status.classList.contains("is-error") ? el.status.textContent : "",
    };
  } catch (err) {
    return { orders: 0, slips: 0, source: "", missing: [], error: err instanceof Error ? err.message : String(err) };
  }
};
// @ts-ignore
window.__smokePreparePrint = () => preparePrint().then(() => true);
// @ts-ignore
window.__smokeEndPrint = () => el.printRoot.replaceChildren();
