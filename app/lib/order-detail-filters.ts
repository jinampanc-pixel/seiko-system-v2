import { predicateState, quantityForRecord, specificationForRecord, type SeikoOrder } from './order-domain';

export type DetailFilter = { id:string; field:string; operator:'is'|'contains'|'gte'|'lte'; value:string };
export type FilterField = { key:string; label:string; values:string[]; numeric?:boolean };
const clean=(value:unknown)=>String(value??'').trim().toLocaleLowerCase();
const key=(kind:string,name:string)=>kind+':'+clean(name);
export function detailFilterFields(orders:SeikoOrder[],money=false):FilterField[]{
 const fields=new Map<string,FilterField>();
 const add=(k:string,label:string,values:unknown[],numeric=false)=>{const prior=fields.get(k);fields.set(k,{key:k,label,numeric,values:[...new Set([...(prior?.values||[]),...values.filter(v=>v!==undefined&&v!==null).map(String).filter(v=>v.trim())])].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}))});};
 add('product','Product',orders.flatMap(o=>o.products.map(p=>p.name)));add('quantity','Product Quantity',[],true);
 for(const o of orders){
  for(const f of o.fields)add(key('person',f.name),'Person · '+f.name,[...(f.options||[]),...o.records.map(r=>r.values['field:'+f.id]??'')]);
  for(const m of o.measurements)add(key('measurement',m.name),'Measurement · '+m.name,o.records.flatMap(r=>m.appliesTo.map(id=>r.values[m.shared?'measurement:'+m.id+':shared':'measurement:'+m.id+':product:'+id]??'')));
  for(const p of o.products)for(const s of p.specifications.filter(s=>s.role!=='asset'))add(key('spec',s.name),'Specification · '+s.name,[s.defaultValue,...o.records.map(r=>specificationForRecord(s,r))]);
  if(money&&o.commerce?.rules.length){add('price:name','Pricing · Rule',o.commerce?.rules.map(r=>r.name)||[]);add('price:rate','Pricing · Rate',o.commerce?.rules.map(r=>r.rate)||[],true);add('price:basis','Pricing · Basis',o.commerce.rules.map(r=>r.mode==='fixed'?'Fixed':r.mode==='product'?'Per Garment':r.packageCharge==='set'?'Per Set':'Per Person'));}
 }
 return [...fields.values()];
}
function compare(value:unknown,f:DetailFilter){const a=clean(value),b=clean(f.value);if(!b)return true;if(f.operator==='contains')return a.includes(b);if(f.operator==='gte'||f.operator==='lte'){if(!a||!Number.isFinite(Number(a))||!Number.isFinite(Number(b)))return false;return f.operator==='gte'?Number(a)>=Number(b):Number(a)<=Number(b);}return a===b;}
function everyField(filters:DetailFilter[],matches:(f:DetailFilter)=>boolean){return [...new Set(filters.map(f=>f.field))].every(field=>filters.filter(f=>f.field===field).some(matches));}
export function matchingOrderDetails(order:SeikoOrder,filters:DetailFilter[],includeRows=false){
 const active=filters.filter(f=>f.field&&f.value.trim());
 if(!active.length&&!includeRows)return {matches:true,recordIds:new Set(order.records.map(r=>r.recordId)),rows:[],quantity:0};
 const person=active.filter(f=>f.field.startsWith('person:')),garment=active.filter(f=>['product','quantity'].includes(f.field)||/^(measurement|spec):/.test(f.field)),prices=active.filter(f=>f.field.startsWith('price:'));
 const rows:{recordId:string;productId:string;product:string;quantity:number;measurements:string;specifications:string}[]=[];
 const records=order.records.concat(order.products.some(p=>p.quantityMode==='order_total')?[{recordId:'order',personId:'',values:{}}]:[]);
 for(const r of records){
  if(!everyField(person,f=>order.fields.some(field=>key('person',field.name)===f.field&&compare(r.values['field:'+field.id],f))))continue;
  for(const p of order.products){
   if((r.recordId==='order')!==(p.quantityMode==='order_total'))continue;
   const quantity=quantityForRecord(p,r,r.recordId==='order');if(quantity<=0)continue;
   if(!everyField(garment,f=>f.field==='product'?compare(p.name,f):f.field==='quantity'?compare(quantity,f):f.field.startsWith('spec:')?p.specifications.some(s=>key('spec',s.name)===f.field&&compare(specificationForRecord(s,r),f)):order.measurements.some(m=>m.appliesTo.includes(p.id)&&key('measurement',m.name)===f.field&&compare(r.values[m.shared?'measurement:'+m.id+':shared':'measurement:'+m.id+':product:'+p.id],f))))continue;
   // All pricing criteria must refer to one applicable rule covering this garment.
   if(prices.length&&!order.commerce?.rules.some(rule=>predicateState(rule,r,rule.fieldId)==='match'&&(rule.mode==='fixed'||rule.contents.some(c=>[c.productId,...c.alternatives||[]].includes(p.id)))&&everyField(prices,f=>compare(f.field==='price:name'?rule.name:f.field==='price:rate'?(order.commerce?.people[r.recordId]?.rateOverrides?.[rule.id]??rule.rate):rule.mode==='fixed'?'Fixed':rule.mode==='product'?'Per Garment':rule.packageCharge==='set'?'Per Set':'Per Person',f))))continue;
   rows.push({recordId:r.recordId,productId:p.id,product:p.name,quantity,measurements:order.measurements.filter(m=>m.appliesTo.includes(p.id)).map(m=>{const value=r.values[m.shared?'measurement:'+m.id+':shared':'measurement:'+m.id+':product:'+p.id];return value!==undefined&&String(value).trim()?m.name+': '+value:'';}).filter(Boolean).join(' / '),specifications:p.specifications.filter(s=>s.role!=='asset').map(s=>{const v=specificationForRecord(s,r);return v?s.name+': '+v:'';}).filter(Boolean).join(' / ')});
  }
 }
 // Person-only filters also find people awaiting their garment assignment.
 const recordIds=new Set(garment.length||prices.length?rows.map(r=>r.recordId):order.records.filter(r=>everyField(person,f=>order.fields.some(field=>key('person',field.name)===f.field&&compare(r.values['field:'+field.id],f)))).map(r=>r.recordId));
 return {matches:!active.length||recordIds.size>0||rows.length>0,recordIds,rows,quantity:rows.reduce((n,r)=>n+r.quantity,0)};
}
