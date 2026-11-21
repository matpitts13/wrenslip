// Wrenslip: main process. Serves the window's files from app://wrenslip/ (ES
// modules under a strict Content Security Policy) and registers the IPC calls
// in ipc.js. Nothing in the window touches the disk directly.
import { app, BrowserWindow, net, protocol } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerIpc } from "./ipc.js";
import { resolveAppUrl, servedFolders } from "./serve.js";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = path.join(SRC, "..");
const SERVED = servedFolders(SRC, ROOT);

if (process.env.WRENSLIP_USER_DATA) app.setPath("userData", process.env.WRENSLIP_USER_DATA);

protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

function serveApp() {
  protocol.handle("app", (request) => {
    const file = resolveAppUrl(request.url, SERVED);
    if (!file) return new Response("Not found", { status: 404 });
    return net.fetch(pathToFileURL(file).href);
  });
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    title: "Wrenslip",
    icon: path.join(ROOT, "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(SRC, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  // The window never opens popups or navigates away (a stray drop would otherwise open the file).
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadURL("app://wrenslip/renderer/index.html");
  if (process.env.WRENSLIP_SMOKE) smokeTest(win, process.env.WRENSLIP_SMOKE, process.env.WRENSLIP_SMOKE_FILES);
}

/**
 * `npm run smoke`: loads each file as if dropped, tries every layout, reports
 * console errors, and saves a screenshot and the print-path PDF for each.
 * @param {BrowserWindow} win
 * @param {string} outFile screenshot path (smoke.png)
 * @param {string|undefined} files paths separated by "|"
 */
function smokeTest(win, outFile, files) {
  const problems = [];
  win.webContents.on("console-message", (e) => {
    const level = e.level ?? "info";
    if (level === "error" || level === "warning") problems.push(`${level}: ${e.message}`);
  });
  win.webContents.on("render-process-gone", (_e, d) => problems.push(`renderer gone: ${d.reason}`));
  win.webContents.once("did-finish-load", async () => {
    const fs = await import("node:fs");
    const js = (code) => win.webContents.executeJavaScript(code);
    const out = (suffix) => outFile.replace(/\.png$/, suffix);
    try {
      await js("window.__smokeReady");
      await new Promise((r) => setTimeout(r, 800)); // the first frame must be painted before it can be captured
      fs.writeFileSync(out("-empty.png"), (await win.webContents.capturePage()).toPNG());
      const layouts = ["letter1", "letter2", "label4x6"];
      for (const [i, f] of (files || "").split("|").filter(Boolean).entries()) {
        const data = [...fs.readFileSync(f)];
        const layout = layouts[i % layouts.length];
        // A file the app can't recognise comes with the columns a person would pick (name.csv.mapping.json).
        const mapping = fs.existsSync(`${f}.mapping.json`) ? JSON.parse(fs.readFileSync(`${f}.mapping.json`, "utf8")) : null;
        const r = await js(`window.__smokeLoad(${JSON.stringify(path.basename(f))}, ${JSON.stringify(data)}, ${JSON.stringify(layout)}, ${JSON.stringify(mapping)})`);
        console.log(`${path.basename(f)}: ${r.orders} orders, ${r.slips} slips (${layout}), source ${r.source || "?"}, unmatched: ${r.missing.join(", ") || "none"}`);
        if (r.error) problems.push(`${path.basename(f)}: ${r.error}`);
        if (!r.orders) problems.push(`${path.basename(f)}: no orders found`);
        fs.writeFileSync(out(`-${i}.png`), (await win.webContents.capturePage()).toPNG());
        await js("window.__smokePreparePrint()");
        const pdf = await win.webContents.printToPDF({ printBackground: true, margins: { marginType: "none" }, preferCSSPageSize: true });
        fs.writeFileSync(out(`-${i}-print.pdf`), pdf);
        await js("window.__smokeEndPrint()");
      }
      await js(`document.getElementById("feedback-menu").showPopover()`);
      await new Promise((r) => setTimeout(r, 200));
      fs.writeFileSync(out("-feedback.png"), (await win.webContents.capturePage()).toPNG());
      await js(`document.getElementById("feedback-menu").hidePopover()`);
    } catch (err) {
      problems.push(`smoke crashed: ${err instanceof Error ? err.message : err}`);
    }
    console.log(problems.length ? `SMOKE problems:\n${problems.join("\n")}` : "SMOKE ok: no console errors");
    app.exit(problems.length ? 1 : 0);
  });
}

app.setAppUserModelId("app.flockton.wrenslip");

if (!process.env.WRENSLIP_SMOKE && !app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => {
  const win = BrowserWindow.getAllWindows()[0];
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
// The app never asks for camera, microphone, location or notifications.
app.on("web-contents-created", (_e, contents) => {
  contents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
});

app.whenReady().then(() => {
  serveApp();
  registerIpc();
  createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on("window-all-closed", () => process.platform !== "darwin" && app.quit());
