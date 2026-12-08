"use client";
import {appPrompt} from "./app-confirm";
import {appConfirm} from "./app-confirm";
import { DismissibleMessage } from "./dismissible-message";

import {OrderDetailFilters} from "./order-detail-filters";
import {matchingOrderDetails,type DetailFilter} from "./lib/order-detail-filters";
import { visibleOrderStatus } from "./lib/order-workflow";
import { useOrderTrackingStatuses } from "./lib/order-tracking-client";
import { OrderActionsMenu } from "./order-actions-menu";
import { OrderWorkflowButton, openOrderWorkflow } from "./order-workflow";
import { uiStatusLabel } from "./lib/ui-copy";
import { openLabelCreation } from "./lib/label-creation";
import { requestAppNavigation, useUnsavedNavigation } from "./app-navigation";
import { ProductQuantitySetup } from "./product-quantity-setup";
import { recipientChoices, simpleRecipient } from "./lib/product-recipients";
import { ruleSourceFields } from "./lib/order-domain";
import { RuleConditions } from "./rule-conditions";
import { OrderSheetWorkspace } from "./order-sheet-workspace";
import { TrashIcon } from "./ui-icons";
import { cachedCatalog } from "./lib/catalog-client";
import { standardProduct } from "./lib/garment-catalog";
import { OrderCatalogPicker, SaveOrderCatalog, ProductReferenceImages } from "./garment-catalog";
import { OrderPricingEditor, OrderServiceWorkspace } from "./order-service";

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { blankMeasurement, blankProduct, blankSpecification, CLIENT_TYPE_PRESETS, field, readinessIssues, saveRevision, normalizeProductMeasurements, validateOrder, workspaceColumns, type ArtworkAttachment, type OrderField, type OrderRecord, type SeikoOrder } from "./lib/order-domain";
import { useAccess } from "./access-control";
import { changeSharedOrder, saveSharedOrder, saveSharedOrderSetup, openOrderFinancialAction } from "./lib/order-commands";
import { generateOrderArtifacts } from "./lib/production-domain";
import { readOrderCache, orderCacheIsVolatile } from "./lib/order-cache";

import { OrderHandoverPreview } from "./order-handover-preview";
type View = "center" | "setup" | "workspace" | "service";
type OrderSuggestions = { clientTypes: string[]; byClientType: Record<string, { products: string[]; measurements: string[] }> };

const defaultSuggestions: OrderSuggestions = { clientTypes: [], byClientType: {} };
function suggestionStoreKey(businessId: string) { return `jinam:${businessId}:order-suggestions-v1`; }
function loadSuggestions(businessId: string): OrderSuggestions { try { const saved = JSON.parse(localStorage.getItem(suggestionStoreKey(businessId)) || "null"); return saved ? { clientTypes: saved.clientTypes || [], byClientType: saved.byClientType || {} } : defaultSuggestions; } catch { return defaultSuggestions; } }

function newOrder(sequence = 1): SeikoOrder {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  return { orderId: crypto.randomUUID(), status: "Draft", archived: false, details: { orderNo: `${date.slice(0, 7)}-${String(sequence).padStart(3, "0")}`, orderDate: date, deliveryDate: "", clientName: "", clientType: "School / Institution", contactPerson: "", attnRequired: false, contactNumber: "", shipTo: "", billTo: "", remarks: "" }, fields: CLIENT_TYPE_PRESETS["School / Institution"].map(item => ({ ...item, id: crypto.randomUUID() })), products: [blankProduct()], measurements: [], records: [], revisions: [], commerce: {quantityBasis:"ordered",rules:[],people:{},deliveries:[],issues:[]}, updatedAt: now.toISOString() };
}

function loadOrders(businessId: string): SeikoOrder[] {
  if (typeof window === "undefined") return [];
  try { return readOrderCache(businessId).map(order => ({ ...order, details: { ...order.details, attnRequired: order.details.attnRequired ?? false }, products: order.products.map(product => ({ ...product, quantityGroupRules: product.quantityGroupRules || [], specifications: product.specifications.map(spec => ({ ...spec, attachments: spec.attachments || [] })) })) })); } catch { return []; }
}

