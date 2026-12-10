"use client";
import { DismissibleMessage } from "./dismissible-message";

import { useMemo, useState } from 'react';
import type { SeikoOrder } from './lib/order-domain';
import type { PriceUnit } from './lib/order-commerce';
import { appendBriefLines, briefGroupingOptions, briefPriceGroups, briefProductGroups, missingDraftLines, orderBrief } from './lib/invoice-order-brief';
import { formatInr, type SeikoBillingLine, type SeikoCommercialDocument, type SeikoPaymentRecord } from './lib/seiko-billing';
import './invoice-order-brief.css';

export function OrderPriceSummary({order,units}:{order:SeikoOrder;units:PriceUnit[]}){
 const rows=useMemo(()=>briefPriceGroups(order,units),[order,units]);
 return <div className="orderBriefTable"><table><caption>Agreed pricing breakdown · amounts before tax</caption><thead><tr><th>Price / Group</th><th>People</th><th>Quantity</th><th>Rate</th><th>Amount</th></tr></thead><tbody>{rows.map(({line,people,sets,setRate,pieces})=><tr key={line.id}><th scope="row">{line.description}{pieces!==null&&<small>{sets!==null&&`${sets} sets · `}{pieces} Pieces{setRate!==null&&` · ${formatInr(setRate)} per set`}</small>}</th><td>{people||'—'}</td><td>{line.quantity} {line.unit}</td><td>{formatInr(line.unitRate)}</td><td>{formatInr(line.quantity*line.unitRate)}</td></tr>)}</tbody></table></div>;
}
export function InvoiceOrderBrief({order,documents,payments,draft,canInsert,onInsert,onBasisChange,initialBasis='eligible'}:{order:SeikoOrder;documents:SeikoCommercialDocument[];payments:SeikoPaymentRecord[];draft:SeikoCommercialDocument;canInsert:boolean;onInsert:(lines:SeikoBillingLine[])=>void;onBasisChange?:(basis:"eligible"|"delivered")=>void;initialBasis?:"eligible"|"delivered"}){
 const [basis,setBasis]=useState<'eligible'|'delivered'>(initialBasis),[first,setFirst]=useState(''),[second,setSecond]=useState(''),[selected,setSelected]=useState<string[]>([]),[notice,setNotice]=useState('');
 const brief=useMemo(()=>orderBrief(order,documents,payments,basis,draft.id,draft.taxMode),[order,documents,payments,basis,draft.id,draft.taxMode]);
 const options=useMemo(()=>briefGroupingOptions(order),[order]);
 const products=useMemo(()=>briefProductGroups(order,[first,second]),[order,first,second]);
 const missing=missingDraftLines(brief.lines,draft.lines),available=missing.filter(l=>l.quantity>0),chosen=available.filter(l=>selected.includes(l.id));
 return <section className="billingFull invoiceOrderBrief" aria-label="Order Brief"><header><h3>Order Brief</h3><label>Calculate Prices for<select aria-label="Order Brief Billing Basis" value={basis} onChange={e=>{setBasis(e.target.value as typeof basis);onBasisChange?.(e.target.value as typeof basis);setSelected([]);setNotice('');}}><option value="eligible">All Eligible Items</option><option value="delivered">Delivered Items / Completed Packages</option></select></label></header><div className="orderBriefMetrics"><span>Listed <b>{order.records.length}</b></span><span>Billable People <b>{brief.quote.billablePeople}</b></span><span>Excluded / Pending <b>{new Set(brief.quote.excluded.map(r=>r.recordId)).size}</b></span><span>{brief.quote.unpriced.length?"Priced Subtotal · Incomplete":"Value for This Basis"} <b>{formatInr(brief.value)}</b></span><span>Net Invoiced <b>{formatInr(brief.invoiced)}</b></span><span>Received / Advance <b>{formatInr(brief.received)}</b></span><span>Remaining for This Basis <b>{formatInr(brief.balance)}</b></span></div>
 {brief.quote.units.length>0&&<OrderPriceSummary order={order} units={brief.quote.units}/>}
 <details><summary>Product Counts, Sizes & Specifications</summary><div className="orderBriefGrouping">{[[first,setFirst,"Group by"],[second,setSecond,"Then by"]] .map(([value,setter,label])=><label key={String(label)}>{String(label)}<select aria-label={`Order Brief ${label}`} value={value as string} onChange={e=>(setter as (v:string)=>void)(e.target.value)}><option value="">Product Only</option>{options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>)}</div><div className="orderBriefTable"><table><caption>Assigned garment pieces · deliveries include returns</caption><thead><tr><th>Product</th><th>Group / Size</th><th>People</th><th>Assigned</th><th>Delivered</th><th>Pending</th></tr></thead><tbody>{products.map((p,i)=><tr key={i}><th scope="row">{p.product}</th><td>{p.group||'All'}</td><td>{p.people||'—'}</td><td>{p.ordered}</td><td>{p.delivered}</td><td>{p.pending}</td></tr>)}</tbody></table></div></details>
 {brief.quote.unpriced.length>0&&<DismissibleMessage role="alert">{brief.quote.unpriced.length} garment quantities need complete pricing.</DismissibleMessage>}
 {brief.quote.excluded.length>0&&<details><summary>Excluded / Pending Details</summary>{brief.quote.excluded.map((r,i)=><p key={i}>{order.records.find(p=>p.recordId===r.recordId)?.personId||r.recordId}: {r.reason}</p>)}</details>}
 {canInsert&&brief.unmapped.length>0&&<p>Earlier invoices need linking in order billing review before unbilled quantities can be determined.</p>}
 {canInsert&&brief.reductions.length>0&&<p>There are reductions to review in order billing. This brief only adds positive invoice lines.</p>}
 {canInsert&&!brief.unmapped.length&&available.length>0&&<details><summary>Add Calculated Lines to This Draft</summary>{available.map(l=><label className="orderBriefChoice" key={l.id}><input type="checkbox" checked={selected.includes(l.id)} onChange={e=>setSelected(e.target.checked?[...selected,l.id]:selected.filter(id=>id!==l.id))}/><span>{l.description} · {l.quantity} {l.unit} × {formatInr(l.unitRate)}</span></label>)}<button type="button" className="secondary" disabled={!chosen.length} onClick={()=>{onInsert(appendBriefLines(draft.lines,brief.lines,selected,()=>crypto.randomUUID()));setSelected([]);setNotice(`${chosen.length} line(s) added. Existing entries retained.`);}}>Add Selected Lines</button></details>}
 {notice&&<DismissibleMessage role="status">{notice}</DismissibleMessage>}</section>;
}
