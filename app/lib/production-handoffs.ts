import { recordInOrderGroup, recordRuleIssues, specificationForRecord, measurementRequired, normalizeProductMeasurements, quantityForRecord, type SeikoOrder } from './order-domain';
import { packingQuantities } from './packing-label-model';

export type ProductionDemand = {
  key: string; orderId: string; orderNo: string; client: string; productId: string; product: string;
  variant: string; specifications: string; images?:{name:string;storageKey:string}[]; cuttingSignature: string; quantity: number; sourceQuantity:number; unresolved: boolean; sourceVersion: number; members:{recordId:string;quantity:number;delivered?:number}[];
};
export type ProductionAllocation = ProductionDemand & { quantity: number; lay: string; stack: string; issuedMembers?:{recordId:string;quantity:number}[] };
export type ProductionLay = { id: string; pattern: string; fabric: string; width: string; stretch: string; grain: string; direction: string; checks: string; confirmed: boolean };
export type ProductionEvent = { id: string; at: string; actor: string; allocationKey: string; operation: string; quantity: number; rejects: number; extras: number; reason: string };
export type ProductionHandoff = {
  id: string; number: string; name: string; status: 'Draft'|'Released'|'In progress'|'Closed'|'Cancelled';
  sourceGroups?:Record<string,string>; sourceMembers?:ProductionMemberSelection; archivedAt?:string; deletedAt?:string;
  notes?:string; showNotes?:boolean;
  saveFingerprint?:string;
  purpose: 'normal'|'rework'|'extra'|'reference'; reason: string; allocations: ProductionAllocation[]; lays: ProductionLay[];
  events: ProductionEvent[]; history: { at: string; actor: string; action: string }[]; createdAt: string;
};
export type ProductionLedger = { handoffs: ProductionHandoff[] };
/** Identity of the production content; names, versions and generated document IDs are not content. */
export function productionContentKey(handoff:ProductionHandoff){return JSON.stringify({purpose:handoff.purpose,notes:handoff.showNotes?handoff.notes||'':'',allocations:handoff.allocations.map(r=>({orderId:r.orderId,orderNo:r.orderNo,client:r.client,productId:r.productId,product:r.product,variant:r.variant,specifications:r.specifications,quantity:r.quantity,images:r.images||[],members:(r.issuedMembers||r.members||[]).map(m=>({recordId:m.recordId,quantity:m.quantity})).sort((a,b)=>a.recordId.localeCompare(b.recordId))})).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))});}
export type ProductionOrder = { order: SeikoOrder; version: number; productImages?:Record<string,{name:string;storageKey:string}[]> };
export type ProductionMemberSelection=Record<string,Record<string,string[]>>;
export function validProductionMembers(selection:ProductionMemberSelection|undefined,orders:ProductionOrder[]){
 if(selection===undefined)return true;
 if(!selection||typeof selection!=='object'||Array.isArray(selection)||Object.keys(selection).length>25)return false;
 let count=0;
 return Object.entries(selection).every(([orderId,products])=>{const order=orders.find(o=>o.order.orderId===orderId)?.order;if(!order||!products||typeof products!=='object'||Array.isArray(products))return false;const recordIds=new Set(order.records.map(r=>r.recordId));return Object.entries(products).every(([productId,ids])=>{const product=order.products.find(p=>p.id===productId);if(!product||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)return false;count+=ids.length;return count<=25000&&ids.every(id=>typeof id==='string'&&(product.quantityMode==='order_total'?id==='order'||id==='order-total':recordIds.has(id)));});});
}
const text = (value: unknown) => String(value ?? '').trim();
export const productionKey = (values: unknown[]) => JSON.stringify(values);
export function productionDemand(orders: ProductionOrder[],sourceGroups:Record<string,string>={},sourceMembers?:ProductionMemberSelection): ProductionDemand[] {
  const result = new Map<string, ProductionDemand>();
  for (const { order: raw, version, productImages } of orders) {
    if (raw.status === "Cancelled" || raw.archived || (raw as SeikoOrder & {deletedAt?:string}).deletedAt) continue;
    const order = normalizeProductMeasurements(raw), quantities = packingQuantities(order);
    const records = order.records.filter(record => recordInOrderGroup(order,record.recordId,sourceGroups[order.orderId]||"all") && !record.held && !order.fields.some(f=>/status|cancel/i.test(f.name)&&/^(cancelled|canceled|removed)$/i.test(String(record.values["field:"+f.id]||"").trim())) && !["cancelled","hold","awaiting"].includes(order.commerce?.people[record.recordId]?.state||""));
    for (const product of order.products.filter(item => item.name.trim())) {
      const selected=sourceMembers?.[order.orderId]?.[product.id];if(sourceMembers&&!selected)continue;
      const images=[...new Map([...productImages?.[product.id]||[],...product.specifications.flatMap(spec=>spec.attachments||[]).filter(file=>file.mimeType.startsWith('image/')&&file.storageKey.startsWith('shared:'))].map(file=>[file.storageKey,{name:file.name,storageKey:file.storageKey}])).values()];
      if(product.quantityMode==='order_total'&&!recordInOrderGroup(order,'order-total',sourceGroups[order.orderId]||'all'))continue;
      const measurements = order.measurements.filter(item => item.appliesTo.includes(product.id) && item.name.trim());
      const rows = product.quantityMode === 'order_total' ? [{ recordId: 'order-total', personId: '', values: {} as Record<string,string|number> }] : records;
      rows.forEach((record, index) => {
        if(selected&&!selected.includes(record.recordId)&&!(record.recordId==='order-total'&&selected.includes('order')))return;
        const blankRecord = !Object.keys(record.values).some(key => /^(measurement:|spec:)/.test(key) && text(record.values[key]));
        const quantity = product.quantityMode === 'order_total' ? product.orderTotal : blankRecord ? quantityForRecord(product, record, index === 0) : quantities.get(record.recordId)?.[product.id] || 0;
        if (!Number.isFinite(quantity) || quantity <= 0) return;
        const standardSize=order.commerce?.people[record.recordId]?.readySize?.trim();
        const expectedMeasurements=measurements.filter(m=>!m.requiredWhen?.conditions?.length||measurementRequired(m,record));
        const values = measurements.map(item => ({ name: item.name, value: text(record.values[`measurement:${item.id}:product:${product.id}`]), required: measurementRequired(item,record) }));
        let unresolved = recordRuleIssues({...order,products:[{...product,specifications:product.specifications.filter(spec=>spec.role!=='asset')}],measurements},record).length>0 || product.quantityMode!=="order_total"&&order.fields.some(f=>f.required&&!text(record.values["field:"+f.id])) || !Number.isSafeInteger(quantity) || quantity > 100000 || product.quantityMode !== 'order_total' && expectedMeasurements.length > 0 && !standardSize && (values.filter(item=>expectedMeasurements.some(m=>m.name===item.name)).every(item => !item.value) || values.some(item => item.required && !item.value));
        const specs = product.specifications.map(spec => {
          const value = /size/i.test(spec.name)&&standardSize?standardSize:specificationForRecord(spec,record);
          if (spec.role!=='asset' && spec.required && !text(value)) unresolved = true;
          return { name: spec.name, role:spec.role, value: spec.role==='asset'&&!text(value)?'Pending':text(value) };
        });
        const variant = values.filter(item => item.value).map(item => `${item.name}: ${item.value}`).join(' / ') || (standardSize?`Standard size: ${standardSize}`:measurements.length ? 'Measurements not entered' : 'No measurements required');
        const cuttingSignature=specs.filter(item=>(item.role==='pattern'||item.role==='attribute')&&item.value).map(item=>`${item.name}: ${item.value}`).sort().join(' / ');
        const specifications = specs.filter(item => item.value).map(item => `${item.name}: ${item.value}`).join(' · ');
        // Product IDs and order IDs keep allocations separate even when cutting descriptions match.
        const key = productionKey([order.orderId, product.id, variant, specifications, unresolved]);
        const previous = result.get(key);
        const delivered=Math.min(quantity,(order.commerce?.deliveries||[]).filter(d=>d.recordId===(record.recordId==='order-total'?'order':record.recordId)&&d.productId===product.id&&d.kind==='delivery').reduce((n,d)=>n+d.quantity,0));
        if (previous) { previous.quantity += quantity; previous.members.push({recordId:record.recordId,quantity,...(delivered?{delivered}:{})}); }
        else result.set(key, { key, orderId: order.orderId, orderNo: order.details.orderNo, client: order.details.clientName, productId: product.id, product: product.name.trim(), variant, specifications, ...(images.length?{images}:{}), cuttingSignature, quantity, sourceQuantity:quantity, unresolved, sourceVersion: version, members:[{recordId:record.recordId,quantity,...(delivered?{delivered}:{})}] });
      });
    }
  }
  return [...result.values()].map(row=>({...row,sourceQuantity:row.quantity})).sort((a,b) => a.product.localeCompare(b.product) || a.variant.localeCompare(b.variant, undefined, {numeric:true}) || a.orderNo.localeCompare(b.orderNo));
}
function claimedMembers(row:ProductionAllocation) {
  if(row.issuedMembers)return row.issuedMembers;
  let remaining=row.quantity;
  return row.members.map(member=>{const quantity=Math.min(member.quantity,remaining);remaining-=quantity;return {recordId:member.recordId,quantity};});
}
export function issuedQuantity(ledger: ProductionLedger, demand: ProductionDemand|string, exceptId = '') {
  return ledger.handoffs.filter(item => item.id !== exceptId && item.status !== 'Draft' && item.status !== 'Cancelled' && item.purpose === 'normal').reduce((sum,item) => sum + item.allocations.reduce((n,row)=>{
    if(typeof demand==='string')return n+(row.key===demand?row.quantity:0);
    if(row.orderId!==demand.orderId||row.productId!==demand.productId)return n;
    return n+claimedMembers(row).filter(member=>demand.members.some(current=>current.recordId===member.recordId)).reduce((total,member)=>total+member.quantity,0);
  },0),0);
}
export function reserveMembers(handoff:ProductionHandoff, ledger:ProductionLedger, demand:ProductionDemand[]) {
  for(const row of handoff.allocations){
    const current=demand.find(item=>item.key===row.key)!;let remaining=row.quantity;
    row.issuedMembers=current.members.map(member=>{
      const used=Math.max(member.delivered||0,issuedQuantity(ledger,{...current,members:[member]},handoff.id));
      const quantity=handoff.purpose==='normal'?Math.min(Math.max(0,member.quantity-used),remaining):remaining;
      remaining-=quantity;return {recordId:member.recordId,quantity};
    }).filter(member=>member.quantity>0);
    if(remaining>0)throw new Error('Some source records have already been issued, even if their size or colour changed.');
  }
}
export function cuttingGroups(allocations: ProductionAllocation[],lays:ProductionLay[]=[],sizeSummary=false) {
  const groups = new Map<string,{product:string;variant:string;quantity:number;allocations:ProductionAllocation[]}>();
  for (const row of allocations) {
    const confirmedLay=lays.find(lay=>lay.id===row.lay&&lay.confirmed&&text(lay.pattern)&&text(row.stack));
    const key = productionKey([row.product.toLocaleLowerCase(), row.variant, sizeSummary?"size-summary":confirmedLay?[confirmedLay.id,row.stack]:row.cuttingSignature]);
    const group = groups.get(key) || {product:row.product,variant:row.variant,quantity:0,allocations:[]};
    group.quantity += row.quantity; group.allocations.push(row); groups.set(key,group);
  }
  return [...groups.values()];
}
export function validateRelease(handoff: ProductionHandoff, ledger: ProductionLedger, demand: ProductionDemand[]) {
  if(handoff.purpose==='reference')throw new Error('Reference sheets cannot be issued. Use a production handoff for new work.');
  if (!handoff.name.trim() || !handoff.allocations.length) throw new Error('Name the handoff and select at least one quantity.');
  if (!['normal','rework','extra'].includes(handoff.purpose)) throw new Error('Choose a valid handoff purpose.');
  if (handoff.purpose !== 'normal' && !handoff.reason.trim()) throw new Error('Explain the authorised extra production or rework.');
  const seen = new Set<string>();
  for (const row of handoff.allocations) {
    if (seen.has(row.key) || !Number.isSafeInteger(row.quantity) || row.quantity <= 0 || row.quantity > 100000) throw new Error('Every allocation must have a unique identity and a positive whole quantity.');
    seen.add(row.key);
    const current = demand.find(item => item.key === row.key);
    if (!current || current.unresolved || current.sourceVersion !== row.sourceVersion) throw new Error('A source order changed or needs details. Refresh demand and review the handoff.');
    if (handoff.purpose === 'normal' && row.quantity > productionRemaining(ledger,current,handoff.id)) throw new Error('These quantities have already been issued or exceed current order demand.');
    if (row.lay && !handoff.lays.some(lay => lay.id === row.lay)) throw new Error('Choose an existing cutting lay.');
  }
  for (const lay of handoff.lays) {
    if (!handoff.allocations.some(row => row.lay === lay.id)) continue;
    if (!lay.confirmed || !text(lay.pattern)) throw new Error('Confirm pattern and fabric compatibility for every planned lay.');
    const rows = handoff.allocations.filter(row => row.lay === lay.id);
    if (rows.some(row => !row.stack.trim())) throw new Error('Name a fabric / colour stack for each allocation in a lay.');
  }
}
export function completedQuantity(handoff: ProductionHandoff, key: string, operation: string) {
  return handoff.events.filter(event => event.allocationKey === key && event.operation.trim().toLocaleLowerCase() === operation.trim().toLocaleLowerCase()).reduce((sum,event) => sum + event.quantity,0);
}

