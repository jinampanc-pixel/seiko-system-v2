"use client";
import { addMessageDismissButton } from "./lib/dismiss-message";
import { readLabelPrintOffset } from "./lib/label-print-alignment";

import { readLabelStorage } from "./lib/label-storage";
import { recordOutput, type OutputContext } from "./lib/output-activity";

import { useEffect } from "react";
import { ensureOrderSheetFreshForOutput } from "./lib/order-sheet-client";
import { readOrderCache } from "./lib/order-cache";

type OrderSummary = {
  orderId?: string;
  archived?: boolean;
  details?: { orderNo?: string; clientName?: string; contactPerson?: string; contactNumber?: string };
};
type Preset = { id: string; name: string; labelW: number; labelH: number; rollW: number; columns: number; outer: number; gapX: number; gapY: number };
type SavedLabelTask = { id: string; name?: string; orderId?: string; orderNo?: string; client?: string; selectedRows?: string[] };

const DEFAULT_PRESET: Preset = { id: "pixra-109", name: "109 mm roll · 2 × 50 × 25", labelW: 50, labelH: 25, rollW: 109, columns: 2, outer: 3, gapX: 3, gapY: 3 };
const CSS_PX_PER_PT = 96 / 72;
const MM_PER_PT = 25.4 / 72;

