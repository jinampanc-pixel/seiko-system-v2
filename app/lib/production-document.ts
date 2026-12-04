import type { ProductionHandoff } from './production-handoffs';
const escapeHtml=(value:unknown)=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!));
/** Client context, saved product specifications and exact size quantities share one cutting document. */
export function productionHandoffContent(handoff:ProductionHandoff,business='seiko'){
 const orders=new Map<string,{client:string;number:string;quantity:number}>();
 for(const row of handoff.allocations){const order=orders.get(row.orderId)||{client:row.client,number:row.orderNo,quantity:0};order.quantity+=row.quantity;orders.set(row.orderId,order);}
 const clients=orders.size>1?`<div class="productionSheetOrders"><strong>${orders.size} Orders</strong></div>`:`<div class="productionSheetOrders">${[...orders.values()].map(order=>`<div class="productionSourceOrder"><strong>${escapeHtml(order.client)}</strong><span>Order ${escapeHtml(order.number)} · ${order.quantity} Pieces</span></div>`).join('')}</div>`;
 const products=new Map<string,typeof handoff.allocations>();
 for(const row of handoff.allocations){const key=JSON.stringify([row.orderId,row.product.trim().toLocaleLowerCase()]);products.set(key,[...products.get(key)||[],row]);}
 const tables=[...products.values()].map(rows=>{
  const sections=new Map<string,typeof rows>();
  for(const row of rows){const key=JSON.stringify([row.specifications,row.images||[]]);sections.set(key,[...sections.get(key)||[],row]);}
  return `<section class="productionProductTable"><h3>${orders.size>1?`<span class="productionTableOrder">${escapeHtml(rows[0].client)} · Order ${escapeHtml(rows[0].orderNo)}</span>`:''}${escapeHtml(rows[0].product)}</h3><table><thead><tr><th>Measurements</th><th>Qty</th></tr></thead>${[...sections.values()].map(group=>{
   const first=group[0],sizes=new Map<string,number>();for(const row of group)sizes.set(row.variant,(sizes.get(row.variant)||0)+row.quantity);
   const images=(first.images||[]).filter(file=>file.storageKey.startsWith('shared:')).map(file=>`<img class="productionProductPhoto" src="/api/erp/artwork?business=${encodeURIComponent(business)}&amp;id=${encodeURIComponent(file.storageKey.slice(7))}" alt="${escapeHtml(file.name)}"/>`).join('');
   return `<tbody>${first.specifications||images?`<tr class="productionSpecificationHeader"><th scope="rowgroup"><span class="productionSpecificationLabel">${first.specifications?'Specifications':'Reference'}</span>${first.specifications?`<span class="productionSpecificationDetails">${escapeHtml(first.specifications).replace(/ · /g,'<br>')}</span>`:''}${images}</th><th>${group.reduce((sum,row)=>sum+row.quantity,0)} Pieces</th></tr>`:''}${[...sizes].sort(([a],[b])=>a.localeCompare(b,undefined,{numeric:true})).map(([size,qty])=>`<tr><td>${escapeHtml(size)}</td><td>${qty}</td></tr>`).join('')}</tbody>`;
  }).join('')}<tfoot><tr><th>Total ${escapeHtml(rows[0].product)}</th><td>${rows.reduce((sum,row)=>sum+row.quantity,0)}</td></tr></tfoot></table></section>`;
 }).join('');
 return `<h2>Production Handoff${handoff.number==='New draft'?'':' · '+escapeHtml(handoff.number)}<span class="productionHandoffQuantity">${handoff.allocations.reduce((sum,row)=>sum+row.quantity,0)} Pieces</span></h2>${clients}<div class="productionCuttingGrid">${tables}</div>`;
}
/** A portable snapshot of the already-rendered production sheet, shared by print and PDF. */
export function productionDocumentHtml(content:string){
 if(!content.trim())throw Error("Prepare a production sheet before printing.");
 return `<!doctype html><html><head><meta charset="utf-8"><title>Production Sheet</title><style>
 *{box-sizing:border-box}body{margin:0;background:#fbf5ed;color:#173c5e;font:14px Arial,sans-serif}.copy{width:794px;padding:36px}.productionSheetOrders{border-bottom:2px solid #173c5e;padding-bottom:8px;line-height:1.5}.productionSheetOrders>strong{display:block}h2{font-size:19px}h3{font-size:16px;margin:10px 0 5px}p{line-height:1.4}.productionCuttingGrid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.productionProductTable{min-width:0;break-inside:avoid}table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;padding:5px;border-bottom:1px solid #c3a06c;vertical-align:top;overflow-wrap:anywhere}th{background:#f2e5d0}.productionPatternNote{display:block;margin-top:3px;font-size:11px}.productionTickets{display:grid;grid-template-columns:1fr 1fr;gap:12px}.productionTickets article{padding:12px;border:1px dashed #173c5e;break-inside:avoid}.productionTickets p{margin:5px 0}.productionDocumentNotes p{white-space:pre-wrap}.productionTableWrap{overflow:visible}tr{break-inside:avoid}.productionSpecificationHeader th{background:#f2e5d0;border-top:1px solid #c3a06c;font-weight:700}.productionSpecificationHeader th:last-child{font-size:11px}.productionStackDetails{display:block;font-size:11px;font-weight:400;line-height:1.4;margin-top:4px}@page{size:A4;margin:0}@media print{body{background:white}.copy{width:auto}.productionProductTable{break-inside:avoid}}
 .productionPage{width:210mm;height:297mm;padding:28px 32px;display:flex;flex-direction:column;gap:10px;margin:0;background:#fbf5ed;overflow:hidden}.productionPageHeader{flex:none}.productionPageHeader h2{font-size:17px;margin:5px 0}.productionPageHeader p{font-size:11px;line-height:1.35;margin:4px 0}.productionPageHeader .productionSheetOrders{font-size:11px;line-height:1.35;padding-bottom:5px}.productionPageColumns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:minmax(0,1fr);gap:16px;flex:1;min-height:0;align-items:start}.productionPageColumn{height:100%;min-width:0}.productionPage .productionProductTable{margin:0 0 10px;break-inside:avoid}.productionPage h3{font-size:14px;line-height:1.3;margin:0 0 5px}.productionPage table{font-size:12px;line-height:1.25}.productionPage th,.productionPage td{padding:2px 4px 5px}.productionPage th:last-child,.productionPage td:last-child{width:90px}.productionPage thead{display:table-header-group}.productionPage tfoot{display:table-row-group}.productionProductPhoto{display:block;width:auto;max-width:100%;height:90px;object-fit:contain;margin:0 0 6px}.productionPageFooter{flex:none;font-size:10px;line-height:14px;text-align:right;border-top:1px solid #c3a06c;padding-top:4px}.productionPage .productionPatternNote{font-size:10px;line-height:1.3}.productionPage .productionSpecificationHeader th{font-size:11px}.productionPage .productionSpecificationHeader th:last-child{font-size:10px}.productionContinuationHeader th{font-style:italic}@media print{.productionPage{break-after:page;page-break-after:always;background:white;overflow:visible}.productionPage:last-child{break-after:auto;page-break-after:auto}}
 .productionHandoffQuantity{float:right;font-size:12px;font-weight:600;margin-left:14px}.productionTableOrder{display:block;font-size:11px;font-weight:600;margin:0 0 4px}.productionSourceOrder{display:flex;justify-content:space-between;align-items:baseline;gap:6px 16px;flex-wrap:wrap;margin:4px 0}.productionSourceOrder strong{font-size:14px}.productionSourceOrder span{font-size:11px}.productionSpecificationLabel{display:block;font-size:10px;font-weight:400;margin-bottom:4px}.productionSpecificationDetails{display:block;line-height:1.45}.productionSpecificationDetails+.productionProductPhoto{margin-top:6px}
 </style></head><body><main class="copy" data-production-document>${content}</main></body></html>`;
}