export function processedQuantity(handoff:ProductionHandoff,key:string,operation:string){return handoff.events.filter(event=>event.allocationKey===key&&event.operation.trim().toLocaleLowerCase()===operation.trim().toLocaleLowerCase()).reduce((sum,event)=>sum+event.quantity+event.rejects,0);}
/** Refresh unchanged size identities without discarding the user's partial quantities. */
export function refreshDraftSources(draft:ProductionHandoff,demand:ProductionDemand[]):ProductionHandoff{return draft.purpose==='reference'?draft:{...draft,allocations:draft.allocations.map(row=>{const current=demand.find(item=>item.key===row.key);return current?{...current,quantity:row.quantity,lay:row.lay,stack:row.stack}:row;})};}

/** Display sections only: source allocations stay unchanged. */
export type CuttingGrouping="specifications"|"size"|"stack";
export function cuttingSections(allocations:ProductionAllocation[],groupBy:CuttingGrouping="specifications",lays:ProductionLay[]=[]){
 const sections=new Map<string,ProductionAllocation[]>();
 for(const row of allocations){const key=groupBy==="specifications"?row.specifications:groupBy==="stack"?productionKey([row.lay,row.stack]):"";const rows=sections.get(key)||[];rows.push(row);sections.set(key,rows);}
 const compare=new Intl.Collator(undefined,{numeric:true,sensitivity:"base"}).compare;
 return [...sections].map(([key,rows])=>{const first=rows[0],lay=lays.find(item=>item.id===first.lay);const label=groupBy==="stack"?(lay?[lay.id,lay.pattern,first.stack||"Stack not named"].filter(Boolean).join(" · "):"Unassigned cutting plan"):key;const details=groupBy==="stack"&&lay?(["fabric","width","stretch","grain","direction","checks"] as const).filter(key=>text(lay[key])).map(key=>`${({fabric:"Fabric",width:"Width",stretch:"Stretch",grain:"Grain",direction:"Direction",checks:"Checks"})[key]}: ${lay[key]}`).join(" · "):"";return {key,label,details,specifications:groupBy==="specifications"?key:"",quantity:rows.reduce((n,row)=>n+row.quantity,0),allocations:[...rows].sort((a,b)=>compare(a.variant,b.variant)||compare(a.orderNo,b.orderNo))};}).sort((a,b)=>compare(a.label,b.label));
}

