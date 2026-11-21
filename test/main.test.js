import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveAppUrl, servedFolders } from "../src/main/serve.js";
import { checkPrintPayload, checkSavePayload, safeFileName } from "../src/main/validate.js";

describe("validate", () => {
  it("allows only known paper sizes", () => {
    expect(checkPrintPayload({ paper: "label4x6" }).paper).toBe("label4x6");
    expect(() => checkPrintPayload({ paper: "toString" })).toThrow();
    expect(() => checkPrintPayload(null)).toThrow();
  });
  it("cleans the suggested file name", () => {
    expect(checkSavePayload({ paper: "letter", name: "..\\x/y.pdf" }).name).toBe("x-y.pdf");
    expect(safeFileName(5)).toBe("packing-slips.pdf");
  });
});

describe("resolveAppUrl", () => {
  const src = path.resolve("/app/src");
  const served = servedFolders(src, path.resolve("/app"));
  it("serves app files and nothing else", () => {
    expect(resolveAppUrl("app://wrenslip/renderer/index.html", served)).toBe(path.join(src, "renderer", "index.html"));
    expect(resolveAppUrl("app://wrenslip/renderer/..%2f..%2fpackage.json", served)).toBeNull();
    expect(resolveAppUrl("app://robin/renderer/index.html", served)).toBeNull();
    expect(resolveAppUrl("app://wrenslip/main/main.js", served)).toBeNull();
  });
});
