"use client";
import {useUnsavedNavigation} from "./app-navigation";
import { DismissibleMessage } from "./dismissible-message";
import {useDocumentSaveChoice} from "./document-save-choice";
import {labelContentKey} from "./lib/document-content-key";
import {useLabelSetName} from "./label-set-name";
import { labelRecordRange } from "./lib/label-record-selection";
import { CloseIcon } from "./ui-icons";

import { labelSources } from "./lib/label-sources";
import { recordOutput } from "./lib/output-activity";
import { initializeLabelStorage, readLabelStorage, writeLabelStorage } from "./lib/label-storage";

import { ensureOrderSheetFreshForOutput } from "./lib/order-sheet-client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { specificationForRecord, type ProductPolicy, type SeikoOrder } from "./lib/order-domain";

import { eligiblePackingIds, packingLabelQuantities as packingQuantities, constrainBox, measureLabelText, MM_PX } from "./lib/packing-label-model";
import { PhysicalLabelCanvas } from "./physical-label-canvas";
import { PHYSICAL_OUTPUT_PROFILES, physicalPageCss } from "./lib/physical-output";
import "./physical-label-editor.css";

type ConditionalMode = "never" | "when_present" | "always";
type DisplayMode = "name_details" | "name_space_details" | "details_only" | "name_only";
type PackageLayoutMode = "flow" | "inline" | "separate";
type PackagePresentation = { matchMode?: "all" | "any"; layoutMode: PackageLayoutMode; delimiter: string };
type ProductRule = {
  alias: string;
  included: boolean;
  showQuantity: boolean;
  displayMode: DisplayMode;
  primaryMeasurementId: string;
  measurementModes: Record<string, ConditionalMode>;
  measurementAliases: Record<string, string>;
  specificationModes: Record<string, ConditionalMode>;
  specificationAliases: Record<string, string>;
};
type PresentationRules = Record<string, ProductRule>;
type InfoKey = "client" | "package_contents" | "trace_person_position" | "order" | `field:${string}` | `package_row:${number}` | `product_row:${string}` | `quantity:${string}` | `text:${string}`;
type LabelItem = {
  id: string;
  field: InfoKey;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  font: number;
  showLabel: boolean;
  printedLabel: string;
  bold: boolean;
  align?: "left" | "center" | "right";
  textSized?: boolean;
  text?: string;
};
type PersonRecord = {
  id: string;
  name: string;
  group: string;
  values: Record<string, string | number>;
  sourceIndex: number;
  sourceOrderId?: string;
  sourceOrderNo?: string;
  sourceClient?: string;
  packageText: string;
  packageLines: string[];
  packageProducts: string[];
};
type SavedTask = {
  recordKind?: "saved" | "print";
  referenceOrder?: SeikoOrder;
  id: string;
  name: string;
  orderId: string;
  orderIds?: string[];
  orderNo: string;
  client: string;
  createdAt: string;
  purpose: "packing";
  sourceMode: "person";
  outputMode: "combined";
  presetId: "pixra-109";
  items: LabelItem[];
  selectedRows: string[];
  personPackagePlan: "together";
  includedProducts: string[];
  packageGroupBy: string;
  packageCounts: Record<string, number>;
  customerUpdates: false;
  presentationRules?: PresentationRules;
  packagePresentation?: PackagePresentation;
  designerKind: "packing-person-v4" | "packing-person-v3";
};
type SavedLayout = {
  id: string;
  name: string;
  clientType: string;
  product: string;
  presetId: "pixra-109";
  items: LabelItem[];
  purpose: "packing";
  sourceMode: "person";
  outputMode: "combined";
  presentationRules?: PresentationRules;
  packagePresentation?: PackagePresentation;
  designerKind: "packing-person-v4" | "packing-person-v3";
};

const PACKING_OUTPUT = PHYSICAL_OUTPUT_PROFILES.label50x25;
const PACKING_ROLL = PHYSICAL_OUTPUT_PROFILES.pixra107x25TwoAcross;
const LABEL_W = PACKING_OUTPUT.widthMm;
const LABEL_H = PACKING_OUTPUT.heightMm;
const PACKAGE_FIELD: InfoKey = "package_contents";
const DEFAULT_PACKAGE_PRESENTATION: PackagePresentation = { matchMode: "any", layoutMode: "separate", delimiter: " / " };
const presentationKey = (businessId: string, orderId: string) => `jinam:${businessId}:packing-person-presentation:${orderId}`;
const packagePresentationKey = (businessId: string, orderId: string) => `jinam:${businessId}:packing-person-package-layout:${orderId}`;
const taskKey = (businessId: string) => `jinam:${businessId}:labels:tasks-v1`;
const layoutKey = (businessId: string) => `jinam:${businessId}:labels:templates-v1`;
const openTaskKey = (businessId: string) => `jinam:${businessId}:labels:open-task`;
const hasValue = (value: unknown) => value !== undefined && value !== null && String(value).trim() !== "";
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const isPackageField = (field: InfoKey) => field === PACKAGE_FIELD || (field.startsWith("package_row:") || field.startsWith("product_row:"));

function defaultRule(order: SeikoOrder, product: ProductPolicy): ProductRule {
  const measurements = order.measurements.filter(item => item.appliesTo.includes(product.id) && item.name.trim());
  const primary = measurements.find(item => /^(length|size)$/i.test(item.name.trim())) || measurements[0];
  const specs = product.specifications.filter(item => item.name.trim() && item.role !== "asset");
  return {
    alias: product.name,
    included: true,
    showQuantity: true,
    displayMode: "name_details",
    primaryMeasurementId: primary?.id || "",
    measurementModes: Object.fromEntries(measurements.map(item => [item.id, "when_present"])),
    measurementAliases: Object.fromEntries(measurements.map(item => [item.id, /^waist$/i.test(item.name.trim()) ? "W" : item.name])),
    specificationModes: Object.fromEntries(specs.map(item => [item.id, "never"])),
    specificationAliases: Object.fromEntries(specs.map(item => [item.id, item.name])),
  };
}

function mergeRules(order: SeikoOrder, supplied?: PresentationRules): PresentationRules {
  return Object.fromEntries(order.products.filter(product => product.name.trim()).map(product => {
    const fallback = defaultRule(order, product);
    const current = supplied?.[product.id];
    return [product.id, current ? {
      ...fallback,
      ...current,
      measurementModes: { ...fallback.measurementModes, ...(current.measurementModes || {}) },
      measurementAliases: { ...fallback.measurementAliases, ...(current.measurementAliases || {}) },
      specificationModes: { ...fallback.specificationModes, ...(current.specificationModes || {}) },
      specificationAliases: { ...fallback.specificationAliases, ...(current.specificationAliases || {}) },
    } : fallback];
  }));
}

function loadRules(businessId: string, order: SeikoOrder): PresentationRules {
  try { return mergeRules(order, JSON.parse(readLabelStorage(presentationKey(businessId, order.orderId)) || "{}") as PresentationRules); }
  catch { return mergeRules(order); }
}

function loadPackagePresentation(businessId: string, orderId: string, referenceOnly=false): PackagePresentation {
  if(referenceOnly)return {...DEFAULT_PACKAGE_PRESENTATION,matchMode:"any"};
  try {
    const saved = JSON.parse(readLabelStorage(packagePresentationKey(businessId, orderId)) || "null") as Partial<PackagePresentation> | null;
    return { matchMode: saved ? (saved.matchMode === "any" ? "any" : "all") : "any", layoutMode: saved?.layoutMode === "flow" || saved?.layoutMode === "inline" || saved?.layoutMode === "separate" ? saved.layoutMode : DEFAULT_PACKAGE_PRESENTATION.layoutMode, delimiter: saved?.delimiter || DEFAULT_PACKAGE_PRESENTATION.delimiter };
  } catch { return DEFAULT_PACKAGE_PRESENTATION; }
}

