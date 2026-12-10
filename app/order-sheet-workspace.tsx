"use client";
import { DismissibleMessage } from "./dismissible-message";

import { useAccess } from "./access-control";
import { openLabelCreation } from "./lib/label-creation";
import { ActionMenu } from "./action-menu";
import { OrderOverview } from "./order-overview";
import { requestAppNavigation } from "./app-navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { SeikoOrder } from "./lib/order-domain";
import { requestOrders, type OrderEnvelope, acceptSharedOrder } from "./lib/order-commands";
import "./order-sheet-workspace.css";
import { OrderGroupPicker } from "./order-group-picker";
import { OrderPersonEntry } from "./order-person-entry";
import { requestOrderSheet } from "./lib/order-sheet-client";
import type { SheetPersonEdit } from "./lib/order-sheet-model";
type Status={deletedPeople?:{recordId:string;name:string;deletedAt:string}[];connection:{configured:boolean;connected:boolean;accountEmail:string};canConnect:boolean;canCreate:boolean;link:null|{id:string;url:string;status:string;syncedAt:string|null;error:string|null}};
export function OrderSheetWorkspace({order,onChange,onBack,onSetup,renderOrderActions,renderManagement,renderSetup,setupOpen=false,orderBusy=false,initialManagement=false,onManagementClose,initialPersonId,onEntryOpened,group="all",onGroupChange=()=>{},backLabel="← Back"}:{renderOrderActions?:(openAction:(kind:string,recordIds?:string[])=>void)=>ReactNode;orderBusy?:boolean;setupOpen?:boolean;renderSetup?:()=>ReactNode;onManagementClose?:()=>void;initialManagement?:boolean;renderManagement?:(returnToPeople:(id?:string)=>void,action?:{kind:string;recordId:string;recordIds:string[];sequence:number},onTitleChange?:(title:string)=>void,onBusyChange?:(busy:boolean)=>void)=>ReactNode;group?:string;onGroupChange?:(group:string)=>void;backLabel?:string;initialPersonId?:string|null;onEntryOpened?:()=>void;order:SeikoOrder;onChange:(order:SeikoOrder)=>void;onBack:()=>void;onSetup:()=>void;onService:(group?:string)=>void}){
 const {can}=useAccess();
 const [editorWidth,setEditorWidth]=useState<number|null>(null);
 const [dialogTitle,setDialogTitle]=useState(""),[serviceBusy,setServiceBusy]=useState(false);
 const [managementAction,setManagementAction]=useState<{kind:string;recordId:string;recordIds:string[];sequence:number}|undefined>();
 const [managementOpen,setManagementOpen]=useState(initialManagement),[managementPerson,setManagementPerson]=useState<string|null>(null);
 const alive=useRef(true);useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const editingSetup=useRef(setupOpen);useEffect(()=>{editingSetup.current=setupOpen;},[setupOpen]);
 const [state,setState]=useState<Status|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[reauthorizationRequired,setReauthorizationRequired]=useState(false);const statusResult=useRef<Status|null>(null);const queue=useRef<Promise<unknown>>(Promise.resolve()),foregroundPending=useRef(0),autoCreate=useRef(false),latest=useRef(onChange);useEffect(()=>{latest.current=onChange;},[onChange]);
 const action=useCallback(async(operation:string,edit?:SheetPersonEdit,groupEdit?:import("./lib/order-sheet-model").SheetGroupEdit,background=false)=>{
 if(!background){foregroundPending.current++;setBusy(true);}const run=async()=>{if(background&&operation==="check"&&foregroundPending.current)return true;if(!background)setError("");try{
 const result=await requestOrderSheet({operation,orderId:order.orderId,...(edit?{edit}:{}),...(groupEdit?{groupEdit}:{})});if(!alive.current)return false;if(result.authorizationUrl){window.location.assign(result.authorizationUrl);return true;}statusResult.current=result;setState(result);
 if(operation==="check"||operation==="sync"||operation==="create"){setReauthorizationRequired(false);setError(previous=>previous==="Google Sheets access ended. The owner must reconnect the Google account."?"":previous);}
 if(operation!=="status"&&!(operation==="check"&&!result.envelope)){if(result.envelope){acceptSharedOrder("seiko",result.envelope);if(alive.current&&!editingSetup.current)latest.current(result.envelope.order);}else{const saved=await requestOrders<{orders:OrderEnvelope[]}>({operation:"list",businessId:"seiko",orderIds:[order.orderId]});if(!saved.ok)throw Error(saved.message);const envelope=saved.data.orders[0];if(envelope){acceptSharedOrder("seiko",envelope);if(alive.current&&!editingSetup.current)latest.current(envelope.order);}}}
 return true;}catch(e){if(alive.current){if((e as {code?:string}).code==="SHEET_REAUTH_REQUIRED")setReauthorizationRequired(true);setError((e as Error).message);}return false;}finally{if(!background){foregroundPending.current--;if(alive.current)setBusy(foregroundPending.current>0);}}};
 const result=operation==="status"?run():queue.current.then(run,run);if(operation!=="status")queue.current=result.then(()=>{},()=>{});return result;
 },[order.orderId]);
 const sheetId=order.googleSheet?.id;
 useEffect(()=>{let cancelled=false;void Promise.resolve().then(()=>cancelled?false:action("status",undefined,undefined,true)).then(ok=>{if(ok&&sheetId&&!cancelled)void action("check",undefined,undefined,true);});return()=>{cancelled=true;};},[action,sheetId]);
 useEffect(()=>{if(state?.connection.connected&&!state.link?.id&&state.canCreate&&!autoCreate.current){autoCreate.current=true;void action("create");}},[state,action]);
 useEffect(()=>{
   const check=()=>{if(sheetId&&document.visibilityState==="visible")void action("check",undefined,undefined,true);};
   if(!sheetId)return;
   window.addEventListener("focus",check);
   const timer=window.setInterval(check,60000);
   return()=>{window.removeEventListener("focus",check);window.clearInterval(timer);};
 },[action,sheetId]);
 const schemaSignature=JSON.stringify([order.fields,order.products,order.measurements]);const preparedSchema=useRef(schemaSignature);
 useEffect(()=>{if(setupOpen||busy||!order.googleSheet?.id||!state?.link||preparedSchema.current===schemaSignature)return;preparedSchema.current=schemaSignature;void action(state.canCreate?'prepare':'sync');},[schemaSignature,setupOpen,busy,order.googleSheet?.id,state,action]);
 const closeManagement=()=>{setDialogTitle("");onManagementClose?.();setManagementOpen(false);};
 useEffect(()=>{if(!managementOpen)return;const escape=(event:KeyboardEvent)=>{if(event.key!=="Escape"||event.defaultPrevented||orderBusy||serviceBusy||document.querySelector('.orderActionDialog [role="dialog"]'))return;event.preventDefault();requestAppNavigation(()=>{onManagementClose?.();setManagementOpen(false);setDialogTitle("");});};window.addEventListener('keydown',escape);return()=>window.removeEventListener('keydown',escape);},[managementOpen,onManagementClose,orderBusy,serviceBusy]);
 const activeLink=state?.link||(order.googleSheet?{id:order.googleSheet.id,url:order.googleSheet.url,status:"saved",syncedAt:null,error:null}:null);
 const reconnect=Boolean(state?.canConnect && state.connection.configured && (!state.connection.connected || reauthorizationRequired));
 const linked=Boolean(activeLink?.id);const canEdit=state?.canCreate??can("orders.edit");
 const opening=!state&&!error;
 const sheetAction = activeLink?.url && !reconnect ? <a className="secondary orderSheetOpenLink" href={activeLink.url} target="_blank" rel="noopener noreferrer">Google Sheet</a> :
     <button type="button" className="secondary" disabled={busy || !state?.connection.configured || !(reconnect || (state.connection.connected && state.canCreate))}
       onClick={()=>void action(reconnect ? "connect" : "create")}>{reconnect && state?.connection.connected ? "Reconnect Google Sheet" : "Google Sheet"}</button>;
 const openAction=(kind:string,recordIds:string[]=[])=>requestAppNavigation(()=>{if(setupOpen)onManagementClose?.();if(kind==="labels"){openLabelCreation({businessId:"seiko",orderId:order.orderId,purpose:"packing",recordIds:recordIds.length?recordIds:undefined});return;}setDialogTitle("");setManagementAction({kind,recordId:recordIds[0]||"",recordIds,sequence:Date.now()});setManagementOpen(true);});
 return <><section className="page panel orderDetailPage" style={{maxWidth:editorWidth?editorWidth+34:undefined}} aria-label="Google Sheets Order Workspace"><OrderOverview editing={setupOpen} order={order} onBack={onBack} onSetup={()=>requestAppNavigation(onSetup)} backLabel={backLabel} navigationAction={!setupOpen&&sheetAction} actions={renderOrderActions?renderOrderActions(openAction):<ActionMenu label="Order Actions"><button type="button" onClick={()=>openAction('deliveries')}>Deliveries & Returns</button><button type="button" onClick={()=>openAction('queries')}>Cases</button><button type="button" onClick={()=>openAction('billing')}>Pricing & Billing</button></ActionMenu>}/>{setupOpen&&renderSetup&&<section className="orderInlineDetails" aria-label="Edit Order">{renderSetup()}</section>}{!setupOpen&&!linked&&<div className="orderWorkspaceBodyHeading"><h2>People & Measurements <small>· {order.records.length} Records</small></h2></div>}
 {!setupOpen&&<div className="orderWorkspaceRecords">
 {error&&<DismissibleMessage role="alert" className="billingError">{error}</DismissibleMessage>}{!state&&error&&<button type="button" className="secondary" disabled={busy} onClick={()=>void action("status")}>Retry Loading Workspace</button>}{state?.link?.error&&<DismissibleMessage role="alert">Sync needs attention: {state.link.error}. Production and billing must use a successful sync.</DismissibleMessage>}
 {!linked&&(busy||opening)&&<p role="status">{linked?"Synchronizing Google Sheet…":"Preparing Google Sheets workspace…"}</p>}
 {linked?<><OrderPersonEntry onEditorWidthChange={setEditorWidth} headerTools={<details className="entryGroupsDisclosure documentMore"><summary>Entry Groups</summary><OrderGroupPicker order={order} value={group} onChange={value=>requestAppNavigation(()=>{closeManagement();setManagementAction(undefined);onGroupChange(value);})} disabled={busy||setupOpen} allowNew/></details>} key={group} group={group} onGroupRecords={edit=>action("group-people",undefined,edit)} initialPersonId={managementPerson||initialPersonId} onEntryOpened={()=>{setManagementPerson(null);onEntryOpened?.();}} order={order} onPersonAction={openAction} busy={busy||setupOpen} canEdit={canEdit&&!setupOpen} onSave={edit=>action("save-person",edit)} onDelete={edit=>action("delete-person",edit)}/>{Boolean(state?.deletedPeople?.length)&&<details className="orderDeletedEntries"><summary>Deleted Entries ({state.deletedPeople!.length})</summary>{state.deletedPeople!.map(person=><p key={person.recordId}>{person.name} <button type="button" className="secondary" disabled={busy} onClick={()=>void action("restore-person",{recordId:person.recordId,changes:{},expected:{}})}>Restore Entry</button></p>)}</details>}</>:null}
 {!linked&&state&&!state.connection.connected&&<p role="status">The order’s Google Sheet becomes available after the owner authorizes Google.</p>}
 </div>}{managementOpen&&renderManagement&&<div className="phase2Scrim orderActionScrim"><section className="phase2Editor orderActionDialog" aria-busy={orderBusy||serviceBusy} role="dialog" aria-modal="true" aria-label={dialogTitle||(managementAction?.kind==="deliveries"?"Prepare Delivery":managementAction?.kind==="returns"?"Record Return":managementAction?.kind==="billing"?"Order Billing":managementAction?.kind==="people"?"Eligibility":managementAction?.kind==="delivery-history"?"Delivery History":managementAction?.kind==="movements"?"Record Movement":"Cases")} tabIndex={-1}><header className="orderActionDialogHead"><h2>{dialogTitle||(managementAction?.kind==="deliveries"?"Prepare Delivery":managementAction?.kind==="returns"?"Record Return":managementAction?.kind==="billing"?"Order Billing":managementAction?.kind==="people"?"Eligibility":managementAction?.kind==="delivery-history"?"Delivery History":"Cases")}</h2><button type="button" className="secondary" disabled={orderBusy||serviceBusy} onClick={()=>requestAppNavigation(closeManagement)}>Close</button></header>{renderManagement(id=>{requestAppNavigation(()=>{setManagementPerson(id||"new");closeManagement();requestAnimationFrame(()=>document.querySelector(".orderPeopleEntry")?.scrollIntoView({block:"start"}));});},managementAction,setDialogTitle,setServiceBusy)}</section></div>}</section></>;
}
