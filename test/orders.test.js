import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanValue, decodeBytes, parseCsv, readTable, sniffDelimiter } from "../src/shared/csv.js";
import { FIELDS, cleanMapping, detectSource, guessMapping, headerKey } from "../src/shared/mapping.js";
import { groupOrders, parseQuantity, tidyDate, tidyOptions, unitCount } from "../src/shared/orders.js";

const fixture = (name) => readTable(decodeBytes(new Uint8Array(fs.readFileSync(path.join(__dirname, "fixtures", name)))));
const load = (name, mapping) => {
  const t = fixture(name);
  return { t, ...groupOrders(t, mapping ?? guessMapping(t.headers)) };
};

describe("parseCsv", () => {
  it("handles quotes, doubled quotes, separators and line breaks inside fields", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\n')).toEqual([
      ["a", "b"],
      ["x, y", 'say "hi"\nthere'],
    ]);
  });

  it("drops blank lines and handles CRLF and a missing final newline", () => {
    expect(parseCsv("a,b\r\n\r\n1,2\r\n3,4")).toEqual([
      ["a", "b"],
      ["1", "2"],
      ["3", "4"],
    ]);
  });

  it("finds the separator from the heading row", () => {
    expect(sniffDelimiter("a;b;c\n1,5;2;3")).toBe(";");
    expect(sniffDelimiter("a\tb\n")).toBe("\t");
    expect(sniffDelimiter('"x,y";z')).toBe(";");
    expect(sniffDelimiter("single")).toBe(",");
  });
});

