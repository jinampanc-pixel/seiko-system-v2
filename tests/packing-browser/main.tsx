import "../../app/dismissible-message.css";
import { DismissibleMessage } from "../../app/dismissible-message";
import "../../app/globals.css";
import "../../app/logo-fixes.css";
import "../../app/label-designer.css";
import "../../app/label-designer-polish.css";
import "../../app/label-production-ready.css";
import "../../app/label-finalization.css";
import "../../app/label-no-order.css";
import "../../app/label-records.css";
import "../../app/production.css";
import "../../app/integrated-theme.css";
import "../../app/orders.css";
import "../../app/order-enhancements.css";
import "../../app/workspace-grid.css";
import "../../app/app-ui-system.css";
import "../../app/ui-regression-fixes.css";
import "../../app/order-setup-polish.css";
import "../../app/order-compact-ux.css";
import "../../app/brand-header-final.css";
import "../../app/label-flow-polish.css";
import "../../app/label-controls.css";
import "../../app/label-print-safety.css";
import "../../app/global-navigation.css";
import "../../app/control-consistency.css";
import "../../app/access-control.css";
import "../../app/modern-auth.css";
import "../../app/jinam-shell.css";
import "../../app/channel-connections.css";
import "../../app/meth-commerce-settings.css";
import "../../app/seiko-meth.css";
import "../../app/veyn-app.css";
import "../../app/veyn-functional.css";
import "../../app/phase1-visual.css";
import "../../app/seiko-phase1.css";
import "../../app/seiko-phase2.css";
import "../../app/seiko-stage2-safe.css";
import "../../app/seiko-workspace-label-final.css";
import "../../app/seiko-list-center-enhancements.css";
import "../../app/seiko-refinement.css";
import "../../app/seiko-operational-ux.css";
import "../../app/seiko-interface-fixes.css";
import "../../app/packing-workspace-audit.css";
import "../../app/packing-workflow-final.css";
import "../../app/seiko-stable.css";
import { useState } from "react";
import { LabelDesigner } from "../../app/label-designer";
import { LabelLauncher } from "../../app/page";
import { SavedLabelWorkspace } from "../../app/saved-label-workspace";
import { SharedLabelStorage } from "../../app/shared-label-storage";
import { AccessProvider } from "../../app/access-control";
import { Orders } from "../../app/orders";
import { OrderSetupPolish } from "../../app/order-setup-polish";
import { OrderSetupFinalize } from "../../app/order-setup-finalize";
import { OrderCompactUx } from "../../app/order-compact-ux";
import { createRoot } from "react-dom/client";
import { PackingPersonLabelDesigner } from "../../app/packing-person-label-designer";
import {appPrompt,appNotice} from "../../app/app-confirm";
import {LabelCreateDialog} from "../../app/label-create-dialog";
import SavedLabelPrintPage from "../../app/labels/print/page";
import CreateLabelsPage from "../../app/labels/create/page";
import { LabelFinalization } from "../../app/label-finalization";
import fixture from "../../tests/fixtures/packing-quantity-regression.json";
import type { SeikoOrder } from "../../app/lib/order-domain";
const order = {
  orderId:"quantity-regression",status:"Active",archived:false,
  details:{orderNo:"2026-09-001",clientName:"Packing label validation",clientType:"School / Institution"},
  products:fixture.products.map(name=>({id:name,name,quantityMode:"per_person",defaultQuantity:0,orderTotal:0,quantityGroupRules:[],specifications:[]})),
  fields:[{id:"name",name:"Name",type:"text",options:[],required:false},{id:"class",name:"Class",type:"text",options:[],required:false},{id:"gender",name:"Gender",type:"text",options:[],required:false}],measurements:[],
  records:fixture.quantities.map((row,index)=>({recordId:`person-${index}`,personId:`P-${index}`,values:Object.fromEntries([["field:name",`Person ${index+1}`],["field:class",index % 3 === 0 ? "12 Art" : "6"],["field:gender","Sample"],...fixture.products.map((id,i)=>[`product:${id}:qty`,row[i]])])})),revisions:[],updatedAt:""
};
if (new URLSearchParams(location.search).has("selection")) order.records = Array.from({length: 50}, (_, index) => ({recordId:`person-${index}`,personId:`P-${index}`,values:Object.fromEntries([["field:name",`Person ${index+1}`],["field:class", index < 42 ? "3" : index < 44 ? "BV" : index === 44 ? "8A" : "13"],["field:gender",index % 2 ? "Female" : "Male"],...fixture.products.map(id => [`product:${id}:qty`,1])])}));
const multi = new URLSearchParams(location.search).has("multi");
const secondOrder = structuredClone(order);
secondOrder.orderId="another-order";secondOrder.details.orderNo="TEST-B";secondOrder.details.clientName="Factory B";
secondOrder.fields=secondOrder.fields.map(field => ({...field,id:`other-${field.id}`}));
secondOrder.records=secondOrder.records.slice(0,2).map((record,index)=>({...record,values:Object.fromEntries(Object.entries(record.values).map(([key,value])=>[key.startsWith("field:")?`field:other-${key.slice(6)}`:key,key==="field:name"?`Worker B${index+1}`:value]))}));
const labelOrders=multi?[order as unknown as SeikoOrder,secondOrder as unknown as SeikoOrder]:[order as unknown as SeikoOrder];
window.print=()=>{(window as Window & { printCalls?: number }).printCalls=((window as Window & { printCalls?: number }).printCalls||0)+1;};
if (!new URLSearchParams(location.search).has("orders")) localStorage.setItem("jinam:seiko:orders-v1", JSON.stringify(labelOrders));
function CenterTest() { const [selected,setSelected]=useState<SeikoOrder | null>(null); return selected ? <SavedLabelWorkspace businessId="seiko" order={selected} onBack={()=>setSelected(null)}/> : <LabelLauncher businessId="seiko" onOpen={order=>setSelected(order)} onOpenOrders={()=>{}}/>; }
function MessageTest(){const [answer,setAnswer]=useState<string|null>("pending");const [message,setMessage]=useState("Save pending: network unavailable");const [count,setCount]=useState(0);return <><DismissibleMessage>{message}<button onClick={()=>setCount(count+1)}>Retry Save</button></DismissibleMessage><output>{count}</output><button onClick={()=>setMessage("Another error")}>New Error</button><button onClick={async()=>setAnswer(await appPrompt("Name"))}>Ask Value</button><span data-prompt-result>{answer}</span><button onClick={()=>void appNotice("Warning")}>Show Notice</button></>;}
function LabelDialogTest(){return <AccessProvider><LabelCreateDialog/><button onClick={()=>{const task=JSON.parse(localStorage.getItem("jinam:seiko:labels:tasks-v1")||"[]").find((task:{recordKind?:string})=>task.recordKind!=="print");sessionStorage.setItem("jinam:seiko:labels:open-task",task.id);window.dispatchEvent(new CustomEvent("jinam:create-labels",{detail:{businessId:"seiko",orderId:task.orderId,taskId:task.id,purpose:"packing"}}));}}>Open Saved Label Dialog</button></AccessProvider>;}
const surface = (new URLSearchParams(location.search).has("dialog") ? <LabelDialogTest/> : new URLSearchParams(location.search).has("messages") ? <MessageTest/> : new URLSearchParams(location.search).has("items") ? <LabelDesigner businessId="seiko" order={order as unknown as SeikoOrder} sourceOrders={labelOrders} initialPurpose="production" initialSourceMode="person_product" canManageSizes={false}/> : new URLSearchParams(location.search).has("label-orders") ? <><CreateLabelsPage/><LabelFinalization/></> : new URLSearchParams(location.search).has("center") ? <CenterTest/> : new URLSearchParams(location.search).has("orders") ? <AccessProvider><Orders businessId="seiko"/><OrderSetupPolish/><OrderSetupFinalize/><OrderCompactUx/></AccessProvider> : new URLSearchParams(location.search).has("task") ? <SavedLabelPrintPage/> : <div className="businessAppShell"><main className="businessAppMain"><PackingPersonLabelDesigner businessId="seiko" order={order as unknown as SeikoOrder} sourceOrders={labelOrders} canManageSizes={false}/></main></div> );
createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("shared") ? <SharedLabelStorage business="seiko" enabled>{surface}</SharedLabelStorage> : surface);
