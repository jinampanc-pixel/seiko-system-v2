import type { SheetColumn } from './order-sheet-model';
import { quantityForRecord, ruleConditions, predicateState, type SeikoOrder } from './order-domain';
export function missingEntryGroups(order:SeikoOrder,values:Record<string,string|number>){
 const record={recordId:'entry',personId:'',values},ids=new Set<string>();
 for(const p of order.products){if(p.recipientWhen){const state=predicateState(p.recipientWhen,record);if(state!=='match'){if(state==='pending')for(const c of ruleConditions(p.recipientWhen))ids.add(c.fieldId.replace(/^field:/,''));continue;}}const rules=[...(p.quantityMode==='by_group'?p.quantityGroupRules.map(rule=>({rule,field:p.quantityGroupFieldId})):[]),...(quantityForRecord(p,record)>0?p.specifications.filter(s=>s.mode==='by_group'&&!String(values['spec:'+s.id+':override']??'').trim()).flatMap(s=>s.groupRules.map(rule=>({rule,field:s.groupFieldId}))):[])];for(const {rule,field}of rules)if(predicateState(rule,record,field)==='pending')for(const c of ruleConditions(rule,field))ids.add(c.fieldId.replace(/^field:/,''));}
 return order.fields.filter(f=>ids.has(f.id)&&!String(values['field:'+f.id]??'').trim());
}
/** Label slots align equivalent headings while each cell retains its own stable field ID. */
export function measurementEntryGrid(columns:SheetColumn[],groups:[string,string][]){const headings:string[]=[];const rows=groups.map(([id,label])=>{const seen=new Map<string,number>(),cells=new Map<string,SheetColumn>();for(const c of columns.filter(c=>c.groupId===id&&!c.id.endsWith(':assigned_qty'))){const n=(seen.get(c.label)||0)+1;seen.set(c.label,n);const key=c.label+(n>1?' ('+n+')':'');cells.set(key,c);if(!headings.includes(key))headings.push(key);}return {id,label,cells};});return {headings,rows};}

/** Place a formerly shared column under its only remaining product without changing its stored key. */
export function entryDisplayColumns(order:SeikoOrder,columns:SheetColumn[]):SheetColumn[]{
 const displayed=columns.flatMap(column=>{const m=order.measurements.find(m=>column.id.startsWith('measurement:'+m.id+':'));if(!m)return [column];const products=order.products.filter(p=>m.appliesTo.includes(p.id));if(!products.length)return [];if(m.shared&&products.length===1)return [{...column,groupId:'product:'+products[0].id,groupLabel:products[0].name}];if(m.shared)return [{...column,groupLabel:'Shared: '+products.map(p=>p.name).join(', ')}];return [column];});
 // A shared measurement may be displayed under one product, but must never
 // promote that product ahead of the order's configured garment sequence.
 const originalGroups=[...new Set(displayed.map(c=>c.groupId))],productRanks=new Map(order.products.map((p,index)=>['product:'+p.id,index]));
 const products=originalGroups.filter(id=>id.startsWith('product:')).sort((a,b)=>(productRanks.get(a)??order.products.length)-(productRanks.get(b)??order.products.length));
 let productIndex=0;
 // Keep genuinely shared/body-field groups in their existing keyboard positions.
 const groupIds=originalGroups.map(id=>id.startsWith('product:')?products[productIndex++]:id);
 const ranks=new Map(groupIds.map((id,index)=>[id,index]));
 return displayed.sort((a,b)=>ranks.get(a.groupId)!-ranks.get(b.groupId)!);
}