describe("readTable", () => {
  it("strips a BOM, undoes spreadsheet tricks and makes headings unique", () => {
    const t = readTable('﻿Order ID,Name,Name,\n="0012345",\tA ,B,x\n');
    expect(t.headers).toEqual(["Order ID", "Name", "Name (2)", "Column 4"]);
    expect(t.rows[0]).toEqual(["0012345", "A", "B", "x"]);
  });

  it("pads short rows", () => {
    expect(readTable("a,b,c\n1\n").rows[0]).toEqual(["1", "", ""]);
  });

  it("cleans single values", () => {
    expect(cleanValue("'00123")).toBe("00123");
    expect(cleanValue('="9"')).toBe("9");
  });

  it("decodes Windows-1252 files", () => {
    expect(decodeBytes(Uint8Array.from([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
    expect(decodeBytes(new TextEncoder().encode("Café"))).toBe("Café");
  });
});

describe("guessMapping", () => {
  it("matches eBay, preferring the ship-to address over the buyer's", () => {
    const m = guessMapping(fixture("ebay-sample.csv").headers);
    expect(m).toMatchObject({ orderId: "Order Number", shipName: "Ship To Name", address1: "Ship To Address 1", item: "Item Title", sku: "Custom Label", quantity: "Quantity", note: "Buyer Note" });
  });

  it("matches Etsy and TikTok", () => {
    expect(guessMapping(fixture("etsy-sample.csv").headers)).toMatchObject({ orderId: "Order ID", item: "Item Name", variation: "Variations", shipName: "Ship Name", zip: "Ship Zipcode" });
    expect(guessMapping(fixture("tiktok-sample.csv").headers)).toMatchObject({ orderId: "Order ID", item: "Product Name", sku: "Seller SKU", shipName: "Recipient", address1: "Detail Address", buyer: "Buyer Username" });
  });

  it("leaves unknown files unmatched rather than guessing wrongly", () => {
    const m = guessMapping(fixture("unknown-shop.csv").headers);
    expect(Object.values(m).every((v) => v === null)).toBe(true);
  });

  it("never uses one column twice, and ignores case and punctuation", () => {
    const m = guessMapping(["order_id", "CITY", "Full Name"]);
    expect(m.orderId).toBe("order_id");
    expect(m.city).toBe("CITY");
    expect(m.shipName).toBe("Full Name");
    expect(m.buyer).toBeNull();
  });

  it("names the marketplace", () => {
    expect(detectSource(fixture("ebay-sample.csv").headers)).toBe("eBay");
    expect(detectSource(fixture("etsy-sample.csv").headers)).toBe("Etsy");
    expect(detectSource(fixture("tiktok-sample.csv").headers)).toBe("TikTok Shop");
    expect(detectSource(["a", "b"])).toBe("");
  });

  it("keeps saved choices only for columns that exist", () => {
    const headers = ["A", "B"];
    const fallback = Object.fromEntries(FIELDS.map((f) => [f.id, null]));
    const m = cleanMapping({ item: "A", sku: "Gone", quantity: null }, headers, { ...fallback, sku: "B" });
    expect(m.item).toBe("A");
    expect(m.sku).toBe("B");
    expect(m.quantity).toBeNull();
    expect(headerKey(["A", "B"])).toBe(headerKey(["a", "b "]));
  });
});

describe("groupOrders", () => {
  it("TikTok: skips the description row and hides masked addresses", () => {
    const { orders, skipped } = load("tiktok-sample.csv");
    expect(skipped).toBe(1);
    expect(orders.map((o) => o.id)).toEqual(["576461413038785281", "576461413038791122"]);
    expect(orders[0].items).toHaveLength(2);
    expect(orders[0].addressHidden).toBe(true);
    expect(orders[0].address).toEqual([]);
    expect(orders[0].buyer).toBe("sunnybuyer22");
    expect(orders[0].date).toBe("11/18/2026");
    expect(orders[0].note).toBe("Please add a sample if you can!");
    expect(unitCount(orders[0])).toBe(3);
  });

  it("eBay: an order row then item rows; footer lines dropped", () => {
    const { orders } = load("ebay-sample.csv");
    expect(orders.map((o) => o.id)).toEqual(["12-10001-00001", "12-10002-00002"]);
    expect(orders[0].items.map((i) => i.name)).toEqual(["Vintage Brass Compass - Working", "Leather Compass Pouch"]);
    expect(orders[0].address).toEqual(["Dan Example", "9 Buyer Lane", "Dayton, OH 45402", "United States"]);
    expect(orders[1].address[0]).toBe("Lee Receiver");
    expect(orders[1].items[0]).toMatchObject({ quantity: 2, sku: "PIN-SET4", variation: "Style: Birds" });
  });

  it("Etsy: one row per item, tidy options, quoted names", () => {
    const { orders } = load("etsy-sample.csv");
    expect(orders).toHaveLength(2);
    expect(orders[0].items[0]).toMatchObject({ quantity: 3, name: "Handmade Lavender Soap Bar, 4 oz", variation: "Scent: Lavender, Size: 4 oz" });
    expect(orders[1].items[0].name).toBe('Gift Box "Deluxe" Set');
  });

  it("works with any columns once they are chosen, and adds extra columns", () => {
    const t = fixture("unknown-shop.csv");
    const m = { ...guessMapping(t.headers), orderId: "Bestellung", item: "Artikel", quantity: "Anzahl", buyer: "Kunde" };
    const { orders } = groupOrders(t, m, ["Groesse"]);
    expect(orders.map((o) => [o.id, o.items.length])).toEqual([
      ["A-100", 2],
      ["A-101", 1],
    ]);
    expect(orders[0].items[0].extras).toEqual({ Groesse: "M" });
  });

  it("treats every row as its own order when there is no order column", () => {
    const t = readTable("Item,Qty\nMug,2\nCup,\n");
    const { orders } = groupOrders(t, { ...guessMapping(t.headers) });
    expect(orders).toHaveLength(2);
    expect(orders[1].items[0].quantity).toBe(1);
  });

  it("attaches rows without an order number to the order above", () => {
    const t = readTable("Order ID,Item\n1001,A\n,B\n1002,C\n");
    const { orders } = groupOrders(t, guessMapping(t.headers));
    expect(orders.map((o) => o.items.map((i) => i.name).join(""))).toEqual(["AB", "C"]);
  });
});

describe("parseQuantity", () => {
  it("reads whole units, including spreadsheet decimals", () => {
    expect(["2", "2.0", "2.00", "2,00", " 3 ", "", "abc", "0", "-1", "1,000"].map(parseQuantity)).toEqual([2, 2, 2, 2, 3, 1, 1, 1, 1, 1000]);
  });
});

describe("tidy helpers", () => {
  it("formats options and dates", () => {
    expect(tidyOptions("Color:Natural")).toBe("Color: Natural");
    expect(tidyOptions("4 oz, value size")).toBe("4 oz, value size");
    expect(tidyDate("2026-11-18T09:14:02Z")).toBe("2026-11-18");
    expect(tidyDate("Nov-18-26")).toBe("Nov-18-26");
  });
});
