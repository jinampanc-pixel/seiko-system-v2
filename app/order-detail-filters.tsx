"use client";
import {useMemo,useState,type ReactNode} from 'react';
import {useAccess} from './access-control';
import {detailFilterFields,matchingOrderDetails,type DetailFilter,type FilterField} from './lib/order-detail-filters';
import type {SeikoOrder} from './lib/order-domain';
import './order-detail-filters.css';
export function OrderDetailFilters({orders,scope=orders,value,onChange,orderControls}:{orders:SeikoOrder[];scope?:SeikoOrder[];orderControls?:ReactNode;value:DetailFilter[];onChange:(value:DetailFilter[])=>void}){
 const {can}=useAccess(),[open,setOpen]=useState(false);
 const products=useMemo(()=>value.filter(f=>f.field==='product').map(f=>f.value),[value]);
 const scopedDefinitions=useMemo(()=>orders.map(o=>({...o,products:products.length?o.products.filter(p=>products.includes(p.name)):o.products,measurements:o.measurements.filter(m=>!products.length||m.appliesTo.some(id=>o.products.some(p=>p.id===id&&products.includes(p.name))))})),[orders,products]);
 const fields=useMemo(()=>open?detailFilterFields(scopedDefinitions,can('financials.view')):[],[scopedDefinitions,can,open]);
 const garmentNames=useMemo(()=>[...new Set(orders.flatMap(o=>o.products.map(p=>p.name).filter(Boolean)))].sort((a,b)=>a.localeCompare(b)),[orders]);
 const results=useMemo(()=>open?scope.map(o=>matchingOrderDetails(o,value,true)):[],[scope,value,open]);
 const totals=new Map<string,number>();for(const result of results)for(const row of result.rows)totals.set(row.product,(totals.get(row.product)||0)+row.quantity);
 const set=(field:string,next:string)=>onChange([...value.filter(f=>f.field!==field),...(next?[{id:field,field,operator:'is' as const,value:next}]:[])]);
 const select=(field:FilterField)=><label key={field.key}>{field.label.replace(/^(Person|Measurement|Specification|Pricing) · /,'')}<select aria-label={'Filter '+field.label.replace(/^(Person|Measurement|Specification|Pricing) · /,'')} value={value.find(f=>f.field===field.key)?.value||''} onChange={e=>set(field.key,e.target.value)}><option value="">All</option>{field.values.map(v=><option key={v} value={v}>{v}</option>)}</select></label>;
 const toggleProduct=(name:string,checked:boolean)=>{const next=checked?[...products,name]:products.filter(p=>p!==name);onChange([...value.filter(f=>f.field!=='product'&&!/^(spec|measurement):/.test(f.field)),...next.map(v=>({id:'product:'+v,field:'product',operator:'is' as const,value:v}))]);};
 return <details className="orderDetailFilters" data-native-order-filters onToggle={e=>setOpen(e.currentTarget.open)}><summary>Filters{value.length?' · '+value.length:''}</summary><div className="orderDetailFilterBody">
  {open&&<div className="orderFacetTotals" aria-live="polite">{can('production.manage')&&<button type="button" className="primary" disabled={!totals.size||scope.length>25} onClick={()=>{const selected:Record<string,Record<string,string[]>>={};scope.forEach((order,i)=>{for(const row of results[i].rows){const products=selected[order.orderId]??={};const people=products[row.productId]??=[];if(!people.includes(row.recordId))people.push(row.recordId);}});window.dispatchEvent(new CustomEvent("seiko:production-filtered",{detail:selected}));}}>Create Handoff</button>}<strong>{scope.length} Orders · {results.reduce((n,r)=>n+r.recordIds.size,0)} People · {results.reduce((n,r)=>n+r.quantity,0)} Assigned Pieces</strong><table><thead><tr><th>Garment</th><th>Qty</th></tr></thead><tbody>{[...totals].map(([name,quantity])=><tr key={name}><td>{name}</td><td>{quantity}</td></tr>)}</tbody></table>{!totals.size&&<span>No Matching Garments</span>}</div>}
  <fieldset><legend>Garments</legend><div className="orderGarmentChoices">{garmentNames.map(name=><label key={name}><input type="checkbox" aria-label={'Filter Garment '+name} checked={products.includes(name)} onChange={e=>toggleProduct(name,e.target.checked)}/>{name}</label>)}</div><details className="orderFacetSection"><summary>Garment Details</summary><div className="orderFacetGrid">{fields.filter(f=>/^(spec|measurement):/.test(f.key)).map(select)}</div></details></fieldset>
  <details className="orderFacetSection"><summary>Person Details</summary><div className="orderFacetGrid">{fields.filter(f=>f.key.startsWith('person:')).map(select)}</div></details>
  {orderControls&&<details className="orderFacetSection"><summary>Order Details</summary><div className="orderFacetGrid">{orderControls}</div></details>}
  {can('financials.view')&&fields.some(f=>f.key.startsWith('price:')&&f.values.length>0)&&<details className="orderFacetSection"><summary>Pricing Details</summary><div className="orderFacetGrid">{fields.filter(f=>f.key.startsWith('price:')).map(select)}</div></details>}
  {value.length>0&&<button type="button" className="secondary" onClick={()=>onChange([])}>Clear Filters</button>}

 </div></details>;
}