function activeBusiness() {
  const params = new URLSearchParams(window.location.search);
  return params.get("business") || readLabelStorage("jinam:selected-business") || "seiko";
}
function setNativeSelectValue(select: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set?.call(select, value);
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
}
function orderData(businessId: string): OrderSummary[] {
  return readOrderCache(businessId).filter(order => !order.archived);
}
function savedTasks(businessId: string): SavedLabelTask[] {
  try { return JSON.parse(readLabelStorage(`jinam:${businessId}:labels:tasks-v1`) || "[]") as SavedLabelTask[]; }
  catch { return []; }
}
function enhanceOrderSearch() {
  const select = document.querySelector<HTMLSelectElement>(".labelCreateOrderChoice .labelCreateField:first-child select");
  if (!select) return;
  if (select.disabled) { select.parentElement?.querySelector(".labelOrderSearch")?.remove(); select.classList.remove("labelOrderNativeSelect"); return; }
  if (select.dataset.searchReady) return;
  select.dataset.searchReady = "true";
  select.classList.add("labelOrderNativeSelect");
  const wrapper = document.createElement("div"); wrapper.className = "labelOrderSearch";
  const input = document.createElement("input"); input.type = "search"; input.autocomplete = "off"; input.placeholder = "Search order, client, Attn or phone"; input.setAttribute("aria-label", "Search Orders by Order Number, Client, Attention Name or Phone Number");
  const results = document.createElement("div"); results.className = "labelOrderSearchResults"; results.hidden = true;
  wrapper.append(input, results); select.insertAdjacentElement("afterend", wrapper);
  const labelFor = (order: OrderSummary | undefined, fallback = "") => order ? `${order.details?.orderNo || "Order"} — ${order.details?.clientName || "Unnamed client"}` : fallback;
  const syncFromSelect = () => { const option = select.options[select.selectedIndex]; input.value = select.value ? labelFor(orderData(activeBusiness()).find(order => order.orderId === select.value), option?.textContent || "") : ""; };
  const render = (query: string) => {
    const orders = orderData(activeBusiness());
    const term = query.trim().toLowerCase();
    const matches = orders.filter(order => { const d = order.details || {}; return !term || [d.orderNo, d.clientName, d.contactPerson, d.contactNumber].filter(Boolean).join(" ").toLowerCase().includes(term); }).slice(0, 12);
    results.replaceChildren();
    for (const order of matches) {
      const button = document.createElement("button"); button.type = "button"; button.className = "labelOrderSearchResult";
      const title = document.createElement("b"); title.textContent = labelFor(order);
      const meta = document.createElement("small"); const details = [order.details?.contactPerson && `Attn: ${order.details.contactPerson}`, order.details?.contactNumber && `Phone: ${order.details.contactNumber}`].filter(Boolean); meta.textContent = details.join(" · ") || "No Contact Details Saved";
      button.append(title, meta); button.addEventListener("mousedown", event => event.preventDefault());
      button.addEventListener("click", () => { const id = String(order.orderId || ""); setNativeSelectValue(select, id); input.value = labelFor(order); results.hidden = true; }); results.appendChild(button);
    }
    if (!matches.length) { const empty = document.createElement("p"); empty.className = "labelOrderSearchEmpty"; empty.textContent = "No Matching Orders"; results.appendChild(empty); }
    results.hidden = false;
  };
  input.addEventListener("focus", () => render(input.value.includes(" — ") ? "" : input.value));
  input.addEventListener("input", () => render(input.value));
  input.addEventListener("keydown", event => { if (event.key === "Escape") { results.hidden = true; input.blur(); } });
  select.addEventListener("change", syncFromSelect);
  document.addEventListener("pointerdown", event => { if (!wrapper.contains(event.target as Node)) results.hidden = true; });
  syncFromSelect();
}
function markProductionWorkspaceFields() {
  document.querySelectorAll<HTMLElement>(".labelDesignerPage .fieldChoice").forEach(choice => {
    const label = choice.querySelector("label span")?.textContent?.trim() || "";
    choice.dataset.productionWorkspace = /^(Package contents|Cutting bundle summary|Resolved size|Calculated quantity|Number of people|Number of variations)$/i.test(label) ? "false" : "true";
  });
}
function currentPreset(): Preset {
  const triggerText = document.querySelector<HTMLElement>(".labelDesignerPage .managedSizeTrigger span")?.textContent || "";
  try { const presets = [DEFAULT_PRESET, ...(JSON.parse(readLabelStorage(`jinam:${activeBusiness()}:labels:presets-v1`) || "[]") as Preset[])]; return presets.find(preset => preset.name === triggerText) || DEFAULT_PRESET; }
  catch { return DEFAULT_PRESET; }
}
function syncPreviewTypography(canvas: HTMLElement, labelWidthMm: number) {
  const rect = canvas.getBoundingClientRect(); if (!rect.width || !labelWidthMm) return;
  const actualPxPerMm = rect.width / labelWidthMm; canvas.style.setProperty("--label-mm-px", `${actualPxPerMm}px`);
  canvas.querySelectorAll<HTMLElement>(".canvasElement.element-text,.canvasElement.element-field,.canvasElement.element-sequence").forEach(element => {
    const directPt = Number.parseFloat(element.dataset.fontPt || "0"), fallbackPx = Number.parseFloat(element.style.fontSize || "0"), pointSize = directPt || (fallbackPx ? fallbackPx / CSS_PX_PER_PT : 0);
    if (!pointSize) return; element.style.fontSize = `${pointSize * MM_PER_PT * actualPxPerMm}px`; element.style.lineHeight = "1";
  });
}
function ensureCanvasRatio() {
  document.querySelectorAll<HTMLElement>(".labelDesignerPage .labelCanvasPanel").forEach(panel => {
    const canvas = panel.querySelector<HTMLElement>(".labelCanvas"), title = panel.querySelector(".canvasToolbar b")?.textContent || ""; if (!canvas) return;
    const match = title.match(/([\d.]+)\s*[×x]\s*([\d.]+)\s*mm/i), width = Number(match?.[1]) || 50, height = Number(match?.[2]) || 25;
    canvas.style.setProperty("--final-label-ratio", `${width} / ${height}`); canvas.dataset.finalRatioReady = "true"; syncPreviewTypography(canvas, width);
  });
}
function normalizedPrintedLabel(source: HTMLElement) {
  const clone = source.cloneNode(true) as HTMLElement;
  clone.querySelectorAll<HTMLElement>(".printedElement.element-text,.printedElement.element-field,.printedElement.element-sequence").forEach(element => { const logicalFont = Number.parseFloat(element.style.fontSize || "0"); if (!logicalFont) return; element.style.fontSize = `${logicalFont * MM_PER_PT}mm`; element.style.lineHeight = "1"; });
  return clone;
}
function showPrintNotice(message: string) { document.querySelector(".labelPrintNotice")?.remove(); const note = document.createElement("div"); note.className = "labelPrintNotice"; note.setAttribute("role", "status"); note.textContent = message; addMessageDismissButton(note); document.body.appendChild(note); window.setTimeout(() => note.remove(), 7000); }
function removeNativePrintSurface() { document.documentElement.classList.remove("jinamLabelPrinting"); document.querySelector(".labelNativePrintRoot")?.remove(); document.querySelector("#jinam-label-native-print-style")?.remove(); }
function buildPrintSurface(copies = 1, testRow = false) {
  const sheet = document.querySelector<HTMLElement>(".labelDesignerPage .printSheet"); if (!sheet) { showPrintNotice("The calibrated label sheet is not ready. Try Print again."); return null; }
  removeNativePrintSurface();
  const allLabels = [...sheet.querySelectorAll<HTMLElement>(".printedLabel")];
  const sourceLabels = testRow ? allLabels.slice(0, currentPreset().columns) : allLabels;
  const labels = sourceLabels.flatMap(label => Array.from({ length: copies }, () => normalizedPrintedLabel(label)));
  if (!labels.length) { showPrintNotice("No selected labels are available to print."); return null; }
  const preset = currentPreset(), pitch = preset.labelH + Math.max(0, preset.gapY || 0);
  const root = document.createElement("main"); root.className = "labelNativePrintRoot"; root.setAttribute("aria-label", "Calibrated Label Print Surface");
  for (let index = 0; index < labels.length; index += preset.columns) { const row = document.createElement("section"); row.className = "labelNativePrintRow"; row.style.transform = `translateX(${readLabelPrintOffset()}mm)`; labels.slice(index, index + preset.columns).forEach(label => row.appendChild(label)); root.appendChild(row); }
  const style = document.createElement("style"); style.id = "jinam-label-native-print-style";
  style.textContent = `
    @page{size:${preset.rollW}mm ${pitch}mm;margin:0}
    .labelNativePrintRoot{display:none}
    @media print{
      html,body{margin:0!important;padding:0!important;background:#fff!important;width:${preset.rollW}mm!important}
      html.jinamLabelPrinting body>*{display:none!important}
      html.jinamLabelPrinting body>.labelNativePrintRoot{display:block!important;position:static!important;width:${preset.rollW}mm!important;margin:0!important;padding:0!important;background:#fff!important;font-family:Arial,Helvetica,sans-serif!important}
      html.jinamLabelPrinting .labelNativePrintRow{position:relative!important;width:${preset.rollW}mm!important;height:${pitch}mm!important;padding:0 ${preset.outer}mm!important;display:grid!important;grid-template-columns:repeat(${preset.columns},${preset.labelW}mm)!important;column-gap:${preset.gapX}mm!important;align-items:start!important;break-after:page!important;page-break-after:always!important;overflow:hidden!important;background:#fff!important;border:0!important}
      html.jinamLabelPrinting .labelNativePrintRow:last-child{break-after:auto!important;page-break-after:auto!important}
      html.jinamLabelPrinting .printedLabel{position:relative!important;box-sizing:border-box!important;width:${preset.labelW}mm!important;height:${preset.labelH}mm!important;overflow:hidden!important;background:#fff!important}
      html.jinamLabelPrinting .printedElement{position:absolute!important;display:flex!important;align-items:flex-start!important;overflow:hidden!important;padding:0!important;margin:0!important;line-height:1!important;white-space:normal!important}
      html.jinamLabelPrinting .fieldName{margin-right:.25em!important}
      html.jinamLabelPrinting .fakeQr,html.jinamLabelPrinting .fakeQr.realQr{display:block!important;width:100%!important;height:100%!important;background:none!important;color:transparent!important;font-size:0!important;overflow:hidden!important}
      html.jinamLabelPrinting .fakeQr svg,html.jinamLabelPrinting .fakeQr.realQr svg{display:block!important;width:100%!important;height:100%!important;background:#fff!important}
      html.jinamLabelPrinting .fakeBarcode{display:grid!important;width:100%!important;height:100%!important;grid-template-rows:1fr auto!important}
      html.jinamLabelPrinting .fakeBarcode i{display:block!important;background:repeating-linear-gradient(90deg,#111 0 2px,transparent 2px 4px,#111 4px 5px,transparent 5px 8px)!important}
      html.jinamLabelPrinting .fakeBarcode small{text-align:center!important;font:6px monospace!important;white-space:nowrap!important;color:#111!important}
    }
  `;
  document.head.appendChild(style); return { root, preset, count: labels.length };
}
export async function labelOnlyPrint(copies = 1, context?:OutputContext, options?: {testRow?: boolean}) {
  const page=document.querySelector<HTMLElement>(".labelDesignerPage[data-source-order-id]");
  const cached=readOrderCache(activeBusiness());
  let declared:Array<{id:string;version:string}>;
  try{declared=page?.dataset.sourceOrders ? JSON.parse(page.dataset.sourceOrders) : page?.dataset.sourceOrderId ? [{id:page.dataset.sourceOrderId,version:page.dataset.sourceOrderVersion || ""}] : [];}catch{showPrintNotice("Source orders could not be verified. Reopen this label selection.");return false;}
  const sourceIds=new Set([...document.querySelectorAll<HTMLElement>(".labelDesignerPage .printSheet .printedLabel[data-source-order-id]")].map(label=>label.dataset.sourceOrderId));
  const sources=declared.filter(item=>!sourceIds.size || sourceIds.has(item.id)).map(item=>({snapshot:item,source:cached.find(order=>order.orderId===item.id)}));
  if(sources.some(({snapshot,source})=>!source||snapshot.version!==source.updatedAt)){showPrintNotice("The source records changed. Reopen this label selection before printing.");return false;}
  try{for(const {source} of sources)await ensureOrderSheetFreshForOutput(source!);}catch(e){showPrintNotice("Printing the open copy. Shared verification is unavailable: "+(e as Error).message);}

  const runtime = buildPrintSurface(copies, options?.testRow); if (!runtime) return false;
  document.body.appendChild(runtime.root);
  document.documentElement.classList.add("jinamLabelPrinting");
  let beforePrintSeen = false;
  const before = () => { beforePrintSeen = true; };
  const cleanup = () => { window.removeEventListener("beforeprint", before); removeNativePrintSurface(); };
  window.addEventListener("beforeprint", before, { once: true });
  window.addEventListener("afterprint", cleanup, { once: true });
  try{if(options?.testRow){/* Calibration is not a saved batch print. */}else if(context)await recordOutput(context,"print-requested",runtime.root.outerHTML);else for(const {source} of sources)await recordOutput({businessId:activeBusiness(),kind:"labels",id:source!.orderId,title:"Label Print Sheet"},"print-requested",runtime.root.outerHTML);}catch(e){showPrintNotice("Print recording remains pending: "+(e as Error).message);}
  window.print();
  window.setTimeout(() => {
    if (!beforePrintSeen && document.querySelector(".labelNativePrintRoot")) {
      showPrintNotice("This embedded browser did not open the system print dialog. Open this same JINAM page in Chrome or Edge and press Print.");
    }
  }, 800);
  return true;
}
function routeSavedSetPrint(button: HTMLButtonElement, mode: "print" | "pdf") {
  const row = button.closest<HTMLElement>(".labelBatchModuleList > article");
  const title = row?.querySelector<HTMLElement>("b")?.textContent?.trim();
  if (!row || !title) return false;
  const business = activeBusiness();
  const task = savedTasks(business).find(item => item.name === title);
  if (!task?.id || !task.orderId) return false;
  const query = new URLSearchParams({ business, task: task.id, mode });
  window.location.assign(`/labels/print?${query.toString()}`);
  return true;
}
function askPrintCopies(selected: number, onConfirm: (copies: number) => void) { void selected; onConfirm(1); }
export function labelPrintCopiesDialog(selected: number) { askPrintCopies(selected, copies => {void labelOnlyPrint(copies);}); }
export function LabelFinalization() {
  useEffect(() => {
    let frame = 0;
    const enhance = () => { enhanceOrderSearch(); markProductionWorkspaceFields(); ensureCanvasRatio(); };
    const schedule = () => { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; enhance(); }); };
    enhance(); const observer = new MutationObserver(schedule); observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class"] });
    const click = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const centerButton = target?.closest<HTMLButtonElement>(".labelCenterActionMenu .seikoRowActionPanel button");
      const centerText = centerButton?.textContent?.trim();
      if (centerButton && (centerText || "").toLowerCase() === "save pdf") {
        event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
        routeSavedSetPrint(centerButton, (centerText || "").toLowerCase() === "save pdf" ? "pdf" : "print");
        return;
      }
      const button = target?.closest<HTMLButtonElement>(".labelDesignerPage .labelHeaderCommandBar > button.primary, .labelDesignerPage .labelTopbar .primary");
      if (!button || button.disabled || !/^Print\b/i.test(button.textContent || "")) return;
      // React owns Save and print, including the shared-save acknowledgement.
    };
    const directPrint = () => { document.querySelector<HTMLButtonElement>(".labelDesignerPage .labelHeaderCommandBar > button.primary")?.click(); };
    document.addEventListener("click", click, true);
    window.addEventListener("jinam:labels:print", directPrint);
    window.addEventListener("resize", schedule);
    return () => { observer.disconnect(); document.removeEventListener("click", click, true); window.removeEventListener("jinam:labels:print", directPrint); window.removeEventListener("resize", schedule); removeNativePrintSurface(); if (frame) cancelAnimationFrame(frame); };
  }, []);
  return null;
}