export function Orders({ onAssistantContext, businessId, canManageSuggestions = false, initialOrder = null, startNewOrder = false, initialService=false, initialWorkspace=false, initialManagement=false, homeLabel="← Back", onServiceBack, onHome, onOpenLabelBatches }: { onAssistantContext?: (orderId: string | undefined) => void; businessId: string; canManageSuggestions?: boolean; initialOrder?: SeikoOrder|null; startNewOrder?: boolean; initialService?:boolean; initialWorkspace?:boolean; initialManagement?:boolean; homeLabel?:string; onServiceBack?:()=>void; onHome?: () => void; onOpenLabelBatches?: (order: SeikoOrder) => void }) {
  const { membership, session } = useAccess();
  const [busy, setBusy] = useState(false);
  const [managementOnOpen,setManagementOnOpen]=useState(initialManagement);
  const [entryPerson,setEntryPerson]=useState<string|null>(null);
  const [handoverOrder, setHandoverOrder] = useState<SeikoOrder | null>(null);
  const [saveError, setSaveError] = useState("");
  const [saveNotice, setSaveNotice] = useState<{ message: string; sequence: number } | null>(null);
  const commandPending = useRef(false);
  const [orders, setOrders] = useState<SeikoOrder[]>(() => loadOrders(businessId));
  const trackingStatuses=useOrderTrackingStatuses(session?.user.email||"",businessId,orders.map(order=>order.orderId));
  const draftKey = `jinam:${businessId}:order-setup-draft-v1`;
  const isSavedOrder=(order:Pick<SeikoOrder,"orderId">)=>Boolean(initialOrder?.orderId===order.orderId||orders.some(o=>o.orderId===order.orderId));
  const readSetupDraft = (): SeikoOrder | null => {
    if (typeof window === "undefined") return null;
    try { const draft = JSON.parse(localStorage.getItem(draftKey) || "null");
      return draft?.orderId && Array.isArray(draft.products) && Array.isArray(draft.fields) && Array.isArray(draft.measurements) && Array.isArray(draft.records) && Array.isArray(draft.revisions) && draft.details && !draft.revisions.length && !isSavedOrder(draft) ? draft : null;
    } catch { return null; }
  };
  const createOrder = () => readSetupDraft() || newOrder(Math.max(0, ...orders.map(order => Number(order.details.orderNo.split("-").at(-1)) || 0)) + 1);
  const [view, rawSetView] = useState<View>((initialWorkspace||businessId==="seiko"&&initialOrder&&!initialService&&isSavedOrder(initialOrder))?"workspace":initialService?"service":initialOrder || startNewOrder ? "setup" : "center");
  const viewRef=useRef(view),viewHistory=useRef<View[]>([]);
  const setView=(next:View)=>{if(next!==viewRef.current){viewHistory.current.push(viewRef.current);viewRef.current=next;rawSetView(next);}};
  const screenBack=()=>{const previous=viewHistory.current.pop();if(previous){viewRef.current=previous;rawSetView(previous);}else if(initialService&&onServiceBack)onServiceBack();else onHome?.();};
  const [setupReturnView, setSetupReturnView] = useState<"center" | "workspace" | "service">("center");
  const [current, setCurrent] = useState<SeikoOrder | null>(() => initialOrder ? { ...initialOrder, products: initialOrder.products.map(product => ({ ...product, quantityGroupRules: product.quantityGroupRules || [] })) } : startNewOrder ? createOrder() : null);
  useEffect(() => { onAssistantContext?.(view === "center" ? undefined : current?.orderId); return () => onAssistantContext?.(undefined); }, [current?.orderId, view, onAssistantContext]);
  const setupBase = useRef<SeikoOrder | null>(initialOrder ? structuredClone(initialOrder) : null);
  const [serviceGroup,setServiceGroup]=useState("all");
  const [,setServiceOrigin]=useState<"center"|"workspace"|"billing">(initialService?"billing":"center");
  const [,setWorkspaceOrigin]=useState<"center"|"service">("center");
  const [servicePerson,setServicePerson]=useState("");
  const storedSetup=current&&(orders.find(o=>o.orderId===current.orderId)||(initialOrder?.orderId===current.orderId?initialOrder:null));
  const [inlineEditing,setInlineEditing]=useState(()=>Boolean(businessId==="seiko"&&initialOrder&&!initialWorkspace&&!initialService&&isSavedOrder(initialOrder)));
  const setupDirty=(inlineEditing||view==="setup")&&Boolean(current&&(storedSetup?JSON.stringify(current)!==JSON.stringify(storedSetup):current.details.clientName||current.details.contactNumber||current.products.some(p=>p.name.trim())));
  useUnsavedNavigation(setupDirty,"Leave this setup without saving its changes?");
  const [query, setQuery] = useState("");
  const [detailFilters,setDetailFilters]=useState<DetailFilter[]>([]);
  const [selectingOrders,setSelectingOrders]=useState(false),[selectedOrderIds,setSelectedOrderIds]=useState<string[]>([]);
  const selectedOrders=useMemo(()=>orders.filter(o=>selectedOrderIds.includes(o.orderId)),[orders,selectedOrderIds]);
  const [archivedOnly, setArchivedOnly] = useState(false);
  const [centerPage, setCenterPage] = useState(1);
  const [centerFilters, setCenterFilters] = useState({ status: "", clientType: "", product: "", delivery: "all" });
  useEffect(() => {
    const changed = (event: Event) => {
      const next = (event as CustomEvent<typeof centerFilters>).detail;
      setCenterFilters(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      setCenterPage(1);
    };
    window.addEventListener("seiko:order-center-filters", changed);
    return () => window.removeEventListener("seiko:order-center-filters", changed);
  }, []);
  const [setupErrors, setSetupErrors] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<OrderSuggestions>(() => loadSuggestions(businessId));
  const updateSuggestions = (change: (current: OrderSuggestions) => OrderSuggestions) => setSuggestions(current => { const next = change(current); localStorage.setItem(suggestionStoreKey(businessId), JSON.stringify(next)); return next; });
  const learnSuggestion = (kind: "clientTypes" | "products" | "measurements", value: string, clientType = "") => { const clean = value.trim(); if (!clean) return; updateSuggestions(currentSuggestions => { if (kind === "clientTypes") return currentSuggestions.clientTypes.some(item => item.toLowerCase() === clean.toLowerCase()) ? currentSuggestions : { ...currentSuggestions, clientTypes: [...currentSuggestions.clientTypes, clean] }; const scoped = currentSuggestions.byClientType[clientType] || { products: [], measurements: [] }; return scoped[kind].some(item => item.toLowerCase() === clean.toLowerCase()) ? currentSuggestions : { ...currentSuggestions, byClientType: { ...currentSuggestions.byClientType, [clientType]: { ...scoped, [kind]: [...scoped[kind], clean] } } }; }); };
  const removeSuggestion = (kind: "clientTypes" | "products" | "measurements", value: string, clientType = "") => updateSuggestions(currentSuggestions => { if (kind === "clientTypes") return { ...currentSuggestions, clientTypes: currentSuggestions.clientTypes.filter(item => item !== value) }; const scoped = currentSuggestions.byClientType[clientType] || { products: [], measurements: [] }; return { ...currentSuggestions, byClientType: { ...currentSuggestions.byClientType, [clientType]: { ...scoped, [kind]: scoped[kind].filter(item => item !== value) } } }; });
  useEffect(() => {
    const reload = () => setOrders(loadOrders(businessId));
    window.addEventListener("seiko:orders-cache-updated", reload);
    return () => window.removeEventListener("seiko:orders-cache-updated", reload);
  }, [businessId]);
  const changeSetup = (order: SeikoOrder) => {
    setCurrent(order); setSaveNotice(null); setSetupErrors([]);
    if (isSavedOrder(order)) return;
    try { localStorage.setItem(draftKey, JSON.stringify(order)); }
    catch { setSaveError("This device could not keep a recovery draft. Keep this screen open and retry the save when connected."); }
  };
  const runCommand = async (action: () => Promise<void>) => {
    if (commandPending.current) return false;
    commandPending.current = true; setBusy(true); setSaveError(""); setSaveNotice(null);
    try { await action(); return true; }
    catch (cause) { setSaveError((cause as Error).message); return false; }
    finally { commandPending.current = false; setBusy(false); }
  };
  const save = async (order: SeikoOrder, reason: string, close = false) => runCommand(async () => {
    const saved = reason === "Order definition updated" && setupBase.current ? await saveSharedOrderSetup(businessId, order, setupBase.current) : await saveSharedOrder(businessId, saveRevision(order, reason), reason === "Order draft created" ? undefined : order.updatedAt);
    setupBase.current = structuredClone(saved);
    try { if(JSON.parse(localStorage.getItem(draftKey)||"null")?.orderId===order.orderId)localStorage.removeItem(draftKey); } catch { /* A confirmed shared save remains successful when device storage is unavailable. */ }
    generateOrderArtifacts(businessId, saved); setOrders(loadOrders(businessId)); setCurrent(saved);
    setSaveNotice({ message: `Order ${saved.details.orderNo} saved successfully to shared storage.`, sequence: Date.now() });
    if (close) { setQuery(""); setArchivedOnly(false); setView("center"); setCurrent(null); }
  });
  const archiveOrder = (order: SeikoOrder) => runCommand(async () => {
    await changeSharedOrder(businessId, order.orderId, { operation: "archive", archived: !order.archived });
    setOrders(loadOrders(businessId)); setView("center"); setCurrent(null);
  });
  const cancelOrder=async (order:SeikoOrder)=>{const reopening=order.status==="Cancelled";if(!await appConfirm(reopening?"Reopen this order? Existing invoices, payments and garment history remain unchanged.":"Cancel this order? Existing invoices, payments and garment history remain on record. Refunds or billing adjustments must be reviewed separately."))return;void runCommand(async()=>{const saved=await changeSharedOrder(businessId,order.orderId,{operation:"status",status:reopening?"Active":"Cancelled"});setOrders(loadOrders(businessId));setCurrent(saved);});};
  const deleteOrder = async (order: SeikoOrder) => {
    const confirmOrderNo = await appPrompt(`Type ${order.details.orderNo} to permanently delete this order. Orders with financial records must be archived instead.`);
    if (confirmOrderNo === null) return;
    void runCommand(async () => {
      await changeSharedOrder(businessId, order.orderId, { operation: "delete", confirmOrderNo });
      setOrders(loadOrders(businessId)); setView("center"); setCurrent(null);
    });
  };
  const openWorkspace = (order: SeikoOrder,management=false,edit=false) => {setInlineEditing(edit);if(edit){setupBase.current=structuredClone(order);setSetupReturnView("workspace");}setManagementOnOpen(management); setServiceGroup("all");setSaveNotice(null); setCurrent(structuredClone(order)); setView("workspace"); };
  const searchEntries = useMemo(() => orders.map(order => ({ order, text: JSON.stringify([order.details, order.status, order.products, order.records]).toLowerCase() })), [orders]);
  const detailResults=useMemo(()=>detailFilters.length?new Map(orders.map(order=>[order.orderId,matchingOrderDetails(order,detailFilters)])):null,[orders,detailFilters]);
  const filtered = useMemo(() => searchEntries.filter(({ order, text }) => {
    if (order.archived !== archivedOnly || !selectingOrders&&selectedOrderIds.length>0&&!selectedOrderIds.includes(order.orderId) || !text.includes(query.trim().toLowerCase()) || detailResults&&!detailResults.get(order.orderId)?.matches) return false;
    if (centerFilters.status && (visibleOrderStatus(order.status,trackingStatuses.get(order.orderId))) !== centerFilters.status) return false;
    if (centerFilters.clientType && order.details.clientType !== centerFilters.clientType) return false;
    if (centerFilters.product && !order.products.some(product => product.name === centerFilters.product)) return false;
    if (centerFilters.delivery !== "all") {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const days = Math.ceil((new Date(`${order.details.deliveryDate}T00:00:00`).getTime() - today.getTime()) / 86400000);
      const due = !order.details.deliveryDate ? "none" : days < 0 ? "overdue" : days <= 7 ? "due7" : "later";
      if (due !== centerFilters.delivery) return false;
    }
    return true;
  }).map(entry => entry.order), [archivedOnly, centerFilters, searchEntries, query, trackingStatuses,detailResults,selectedOrderIds,selectingOrders]);
  const centerPageCount = Math.max(1, Math.ceil(filtered.length / 10));
  const safeCenterPage = Math.min(centerPage, centerPageCount);
  const visible = filtered.slice((safeCenterPage - 1) * 10, safeCenterPage * 10);

  const handoverPreview = handoverOrder && <OrderHandoverPreview order={handoverOrder} businessId={businessId} onClose={() => setHandoverOrder(null)}/>;
  const restoreManagement=()=>{setInlineEditing(false);if(!current)return;const confirmed=loadOrders(businessId).find(order=>order.orderId===current.orderId);if(confirmed)setCurrent(structuredClone(confirmed));setManagementOnOpen(false);};
  const openWorkspaceSetup=(navigate=true)=>{if(!current)return;const confirmed=loadOrders(businessId).find(order=>order.orderId===current.orderId)||current;setupBase.current=structuredClone(confirmed);setCurrent(structuredClone(confirmed));setSetupReturnView("workspace");if(navigate)setView("setup");};
  const currentExists=Boolean(current&&isSavedOrder(current));
  const orderAction=(run:(order:SeikoOrder)=>void)=>requestAppNavigation(()=>{if(!current)return;const confirmed=loadOrders(businessId).find(order=>order.orderId===current.orderId)||current;if(inlineEditing)restoreManagement();run(confirmed);});
  const serviceReturn = () => {
    // Navigation confirmation has already run in the service workspace.
    // Discard its working copy before returning to the retained prior screen.
    const confirmed = current && loadOrders(businessId).find(order => order.orderId === current.orderId);
    if (confirmed) setCurrent(structuredClone(confirmed));
    screenBack();
  };
  if(view==="service"&&current)return <>{saveError&&<DismissibleMessage role="alert">{saveError}</DismissibleMessage>}<OrderServiceWorkspace group={serviceGroup} onGroupChange={setServiceGroup} initialPersonId={servicePerson} backLabel="← Back" onPeople={id=>{setServicePerson(id||"");setWorkspaceOrigin("service");setEntryPerson(id||"new");setView("workspace");}} onSetup={()=>{setupBase.current=structuredClone(current);setSetupReturnView("service");setView("setup");}} saveProblem={saveError} order={current} onChange={setCurrent} onSave={next=>save(next||current,"Order pricing, deliveries and service updated")} onBack={serviceReturn} busy={busy}/></>;
  const saveConfirmation = saveNotice && <p key={saveNotice.sequence} className="orderSaveConfirmation" role="status" aria-live="polite">{saveNotice.message}</p>;
  if (view === "setup" && current) return <>{saveConfirmation}{saveError && <DismissibleMessage role="alert">{saveError}</DismissibleMessage>}<OrderSetup existing={currentExists} onOpenWorkspace={async()=>{const errors=validateOrder(current);setSetupErrors(errors);if(errors.length)return;const stored=orders.find(order=>order.orderId===current.orderId);if(JSON.stringify(stored)!==JSON.stringify(current)&&!await save(current,currentExists?"Order definition updated":"Order draft created"))return;setView("workspace");}} businessId={businessId} order={current} returnView={setupReturnView} busy={busy} errors={setupErrors} suggestions={suggestions} canManageSuggestions={canManageSuggestions} onRemoveSuggestion={removeSuggestion} onChange={changeSetup} onCancel={() => requestAppNavigation(()=>{if(storedSetup)setCurrent(structuredClone(storedSetup));screenBack();})} onContinue={async () => { const errors = validateOrder(current); setSetupErrors(errors); if (errors.length) return; learnSuggestion("clientTypes", current.details.clientType); current.products.forEach(product => learnSuggestion("products", product.name, current.details.clientType)); current.measurements.forEach(measurement => learnSuggestion("measurements", measurement.name, current.details.clientType)); const existingOrder = currentExists; if (await save(current, existingOrder ? "Order definition updated" : "Order draft created")) setView(existingOrder ? setupReturnView : "workspace"); }}/></>;
  const inlineSetup=()=>current&&<OrderSetup embedded existing={currentExists} onOpenWorkspace={()=>{}} businessId={businessId} order={current} returnView="workspace" busy={busy} errors={setupErrors} suggestions={suggestions} canManageSuggestions={canManageSuggestions} onRemoveSuggestion={removeSuggestion} onChange={changeSetup} onCancel={()=>requestAppNavigation(()=>{restoreManagement();setInlineEditing(false);})} onContinue={async()=>{const errors=validateOrder(current);setSetupErrors(errors);if(errors.length)return;learnSuggestion("clientTypes",current.details.clientType);current.products.forEach(product=>learnSuggestion("products",product.name,current.details.clientType));current.measurements.forEach(measurement=>learnSuggestion("measurements",measurement.name,current.details.clientType));if(await save(current,"Order definition updated"))setInlineEditing(false);}}/>;
  if (view === "workspace" && current) {if(businessId==="seiko")return <>{handoverPreview}{saveConfirmation}{saveError && <DismissibleMessage role="alert">{saveError}</DismissibleMessage>}<OrderSheetWorkspace group={serviceGroup} onGroupChange={setServiceGroup} initialPersonId={entryPerson} onEntryOpened={()=>setEntryPerson(null)} key={current.orderId} onManagementClose={restoreManagement} initialManagement={managementOnOpen} order={current} onChange={setCurrent} backLabel="← Back" onBack={()=>requestAppNavigation(()=>{screenBack();})} orderBusy={busy} setupOpen={inlineEditing} renderSetup={inlineSetup} onSetup={()=>{openWorkspaceSetup(false);setInlineEditing(true);}} renderOrderActions={openAction=><OrderActionsMenu onOperation={openAction} hideWorkspace order={current} busy={busy} onWorkspace={()=>{}} onFinancial={action=>orderAction(order=>openOrderFinancialAction(order.orderId,action))} onHandover={()=>orderAction(order=>setHandoverOrder(structuredClone(order)))} onManagement={()=>openAction("queries")} onProduction={()=>orderAction(order=>window.dispatchEvent(new CustomEvent("seiko:production-order",{detail:order.orderId})))} onSetup={()=>{openWorkspaceSetup(false);setInlineEditing(true);}} onLabels={()=>orderAction(order=>openLabelCreation({businessId,orderId:order.orderId}))} onArchive={()=>orderAction(order=>void archiveOrder(order))} onDelete={()=>orderAction(deleteOrder)} onCancel={()=>orderAction(cancelOrder)}/>} renderManagement={(returnToPeople,action,onTitleChange,onBusyChange)=><OrderServiceWorkspace onBusyChange={onBusyChange} onTitleChange={onTitleChange} key={action?.sequence||"whole-order"} focused embedded requestedAction={action} group={serviceGroup} onGroupChange={setServiceGroup} onPeople={returnToPeople} order={current} onChange={setCurrent} onSave={next=>save(next||current,"Order pricing, deliveries and service updated")} onBack={()=>{}} busy={busy} saveProblem={saveError}/>} onService={group=>requestAppNavigation(()=>{setServiceGroup(group||"all");setServiceOrigin("workspace");setView("service");})}/></>;const existingWorkspace=<>{handoverPreview}{saveConfirmation}{saveError && <DismissibleMessage role="alert">{saveError}</DismissibleMessage>}<OrderWorkspace onHandover={() => setHandoverOrder(structuredClone(current))} businessId={businessId} canManageSuggestions={canManageSuggestions} order={current} busy={busy} owner={membership?.role === "owner"} onOpenLabelBatches={()=>onOpenLabelBatches?.(current)} onBack={()=>requestAppNavigation(screenBack)} onChange={order => { setSaveNotice(null); setCurrent(normalizeProductMeasurements(order)); }} onEditSetup={() => { setupBase.current=structuredClone(current);setSetupReturnView("workspace"); setView("setup"); }} onSave={async close => { if (!close || await appConfirm("Save and close this order? The changes will be saved to shared storage before returning to Orders.")) void save(current, "Order saved", close); }} onArchive={() => void archiveOrder(current)} onDelete={() => deleteOrder(current)} onClose={async () => { if (await appConfirm("Close without saving the latest changes? The last saved revision remains safe.")) { setView("center"); setCurrent(null); } }}/></>;return existingWorkspace;}

  return <div className="page ordersPage">{handoverPreview}{onHome && <button type="button" className="orderCenterBackHome appBackControl" onClick={onHome}>{homeLabel}</button>}{saveConfirmation}{orderCacheIsVolatile(businessId) && <p role="status">This browser cannot keep an offline order copy. Saved orders remain in shared storage; keep an internet connection to reopen them.</p>}{saveError && <DismissibleMessage role="alert">{saveError}</DismissibleMessage>}<section className="orderCenterHead"><div><p className="eyebrow">ORDER CENTER</p><h2>Orders</h2></div><button className="primary" onClick={() => { setServiceGroup("all");setSetupReturnView("center"); setCurrent(createOrder()); setView("setup"); }}>+ New Order</button></section>
    <div className="orderTools"><input value={query} onChange={event => { setQuery(event.target.value); setCenterPage(1); }} placeholder="Search order, client, type or status"/></div>
    <div className="orderSelectionTools"><button type="button" className="secondary" onClick={()=>setSelectingOrders(value=>!value)}>{selectingOrders?"Done Selecting":"Select Orders"}</button>{selectedOrderIds.length>0&&<><strong>{selectedOrderIds.length} Orders Selected</strong><button type="button" className="secondary" onClick={()=>{setSelectedOrderIds([]);setDetailFilters([]);setCenterPage(1);}}>Clear Selection</button></>}</div><OrderDetailFilters orders={selectedOrders.length?selectedOrders:orders.filter(o=>o.archived===archivedOnly)} scope={selectedOrders.length?selectedOrders:filtered} orderControls={<><label>Status<select aria-label="Filter Order Status" value={centerFilters.status} onChange={e=>{setCenterFilters({...centerFilters,status:e.target.value});setCenterPage(1);}}><option value="">All</option>{[...new Set(orders.map(o=>visibleOrderStatus(o.status,trackingStatuses.get(o.orderId))))].map(v=><option key={v}>{v}</option>)}</select></label><label>Client Type<select aria-label="Filter Client Type" value={centerFilters.clientType} onChange={e=>{setCenterFilters({...centerFilters,clientType:e.target.value});setCenterPage(1);}}><option value="">All</option>{[...new Set(orders.map(o=>o.details.clientType))].filter(Boolean).map(v=><option key={v}>{v}</option>)}</select></label><label>Delivery<select aria-label="Filter Delivery" value={centerFilters.delivery} onChange={e=>{setCenterFilters({...centerFilters,delivery:e.target.value});setCenterPage(1);}}><option value="all">All</option><option value="due7">Due In 7 Days</option><option value="overdue">Overdue</option><option value="none">Not Scheduled</option></select></label><label>Orders<select aria-label="Filter Order List" value={archivedOnly?'archived':'active'} onChange={e=>{setArchivedOnly(e.target.value==='archived');setCenterPage(1);}}><option value="active">Active</option><option value="archived">Archived</option></select></label></>} value={detailFilters} onChange={next=>{setDetailFilters(next);setCenterPage(1);}}/><section className="orderList panel">{visible.length ? visible.map(order => <article className="orderRow" data-order-source="react" key={order.orderId}>
      <div className="orderCenterInfo">{selectingOrders&&<input className="orderSelectCheckbox" type="checkbox" aria-label={"Select Order "+order.details.orderNo} checked={selectedOrderIds.includes(order.orderId)} onClick={e=>e.stopPropagation()} onChange={e=>{setSelectedOrderIds(ids=>e.target.checked?[...ids,order.orderId]:ids.filter(id=>id!==order.orderId));setDetailFilters([]);setCenterPage(1);}}/>}<b>{order.details.orderNo}</b><span>{order.details.clientName}</span><small>{order.details.clientType} · {order.records.length} Person/Record Entries · {order.revisions.length} Revisions</small></div>
      <div className="orderListStatus orderCenterInlineStatus"><OrderWorkflowButton businessId={businessId} order={order} disabled={busy}/></div>
      <button className="openOrderButton" onClick={() => openWorkspace(order)}>Open Order</button>
      <OrderActionsMenu order={order} busy={busy} onWorkspace={()=>openWorkspace(order)} onFinancial={action=>openOrderFinancialAction(order.orderId,action)} onHandover={()=>setHandoverOrder(structuredClone(order))} onManagement={businessId==="seiko"?()=>openWorkspace(order,true):undefined} onProduction={membership?.modules.includes("production")?()=>window.dispatchEvent(new CustomEvent("seiko:production-order",{detail:order.orderId})):undefined} onSetup={()=>businessId==="seiko"?openWorkspace(order,false,true):(()=>{setupBase.current=structuredClone(order);setCurrent(structuredClone(order));setSetupReturnView("center");setView("setup");})()} onLabels={()=>openLabelCreation({businessId,orderId:order.orderId})} onArchive={()=>void archiveOrder(order)} onDelete={()=>deleteOrder(order)}/>
    </article>) : <div className="orderEmpty"><b>{archivedOnly ? "No Archived Orders" : "No Orders Yet"}</b></div>}</section>
    <nav className="workspacePager" aria-label="Order Pages"><span>{filtered.length} Matching Orders</span><button disabled={safeCenterPage <= 1} onClick={() => setCenterPage(safeCenterPage - 1)}>Previous</button><span>Page {safeCenterPage} Of {centerPageCount}</span><button disabled={safeCenterPage >= centerPageCount} onClick={() => setCenterPage(safeCenterPage + 1)}>Next</button></nav>
  </div>;
}

function OrderSetup({ embedded=false, existing=false, onOpenWorkspace, businessId, order, busy, errors, suggestions, canManageSuggestions, onRemoveSuggestion, onChange, onCancel, onContinue }: { embedded?:boolean; existing?:boolean; onOpenWorkspace:()=>void; businessId: string; order: SeikoOrder; returnView: "center" | "workspace" | "service"; busy: boolean; errors: string[]; suggestions: OrderSuggestions; canManageSuggestions: boolean; onRemoveSuggestion: (kind: "clientTypes" | "products" | "measurements", value: string, clientType?: string) => void; onChange: (order: SeikoOrder) => void; onCancel: () => void; onContinue: () => void }) {
  const [assetUploads,setAssetUploads]=useState(0);
  const [expandedProduct,setExpandedProduct]=useState(order.products[0]?.id||"");
  const addProduct=()=>{const product=blankProduct();setExpandedProduct(product.id);onChange({...order,products:[...order.products,product]});};
  const assetBusy=(active:boolean)=>setAssetUploads(count=>Math.max(0,count+(active?1:-1)));
  const updateDetails = (key: keyof SeikoOrder["details"], value: string) => onChange({ ...order, details: { ...order.details, [key]: value } });
  const changeClientType = (value: string) => { const preset = CLIENT_TYPE_PRESETS[value]; onChange({ ...order, details: { ...order.details, clientType: value }, fields: preset ? preset.map(item => ({ ...item, id: crypto.randomUUID() })) : order.fields }); };
  return <div className={"page orderSetup"+(embedded?" orderSetupEmbedded":"")}><div className="orderPageHead"><div>{!embedded&&<button type="button" className="secondary contextBackButton orderSetupBack appBackControl" onClick={onCancel}>← Back</button>}<p className="eyebrow">{existing?"EDIT ORDER":"NEW ORDER"}</p><h2>{order.details.orderNo || "New order"}</h2></div><div>{embedded&&<button type="button" className="secondary" disabled={busy||assetUploads>0} onClick={onCancel}>Cancel Changes</button>}{existing&&!embedded&&<button type="button" className="secondary" disabled={busy||assetUploads>0} onClick={onOpenWorkspace}>Open Workspace</button>}<button className="primary" disabled={busy||assetUploads>0} onClick={onContinue}>{existing ? "Save Changes" : businessId==="seiko"?"Create Order":"Create Workspace"}</button></div></div>{errors.length > 0 && <DismissibleMessage className="setupErrors" role="alert"><b>Complete {errors.length} Item{errors.length === 1 ? "" : "s"} Before Creating the Workspace</b><ul>{errors.map(error => <li key={error}>{error}</li>)}</ul></DismissibleMessage>}

    <nav className="orderEditorSections" aria-label="Order Sections">{[["Client Details",".clientDetails"],["Person Details",".personDetails"],["Product Details",".productDetails"],...(businessId==="seiko"?[["Pricing",".orderCommercial"]]:[])].map(([label,selector])=><button type="button" className="secondary" key={label} onClick={event=>event.currentTarget.closest(".orderSetup")?.querySelector(selector)?.scrollIntoView({behavior:"smooth",block:"start"})}>{label}</button>)}</nav><section className="panel setupSection clientDetails"><div className="sectionTitle"><div><h3>Client Details</h3></div><div className="autoOrderInfo"><span><b>Order</b> {order.details.orderNo}</span></div></div><div className="setupGrid"><Field label="Client Name *" value={order.details.clientName} error={errors.includes("Client name is required.") ? "Enter the client name." : undefined} onChange={value => updateDetails("clientName", value)}/><SuggestionInput label="Client Type" listId="client-type-suggestions" value={order.details.clientType} suggestions={suggestions.clientTypes} canManage={canManageSuggestions} onChange={changeClientType} onRemove={value => onRemoveSuggestion("clientTypes", value)}/><Field label="Order Date" type="date" value={order.details.orderDate} onChange={value => updateDetails("orderDate", value)}/><Field label="Delivery Date" type="date" value={order.details.deliveryDate} onChange={value => updateDetails("deliveryDate", value)}/><div className="attnField"><Field label={`Contact Person / Attn${order.details.attnRequired ? " *" : ""}`} value={order.details.contactPerson} error={errors.includes("Attn name is required for this order.") ? "Enter the contact person." : undefined} onChange={value => updateDetails("contactPerson", value)}/><label className="inlineCheck attnToggle"><input type="checkbox" checked={order.details.attnRequired} onChange={event => onChange({ ...order, details: { ...order.details, attnRequired: event.target.checked } })}/> Required</label></div><Field label="Phone Number *" type="tel" error={errors.includes("Phone number is required.") ? "Enter the phone number." : undefined} value={order.details.contactNumber} onChange={value => updateDetails("contactNumber", value)}/><Field multiline label="Delivery Address" value={order.details.shipTo} onChange={value => updateDetails("shipTo", value)}/><Field multiline label="Billing Address" value={order.details.billTo} onChange={value => updateDetails("billTo", value)}/></div></section>
    <section className="panel setupSection personDetails"><div className="sectionTitle"><div><h3>Person Details</h3></div><div className="headerActions"><button className="secondary" onClick={() => onChange({ ...order, fields: [...order.fields, field("")] })}>+ Add Detail</button></div></div>{order.fields.map((item, index) => <div className="policyRow personDetailPolicy" key={item.id}><input aria-label={`Detail Name ${index+1}`} value={item.name} onChange={event => replace(order.fields, index, { ...item, name: event.target.value }, fields => onChange({ ...order, fields }))}/><select aria-label={`Type for ${item.name||"Detail "+(index+1)}`} value={item.type === "dropdown" ? "dropdown" : "text"} onChange={event => replace(order.fields, index, { ...item, type: event.target.value as OrderField["type"] }, fields => onChange({ ...order, fields }))}><option value="text">Text</option><option value="dropdown">List</option></select>{item.type === "dropdown" && (canManageSuggestions ? <OptionEditor label={item.name || "Dropdown"} options={item.options} onChange={options => replace(order.fields, index, { ...item, options }, fields => onChange({ ...order, fields }))}/> : <input aria-label={`${item.name} Choices`} placeholder="Choices: XS, S, M, L" value={item.options.join(", ")} readOnly/>)}<label className="inlineCheck"><input aria-label={`Required ${item.name||"Detail"}`} type="checkbox" checked={item.required} onChange={event => replace(order.fields, index, { ...item, required: event.target.checked }, fields => onChange({ ...order, fields }))}/><span>Must Fill</span></label>{canManageSuggestions && <IconRemove label={`Remove ${item.name || "field"}`} onClick={() => removeSourceField(item.id)}/>}</div>)}</section>
    <section className="panel setupSection productDetails"><div className="sectionTitle"><div><h3>Product Details</h3></div>{businessId==="seiko"&&<OrderCatalogPicker order={order} onChange={onChange}/>}<button className="secondary" onClick={addProduct}>+ Product</button></div>{order.products.map((product, productIndex) => <details className="productPolicy" key={product.id} open={expandedProduct===product.id}><summary className="productCardSummary" onClick={e=>{e.preventDefault();setExpandedProduct(current=>current===product.id?"":product.id);}}><strong>{product.name||"New product"}</strong><span>{product.recipientWhen?.conditions?.length?product.recipientWhen.conditions.map(c=>(order.fields.find(f=>f.id===c.fieldId)?.name||"Person detail")+": "+(c.match||"…")).join(product.recipientWhen.conditionMode==="any"?" or ":" and ")+" · ":""}{product.quantityMode==="by_group"?(simpleRecipient(product,recipientChoices(order.fields))?`${simpleRecipient(product,recipientChoices(order.fields))!.label} · ${simpleRecipient(product,recipientChoices(order.fields))!.quantity} Each`:"Quantity by Group"):product.quantityMode==="per_person"?"Quantity Per Person":product.quantityMode==="order_total"?`${product.orderTotal} Total`:product.quantityMode==="default_with_exceptions"?`${product.defaultQuantity} Each · Editable`:`${product.defaultQuantity} Each`} · {order.measurements.filter(m=>m.appliesTo.includes(product.id)).length} {order.measurements.filter(m=>m.appliesTo.includes(product.id)).length===1?"Measurement":"Measurements"}</span></summary><ProductQuantitySetup order={order} product={product} onChange={value=>updateProduct(value,productIndex)} nameControl={<SuggestionInput label="Product" listId={`product-suggestions-${product.id}`} value={product.name} suggestions={suggestions.byClientType[order.details.clientType]?.products || []} canManage={canManageSuggestions} onChange={value => updateProduct({ ...product, name: value }, productIndex)} onRemove={value => onRemoveSuggestion("products", value, order.details.clientType)} onCommit={()=>{const family=standardProduct(cachedCatalog(),product.name);if(family)updateProduct({...product,name:family.name,catalogFamilyId:family.id,catalogFamilyName:family.name},productIndex);}}/>} removeControl={<button type="button" className="iconRemove" aria-label={`Remove ${product.name||"product"}`} title="Remove Product" onClick={() => onChange({ ...order, products: order.products.filter((_, i) => i !== productIndex) })}><TrashIcon/></button>}/>{businessId==="seiko"&&<ProductReferenceImages product={product} order={order}/>} {product.specifications.map((spec, specIndex) => <div className="specBlock" key={spec.id}><div className={`specPolicy ${spec.role === "asset" ? "assetSpec" : ["by_group","per_person"].includes(spec.mode) ? "individualSpec" : ""}`}><input placeholder="Colour, pattern, artwork…" value={spec.name} onChange={event => updateSpec(productIndex, specIndex, { ...spec, name: event.target.value })}/><select aria-label="Specification Type" value={spec.role} onChange={event => updateSpec(productIndex, specIndex, { ...spec, role: event.target.value as typeof spec.role })}><option value="colour">Colour</option><option value="pattern">Pattern/Design</option><option value="attribute">Other Detail</option><option value="asset">Artwork/Logo</option></select>{spec.role !== "asset" && <><select aria-label="Value Assignment Method" value={spec.mode} onChange={event => updateSpec(productIndex, specIndex, { ...spec, mode: event.target.value as typeof spec.mode })}><option value="same_for_all">Same for This Product</option><option value="by_group">Different by Group</option><option value="per_person">Enter for Each Person</option><option value="default_with_exceptions">Same Normally; Allow Changes</option></select>{!["per_person","by_group"].includes(spec.mode)&&<input aria-label="Order or Default Value" placeholder="Value" value={spec.defaultValue} onChange={event => updateSpec(productIndex, specIndex, { ...spec, defaultValue: event.target.value })}/>}</>}<button type="button" className="iconRemove" aria-label="Remove Specification" title="Remove Specification" onClick={() => updateProduct({ ...product, specifications: product.specifications.filter((_, i) => i !== specIndex) }, productIndex)}><TrashIcon/></button></div>{spec.role === "asset" && <ArtworkFiles onBusyChange={assetBusy} businessId={businessId} orderId={order.orderId} productId={product.id} specificationId={spec.id} files={spec.attachments || []} onChange={attachments => updateSpec(productIndex, specIndex, { ...spec, attachments })}/>} {spec.mode === "by_group" && <details className="groupRules"><summary>Set Different Values by Group</summary>{spec.groupRules.map((rule, ruleIndex) => <div key={ruleIndex}><RuleConditions fields={ruleSourceFields(order)} rule={rule} legacyFieldId={spec.groupFieldId} onChange={patch=>updateSpec(productIndex,specIndex,{...spec,groupRules:spec.groupRules.map((r,i)=>i===ruleIndex?{...r,...patch}:r)})}/><label className="ruleResult"><span>{spec.name||"Result"}</span><input placeholder="Use specification value…" value={rule.value} onChange={event => updateSpec(productIndex, specIndex, { ...spec, groupRules: spec.groupRules.map((item, index) => index === ruleIndex ? { ...item, value: event.target.value } : item) })}/></label><button type="button" className="iconRemove" aria-label="Remove Group Rule" title="Remove Entire Rule" onClick={() => updateSpec(productIndex, specIndex, { ...spec, groupRules: spec.groupRules.filter((_, index) => index !== ruleIndex) })}><TrashIcon/><span>Remove Rule</span></button></div>)}<button className="secondary" onClick={() => updateSpec(productIndex, specIndex, { ...spec, groupRules: [...spec.groupRules, { match: "", value: "" }] })}>+ Add Group Value</button></details>}</div>)}<div className="specActions">{businessId==="seiko"&&<SaveOrderCatalog order={order} productId={product.id}/>}<button type="button" aria-label="Add Specification" onClick={() => updateProduct({ ...product, specifications: [...product.specifications, blankSpecification()] }, productIndex)}>+ Specification</button></div><section className="productMeasurements" data-react-measurements="true"><div className="productMeasurementsHead"><div><b>Measurements</b><span>Measurements Used for This Product</span></div><button type="button" className="secondary productMeasurementAdd" onClick={() => onChange({ ...order, measurements: [...order.measurements, { ...blankMeasurement(), appliesTo: [product.id] }] })}>+ Measurement</button></div>{order.measurements.filter(measurement => measurement.appliesTo.includes(product.id)).map(measurement => <div className="productMeasurementRow" key={measurement.id}><SuggestionInput label="Measurement" hideLabel listId={`measurement-${product.id}-${measurement.id}`} value={measurement.name} suggestions={suggestions.byClientType[order.details.clientType]?.measurements || []} canManage={canManageSuggestions} onChange={name => onChange({ ...order, measurements: order.measurements.map(item => item.id === measurement.id ? { ...item, name } : item) })} onRemove={value => onRemoveSuggestion("measurements", value, order.details.clientType)}/><select aria-label="Measurement Requirement" value={measurement.requiredMode} onChange={event => onChange({ ...order, measurements: order.measurements.map(item => item.id === measurement.id ? { ...item, requiredMode: event.target.value as typeof measurement.requiredMode } : item) })}><option value="Optional">Optional</option><option value="When Present">Must Fill When Used</option><option value="Always">Must Fill for Everyone</option></select><details className="measurementProductLinks"><summary>{measurement.appliesTo.length===1?"This Product Only":`Shared: ${order.products.filter(p=>measurement.appliesTo.includes(p.id)).map(p=>p.name).join(", ")}`}</summary><label><span>Measurement Format</span><select aria-label="Measurement Format" value={measurement.type} onChange={event=>onChange({...order,measurements:order.measurements.map(item=>item.id===measurement.id?{...item,type:event.target.value as typeof measurement.type}:item)})}><option value="text">Text / Length-waist (26/34)</option><option value="number">Number Only (26)</option></select></label><label><span>Entry Location</span><select aria-label="Measurement Entry Location" value={measurement.entryPlacement||"main"} onChange={event=>onChange({...order,measurements:order.measurements.map(m=>m.id===measurement.id?{...m,entryPlacement:event.target.value as "main"|"more_options"}:m)})}><option value="main">Main Measurements</option><option value="more_options">More Options</option></select></label><details className="measurementRequirementRule"><summary>{measurement.requiredWhen?.conditions?.length?"Conditional Requirement":"Requirement Conditions"}</summary><RuleConditions fields={ruleSourceFields(order)} rule={measurement.requiredWhen||{}} allowEveryone onChange={requiredWhen=>onChange({...order,measurements:order.measurements.map(m=>m.id===measurement.id?{...m,requiredMode:requiredWhen.conditions?.length&&m.requiredMode==="Optional"?"When Present":m.requiredMode,requiredWhen:requiredWhen.conditions?.length?requiredWhen:undefined}:m)})}/></details>{order.products.filter(p=>p.name.trim()).map(target=>{const duplicate=order.measurements.some(m=>m.id!==measurement.id&&m.name.trim().toLowerCase()===measurement.name.trim().toLowerCase()&&m.appliesTo.includes(target.id));return <label key={target.id}><input type="checkbox" aria-label={`Use ${measurement.name||"measurement"} For ${target.name}`} checked={measurement.appliesTo.includes(target.id)} disabled={duplicate&&!measurement.appliesTo.includes(target.id)} onChange={e=>{const appliesTo=e.target.checked?[...measurement.appliesTo,target.id]:measurement.appliesTo.filter(id=>id!==target.id);onChange(normalizeProductMeasurements({...order,measurements:order.measurements.map(m=>m.id===measurement.id?{...m,shared:true,appliesTo}:m)}));}}/>{target.name}{duplicate&&!measurement.appliesTo.includes(target.id)&&<small>Has a Separate {measurement.name} Field Already</small>}</label>})}</details><button type="button" className="iconRemove" aria-label={`Remove ${measurement.name || "measurement"} From ${product.name || "product"}`} onClick={() => onChange({ ...order, measurements: order.measurements.map(item => item.id === measurement.id ? { ...item, appliesTo: item.appliesTo.filter(id => id !== product.id) } : item).filter(item => item.id !== measurement.id || item.appliesTo.length > 0) })}><TrashIcon/></button></div>)}{!order.measurements.some(measurement => measurement.appliesTo.includes(product.id)) && <p className="productMeasurementsEmpty">No measurements added.</p>}</section></details>)}<button type="button" className="secondary" onClick={addProduct}>+ Add Product</button></section>
    {businessId==="seiko"&&<OrderPricingEditor order={order} onChange={onChange}/>}
    <div className="setupBottomActions">{embedded&&<button type="button" className="secondary" disabled={busy||assetUploads>0} onClick={onCancel}>Cancel Changes</button>}{existing&&!embedded&&<button type="button" className="secondary setupOpenWorkspace" disabled={busy||assetUploads>0} onClick={onOpenWorkspace}>Open Workspace</button>}<button className="primary" disabled={busy||assetUploads>0} onClick={onContinue}>{existing ? "Save Changes" : businessId==="seiko"?"Create Order":"Create Workspace"}</button></div>
  </div>;

  function updateProduct(product: SeikoOrder["products"][number], index: number) { replace(order.products, index, product, products => onChange({ ...order, products })); }
  function updateSpec(productIndex: number, specIndex: number, spec: SeikoOrder["products"][number]["specifications"][number]) { const product = order.products[productIndex]; updateProduct({ ...product, specifications: product.specifications.map((item, index) => index === specIndex ? spec : item) }, productIndex); }
  function removeSourceField(id: string) { const products = order.products.map(product => ({ ...product, quantityGroupFieldId: product.quantityGroupFieldId === id ? undefined : product.quantityGroupFieldId, specifications: product.specifications.map(spec => spec.groupFieldId === id ? { ...spec, groupFieldId: undefined } : spec) })); onChange({ ...order, fields: order.fields.filter(item => item.id !== id), products }); }
}

function OrderWorkspace({ onHandover, businessId, canManageSuggestions, order, onChange, onEditSetup, onOpenLabelBatches, onBack, onSave, onArchive, onDelete, onClose, busy, owner }: { onHandover: () => void; businessId: string; busy: boolean; owner: boolean; canManageSuggestions: boolean; order: SeikoOrder; onChange: (order: SeikoOrder) => void; onEditSetup: () => void; onOpenLabelBatches: () => void; onBack: () => void; onSave: (close: boolean) => void; onArchive: () => void; onDelete: () => void; onClose: () => void }) {
  const columns = workspaceColumns(order);
  const issues = readinessIssues(order);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [pageSizeDraft, setPageSizeDraft] = useState("50");
  const [rowCount, setRowCount] = useState("1");
  const [orderMenuOpen,setOrderMenuOpen]=useState(false);
  const orderMenuRef=useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ anchor: [number, number]; end: [number, number] } | null>(null);
  const [hiddenColumns, setHiddenColumns] = useState<Set<string>>(() => new Set(order.workspace?.hiddenColumns || []));
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>(() => ({ ...(order.workspace?.columnWidths || {}) }));
  const [columnAlignments, setColumnAlignments] = useState<Record<string, "left" | "center" | "right">>(() => ({ ...(order.workspace?.columnAlignments || {}) }));
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const columnControlRef = useRef<HTMLDivElement>(null);
  const rowsToAdd = Math.max(1, Math.min(5000, Math.floor(Number(rowCount) || 1)));
  const commitPageSize = () => { const next = Math.max(1, Math.min(5000, Math.floor(Number(pageSizeDraft) || 1))); setPageSize(next); setPageSizeDraft(String(next)); setPage(1); };
  const suggestionHideKey = `jinam:${businessId}:workspace-hidden-suggestions-v1`;
  const [hiddenSuggestions, setHiddenSuggestions] = useState<Record<string,string[]>>(()=>{try{return JSON.parse(localStorage.getItem(suggestionHideKey)||"{}");}catch{return {};}});
  const [activeSuggestionCell, setActiveSuggestionCell] = useState("");
  useEffect(()=>{if(!activeSuggestionCell)return;const outside=(e:PointerEvent)=>{if(!(e.target as Element)?.closest?.(".gridSuggestCell"))setActiveSuggestionCell("");};const escape=(e:globalThis.KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();setActiveSuggestionCell("");}};document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape,true);return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);};},[activeSuggestionCell]);
  const [dragSelecting, setDragSelecting] = useState(false);
  const [fillDragging, setFillDragging] = useState(false);
  useEffect(()=>{const stop=()=>setDragSelecting(false);document.addEventListener("mouseup",stop);return()=>document.removeEventListener("mouseup",stop)},[]);
  useEffect(()=>{const close=(event: globalThis.MouseEvent)=>{if(columnControlRef.current&&!columnControlRef.current.contains(event.target as Node))setColumnMenuOpen(false)};document.addEventListener("mousedown",close);return()=>document.removeEventListener("mousedown",close)},[]);
  useEffect(()=>{const close=(event:globalThis.MouseEvent)=>{if(orderMenuRef.current&&!orderMenuRef.current.contains(event.target as Node))setOrderMenuOpen(false)};document.addEventListener("mousedown",close);return()=>document.removeEventListener("mousedown",close)},[]);
  const [undoStack, setUndoStack] = useState<OrderRecord[][]>([]);
  const [redoStack, setRedoStack] = useState<OrderRecord[][]>([]);
  const cloneRecords = (records: OrderRecord[]) => records.map(record => ({ ...record, values: { ...record.values } }));
  const commitRecords = (records: OrderRecord[], remember = true) => { if (remember) { setUndoStack(current => [...current.slice(-99), cloneRecords(order.records)]); setRedoStack([]); } onChange(normalizeProductMeasurements({ ...order, records })); };
  const undo = () => { const previous = undoStack.at(-1); if (!previous) return; setUndoStack(current => current.slice(0, -1)); setRedoStack(current => [...current, cloneRecords(order.records)]); onChange({ ...order, records: previous }); };
  const redo = () => { const next = redoStack.at(-1); if (!next) return; setRedoStack(current => current.slice(0, -1)); setUndoStack(current => [...current, cloneRecords(order.records)]); onChange({ ...order, records: next }); };
  const persistWorkspace = (patch: Partial<NonNullable<SeikoOrder["workspace"]>>) => onChange({ ...order, workspace: { ...order.workspace, ...patch } });
  const toggleColumn = (id: string) => setHiddenColumns(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); persistWorkspace({ hiddenColumns: [...next] }); return next; });
  const showAllColumns = () => { setHiddenColumns(new Set()); persistWorkspace({ hiddenColumns: [] }); };
  const columnWidth = (id: string) => Math.max(72, Math.min(520, Math.round(columnWidths[id] || (id === "personId" ? 105 : 155))));
  const startColumnResize = (event: ReactPointerEvent<HTMLElement>, id: string) => {
    event.preventDefault(); event.stopPropagation();
    const startX = event.clientX, startWidth = columnWidth(id); let latest = startWidth;
    const move = (nativeEvent: PointerEvent) => { latest = Math.max(72, Math.min(520, Math.round(startWidth + nativeEvent.clientX - startX))); setColumnWidths(current => ({ ...current, [id]: latest })); };
    const stop = () => { window.removeEventListener("pointermove", move); const next = { ...(order.workspace?.columnWidths || {}), [id]: latest }; setColumnWidths(next); persistWorkspace({ columnWidths: next }); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop, { once: true });
  };
  const setSelectedAlignment = (alignment: "left" | "center" | "right") => {
    if (!selectedBounds) return;
    const ids = gridColumns.slice(selectedBounds.left, selectedBounds.right + 1).map(column => column.id);
    const next = { ...columnAlignments }; ids.forEach(id => { next[id] = alignment; }); setColumnAlignments(next); persistWorkspace({ columnAlignments: next });
  };
  const sortBySelectedColumn = (direction: 1 | -1) => {
    if (!selectedBounds) return;
    const column = gridColumns[selectedBounds.left]; if (!column) return;
    const next = [...order.records].sort((a, b) => direction * String(a.values[column.id] ?? "").localeCompare(String(b.values[column.id] ?? ""), undefined, { numeric: true, sensitivity: "base" }));
    commitRecords(next);
  };
  const insertRecordsAt = (index: number, count: number) => {
    let number = nextNumber();
    const inserted: OrderRecord[] = Array.from({ length: Math.max(1, count) }, () => ({ recordId: crypto.randomUUID(), personId: `P-${String(number++).padStart(4, "0")}`, values: {} }));
    commitRecords([...order.records.slice(0, index), ...inserted, ...order.records.slice(index)]);
  };
  const removeGridSuggestion = (columnId: string, value: string) => setHiddenSuggestions(current=>{const next={...current,[columnId]:[...new Set([...(current[columnId]||[]),value])]};localStorage.setItem(suggestionHideKey,JSON.stringify(next));return next;});
  const learnFieldOption = (fieldId: string, value: string) => { const clean = value.trim(); if (!canManageSuggestions || !clean) return; const target = order.fields.find(item => item.id === fieldId); if (!target || target.options.some(option => option.toLowerCase() === clean.toLowerCase())) return; onChange({ ...order, fields: order.fields.map(item => item.id === fieldId ? { ...item, options: [...item.options, clean] } : item) }); };
  const removeFieldOption = (fieldId: string, value: string) => onChange({ ...order, fields: order.fields.map(item => item.id === fieldId ? { ...item, options: item.options.filter(option => option !== value) } : item) });
  const visibleColumns = columns.filter(column => !hiddenColumns.has(column.id));
  const groups = visibleColumns.reduce<Array<{ id: string; label: string; columns: typeof columns }>>((result, column) => {
    const existing = result.find(group => group.id === column.groupId);
    if (existing) existing.columns.push(column); else result.push({ id: column.groupId, label: column.groupLabel, columns: [column] });
    return result;
  }, []);
  const gridColumns = groups.flatMap(group => group.columns);
  const filtered = order.records.filter(record => `${record.personId} ${Object.values(record.values).join(" ")}`.toLowerCase().includes(query.toLowerCase()));
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const nextNumber = () => Math.max(0, ...order.records.map(record => Number(record.personId.match(/^P-(\d+)$/)?.[1]) || 0)) + 1;
  const addRecords = (count = 1) => { let number = nextNumber(); const records = Array.from({ length: count }, () => ({ recordId: crypto.randomUUID(), personId: `P-${String(number++).padStart(4, "0")}`, values: {} })); commitRecords([...order.records, ...records]); setPage(Math.ceil((order.records.length + count) / pageSize)); };
  const updateRecord = (recordId: string, columnId: string, value: string) => commitRecords(order.records.map(record => record.recordId === recordId ? { ...record, values: { ...record.values, [columnId]: value } } : record));
  useEffect(() => {
    const reorderRows = (event: Event) => {
      const detail = (event as CustomEvent<{ ids: string[]; targetId: string; position?: "before" | "after" }>).detail;
      if (!detail?.ids?.length || !detail.targetId) return;
      const ids = new Set(detail.ids);
      const moving = order.records.filter(record => ids.has(record.recordId));
      const rest = order.records.filter(record => !ids.has(record.recordId));
      const target = rest.findIndex(record => record.recordId === detail.targetId);
      const at = target < 0 ? rest.length : Math.min(rest.length, target + (detail.position === "after" ? 1 : 0));
      const next = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
      commitRecords(next);
    };
    const reorderColumns = (event: Event) => {
      const detail = (event as CustomEvent<{ ids: string[]; targetId: string; position?: "before" | "after" }>).detail;
      if (!detail?.ids?.length || !detail.targetId) return;
      const all = columns.map(column => column.id);
      const ids = new Set(detail.ids);
      const moving = all.filter(id => ids.has(id));
      const rest = all.filter(id => !ids.has(id));
      const target = rest.indexOf(detail.targetId);
      const at = target < 0 ? rest.length : Math.min(rest.length, target + (detail.position === "after" ? 1 : 0));
      const columnOrder = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
      onChange({ ...order, workspace: { ...order.workspace, columnOrder } });
    };
    const rowCommand = async (event: Event) => {
      const detail = (event as CustomEvent<{ command: string; ids?: string[]; targetId?: string }>).detail;
      const ids = detail?.ids?.length ? detail.ids : detail?.targetId ? [detail.targetId] : [];
      if (!detail?.command || !ids.length) return;
      const targetId = detail.targetId || ids[0];
      const targetIndex = order.records.findIndex(record => record.recordId === targetId);
      if (detail.command === "insert-above" || detail.command === "insert-below") {
        const at = Math.max(0, targetIndex + (detail.command === "insert-below" ? 1 : 0));
        insertRecordsAt(at, 1);
        return;
      }
      if (detail.command === "delete") {
        if (!await appConfirm(`Delete ${ids.length} selected row${ids.length === 1 ? "" : "s"}?`)) return;
        const selected = new Set(ids);
        commitRecords(order.records.filter(record => !selected.has(record.recordId)));
        return;
      }
      if (detail.command === "toggle-hold") {
        const selected = new Set(ids);
        const shouldHold = order.records.some(record => selected.has(record.recordId) && !record.held);
        commitRecords(order.records.map(record => selected.has(record.recordId) ? { ...record, held: shouldHold } : record));
      }
    };
    const columnCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command: string; ids?: string[] }>).detail;
      const ids = detail?.ids?.filter(Boolean) || [];
      if (!detail?.command || !ids.length) return;
      if (detail.command === "hide") {
        setHiddenColumns(current => { const next = new Set(current); ids.forEach(id => next.add(id)); persistWorkspace({ hiddenColumns: [...next] }); return next; });
        return;
      }
      if (detail.command === "reset-width") {
        setColumnWidths(current => { const next = { ...current }; ids.forEach(id => delete next[id]); persistWorkspace({ columnWidths: next }); return next; });
        return;
      }
      if (detail.command.startsWith("align-")) {
        const align = detail.command.slice(6) as "left" | "center" | "right";
        setColumnAlignments(current => { const next = { ...current }; ids.forEach(id => { next[id] = align; }); persistWorkspace({ columnAlignments: next }); return next; });
        return;
      }
      if (detail.command === "sort-asc" || detail.command === "sort-desc") {
        const id = ids[0], direction = detail.command === "sort-asc" ? 1 : -1;
        const valueFor = (record: OrderRecord) => id === "personId" ? record.personId : String(record.values[id] ?? "");
        commitRecords([...order.records].sort((a, b) => valueFor(a).localeCompare(valueFor(b), undefined, { numeric: true }) * direction));
      }
    };
    window.addEventListener("seiko:workspace-row-command", rowCommand);
    window.addEventListener("seiko:workspace-column-command", columnCommand);
    window.addEventListener("seiko:workspace-reorder-rows", reorderRows);
    window.addEventListener("seiko:workspace-reorder-columns", reorderColumns);
    return () => { window.removeEventListener("seiko:workspace-row-command", rowCommand); window.removeEventListener("seiko:workspace-column-command", columnCommand); window.removeEventListener("seiko:workspace-reorder-rows", reorderRows); window.removeEventListener("seiko:workspace-reorder-columns", reorderColumns); };
  }, [columns, order]);
  const selectCell = (event: MouseEvent, row: number, column: number) => { setDragSelecting(true); setSelection(current => event.shiftKey && current ? { ...current, end: [row, column] } : { anchor: [row, column], end: [row, column] }); };
  const selectedBounds = selection ? { top: Math.min(selection.anchor[0], selection.end[0]), bottom: Math.max(selection.anchor[0], selection.end[0]), left: Math.min(selection.anchor[1], selection.end[1]), right: Math.max(selection.anchor[1], selection.end[1]) } : null;
  const isSelected = (row: number, column: number) => !!selectedBounds && row >= selectedBounds.top && row <= selectedBounds.bottom && column >= selectedBounds.left && column <= selectedBounds.right;
  const pasteAt = (event: ClipboardEvent<HTMLInputElement | HTMLSelectElement>, startRow: number, startColumn: number) => {
    const text = event.clipboardData.getData("text/plain");
    if (!text) return;
    event.preventDefault();
    const matrix = text.replace(/\r/g, "").split("\n").filter((line, index, all) => line.length || index < all.length - 1).map(line => line.split("\t"));
    const needed = Math.max(0, startRow + matrix.length - order.records.length);
    let number = nextNumber();
    const records = [...cloneRecords(order.records), ...Array.from({ length: needed }, () => ({ recordId: crypto.randomUUID(), personId: `P-${String(number++).padStart(4, "0")}`, values: {} }))];
    matrix.forEach((cells, rowOffset) => cells.forEach((value, columnOffset) => { const targetColumn = gridColumns[startColumn + columnOffset]; const target = records[startRow + rowOffset]; if (target && targetColumn) target.values = { ...target.values, [targetColumn.id]: value.trim() }; }));
    commitRecords(records);
    setSelection({ anchor: [startRow, startColumn], end: [startRow + matrix.length - 1, Math.min(gridColumns.length - 1, startColumn + Math.max(...matrix.map(row => row.length)) - 1)] });
  };
  const fillDown = () => {
    if (!selectedBounds || selectedBounds.bottom <= selectedBounds.top) return;
    const records = order.records.map(record => ({ ...record, values: { ...record.values } }));
    for (let row = selectedBounds.top + 1; row <= selectedBounds.bottom; row++) for (let column = selectedBounds.left; column <= selectedBounds.right; column++) records[row].values[gridColumns[column].id] = records[selectedBounds.top].values[gridColumns[column].id] ?? "";
    commitRecords(records);
  };
  useEffect(()=>{const finish=()=>{if(fillDragging){setFillDragging(false);fillDown();}};document.addEventListener("mouseup",finish);return()=>document.removeEventListener("mouseup",finish)});
  const clearSelection = () => { if (!selectedBounds) return; const records = cloneRecords(order.records); for (let row=selectedBounds.top; row<=selectedBounds.bottom; row++) for (let column=selectedBounds.left; column<=selectedBounds.right; column++) if (records[row] && gridColumns[column]) records[row].values[gridColumns[column].id]=""; commitRecords(records); };
  const copySelection = async () => { if (!selectedBounds) return; const text=Array.from({length:selectedBounds.bottom-selectedBounds.top+1},(_,offset)=>gridColumns.slice(selectedBounds.left,selectedBounds.right+1).map(column=>String(order.records[selectedBounds.top+offset]?.values[column.id]??"")).join("\t")).join("\n"); await navigator.clipboard.writeText(text); };
  const focusCell = (row: number, column: number) => setTimeout(() => (document.querySelector(`[data-grid-row="${row}"][data-grid-column="${column}"]`) as HTMLElement | null)?.focus(), 40);
  const handleGridKey = (event: KeyboardEvent<HTMLInputElement | HTMLSelectElement>, row: number, column: number) => {
    const moves: Record<string, [number, number]> = { ArrowUp: [row - 1, column], ArrowDown: [row + 1, column], ArrowLeft: [row, column - 1], ArrowRight: [row, column + 1] };
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="z") { event.preventDefault(); if (event.shiftKey) redo(); else undo(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="y") { event.preventDefault(); redo(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==="c" && selectedBounds) { event.preventDefault(); void copySelection(); return; }
    if ((event.key === "Delete" || event.key === "Backspace") && selectedBounds && (selectedBounds.bottom>selectedBounds.top || selectedBounds.right>selectedBounds.left)) { event.preventDefault(); clearSelection(); return; }
    if (moves[event.key]) { const [nextRow, nextColumn] = moves[event.key]; if (nextRow >= 0 && nextRow < order.records.length && nextColumn >= 0 && nextColumn < gridColumns.length) { event.preventDefault(); focusCell(nextRow, nextColumn); } return; }
    const isLastRow = row === order.records.length - 1;
    if (event.key === "Enter") { event.preventDefault(); if (isLastRow) { addRecords(1); focusCell(row + 1, column); } else focusCell(row + 1, column); }
    if (event.key === "Tab" && !event.shiftKey && isLastRow && column === gridColumns.length - 1) { event.preventDefault(); addRecords(1); focusCell(row + 1, 0); }
  };
  return <div className="page workspacePage" data-server-order-actions="true" inert={busy}>
    <div className="orderPageHead workspaceHead"><div><button type="button" className="textButton workspaceBackButton contextBackButton appBackControl" onClick={onBack}>← Back</button><p className="eyebrow">ORDER WORKSPACE · {uiStatusLabel(String(order.status ?? ""))}</p><h2>{order.details.orderNo} · {order.details.clientName}</h2><p>{order.details.clientType} · {order.products.map(item => item.name).filter(Boolean).join(", ")}</p></div><div className="workspaceHeadActions"><OrderWorkflowButton className="secondary workspaceHeaderSecondaryAction" businessId={businessId} order={order} disabled={busy}/><button type="button" className="primary workspaceQuickSave" disabled={busy} onClick={()=>onSave(false)}>Save</button><div ref={orderMenuRef}><button type="button" className="orderActionMenuButton" aria-label="More Order Actions" aria-expanded={orderMenuOpen} onClick={()=>setOrderMenuOpen(value=>!value)}><span/><span/><span/></button>{orderMenuOpen&&<div className="orderActionMenu"><button type="button" disabled={busy} onClick={()=>{setOrderMenuOpen(false);openOrderWorkflow(businessId,order.orderId);}}>Order Workflow</button><button disabled={busy} className="orderMenuPrimary workspaceMenuSaveNow" onClick={()=>onSave(false)}>Save Now</button><button onClick={()=>{setOrderMenuOpen(false);onHandover();}}>Student Handover List / PDF</button><button onClick={()=>{setOrderMenuOpen(false);onOpenLabelBatches();}}>Labels</button><button onClick={()=>{setOrderMenuOpen(false);onEditSetup();}}>Edit Order</button><div className="orderMenuDivider"/><button disabled={busy} className="orderMenuPrimary" onClick={()=>{setOrderMenuOpen(false);onSave(true);}}>Save & Close</button><button onClick={()=>{setOrderMenuOpen(false);onArchive();}}>Archive Order</button>{owner && <button disabled={busy} className="orderMenuDanger" onClick={()=>{setOrderMenuOpen(false);onDelete();}}>Delete Order</button>}<button className="orderMenuDanger" onClick={()=>{setOrderMenuOpen(false);onClose();}}>Close Without Saving</button></div>}</div></div></div>
    <section className={`readiness ${issues.length ? "needsAttention" : "ready"}`}><div><b>{issues.length ? `${issues.length} Required Value${issues.length === 1 ? "" : "s"} Missing` : "Ready for Production"}</b><span>{issues.length ? "The order is saved; complete these before production." : `${order.records.length} records · all required details are filled in.`}{order.records.some(record=>record.held)&&` ${order.records.filter(record=>record.held).length} held ${order.records.filter(record=>record.held).length===1?'person is':'people are'} excluded from labels, production, packing and billing until resumed.`}</span></div>{issues.length > 0 && <details><summary>Review</summary><ul>{issues.slice(0,20).map(issue => <li key={issue}>{issue}</li>)}{issues.length>20&&<li>And {issues.length-20} more…</li>}</ul></details>}</section>
    <div className="workspaceTools"><details className="workspaceCompactTools"><summary aria-label="Workspace Tools">Tools</summary><div className="workspaceCompactToolsPanel">
      <section><b>Edit</b><button type="button" data-sheet-action="undo" disabled={!undoStack.length} onClick={undo}>Undo <kbd>Ctrl/Cmd+Z</kbd></button><button type="button" data-sheet-action="redo" disabled={!redoStack.length} onClick={redo}>Redo <kbd>Ctrl/Cmd+Y</kbd></button><button type="button" disabled={!selectedBounds} onClick={()=>void copySelection()}>Copy Selection</button><button type="button" disabled={!selectedBounds} onClick={clearSelection}>Clear Selection</button><button type="button" disabled={!selectedBounds || selectedBounds.bottom<=selectedBounds.top} onClick={fillDown}>Fill Down</button></section>
      <section><b>Insert</b><button type="button" onClick={()=>insertRecordsAt(selectedBounds ? selectedBounds.top : order.records.length, rowsToAdd)}>Insert {rowsToAdd} Row{rowsToAdd===1?"":"s"} Above</button><button type="button" onClick={()=>insertRecordsAt(selectedBounds ? selectedBounds.bottom + 1 : order.records.length, rowsToAdd)}>Insert {rowsToAdd} Row{rowsToAdd===1?"":"s"} Below</button></section>
      <section><b>Columns</b><div className="columnControl workspaceSheetColumns" ref={columnControlRef}><button type="button" className="workspaceSheetMenuButton" aria-expanded={columnMenuOpen} onClick={()=>setColumnMenuOpen(value=>!value)}>Choose Columns</button>{columnMenuOpen&&<div className="columnMenu"><button type="button" className="columnMenuShowAll" onClick={showAllColumns}>Show All Columns</button><label><input type="checkbox" checked={!hiddenColumns.has("personId")} onChange={()=>toggleColumn("personId")}/>Person ID</label>{columns.map(column=><label key={column.id}><input type="checkbox" checked={!hiddenColumns.has(column.id)} onChange={()=>toggleColumn(column.id)}/>{column.groupLabel} · {column.label}</label>)}</div>}</div></section>
      <section><b>Format</b><button type="button" disabled={!selectedBounds} onClick={()=>setSelectedAlignment("left")}>Align Left</button><button type="button" disabled={!selectedBounds} onClick={()=>setSelectedAlignment("center")}>Align Centre</button><button type="button" disabled={!selectedBounds} onClick={()=>setSelectedAlignment("right")}>Align Right</button></section>
      <section><b>Data</b><button type="button" disabled={!selectedBounds} onClick={()=>sortBySelectedColumn(1)}>Sort A → Z</button><button type="button" disabled={!selectedBounds} onClick={()=>sortBySelectedColumn(-1)}>Sort Z → A</button></section>

    </div></details><div className="workspaceAddTools"><label className="rowCountControl"><span className="rowCountLabel">Add Rows</span><input aria-label="Number of Rows to Add" type="text" inputMode="numeric" value={rowCount} onFocus={event=>event.currentTarget.select()} onChange={event => setRowCount(event.target.value.replace(/[^0-9]/g, ""))} onBlur={()=>setRowCount(String(rowsToAdd))} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();addRecords(rowsToAdd);setRowCount(String(rowsToAdd));event.currentTarget.blur();}}}/><button className="primary" onClick={() => { addRecords(rowsToAdd); setRowCount(String(rowsToAdd)); }}>Add</button></label></div><span className="workspaceRowTotal">{order.records.length} Rows</span><input aria-label="Search Rows" placeholder="Search Rows" value={query} onChange={event => { setQuery(event.target.value); setPage(1); }}/></div>
    <div className="workspaceTableWrap"><table className="workspaceTable groupedWorkspace"><colgroup><col className="workspaceRowNumberCol"/>{!hiddenColumns.has("personId")&&<col style={{width:`${columnWidth("personId")}px`}}/>}{gridColumns.map(column=><col key={column.id} style={{width:`${columnWidth(column.id)}px`}}/>)}<col className="workspaceActionsCol"/></colgroup><thead><tr><th className="workspaceRowHeaderCorner" rowSpan={2} aria-label="Select All Rows">#</th>{!hiddenColumns.has("personId")&&<th className="stickyId workspaceResizableHeader" rowSpan={2} style={{width:`${columnWidth("personId")}px`}}>Person ID<span className="columnResizeHandle" role="separator" aria-label="Resize Person ID Column" onPointerDown={event=>startColumnResize(event,"personId")}/></th>}{groups.map(group => <th className="productGroup" colSpan={group.columns.length} key={group.id}>{group.label === "Person / Record" ? "Person Details" : group.label}</th>)}<th rowSpan={2}>Actions</th></tr><tr>{groups.flatMap(group => group.columns.map(column => <th key={column.id} data-column-id={column.id} className="workspaceMovableColumnHeader workspaceResizableHeader" style={{width:`${columnWidth(column.id)}px`}}><span className="columnHeaderText">{column.label}{column.required && <small className="requiredLabel">Required</small>}</span><span className="columnResizeHandle" role="separator" aria-label={`Resize ${column.label} Column`} onPointerDown={event=>startColumnResize(event,column.id)}/></th>))}</tr></thead><tbody>{visible.map(record => { const rowIndex = order.records.findIndex(item => item.recordId === record.recordId); return <tr className={record.held?"recordHeld":undefined} data-record-id={record.recordId} key={record.recordId}><th className="workspaceRowHeader" scope="row">{rowIndex + 1}</th>{!hiddenColumns.has("personId")&&<td className="personId stickyId" data-column-id="personId">{record.personId}</td>}{gridColumns.map((column, columnIndex) => {const selected=isSelected(rowIndex,columnIndex);const corner=selectedBounds&&rowIndex===selectedBounds.bottom&&columnIndex===selectedBounds.right;return <td className={selected?"gridSelected":undefined} key={column.id} data-column-id={column.id} data-align={columnAlignments[column.id] || "left"} style={{width:`${columnWidth(column.id)}px`}} onMouseDown={event=>selectCell(event,rowIndex,columnIndex)} onMouseEnter={()=>{if(dragSelecting||fillDragging)setSelection(current=>current?{...current,end:[rowIndex,columnIndex]}:{anchor:[rowIndex,columnIndex],end:[rowIndex,columnIndex]})}}>{renderCell(column.id, record.values[column.id], value => updateRecord(record.recordId, column.id, value), rowIndex, columnIndex)}{corner&&<button className="fillHandle" aria-label="Drag to Fill Selected Cells" onMouseDown={event=>{event.preventDefault();event.stopPropagation();setFillDragging(true);setDragSelecting(false)}}/>}</td>})}<td><div className="rowActions"><button className="holdRecord" aria-label={`${record.held?"Resume":"Put on Hold"} ${record.personId}`} title={record.held?"Resume Entry":"Put Entry on Hold"} onClick={()=>commitRecords(order.records.map(item=>item.recordId===record.recordId?{...item,held:!item.held}:item))}>{record.held?"▶":"⏸"}</button><IconRemove label={`Delete ${record.personId}`} onClick={() => commitRecords(order.records.filter(item => item.recordId !== record.recordId))}/></div></td></tr>; })}</tbody></table>{!filtered.length && <div className="workspaceEmpty">{order.records.length ? "No rows match your search." : "Add the first row above."}</div>}</div>
    <div className="workspacePager"><span>Showing {filtered.length ? (safePage - 1) * pageSize + 1 : 0}–{Math.min(safePage * pageSize, filtered.length)} Of {filtered.length}</span><label>Rows <input aria-label="Rows Per Page" type="text" inputMode="numeric" value={pageSizeDraft} onChange={event=>setPageSizeDraft(event.target.value.replace(/[^0-9]/g, ""))} onBlur={commitPageSize} onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();commitPageSize();event.currentTarget.blur();}}}/></label><button className="secondary" disabled={safePage <= 1} onClick={() => setPage(value => value - 1)}>Previous</button><span>Page {safePage} Of {pageCount}</span><button className="secondary" disabled={safePage >= pageCount} onClick={() => setPage(value => value + 1)}>Next</button></div>
  </div>;

  function renderCell(columnId: string, value: string | number | undefined, onValue: (value: string) => void, row: number, column: number) {
    const fieldPolicy = order.fields.find(item => columnId === `field:${item.id}`);
    if (fieldPolicy?.type === "dropdown" && !canManageSuggestions) return <select data-grid-row={row} data-grid-column={column} value={String(value ?? "")} onPaste={event=>pasteAt(event,row,column)} onKeyDown={event => handleGridKey(event, row, column)} onChange={event => onValue(event.target.value)}><option value="">Choose…</option>{fieldPolicy.options.map(option => <option key={option}>{option}</option>)}</select>;
    const suggestions = fieldPolicy?.type === "dropdown" ? fieldPolicy.options : [...new Set(order.records.map(record=>String(record.values[columnId]??"").trim()).filter(Boolean))].filter(item=>!(hiddenSuggestions[columnId]||[]).includes(item));
    const cellId=`${row}:${column}`;
    const matches=suggestions.filter(item=>!String(value??"").trim()||item.toLowerCase().includes(String(value).toLowerCase()));
    return <div className="gridSuggestCell"><input autoComplete="off" data-grid-row={row} data-grid-column={column} style={{ width: `${Math.max(9, String(value ?? "").length + 2)}ch` }} type={fieldPolicy?.type === "number" ? "number" : fieldPolicy?.type === "date" ? "date" : "text"} value={String(value ?? "")} onFocus={()=>setActiveSuggestionCell(cellId)} onBlur={()=>{if(fieldPolicy?.type==="dropdown")learnFieldOption(fieldPolicy.id,String(value??""));}} onPaste={event=>pasteAt(event,row,column)} onKeyDown={event => handleGridKey(event, row, column)} onChange={event => onValue(event.target.value)}/>{activeSuggestionCell===cellId&&matches.length>0&&<div className="gridSuggestionPopup">{matches.map(item=><div key={item}><button type="button" onMouseDown={event=>event.preventDefault()} onClick={()=>{onValue(item);setActiveSuggestionCell("");}}>{item}</button>{canManageSuggestions&&<IconRemove label={`Remove ${item} Suggestion`} onClick={()=>fieldPolicy?.type==="dropdown"?removeFieldOption(fieldPolicy.id,item):removeGridSuggestion(columnId,item)}/>}</div>)}</div>}</div>;
  }
}