/** Keep compact product tables whole and balance them across one A4 page. */
export function compactProductionColumns(heights:number[],capacity:number):number[]|null{
 const used=[0,0],plan:number[]=[];
 for(const height of heights){if(!Number.isFinite(height)||height<=0)return null;const target=used[0]<=used[1]?0:1;used[target]+=height;plan.push(target);}
 return used.every(height=>height<=capacity)?plan:null;
}

/** Use the same measured A4 pages for browser printing and client-side PDF export. */
export function paginateProductionDocument(doc:Document){
 const source=doc.querySelector<HTMLElement>('[data-production-document]');
 if(!source||!source.querySelector('.productionCuttingGrid'))return;
 const grid=source.querySelector('.productionCuttingGrid')!,header=doc.createElement('header');
 header.className='productionPageHeader';
 for(const child of Array.from(source.children)){if(child===grid)break;header.append(child.cloneNode(true));}
 const pages:HTMLElement[]=[],footers:HTMLElement[]=[];let column:HTMLElement;
 function page(){
  if(pages.length>=100)throw Error('This production document exceeds 100 pages. Select fewer orders.');
  const copy=doc.createElement('main');copy.className='copy productionPage';copy.dataset.productionPage=String(pages.length+1);copy.append(header.cloneNode(true));
  const columns=doc.createElement('div');columns.className='productionPageColumns';
  for(let i=0;i<2;i++){const col=doc.createElement('div');col.className='productionPageColumn';columns.append(col);}
  const footer=doc.createElement('footer');footer.className='productionPageFooter';footer.textContent='Page 1';copy.append(columns,footer);doc.body.append(copy);pages.push(copy);footers.push(footer);column=columns.firstElementChild as HTMLElement;
  const available=columns.getBoundingClientRect().height;for(const col of Array.from(columns.children)) (col as HTMLElement).style.height=available+'px';
  if(column.clientHeight<100)throw Error('The production heading leaves too little room for A4 rows. Select fewer orders.');
 }
 function nextColumn(){const next=column.nextElementSibling as HTMLElement|null;if(next)column=next;else page();}
 try{
  page();
  const products=Array.from(grid.querySelectorAll<HTMLElement>('.productionProductTable'));
  const heights=products.map(product=>{const probe=product.cloneNode(true) as HTMLElement;column.append(probe);const height=probe.getBoundingClientRect().height+10;probe.remove();return height;});
  const compact=compactProductionColumns(heights,column.clientHeight);
  const firstColumns=Array.from(pages[0].querySelectorAll<HTMLElement>('.productionPageColumn'));
  for(const [productIndex,product] of products.entries()){
   if(compact)column=firstColumns[compact[productIndex]];
   const table=product.querySelector('table');if(!table)continue;
   const rows=Array.from(table.querySelectorAll<HTMLTableRowElement>('tbody>tr,tfoot>tr')),heading=product.querySelector('h3');
   let body:HTMLTableSectionElement,section:HTMLElement,sectionHasRows=false,context:HTMLTableRowElement|null=null,continued=false;
   function start(){
    section=doc.createElement('section');section.className='productionProductTable';
    const title=heading?.cloneNode(true) as HTMLElement||doc.createElement('h3');if(continued)title.append(' (continued)');section.append(title);
    const nextTable=doc.createElement('table');if(table!.tHead)nextTable.append(table!.tHead.cloneNode(true));body=doc.createElement('tbody');nextTable.append(body);section.append(nextTable);column.append(section);sectionHasRows=false;
   }
   function continuation(){if(!context)return;const row=context.cloneNode(true) as HTMLTableRowElement;row.classList.add('productionContinuationHeader');row.cells[0]?.append(' (continued)');body.append(row);}
   start();
   for(let index=0;index<rows.length;){
    const first=rows[index],isHeader=first.classList.contains('productionSpecificationHeader');if(isHeader)context=first;
    const batch=[first];let count=1;
    // Keep a specification heading with its first size, and a final total with its last size.
    if(isHeader){while(count<=2&&rows[index+count]&&rows[index+count].parentElement?.tagName!=='TFOOT'&&!rows[index+count].classList.contains('productionSpecificationHeader')){batch.push(rows[index+count]);count++;}}
    if(rows[index+count]?.parentElement?.tagName==='TFOOT'){batch.push(rows[index+count]);count++;}
    const clones=batch.map((row,offset)=>{const clone=row.cloneNode(true) as HTMLTableRowElement;clone.dataset.productionSourceRow=productIndex+':'+(index+offset);if(row.parentElement?.tagName==='TFOOT')clone.dataset.productionTotal='true';return clone;});
    body.append(...clones);
    const fits=()=>section.getBoundingClientRect().bottom<=column.getBoundingClientRect().top+column.clientHeight+.5;
    if(!fits()){
     clones.forEach(row=>row.remove());if(!sectionHasRows)section.remove();
     if(!column.children.length)throw Error('A production row is too tall for A4. Shorten its specification text.');
     nextColumn();continued=true;start();if(!isHeader)continuation();body.append(...clones);
     if(!fits())throw Error('A production row is too tall for A4. Shorten its specification text.');
    }
    sectionHasRows=true;index+=count;
   }
  }
  // Keep small handoffs compact without leaving the second column unnecessarily empty.
  for(const page of pages){const [left,right]=Array.from(page.querySelectorAll<HTMLElement>('.productionPageColumn'));if(right.children.length||left.children.length<2)continue;const sections=Array.from(left.children) as HTMLElement[],top=left.getBoundingClientRect().top,total=sections[sections.length-1].getBoundingClientRect().bottom-top;let split=1,distance=Infinity;for(let i=1;i<sections.length;i++){const height=sections[i-1].getBoundingClientRect().bottom-top,delta=Math.abs(total/2-height);if(delta<distance){distance=delta;split=i;}}sections.slice(split).forEach(section=>right.append(section));}
  footers.forEach((footer,index)=>{footer.textContent=`Page ${index+1} of ${pages.length}`;});source.remove();
 }catch(error){pages.forEach(page=>page.remove());throw error;}
}