function measurementValue(order: SeikoOrder, productId: string, measurementId: string, record: SeikoOrder["records"][number]) {
  const exact = record.values[`measurement:${measurementId}:product:${productId}`];
  if (hasValue(exact)) return String(exact);
  const legacy = record.values[`measurement:${measurementId}`];
  if (!hasValue(legacy)) return "";
  const targets = order.measurements.filter(item => item.id === measurementId && item.appliesTo.includes(productId));
  return targets.length === 1 ? String(legacy) : "";
}

function specificationValue(product: ProductPolicy, spec: ProductPolicy["specifications"][number], record: SeikoOrder["records"][number]) {
  return specificationForRecord(spec,record);
}

function renderProduct(order: SeikoOrder, product: ProductPolicy, rule: ProductRule, record: SeikoOrder["records"][number], quantity: number) {
  const details: string[] = [];
  const measurements = order.measurements.filter(item => item.appliesTo.includes(product.id) && item.name.trim());
  const primary = measurements.find(item => item.id === rule.primaryMeasurementId);
  if (primary && rule.measurementModes[primary.id] !== "never") {
    const value = measurementValue(order, product.id, primary.id, record);
    if (value) details.push(value);
    else if (rule.measurementModes[primary.id] === "always") details.push(`${rule.measurementAliases[primary.id] || primary.name}: —`);
  }
  for (const measurement of measurements) {
    if (measurement.id === primary?.id) continue;
    const mode = rule.measurementModes[measurement.id] || "never";
    if (mode === "never") continue;
    const value = measurementValue(order, product.id, measurement.id, record);
    if (!value && mode === "when_present") continue;
    details.push(`${rule.measurementAliases[measurement.id] || measurement.name}: ${value || "—"}`);
  }
  for (const spec of product.specifications.filter(item => item.name.trim() && item.role !== "asset")) {
    const mode = rule.specificationModes[spec.id] || "never";
    if (mode === "never") continue;
    const value = specificationValue(product, spec, record);
    if (!value && mode === "when_present") continue;
    details.push(`${rule.specificationAliases[spec.id] || spec.name}: ${value || "—"}`);
  }
  if (rule.showQuantity) details.push(`Qty ${quantity}`);
  const name = rule.alias.trim() || product.name;
  if (rule.displayMode === "name_only") return name;
  if (rule.displayMode === "details_only") return details.join(" · ");
  if (!details.length) return name;
  return rule.displayMode === "name_space_details" ? `${name} ${details.join(" · ")}` : `${name}: ${details.join(" · ")}`;
}

export function buildPersonRecords(order: SeikoOrder, rules: PresentationRules, packagePresentation: PackagePresentation, quantities = packingQuantities(order)): PersonRecord[] {
  const included = order.products.filter(product => product.name.trim() && (rules[product.id] || defaultRule(order, product)).included).map(product => product.id);
  const eligible = new Set(eligiblePackingIds(quantities, included, packagePresentation.matchMode));
  const active = order.records.filter(record => !record.held);
  const firstField = order.fields[0];
  const secondField = order.fields[1];
  return active.map((record, sourceIndex) => {
    const lines: string[] = [];
    const productRows: Record<string, string> = {};
    const packageProducts: string[] = [];
    for (const product of order.products.filter(product => product.name.trim())) {
      const rule = rules[product.id] || defaultRule(order, product);
      if (!rule.included) continue;
      const quantity = quantities.get(record.recordId)?.[product.id] || 0;
      if (quantity <= 0) continue;
      const text = renderProduct(order, product, rule, record, quantity);
      if (!text.trim()) continue;
      packageProducts.push(product.name);
      lines.push(text);
      productRows[`product_row:${product.id}`] = text;
    }
    return {
      id: record.recordId,
      name: String(record.values[`field:${firstField?.id}`] || record.personId || record.recordId),
      group: String(record.values[`field:${secondField?.id}`] || ""),
      values: { ...productRows, ...Object.fromEntries(order.products.map(product => [`quantity:${product.id}`, included.includes(product.id) ? quantities.get(record.recordId)?.[product.id] || 0 : 0])), ...record.values, person_id: record.personId, ...Object.fromEntries(order.products.filter(product => included.includes(product.id) && (quantities.get(record.recordId)?.[product.id] || 0) > 0).flatMap(product => product.specifications.filter(spec => spec.role !== "asset").map(spec => [`spec:${spec.id}`, specificationForRecord(spec,record)]))) },
      sourceIndex,
      packageText: packagePresentation.layoutMode === "inline" ? lines.join(packagePresentation.delimiter || " / ") : lines.join("\n"),
      packageLines: lines,
      packageProducts,
    };
  }).filter(record => eligible.has(record.id));
}

export function buildSourcePersonRecords(sourceModel: ReturnType<typeof labelSources>, rules: PresentationRules, packagePresentation: PackagePresentation): PersonRecord[] {
  return sourceModel.sources.flatMap(source => {
    const sourceRules = Object.fromEntries(source.products.map(product => {
      const rule = rules[sourceModel.productId(source,product.id)] || defaultRule(source,product);
      return [product.id, { ...rule, primaryMeasurementId: source.measurements.find(m => sourceModel.measurementId(source,m.id) === rule.primaryMeasurementId)?.id || "",
        measurementModes: Object.fromEntries(source.measurements.map(m => [m.id, rule.measurementModes[sourceModel.measurementId(source,m.id)]])),
        measurementAliases: Object.fromEntries(source.measurements.map(m => [m.id, rule.measurementAliases[sourceModel.measurementId(source,m.id)]])),
        specificationModes: Object.fromEntries(product.specifications.map(spec => [spec.id, rule.specificationModes[sourceModel.specificationId(source,spec.id)]])),
        specificationAliases: Object.fromEntries(product.specifications.map(spec => [spec.id, rule.specificationAliases[sourceModel.specificationId(source,spec.id)]])),
      }];
    })) as PresentationRules;
    return buildPersonRecords(source,sourceRules,packagePresentation).map(record => ({...record,id:sourceModel.scoped(source,record.id),values:{...sourceModel.values(source,record.values),...Object.fromEntries(source.products.map(product=>[`quantity:${sourceModel.productId(source,product.id)}`,record.values[`quantity:${product.id}`]||0])),...Object.fromEntries(source.products.map(product=>[`product_row:${sourceModel.productId(source,product.id)}`,record.values[`product_row:${product.id}`]||""]))},sourceOrderId:source.orderId,sourceOrderNo:source.details.orderNo,sourceClient:source.details.clientName}));
  });
}

function fieldLabel(order: SeikoOrder, key: InfoKey) {
  if (key.startsWith("text:")) return "Free Text";
  if (key.startsWith("quantity:")) return `${order.products.find(product=>`quantity:${product.id}`===key)?.name || "Product"} Quantity`;
  if (key === "client") return "Client";
  if (key === "package_contents") return "Package Contents";
  if (key.startsWith("package_row:")) return `Package row ${Number(key.split(":")[1]) + 1}`;
  if (key === "trace_person_position") return "Label Number / Total";
  if (key === "order") return "Order Number";
  const field = order.fields.find(item => `field:${item.id}` === key);
  return field?.name || "Order detail";
}

function fieldValue(order: SeikoOrder, record: PersonRecord, key: InfoKey, index: number, total: number) {
  if (key === "client") return record.sourceClient ?? order.details.clientName;
  if (key === "package_contents") return record.packageText;
  if (key.startsWith("package_row:")) return record.packageLines[Number(key.split(":")[1])] || "";
  if (key === "trace_person_position") return index < 0 ? "—" : `${index + 1} of ${total}`;
  if (key === "order") return record.sourceOrderNo ?? order.details.orderNo;
  return String(record.values[key] ?? "");
}