function useSuggestionDismiss(open:boolean,onClose:()=>void){const root=useRef<HTMLDivElement>(null),close=useRef(onClose);useEffect(()=>{close.current=onClose;},[onClose]);useEffect(()=>{if(!open)return;const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))close.current();};const escape=(e:globalThis.KeyboardEvent)=>{if(e.key==="Escape"){e.preventDefault();e.stopPropagation();close.current();}};document.addEventListener("pointerdown",outside,true);document.addEventListener("keydown",escape,true);return()=>{document.removeEventListener("pointerdown",outside,true);document.removeEventListener("keydown",escape,true);};},[open]);return root;}
function SuggestionInput({ label, value, suggestions, listId, canManage, hideLabel = false, onChange, onRemove, onCommit }: { label: string; value: string; suggestions: string[]; listId: string; canManage: boolean; hideLabel?: boolean; onCommit?:()=>void; onChange: (value: string) => void; onRemove: (value: string) => void }) { const [open, setOpen] = useState(false); const root=useSuggestionDismiss(open,()=>setOpen(false)); const matches = suggestions.filter(item => !value.trim() || item.toLowerCase().includes(value.toLowerCase())); return <div ref={root} className="suggestionInput">{hideLabel ? <span className="srOnly">{label}</span> : <span>{label}</span>}<input role="combobox" aria-label={label} aria-autocomplete="list" aria-controls={listId} aria-expanded={open && matches.length > 0} placeholder={`Type or choose ${label.toLowerCase()}`} value={value} onBlur={onCommit} onFocus={() => setOpen(true)} onChange={event => { onChange(event.target.value); setOpen(true); }}/>{open && matches.length > 0 && <div className="suggestionPopup" id={listId} role="listbox">{matches.map(item => <div className="suggestionOption" role="option" aria-selected={item === value} key={item}><button type="button" onMouseDown={event => event.preventDefault()} onClick={() => { onChange(item); setOpen(false); }}>{item}</button>{canManage && <IconRemove label={`Remove ${item} Suggestion`} onClick={() => onRemove(item)}/>}</div>)}</div>}</div>; }
function OptionEditor({ label, options, onChange }: { label: string; options: string[]; onChange: (options: string[]) => void }) { const [draft,setDraft]=useState(""); const add=()=>{const clean=draft.trim().replace(/,$/,"").trim();if(!clean)return;if(!options.some(option=>option.toLowerCase()===clean.toLowerCase()))onChange([...options,clean]);setDraft("");}; return <div className="optionEditor"><input aria-label={`${label} New Choice`} placeholder="Type option and press Enter" value={draft} onChange={event=>setDraft(event.target.value)} onBlur={add} onKeyDown={event=>{if(event.key==="Enter"||event.key===","){event.preventDefault();add();}}}/><div className="optionChips">{options.map(option=><span key={option}>{option}<IconRemove label={`Remove ${option}`} onClick={()=>onChange(options.filter(item=>item!==option))}/></span>)}</div></div>; }
function Field({ label, value, onChange, type = "text", readOnly = false, error, multiline = false }: { multiline?: boolean; label: string; value: string; onChange: (value: string) => void; type?: string; readOnly?: boolean; error?: string }) { return <label className={error ? "fieldInvalid" : undefined}><span>{label}</span>{multiline?<textarea className="setupLongText" rows={2} value={value} readOnly={readOnly} aria-invalid={error?"true":undefined} onChange={event=>onChange(event.target.value)}/>: <input required={(label).toLowerCase().endsWith(" *")} aria-invalid={error ? "true" : undefined} type={type} value={value} readOnly={readOnly} onChange={event => onChange(event.target.value)}/>}{error && <small className="fieldError">{error}</small>}</label>; }
function IconRemove({ label, onClick }: { label: string; onClick: () => void }) { return <button type="button" className="iconRemove" aria-label={label} title={label} onClick={onClick}><TrashIcon/></button>; }