/** Issued work and recorded deliveries overlap; count their per-person maximum once. Returns do not undo prior production. */
export function productionRemaining(ledger:ProductionLedger,demand:ProductionDemand,exceptId=""){
 return demand.members.reduce((n,member)=>n+Math.max(0,member.quantity-Math.max(member.delivered||0,issuedQuantity(ledger,{...demand,members:[member]},exceptId))),0);
}

export { validOrderGroup } from './order-domain';

/** Explicit document-only lines never claim or update student/order quantities. */
export function referenceAllocations(lines:{orderId:string;product:string;variant:string;quantity:number;specifications?:string}[],orders:ProductionOrder[]):ProductionAllocation[]{
 if(!Array.isArray(lines)||!lines.length||lines.length>3000)throw Error('Enter between 1 and 3,000 reference lines.');
 const result=new Map<string,ProductionAllocation>();
 for(const line of lines){
  const source=orders.find(item=>item.order.orderId===line.orderId);
  const product=source?.order.products.find(item=>typeof line.product==='string'&&item.name.trim().toLowerCase()===line.product.trim().toLowerCase());
  if(!source||!product||typeof line.variant!=='string'||!line.variant.trim()||line.variant.length>500||typeof line.specifications!=='undefined'&&(typeof line.specifications!=='string'||line.specifications.length>2000)||!Number.isSafeInteger(line.quantity)||line.quantity<=0||line.quantity>100000)throw Error('Check the order, product, measurements and positive whole quantity on every reference line.');
  const variant=line.variant.trim(),specifications=(line.specifications||'').trim();
  const key=productionKey(['reference',source.order.orderId,product.id,variant,specifications]);
  const previous=result.get(key),quantity=(previous?.quantity||0)+line.quantity;
  if(quantity>100000)throw Error('A reference size cannot exceed 100,000 pieces.');
  result.set(key,{key,orderId:source.order.orderId,orderNo:source.order.details.orderNo,client:source.order.details.clientName,productId:product.id,product:product.name.trim(),variant,specifications,cuttingSignature:specifications,quantity,sourceQuantity:0,unresolved:false,sourceVersion:source.version,members:[],lay:'',stack:''});
 }
 return [...result.values()];
}
export function parseReferenceLines(value:string,order:ProductionOrder):ProductionAllocation[]{
 const lines=value.split(/\r?\n/).filter(line=>line.trim()).map((line,index)=>{
  const parts=line.split('|').map(part=>part.trim());
  if(parts.length<3||parts.length>4||!/^\d+$/.test(parts[2]))throw Error(`Line ${index+1}: use Product | Measurements | Qty | Specifications (optional).`);
  return {orderId:order.order.orderId,product:parts[0],variant:parts[1],quantity:Number(parts[2]),specifications:parts[3]||''};
 });
 return referenceAllocations(lines,[order]);
}

/** Presentation diagnostics compare cutting facts, never unrelated order revisions. */
export function productionSourceChanges(handoff:ProductionHandoff,demand:ProductionDemand[]){
 if(handoff.purpose==='reference')return [];
 const members=(values:ProductionDemand['members'])=>JSON.stringify((values||[]).map(value=>[value.recordId,value.quantity]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
 return handoff.allocations.flatMap(row=>{const current=demand.find(item=>item.key===row.key),reasons:string[]=[];
 if(!current)reasons.push('No Longer in Current Demand');else{if(row.sourceQuantity!==undefined&&current.quantity!==row.sourceQuantity)reasons.push('Quantity Changed');if(current.specifications!==row.specifications||current.variant!==row.variant)reasons.push('Specifications Changed');if(members(current.members)!==members(row.members))reasons.push('People Changed');}
 return reasons.length?[{row,current,reasons}]:[];
 });
}