function separateProductBoxes(products: ProductPolicy[], box: Pick<LabelItem, "x" | "y" | "w" | "h" | "font">): LabelItem[] {
  return products.map((product, index) => ({
    id: crypto.randomUUID(), field: `product_row:${product.id}`, label: product.name, printedLabel: "",
    x: box.x, y: box.y + index * box.h / products.length, w: box.w,
    h: box.h / products.length, font: box.font, bold: false, showLabel: false,
  }));
}

function defaultItems(order: SeikoOrder, rules: PresentationRules = {}, layout = DEFAULT_PACKAGE_PRESENTATION.layoutMode): LabelItem[] {
  const name = order.fields[0];
  const group = order.fields[1];
  const items: LabelItem[] = [{ id: crypto.randomUUID(), field: "client", label: "Client", printedLabel: "Client", x: 1.8, y: 1.3, w: 32, h: 3.2, font: 6.5, showLabel: false, bold: true }];
  if (name) items.push({ id: crypto.randomUUID(), field: `field:${name.id}`, label: name.name, printedLabel: name.name, x: 1.8, y: 5, w: 31, h: 5.6, font: 11, showLabel: false, bold: true });
  if (group) items.push({ id: crypto.randomUUID(), field: `field:${group.id}`, label: group.name, printedLabel: group.name, x: 34, y: 4.8, w: 14, h: 6, font: 13, showLabel: false, bold: true });
  const packageBox: LabelItem = { id: crypto.randomUUID(), field: PACKAGE_FIELD, label: "Package Contents", printedLabel: "Package Contents", x: 1.8, y: 11.5, w: 46.4, h: 11.6, font: 7.25, showLabel: false, bold: false };
  const products = order.products.filter(product => product.name.trim() && (rules[product.id] || defaultRule(order, product)).included);
  items.push(...(layout === "separate" && products.length ? separateProductBoxes(products, packageBox) : [packageBox]));
  items.push({ id: crypto.randomUUID(), field: "trace_person_position", label: "Label Number / Total", printedLabel: "Label", x: 39, y: 1.3, w: 9, h: 3.2, font: 6, showLabel: false, bold: true });
  return items;
}

function rectanglesOverlap(a: Pick<LabelItem, "x"|"y"|"w"|"h">, b: Pick<LabelItem, "x"|"y"|"w"|"h">, gap = .5) {
  return !(a.x + a.w + gap <= b.x || b.x + b.w + gap <= a.x || a.y + a.h + gap <= b.y || b.y + b.h + gap <= a.y);
}

function freePlacement(items: LabelItem[], field: InfoKey) {
  const packageBlock = isPackageField(field);
  const w = packageBlock ? 30 : 22;
  const h = field.startsWith("package_row:") ? 4.5 : packageBlock ? 9 : 4.5;
  const candidates: Array<{x:number;y:number}> = [];
  for (const y of [2, 7, 12, 17]) for (const x of [2, 26]) candidates.push({ x, y });
  for (const candidate of candidates) {
    const box = { x: candidate.x, y: candidate.y, w: Math.min(w, LABEL_W - candidate.x - 1), h: Math.min(h, LABEL_H - candidate.y - 1) };
    if (!items.some(item => rectanglesOverlap(box, item))) return box;
  }
  let best = { x: 2, y: 2, w, h, score: Number.POSITIVE_INFINITY };
  for (let y = 1; y <= LABEL_H - h - 1; y += 1) for (let x = 1; x <= LABEL_W - w - 1; x += 1) {
    const box = { x, y, w, h };
    const score = items.reduce((sum, item) => sum + (rectanglesOverlap(box, item, 0) ? 1 : 0), 0);
    if (score < best.score) best = { ...box, score };
    if (!score) break;
  }
  return { x: best.x, y: best.y, w: best.w, h: best.h };
}

function migrateItems(order: SeikoOrder, raw: unknown): LabelItem[] {
  if (!Array.isArray(raw)) return defaultItems(order);
  const result: LabelItem[] = [];
  let hasPackage = false;
  for (const source of raw as Array<Record<string, unknown>>) {
    const field = String(source.field || "");
    let mapped: InfoKey | "" = "";
    if (field.startsWith("text:") || field.startsWith("quantity:")) mapped = field as InfoKey;
    else if (field === "client") mapped = "client";
    else if (field.startsWith("package_row:") || field.startsWith("product_row:")) mapped = field as InfoKey;
    else if (field === "product_summary" || field === "package_contents" || field.startsWith("product_name:") || field.startsWith("measurement:") || field.startsWith("package_product:") || field.includes("__packing_product_slot_")) mapped = PACKAGE_FIELD;
    else if (field === "trace_person_position") mapped = "trace_person_position";
    else if (field === "order") mapped = "order";
    else if (field.startsWith("field:") && order.fields.some(item => `field:${item.id}` === field)) mapped = field as InfoKey;
    if (!mapped || (mapped === PACKAGE_FIELD && hasPackage)) continue;
    if (mapped === PACKAGE_FIELD) hasPackage = true;
    const x = Number(source.x), y = Number(source.y), w = Number(source.w), h = Number(source.h), font = Number(source.font);
    result.push({
      id: String(source.id || crypto.randomUUID()), field: mapped, label: fieldLabel(order, mapped), printedLabel: String(source.fieldLabel || source.printedLabel || fieldLabel(order, mapped)),
      x: Number.isFinite(x) ? clamp(x, 0, 49) : 2, y: Number.isFinite(y) ? clamp(y, 0, 24) : 2,
      w: Number.isFinite(w) ? clamp(w, 1, 50) : (isPackageField(mapped) ? 30 : 22), h: Number.isFinite(h) ? clamp(h, 1, 25) : (mapped.startsWith("package_row:") ? 4.5 : isPackageField(mapped) ? 9 : 4.5),
      text: typeof source.text === "string" ? source.text : undefined,
      textSized: source.textSized === true, align: source.align === "center" || source.align === "right" ? source.align : "left", font: Number.isFinite(font) ? clamp(font, .1, 200) : 8, showLabel: Boolean(source.showLabel), bold: Boolean(source.bold || source.valueBold),
    });
  }
  return (result.length ? result : defaultItems(order)).map(constrainBox);
}

function textMetrics(text: string, font: number, bold: boolean) {
  const context = document.createElement("canvas").getContext("2d")!;
  context.font = `${bold ? 700 : 400} ${font * 96 / 72}px Arial`;
  const lines = text.split("\n"), metrics = lines.map(line => context.measureText(line || " "));
  const ascent = Math.max(1, ...metrics.map(m => m.actualBoundingBoxAscent || 0));
  const descent = Math.max(0, ...metrics.map(m => m.actualBoundingBoxDescent || 0));
  const advance = font * 96 / 72 * 1.12;
  return { lines, width: Math.max(1, ...metrics.map(m => Math.max(m.width, m.actualBoundingBoxLeft + m.actualBoundingBoxRight))) + .2, height: ascent + descent + (lines.length - 1) * advance + .2, ascent, advance };
}
function FitText({ text, preferredPt, bold, heightMm, align = "left" }: { text: string; preferredPt: number; bold: boolean; widthMm: number; heightMm: number; align?: "left" | "center" | "right" }) {
  const [metrics, setMetrics] = useState<ReturnType<typeof textMetrics> | null>(null);
  useLayoutEffect(() => { let active = true; const measure = () => { if (active) setMetrics(textMetrics(text, preferredPt, bold)); }; measure(); void document.fonts.ready.then(measure); return () => { active = false; }; }, [text, preferredPt, bold]);
  const small = heightMm / Math.max(1, text.split("\n").length) < 1;
  return <div className="physicalText" data-overflow={small || undefined} style={{ fontFamily: "Arial", fontSize: `${preferredPt}pt`, textAlign: align }}>
    {metrics && <svg width="100%" height="100%" viewBox={`0 0 ${metrics.width} ${metrics.height}`} preserveAspectRatio="none" aria-label={text} style={{ display: "block", overflow: "visible" }}>
      {metrics.lines.map((line, index) => <text key={index} x={align === "right" ? metrics.width - .1 : align === "center" ? metrics.width / 2 : .1} y={metrics.ascent + index * metrics.advance + .1} textAnchor={align === "right" ? "end" : align === "center" ? "middle" : "start"} fontFamily="Arial" fontWeight={bold ? 700 : 400} fontSize={preferredPt * 96 / 72} fill="black">{line}</text>)}
    </svg>}
  </div>;
}