const ARTWORK_DB = "jinam-artwork-v1";
function openArtworkDb(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const request = indexedDB.open(ARTWORK_DB, 1); request.onupgradeneeded = () => request.result.createObjectStore("files"); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }

async function readArtwork(key: string,businessId:string): Promise<Blob | null> {
  if(key.startsWith('shared:')){const response=await fetch(`/api/erp/artwork?business=${encodeURIComponent(businessId)}&id=${encodeURIComponent(key.slice(7))}`);if(!response.ok)throw new Error('Artwork could not be loaded. Retry when connected.');return response.blob();}
 const db = await openArtworkDb(); const blob = await new Promise<Blob | null>((resolve, reject) => { const request = db.transaction("files").objectStore("files").get(key); request.onsuccess = () => resolve(request.result || null); request.onerror = () => reject(request.error); }); db.close(); return blob; }
async function deleteArtwork(key: string) { const db = await openArtworkDb(); await new Promise<void>((resolve, reject) => { const transaction = db.transaction("files", "readwrite"); transaction.objectStore("files").delete(key); transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); }); db.close(); }

function ArtworkFiles({ businessId, files, onChange, onBusyChange }: { onBusyChange:(busy:boolean)=>void; businessId: string; orderId: string; productId: string; specificationId: string; files: ArtworkAttachment[]; onChange: (files: ArtworkAttachment[]) => void }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const latest=useRef({files,onChange});
  useEffect(()=>{latest.current={files,onChange};},[files,onChange]);
  const [error, setError] = useState("");
  useEffect(() => { let active = true; const created: string[] = []; Promise.all(files.map(async file => { const blob = await readArtwork(file.storageKey,businessId); if (!blob) return null; const url = URL.createObjectURL(blob); created.push(url); return [file.id, url] as const; })).then(entries => { if (active) setUrls(Object.fromEntries(entries.filter(Boolean) as Array<readonly [string, string]>)); }); return () => { active = false; created.forEach(url => URL.revokeObjectURL(url)); }; }, [files,businessId]);
  const [uploading,setUploading]=useState(false);
  const addFiles = async (selected: FileList | null) => {
    if(!selected?.length||uploading)return;setError("");setUploading(true);onBusyChange(true);const additions:ArtworkAttachment[]=[];const errors:string[]=[];
    try{for(const original of Array.from(selected)){
      const type=({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp','svg':'image/svg+xml','pdf':'application/pdf'} as Record<string,string>)[original.name.split('.').at(-1)?.toLowerCase()||'']||original.type;
      if(!['image/png','image/jpeg','image/webp','image/svg+xml','application/pdf'].includes(type)){errors.push(`${original.name}: use PNG, JPEG, WebP, SVG or PDF.`);continue;}
      if(!original.size||original.size>25*1024*1024){errors.push(`${original.name}: choose a non-empty file up to 25 MB.`);continue;}
      try{
        const response=await fetch(`/api/erp/artwork?business=${encodeURIComponent(businessId)}&name=${encodeURIComponent(original.name)}`,{method:'POST',headers:{'Content-Type':type},body:original});
        const result=await response.json();if(!response.ok||!result.ok)throw new Error(result.message||'Artwork could not be saved.');
        additions.push({id:crypto.randomUUID(),name:original.name,mimeType:type,size:original.size,storageKey:result.storageKey,addedAt:new Date().toISOString()});
      }catch(cause){errors.push(`${original.name}: ${(cause as Error).message}`);}
    }if(additions.length)latest.current.onChange([...latest.current.files,...additions]);setError(errors.join(' '));}finally{setUploading(false);onBusyChange(false);}
  };

  const remove = async (file: ArtworkAttachment) => { if(!file.storageKey.startsWith("shared:"))await deleteArtwork(file.storageKey); onChange(files.filter(item => item.id !== file.id)); };
  return <section className="artworkFiles"><div className="artworkHead"><label className="secondary artworkAdd">+ Attach File<input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,application/pdf" multiple disabled={uploading} onChange={event => { void addFiles(event.target.files); event.target.value = ""; }}/></label></div>{uploading&&<p role="status">Uploading artwork to shared storage…</p>}{error && <DismissibleMessage className="artworkError" role="alert">{error}</DismissibleMessage>}{files.length > 0 && <div className="artworkGrid">{files.map(file => <article className="artworkCard" key={file.id}>{file.mimeType.startsWith("image/") && urls[file.id] ? <span className="artworkPreview" role="img" aria-label={file.name} style={{ backgroundImage: `url("${urls[file.id]}")` }}/> : <span className="artworkFileIcon">{file.mimeType === "application/pdf" ? "PDF" : "FILE"}</span>}<div><b title={file.name}>{file.name}</b><small>{formatFileSize(file.size)}</small></div>{urls[file.id] && <a href={file.storageKey.startsWith("shared:")?`/api/erp/artwork?business=${encodeURIComponent(businessId)}&id=${encodeURIComponent(file.storageKey.slice(7))}`:urls[file.id]} target="_blank" rel="noreferrer">Open</a>}<IconRemove label={`Remove ${file.name}`} onClick={() => { void remove(file); }}/></article>)}</div>}</section>;
}

function formatFileSize(bytes: number) { return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`; }
function replace<T>(items: T[], index: number, value: T, done: (items: T[]) => void) { done(items.map((item, current) => current === index ? value : item)); }