function packageBounds(items: LabelItem[]) {
  const packageItems = items.filter(item => isPackageField(item.field));
  if (!packageItems.length) return { x: 2, y: 12.5, w: 32, h: 10.5, font: 8 };
  return {
    x: Math.min(...packageItems.map(item => item.x)),
    y: Math.min(...packageItems.map(item => item.y)),
    w: Math.max(...packageItems.map(item => item.x + item.w)) - Math.min(...packageItems.map(item => item.x)),
    h: Math.max(...packageItems.map(item => item.y + item.h)) - Math.min(...packageItems.map(item => item.y)),
    font: packageItems[0].font,
  };
}

export function PackingPersonLabelDesigner({ businessId, order: primaryOrder, sourceOrders, initialRecordIds, onBack, backLabel, referenceOnly=false }: {
  initialRecordIds?:string[];businessId: string; canManageSizes: boolean; order: SeikoOrder; sourceOrders?: SeikoOrder[]; referenceOnly?:boolean; onBack?: () => void; backLabel?: string;
}) {
  const sourceModel = useMemo(() => labelSources(sourceOrders?.length ? sourceOrders : [primaryOrder]), [sourceOrders, primaryOrder]);
  const order = sourceModel.schema;
  const [openedTask] = useState<SavedTask | undefined>(() => {
    try {
      const id = sessionStorage.getItem(openTaskKey(businessId));
      return (JSON.parse(readLabelStorage(taskKey(businessId)) || "[]") as SavedTask[]).find(task => task.id === id && task.orderId === order.orderId);
    } catch { return undefined; }
  });
  const [rules, setRules] = useState(() => openedTask?.presentationRules ? mergeRules(order, openedTask.presentationRules) : referenceOnly ? mergeRules(order) : loadRules(businessId, order));
  const [packagePresentation, setPackagePresentation] = useState(() => openedTask?.packagePresentation || loadPackagePresentation(businessId, order.orderId, referenceOnly));
  const quantities = useMemo(() => new Map(sourceModel.sources.flatMap(source => [...packingQuantities(source)].map(([id,values]) => [sourceModel.scoped(source,id),Object.fromEntries(Object.entries(values).map(([id,qty]) => [sourceModel.productId(source,id),qty]))] as const))), [sourceModel]);
  const records = useMemo(() => buildSourcePersonRecords(sourceModel,rules,packagePresentation).filter(record=>!initialRecordIds?.length||initialRecordIds.includes(record.id)), [sourceModel,rules,packagePresentation,initialRecordIds]);
  const [items, rawSetItems] = useState<LabelItem[]>(() => openedTask ? migrateItems(order, openedTask.items) : defaultItems(order, rules, packagePresentation.layoutMode).map(item=>referenceOnly?{...constrainBox(item),textSized:true}:constrainBox(item)));
  const [edited,setEdited]=useState(false);
  const [savedSignature,setSavedSignature]=useState<string|null>(null);
  const [unretained,setUnretained]=useState(false);
  const itemsRef = useRef(items);
  useLayoutEffect(() => { itemsRef.current = items; }, [items]);
  const [past, setPast] = useState<LabelItem[][]>([]);
  const [future, setFuture] = useState<LabelItem[][]>([]);
  const gesture = useRef<LabelItem[] | null>(null);
  const setItems = (next: LabelItem[]) => {
    const safe = next.map(constrainBox);
    if (JSON.stringify(safe) === JSON.stringify(itemsRef.current)) return;
    setEdited(true);
    const before = itemsRef.current;
    if (!gesture.current) setPast(old => [...old.slice(-99), before]);
    setFuture([]); itemsRef.current = safe; rawSetItems(safe);
  };
  const undo = () => { if (!past.length) return; setEdited(true); const next = past[past.length - 1]; setFuture(old => [items, ...old]); setPast(old => old.slice(0, -1)); itemsRef.current = next; rawSetItems(next); };
  const redo = () => { if (!future.length) return; setEdited(true); const next = future[0]; setPast(old => [...old, items]); setFuture(old => old.slice(1)); itemsRef.current = next; rawSetItems(next); };
  const [excluded, rawSetExcluded] = useState<string[]>(() => initialRecordIds?.length?records.filter(record=>!initialRecordIds.includes(record.id)).map(record=>record.id):openedTask ? records.filter(record => !openedTask.selectedRows.includes(record.id)).map(record => record.id) : []);
  const setExcluded: typeof rawSetExcluded = next => { setEdited(true); rawSetExcluded(next); };
  const selectedRecords = useMemo(() => {const omitted=new Set(excluded);return records.filter(record => !omitted.has(record.id));},[records,excluded]);
  const selectedRows = useMemo(() => selectedRecords.map(record => record.id),[selectedRecords]);
  const signature=labelContentKey({items,rules,packagePresentation,selectedRows});
  const dirty=unretained || (!openedTask&&!savedSignature) || (edited && savedSignature!==signature);
  useEffect(()=>{if(!edited&&openedTask&&savedSignature!==signature)setSavedSignature(signature);},[edited,openedTask,savedSignature,signature]);
  useUnsavedNavigation(dirty,"Leave without saving these label changes?");
  const selectedPositions = useMemo(() => new Map(selectedRecords.map((record,index) => [record.id,index])),[selectedRecords]);
  const [previewId, setPreviewId] = useState("");
  const current = records.find(record => record.id === previewId) || records[0];
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState([{field: "", value: ""}]);
  const filterOptions = [{id:"source_order",name:"Order"},{id:"person_id",name:"Person / Record ID"},...order.fields.filter(field => field.name.trim()).map(field => ({id:`field:${field.id}`,name:field.name})),...sourceModel.columns.filter(column => /^(measurement:|spec:)/.test(column.id)).filter((column,index,all) => all.findIndex(item => item.id === column.id) === index).map(column => ({id:column.id,name:`${column.groupLabel} · ${column.label}`}))];
  const filterRecordValue = useCallback((record: PersonRecord, key: string) => key === "source_order" ? `${record.sourceOrderNo} · ${record.sourceClient}` : String(record.values[key] ?? "").trim(),[]);
  const filterValues = (key: string) => [...new Set(records.map(record => filterRecordValue(record,key)).filter(Boolean))].sort((a,b) => a.localeCompare(b,undefined,{numeric:true}));
  const [scrollTop, setScrollTop] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const visibleRecords = useMemo(() => records.filter(record => filters.every(filter => !filter.field || !filter.value || filterRecordValue(record,filter.field) === filter.value) && `${record.id} ${record.sourceOrderNo} ${record.sourceClient} ${Object.values(record.values).join(" ")} ${record.name} ${record.packageProducts.join(" ")}`.toLowerCase().includes(query.trim().toLowerCase())),[records,filters,query,filterRecordValue]);
  const selectionAnchor=useRef<string|null>(null);
  const selectRecord=(id:string,checked:boolean,shift:boolean)=>{const ids=visibleRecords.map(record=>record.id),range=new Set(labelRecordRange(ids,selectionAnchor.current,id,shift));if(!shift||!selectionAnchor.current||!ids.includes(selectionAnchor.current))selectionAnchor.current=id;setExcluded(old=>checked||shift?old.filter(value=>!range.has(value)):[...new Set([...old,...range])]);};
  const visibleIds = new Set(visibleRecords.map(record => record.id));
  const matchingSelected = visibleRecords.filter(record => !excluded.includes(record.id)).length;
  const selectMatching = (only = false) => setExcluded(old => only ? records.filter(record => !visibleIds.has(record.id)).map(record => record.id) : old.filter(id => !visibleIds.has(id)));
  const resetList = () => { selectionAnchor.current=null;setScrollTop(0); if (listRef.current) listRef.current.scrollTop = 0; };
  const start = Math.max(0, Math.min(Math.floor(scrollTop / 56) - 2, visibleRecords.length - 1));
  const windowRecords = visibleRecords.slice(start, start + 12);
  const eligibilityKey = records.map(record => record.id).join("|");
  const previousEligibility = useRef(eligibilityKey);
  useEffect(() => {
    if (previousEligibility.current === eligibilityKey) return;
    previousEligibility.current = eligibilityKey;
    setExcluded([]); setPreviewId(""); setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [eligibilityKey]);
  const [draftItems, setDraftItems] = useState<LabelItem[]>([]);
  const [recordDetail, setRecordDetail] = useState<{ record: PersonRecord; top: number; left: number } | null>(null);
  useEffect(()=>{if(!recordDetail)return;const outside=(event:PointerEvent)=>{if(!(event.target as Element)?.closest?.("#packing-record-details,.physicalRecord [aria-describedby]"))setRecordDetail(null);};document.addEventListener("pointerdown",outside,true);return()=>document.removeEventListener("pointerdown",outside,true);},[recordDetail]);
  const revealedPreview=useRef("");
  useEffect(() => {
    if (revealedPreview.current===previewId) return;
    revealedPreview.current=previewId;
    if (!previewId || !listRef.current) return;
    const index = visibleRecords.findIndex(record => record.id === previewId); if (index < 0) return;
    const list = listRef.current, top = index * 56;
    if (top < list.scrollTop || top + 56 > list.scrollTop + list.clientHeight) { list.scrollTop = Math.max(0, top - list.clientHeight / 2 + 28); setScrollTop(list.scrollTop); }
  }, [previewId, visibleRecords]);
  // One-time conversion removes legacy container padding while preserving the
  // existing text size. Subsequent gestures scale the glyphs with the box.
  useLayoutEffect(() => {
    if (!current || !items.some(item => !item.textSized)) return;
    const next = items.map(item => {
      if (item.textSized) return item;
      const value = item.field.startsWith("text:") ? item.text || "" : fieldValue(order, current, item.field, (selectedPositions.get(current.id) ?? -1), selectedRecords.length);
      const text = item.showLabel && value ? `${item.printedLabel}: ${value}` : value;
      const ctx = document.createElement("canvas").getContext("2d")!;
      const fitted = measureLabelText(text, item.font, item.w, item.h, (line, pt) => { ctx.font = `${item.bold ? 700 : 400} ${pt * 96 / 72}px Arial`; return ctx.measureText(line).width; });
      const metric = textMetrics(text, fitted.font, item.bold);
      return constrainBox({ ...item, textSized: true, font: fitted.font, w: metric.width * 25.4 / 96, h: metric.height * 25.4 / 96 });
    });
    itemsRef.current = next; rawSetItems(next);
  }, [items, current, order, selectedRecords, selectedPositions]);
  const [presentationOpen, setPresentationOpen] = useState(false);
  const [draftRules, setDraftRules] = useState(rules);
  const [draftPresentation, setDraftPresentation] = useState(packagePresentation);
  const [printReady, setPrintReady] = useState(false);
  const [testPrint, setTestPrint] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [activeTaskId, setActiveTaskId] = useState(openedTask?.id || "");
  const drawerRef = useRef<HTMLDivElement>(null);
  const customizeRef = useRef<HTMLButtonElement>(null);
  const draftProducts = order.products.filter(product => product.name.trim() && draftRules[product.id]?.included);
  const predicted = sourceModel.sources.reduce((total,source) => total + eligiblePackingIds(packingQuantities(source),source.products.filter(product => draftRules[sourceModel.productId(source,product.id)]?.included).map(product => product.id),draftPresentation.matchMode).length,0);
  const draftExample = useMemo(() => presentationOpen ? buildSourcePersonRecords(sourceModel,draftRules,draftPresentation)[0] : undefined, [presentationOpen, draftRules, draftPresentation, sourceModel]);
  const updateRule = (id: string, change: Partial<ProductRule>) => setDraftRules(old => ({ ...old, [id]: { ...old[id], ...change } }));
  const closeDrawer = () => { setPresentationOpen(false); customizeRef.current?.focus(); };
  useEffect(() => { if (presentationOpen) drawerRef.current?.querySelector<HTMLButtonElement>("button")?.focus(); }, [presentationOpen]);
  useEffect(() => { if(!referenceOnly)writeLabelStorage(presentationKey(businessId, order.orderId), JSON.stringify(rules)); }, [businessId, order.orderId, rules, referenceOnly]);
  useEffect(() => { if(!referenceOnly)writeLabelStorage(packagePresentationKey(businessId, order.orderId), JSON.stringify(packagePresentation)); }, [businessId, order.orderId, packagePresentation, referenceOnly]);
  useEffect(() => { sessionStorage.removeItem(openTaskKey(businessId)); }, [businessId]);
  useEffect(() => {
    const prepare = () => flushSync(() => { setPrintReady(true); });
    const done = () => { setPrintReady(false); setPrintBusy(false); setTestPrint(false); };
    window.addEventListener("beforeprint", prepare); window.addEventListener("afterprint", done);
    return () => { window.removeEventListener("beforeprint", prepare); window.removeEventListener("afterprint", done); };
  }, []);
  const infoOptions = [{ key: "client", label: "Client" }, ...order.fields.filter(field => field.name.trim()).map(field => ({ key: `field:${field.id}`, label: field.name })), { key: PACKAGE_FIELD, label: "Package Contents" }, { key: "trace_person_position", label: "Label Number / Total" }, { key: "order", label: "Order Number" }];
  const toggleInfo = (field: InfoKey) => {
    if (draftItems.some(item => field === PACKAGE_FIELD ? isPackageField(item.field) : item.field === field)) { setDraftItems(draftItems.filter(item => field === PACKAGE_FIELD ? !isPackageField(item.field) : item.field !== field)); return; }
    const label = fieldLabel(order, field);
    setDraftItems([...draftItems, { id: crypto.randomUUID(), field, label, printedLabel: field.startsWith("quantity:") ? "Qty" : label, ...freePlacement(draftItems, field), font: 7, showLabel: false, bold: false }]);
  };
  const changeQuantity = (product: ProductPolicy, enabled: boolean, patch: Partial<LabelItem> = {}) => {
    const field = `quantity:${product.id}` as InfoKey;
    const existing = draftItems.find(item => item.field === field);
    updateRule(product.id, { showQuantity: false });
    setDraftItems(old => enabled ? existing ? old.map(item => item.field === field ? { ...item, ...patch } : item) : [...old, { id: crypto.randomUUID(), field, label: `${product.name} Quantity`, printedLabel: "Qty", ...freePlacement(old, field), font: 7, showLabel: true, bold: false, ...patch }] : old.filter(item => item.field !== field));
  };
  const apply = () => {
    setEdited(true); setRules(Object.fromEntries(Object.entries(draftRules).map(([id,rule])=>[id,draftItems.some(item=>item.field===`quantity:${id}`)?{...rule,showQuantity:false}:rule]))); setPackagePresentation(draftPresentation);
    let nextItems=draftItems;
    const packageItems = draftItems.filter(item => isPackageField(item.field));
    const keepLegacyRows = packagePresentation.layoutMode === "separate" && packageItems.every(item => item.field.startsWith("package_row:")) && packageItems.length === draftProducts.length;
    if (packageItems.length && draftPresentation.layoutMode === "separate" && !keepLegacyRows) {
      const box = packageBounds(packageItems);
      const productBoxes = separateProductBoxes(draftProducts, box);
      nextItems = [...draftItems.filter(item => !isPackageField(item.field)), ...productBoxes.map(productBox =>
        packageItems.find(item => item.field === productBox.field) || productBox)];
    } else if (draftPresentation.layoutMode !== "separate" && packageItems.some(item => item.field !== PACKAGE_FIELD)) {
      nextItems = [...draftItems.filter(item => !isPackageField(item.field)), {
        ...packageItems[0], ...packageBounds(packageItems), field: PACKAGE_FIELD, label: "Package Contents",
      }];
    }
    setItems(nextItems); closeDrawer();
  };
  const {askLabelSetName,namingDialog}=useLabelSetName();
  const {askSaveChoice,saveChoiceDialog}=useDocumentSaveChoice();
  const [savedName,setSavedName]=useState(openedTask?.name||"");
  const saveSet = async (forPrint=false) => {
    const name=await askLabelSetName(savedName,activeTaskId,forPrint?"print":"save");if(!name)return;
    const tasks = JSON.parse(readLabelStorage(taskKey(businessId)) || "[]") as SavedTask[];
    let task: SavedTask = { ...(referenceOnly?{referenceOrder:primaryOrder}:{}), recordKind:forPrint?"print":"saved", id: !forPrint && activeTaskId && !tasks.some(task=>task.id===activeTaskId&&task.recordKind==="print") ? activeTaskId : crypto.randomUUID(), name, orderId: primaryOrder.orderId, orderIds: sourceModel.sources.map(source => source.orderId), orderNo: order.details.orderNo, client: order.details.clientName, createdAt: new Date().toISOString(), purpose: "packing", sourceMode: "person", outputMode: "combined", presetId: "pixra-109", items, selectedRows, personPackagePlan: "together", includedProducts: order.products.filter(product => rules[product.id]?.included).map(product => product.id), packageGroupBy: "product", packageCounts: {}, customerUpdates: false, presentationRules: rules, packagePresentation, designerKind: "packing-person-v4" };
    const duplicate=!forPrint && tasks.find(item=>item.recordKind!=="print" && !(item as {deletedAt?:string}).deletedAt&&labelContentKey({...item,recordKind:item.recordKind||"saved"})===labelContentKey(task));
    if(duplicate){const choice=await askSaveChoice('Label Set',duplicate.name);if(choice==='cancel')return;if(choice==='skip'){setSavedSignature(signature);setEdited(false);setUnretained(false);setActiveTaskId(duplicate.id);return duplicate;}task={...task,id:duplicate.id};}
    const retained=writeLabelStorage(taskKey(businessId), JSON.stringify([...tasks.filter(item => item.id !== task.id), task])); setActiveTaskId(task.id); setSavedName(name); setSavedSignature(signature);setEdited(false);setUnretained(!retained); setNotice(retained ? `${forPrint?"Print Record":"Label Set"} Saved on This Device; Shared Save Pending.` : "Device Storage Is Full. Keep This Window Open Until Shared Save Completes."); return task;
  };
  const saveLayout = () => {
    const layout: SavedLayout = { id: crypto.randomUUID(), name: `Packing · ${order.details.clientName}`, clientType: order.details.clientType, product: "", presetId: "pixra-109", items, purpose: "packing", sourceMode: "person", outputMode: "combined", presentationRules: rules, packagePresentation, designerKind: "packing-person-v4" };
    const layouts = JSON.parse(readLabelStorage(layoutKey(businessId)) || "[]") as SavedLayout[];
    writeLabelStorage(layoutKey(businessId), JSON.stringify([...layouts, layout])); setNotice("Layout queued for shared storage. Check the shared-save status before closing.");
  };
  const print = async (testRow = false) => {
    sessionStorage.removeItem('jinam:labels:direct-print-id');
    let namedTask:SavedTask|undefined;
    try{if(!testRow){namedTask=await saveSet(true);if(!namedTask)return;}}catch(error){setNotice("Saving remains pending. Printing the open copy: "+(error as Error).message);}
    setPrintBusy(true);
    try{for (const source of sourceModel.sources) await ensureOrderSheetFreshForOutput(source);}catch(e){setNotice("Printing the open copy. Shared verification is unavailable: "+(e as Error).message);}
    setTestPrint(testRow);
    setPrintReady(true);
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    try{const task=namedTask;if(task){void initializeLabelStorage(businessId).catch(()=>{});await recordOutput({businessId,kind:"labels",id:task.id,title:task.name},"print-requested",document.querySelector("main")?.outerHTML);}}catch(e){setNotice("Saving remains pending. Printing the open copy: "+(e as Error).message);}window.print();setPrintBusy(false);
  };
  useEffect(() => {
    const request = () => { if (selectedRows.length && items.length) void print(); };
    window.addEventListener("jinam:packing:print", request);
    return () => window.removeEventListener("jinam:packing:print", request);
  }, [selectedRows.length, items.length, print]);
  const renderItem = (item: LabelItem, record: PersonRecord) => {
    const value = item.field.startsWith("text:") ? item.text || "" : item.field.startsWith("quantity:") && !Number(record.values[item.field]) ? "" : fieldValue(order, record, item.field, (selectedPositions.get(record.id) ?? -1), selectedRecords.length);
    const text = item.showLabel && value ? `${item.printedLabel}: ${value}` : value;
    return <FitText text={text} preferredPt={item.font} bold={item.bold} widthMm={item.w} heightMm={item.h} align={item.align}/>;
  };
  // Delegate Escape and undo/redo from descendant controls without changing their semantics.
  // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
  return <div className="physicalPackingEditor" data-label-dirty={dirty} data-active-label-task={activeTaskId} data-source-order-id={order.orderId} data-source-order-version={order.updatedAt} data-source-orders={JSON.stringify(sourceModel.sources.map(source => ({id:source.orderId,version:source.updatedAt})))} role="application" aria-label="Packing Label Editor" data-selected-count={selectedRows.length} data-eligible-count={records.length} onKeyDown={event => {
    const target = event.target as HTMLElement;
    if (event.key === "Escape") setRecordDetail(null);
    if (event.key === "Escape" && presentationOpen) { event.preventDefault(); closeDrawer(); }
    if ((event.ctrlKey || event.metaKey) && !target.closest("input,textarea,select") && !presentationOpen) {
      if (event.key.toLowerCase() === "z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
      if (event.key.toLowerCase() === "y") { event.preventDefault(); redo(); }
    }
  }}>
    {namingDialog}{saveChoiceDialog}<header className="physicalHeader"><div>{onBack && <button onClick={onBack} className="appBackControl">{backLabel || "← Back"}</button>}<small>ORDER {order.details.orderNo} · PACKING</small><h2>Packing Labels for {order.details.clientName}</h2><p>{referenceOnly?"Separate label list: sizes and quantities stay saved with this batch; live student records are unchanged.":"Choose a product combination, then arrange one label for every eligible person."}</p></div><div className="physicalActions"><button className="physicalContentButton" ref={customizeRef} onClick={()=>{setDraftItems(items.map(item=>({...item})));setDraftRules(mergeRules(order,rules));setDraftPresentation({...packagePresentation});setPresentationOpen(true);}}>Label Content</button><button onClick={()=>void saveSet()}>Save Label Set</button><button onClick={saveLayout}>Save Layout</button><button className="primary" disabled={!selectedRows.length || !items.length || printBusy} onClick={()=>void print()}>{printBusy ? "Preparing…" : `Print (${selectedRows.length})`}</button></div></header>
    {notice && <DismissibleMessage role="status">{notice}</DismissibleMessage>}
    {!records.length && order.records.length > 0 && packagePresentation.matchMode !== "any" && <p role="status" className="physicalEmptySelection">No person has every selected product. In Package contents, choose “Any selected product” to include each person’s assigned items.</p>}
    <div className="physicalWorkspace"><main className="physicalMain">
      <div className="physicalPreviewNav"><button disabled={!current || records.indexOf(current) === 0} onClick={() => setPreviewId(records[records.indexOf(current) - 1].id)}>Previous</button><b>{current ? `${current.name} · ${selectedRecords.includes(current) ? `Label ${(selectedPositions.get(current.id) ?? -1) + 1} Of ${selectedRecords.length}` : "Not Selected"}` : "No Eligible People"}</b><button disabled={!current || records.indexOf(current) >= records.length - 1} onClick={() => setPreviewId(records[records.indexOf(current) + 1].id)}>Next</button></div>
      <PhysicalLabelCanvas items={items} onChange={setItems} onGesture={active => { if (active) gesture.current = itemsRef.current; else { if (gesture.current && JSON.stringify(gesture.current) !== JSON.stringify(itemsRef.current)) { const before = gesture.current; setPast(old => [...old.slice(-99), before]); } gesture.current = null; } }} renderItem={item => current ? renderItem(item, current) : null}>
        <button disabled={!past.length} onClick={undo}>Undo</button><button disabled={!future.length} onClick={redo}>Redo</button>
      </PhysicalLabelCanvas>
      <p className="physicalTextWarning">Highlighted text is very small. Your chosen size is preserved in the PDF.</p>
    </main><aside className="physicalRecords"><h3>{selectedRows.length} Labels Selected</h3><p>{records.length} eligible people · {order.records.length} source records</p><button disabled={!records.length} onClick={() => setExcluded(selectedRows.length === records.length ? records.map(record => record.id) : [])}>{selectedRows.length === records.length ? "Clear All" : "Select All"}</button><input aria-label="Find Label Records" placeholder="Name, ID or other details" value={query} onChange={event => { setQuery(event.target.value); resetList(); }}/><small>{visibleRecords.length} Matching · {matchingSelected} Selected Here · {selectedRows.length} Total</small><details className="physicalFilterControls"><summary>Filters{filters.some(filter => filter.field && filter.value) ? ` · ${filters.filter(filter => filter.field && filter.value).length} Applied` : ""}</summary><div className="physicalFilterBody">{filters.map((filter,index) => <div className="physicalRecordFilters" key={index}><label>Filter by<select aria-label={`Label Filter Field${index ? ` ${index+1}` : ""}`} value={filter.field} onChange={event => { setFilters(old => old.map((item,i) => i === index ? {field:event.target.value,value:""} : item)); resetList(); }}><option value="">Any Field</option>{filterOptions.map(field => <option key={field.id} value={field.id}>{field.name}</option>)}</select></label><label>Value<select aria-label={`Label Filter Value${index ? ` ${index+1}` : ""}`} disabled={!filter.field} value={filter.value} onChange={event => { setFilters(old => old.map((item,i) => i === index ? {...item,value:event.target.value} : item)); resetList(); }}><option value="">All Values</option>{filterValues(filter.field).map(value => <option key={value} value={value}>{value}</option>)}</select></label>{index > 0 && <button title={`Remove Label Filter ${index+1}`} type="button" className="uiIconButton" aria-label={`Remove Label Filter ${index+1}`} onClick={() => setFilters(old => old.filter((_,i) => i !== index))}><CloseIcon/></button>}</div>)}<button onClick={() => setFilters(old => [...old,{field:"",value:""}])}>+ Filter</button><div className="physicalSelectionActions"><button disabled={!visibleRecords.length} onClick={() => selectMatching(true)}>Only Matching</button><button disabled={!visibleRecords.length || matchingSelected === visibleRecords.length} onClick={() => selectMatching()}>Add Matching</button></div></div></details>
      <div className="physicalRecordList" ref={listRef} onScroll={event => { setScrollTop(event.currentTarget.scrollTop); setRecordDetail(null); }}><div style={{ height: visibleRecords.length * 56, position: "relative" }}>{windowRecords.map((record, index) => <div className="physicalRecord" key={record.id} onPointerEnter={event => { if (event.pointerType === "touch") return; const box = event.currentTarget.getBoundingClientRect(); setRecordDetail({ record, top: Math.max(8, Math.min(window.innerHeight - 240, box.top)), left: Math.max(8, box.left - 292) }); }}  onPointerLeave={() => setRecordDetail(null)} onPointerCancel={() => setRecordDetail(null)}  style={{ position: "absolute", top: (start + index) * 56, height: 56 }}><input aria-label={`Select ${record.name}`} type="checkbox" checked={!excluded.includes(record.id)} onChange={event => selectRecord(record.id,event.target.checked,"shiftKey" in event.nativeEvent&&Boolean(event.nativeEvent.shiftKey))}/><button aria-describedby={recordDetail?.record.id === record.id ? "packing-record-details" : undefined} aria-label={`Preview ${record.name}`} onClick={() => setPreviewId(record.id)} aria-pressed={current?.id === record.id}><b>{record.name}</b><small>{record.group} · {record.packageProducts.join(", ")}</small></button></div>)}</div></div>
      {!records.length && null}
    </aside></div>
    {recordDetail && <div id="packing-record-details" role="tooltip" className="physicalRecordPopover" style={{ top: recordDetail.top, left: recordDetail.left }}><b>{recordDetail.record.name}</b><dl>{order.fields.filter(field => field.name.trim()).map(field => <div key={field.id}><dt>{field.name}</dt><dd>{String(recordDetail.record.values[`field:${field.id}`] ?? "—")}</dd></div>)}</dl><strong>Package Contents</strong>{recordDetail.record.packageLines.map((line, index) => <p key={index}>{line}</p>)}</div>}
    {/* Dialog keyboard handler traps Tab within its focusable controls. */}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
    {/* Dialog keyboard handler traps Tab within its focusable controls. */}
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
    {presentationOpen && <div className="physicalDrawerBackdrop" onPointerDown={event => { if (event.target === event.currentTarget) closeDrawer(); }}><div className="physicalDrawer" role="dialog" aria-modal="true" aria-label="Label Content" ref={drawerRef} onKeyDown={event => {
      if (event.key !== "Tab") return; const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button,input,select,summary,[tabindex='0']")).filter(node => node.getClientRects().length && !(node as HTMLButtonElement).disabled); const first = controls[0], last = controls[controls.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}><header><h3>Label Content</h3><button onClick={closeDrawer}>Cancel</button></header><div className="physicalDrawerBody"><h4>Information on the Label</h4><div className="physicalFieldChoices">{infoOptions.map(option => {
      const matching = (item: LabelItem) => option.key === PACKAGE_FIELD ? isPackageField(item.field) : item.field === option.key;
      const item = draftItems.find(matching);
      const change = (patch: Partial<LabelItem>) => setDraftItems(draftItems.map(other => matching(other) ? { ...other, ...patch } : other));
      const sample = current ? fieldValue(order, current, option.key as InfoKey, (selectedPositions.get(current.id) ?? -1), selectedRecords.length) : "";
      return <div key={option.key} className={item ? "enabled" : ""}><label className="physicalFieldToggle"><input type="checkbox" checked={!!item} onChange={() => toggleInfo(option.key as InfoKey)}/><b>{option.label}</b></label><p className="physicalFieldExample">{sample || "No value in this record"}</p>{item && <div className="physicalFieldSettings"><label><input type="checkbox" checked={item.showLabel} onChange={e => change({ showLabel: e.target.checked })}/>Print Field Name</label>{item.showLabel && <label>Printed Field Name<input aria-label={`${option.label} Printed Caption`} value={item.printedLabel} onChange={e => change({ printedLabel: e.target.value })}/></label>}<label><input type="checkbox" checked={item.bold} onChange={e => change({ bold: e.target.checked })}/>Bold Text</label></div>}</div>;
    })}<button type="button" onClick={()=>{const id=crypto.randomUUID();setDraftItems([...draftItems,{id,field:`text:${id}`,label:"Free Text",printedLabel:"",text:"Text",...freePlacement(draftItems,"client"),font:7,showLabel:false,bold:false}]);}}>+ Free Text</button>{draftItems.filter(item=>item.field.startsWith("text:")).map(item=><div key={item.id}><label>Free Text<input aria-label="Free Text Content" value={item.text||""} onChange={event=>setDraftItems(draftItems.map(other=>other.id===item.id?{...other,text:event.target.value}:other))}/></label><button type="button" onClick={()=>setDraftItems(draftItems.filter(other=>other.id!==item.id))}>Remove Text</button></div>)}</div><h4>Products</h4><label className="physicalMatchChoices"><span>Include People With</span><select aria-label="Include People With" value={draftPresentation.matchMode || "all"} onChange={event => setDraftPresentation(old => ({ ...old, matchMode: event.target.value as "any" | "all" }))}><option value="any">Any Selected Product</option><option value="all">All Selected Products</option></select></label><div className="physicalLayoutOptions"><label>Product Layout<select value={draftPresentation.layoutMode} onChange={e => setDraftPresentation(old => ({ ...old, layoutMode: e.target.value as PackageLayoutMode }))}><option value="flow">Flow Rows</option><option value="inline">Inline</option><option value="separate">Separate Movable Rows</option></select></label>{draftPresentation.layoutMode === "inline" && <label>Separator<input value={draftPresentation.delimiter} onChange={e => setDraftPresentation(old => ({ ...old, delimiter: e.target.value }))}/></label>}</div>
      <div className="physicalPackageExample"><b>Formatting Preview{draftExample ? ` · ${draftExample.name}` : ""}</b><p>{draftExample?.packageText || "No person matches this product selection and matching rule."}</p><small>{draftPresentation.layoutMode === "separate" ? "Each product becomes its own movable text box on the canvas." : "Products share one text box on the canvas."}</small></div>
      <div className="packingPresentationRules">{order.products.filter(product => product.name.trim()).map(product => { const rule = draftRules[product.id] || defaultRule(order, product); const measurements = order.measurements.filter(item => item.appliesTo.includes(product.id) && item.name.trim()); const specs = product.specifications.filter(item => item.name.trim() && item.role !== "asset"); const values=[...quantities.values()].map(row=>row[product.id]||0); const quantityItem=draftItems.find(item=>item.field===`quantity:${product.id}`); const quantityVisible=!!quantityItem||rule.showQuantity; return <section className="labelProductContent" key={product.id}><label className="labelProductToggle"><input type="checkbox" checked={rule.included} onChange={event=>updateRule(product.id,{included:event.target.checked})}/><b>{product.name}</b><small>{values.reduce((a,b)=>a+b,0)} Pieces · {values.filter(qty=>qty>0).length} People</small></label>{rule.included && <div className="packingRuleBody"><label><span>Printed Product Name</span><input value={rule.alias} onChange={event => updateRule(product.id, { alias: event.target.value })}/></label><label><span>Format</span><select value={rule.displayMode} onChange={event => updateRule(product.id, { displayMode: event.target.value as DisplayMode })}><option value="name_details">Name: Details</option><option value="name_space_details">Name Details</option><option value="details_only">Details Only</option><option value="name_only">Name Only</option></select></label><label><span>Primary Measurement</span><select value={rule.primaryMeasurementId} onChange={event => updateRule(product.id, { primaryMeasurementId: event.target.value })}><option value="">None</option>{measurements.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><div className="packingDetailRules"><label className="packingCheck"><input type="checkbox" aria-label={`${product.name} Quantity`} checked={quantityVisible} onChange={event => changeQuantity(product, event.target.checked)}/><b>Show Quantity</b></label>{quantityVisible && <div className="packingMeasurementRow labelQuantityFields"><label><input type="checkbox" checked={quantityItem?.showLabel ?? true} onChange={event=>changeQuantity(product,true,{showLabel:event.target.checked})}/>Print Field Name</label><label><input type="checkbox" checked={quantityItem?.bold ?? false} onChange={event=>changeQuantity(product,true,{bold:event.target.checked})}/>Bold Text</label>{(quantityItem?.showLabel ?? true) && <label><span>Printed Field Name</span><input aria-label={`${product.name} Quantity Printed Caption`} value={quantityItem?.printedLabel ?? "Qty"} onChange={event=>changeQuantity(product,true,{printedLabel:event.target.value})}/></label>}</div>}</div>{measurements.length > 0 && <div className="packingDetailRules"><b>Measurements</b>{measurements.map(measurement => <div className="packingMeasurementRow" key={measurement.id}><input aria-label={`${measurement.name} Printed Name`} value={rule.measurementAliases[measurement.id] || measurement.name} onChange={event => updateRule(product.id, { measurementAliases: { ...rule.measurementAliases, [measurement.id]: event.target.value } })}/><select aria-label={`${measurement.name} Display Rule`} value={rule.measurementModes[measurement.id] || "never"} onChange={event => updateRule(product.id, { measurementModes: { ...rule.measurementModes, [measurement.id]: event.target.value as ConditionalMode } })}><option value="never">Never</option><option value="when_present">When Present</option><option value="always">Always</option></select></div>)}</div>}{specs.length > 0 && <div className="packingDetailRules"><b>Attributes / Specifications</b>{specs.map(spec => <div className="packingMeasurementRow" key={spec.id}><input aria-label={`${spec.name} Printed Name`} value={rule.specificationAliases[spec.id] || spec.name} onChange={event => updateRule(product.id, { specificationAliases: { ...rule.specificationAliases, [spec.id]: event.target.value } })}/><select aria-label={`${spec.name} Display Rule`} value={rule.specificationModes[spec.id] || "never"} onChange={event => updateRule(product.id, { specificationModes: { ...rule.specificationModes, [spec.id]: event.target.value as ConditionalMode } })}><option value="never">Never</option><option value="when_present">When Present</option><option value="always">Always</option></select></div>)}</div>}</div>}</section>; })}</div>
      </div><footer><div aria-live="polite"><b>{predicted} Eligible Labels</b><small>{draftProducts.map(product => product.name).join(" + ") || "Choose at least one product"}</small></div><button onClick={closeDrawer}>Cancel</button><button className="primary" onClick={apply}>Apply</button></footer></div></div>}
    <style media="print">{physicalPageCss(PACKING_ROLL)}</style>
    {printReady && <section className="physicalPrintSheet" aria-hidden="true" style={{ boxSizing: "border-box", width: PACKING_ROLL.widthMm + "mm", columnGap: PACKING_ROLL.columnGapMm + "mm", paddingInline: PACKING_ROLL.sideMarginMm + "mm" }}>{(testPrint ? selectedRecords.slice(0,2) : selectedRecords).map(record => <div className="physicalPrintedLabel" data-source-order-id={record.sourceOrderId} key={record.id} style={{ width: `${PACKING_OUTPUT.widthMm}mm`, height: `${PACKING_OUTPUT.heightMm}mm` }}><div className="physicalPrintedCanvas" style={{ width: PACKING_OUTPUT.widthMm * MM_PX, height: PACKING_OUTPUT.heightMm * MM_PX }}>{items.map(item => <div className="physicalPrintedItem" key={item.id} style={{ left: item.x * MM_PX, top: item.y * MM_PX, width: item.w * MM_PX, height: item.h * MM_PX }}>{renderItem(item, record)}</div>)}</div></div>)}</section>}
  </div>;
}

