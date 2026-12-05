import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { DatabaseSync } from 'node:sqlite';
function load(path,imports={}){const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(imports[name],name);return imports[name];},crypto,Response,Request,URL,TextDecoder,TextEncoder,Uint8Array});return exports;}
const orderDomain=load('app/lib/order-domain.ts',{'./order-statuses':load('app/lib/order-statuses.ts')});
const packing=load('app/lib/packing-label-model.ts',{'./order-domain':orderDomain});
const domain=load('app/lib/production-handoffs.ts',{'./order-domain':orderDomain,'./packing-label-model':packing});
const catalog=load('app/lib/garment-catalog.ts',{'./order-commerce':load('app/lib/order-commerce.ts',{'./order-domain':orderDomain,'./packing-label-model':packing}),'./business-library':load('app/lib/business-library.ts')});
export function makeOrder(id='one',colour='Blue'){
 return {orderId:id,status:'Active',archived:false,details:{orderNo:id,clientName:'Fixture '+id},fields:[],products:[{...orderDomain.blankProduct(),id:'shirt',name:'Collared T Shirt',defaultQuantity:2,specifications:[{id:'colour',name:'Colour',role:'colour',mode:'same_for_all',defaultValue:colour,required:true,groupRules:[]}]}],measurements:[{id:'length',name:'Length',type:'number',appliesTo:['shirt'],requiredMode:'Always'},{id:'waist',name:'Waist',type:'number',appliesTo:['shirt'],requiredMode:'Optional'}],records:[{recordId:'a',personId:'a',values:{'measurement:length:product:shirt':28}},{recordId:'b',personId:'b',values:{'measurement:length:product:shirt':28,'measurement:waist:product:shirt':36}},{recordId:'held',personId:'held',held:true,values:{'measurement:length:product:shirt':28}}],updatedAt:'2026-10-07',revisions:[]};
}
const allocation=row=>({...row,lay:'',stack:''});
test('handoff photos are media references and do not change quantity identity',()=>{
 const order=makeOrder();order.products[0].specifications[0].attachments=[{id:'image',name:'School reference',storageKey:'shared:reference-one',mimeType:'image/png',size:68}];
 const source={order,version:1,productImages:{shirt:[{name:'Exact Catalog variant',storageKey:'shared:catalog-one'}]}};
 const rows=domain.productionDemand([source]);assert.ok(rows.every(row=>row.images.length===2));assert.ok(rows.every(row=>row.images[0].storageKey==='shared:catalog-one'),'prefer the exact Catalog product photo over order artwork');assert.equal(rows.reduce((sum,row)=>sum+row.quantity,0),4);
 const document=load('app/lib/production-document.ts');const h=handoff(rows);h.notes='INTERNAL NOTE';h.reason='INTERNAL REASON';h.history=[{at:'today',actor:'private@example.invalid',action:'INTERNAL HISTORY'}];
 const html=document.productionHandoffContent(h);assert.match(html,/Measurements/);assert.match(html,/Colour: Blue/);assert.match(html,/productionProductPhoto/);assert.match(html,/id=catalog-one/);assert.doesNotMatch(html,/INTERNAL|private@example|Order Allocation|Bundle Tickets|Cutting Quantities/);assert.match(html,/Total Collared T Shirt<\/th><td>4/);
 const withoutImages={...h,allocations:h.allocations.map(row=>({...row,images:[]}))};assert.doesNotMatch(document.productionHandoffContent(withoutImages),/<img|productionProductPhoto|placeholder|No Image/i,'no image creates no reserved space');
});
function handoff(rows,id='h1'){return {id,number:id,name:'Combined handoff',status:'Draft',purpose:'normal',reason:'',allocations:rows.map(allocation),lays:[],events:[],history:[],createdAt:'2026-10-07'};}
test('handoff documents identify every client and order and retain all saved specification text without mutating released allocations',()=>{
 const first=makeOrder('ORDER-A','Red');first.details.clientName='Primary School & Campus';first.products[0].specifications.push(...[['Collar','Red'],['Cuff','Red'],['Buttons','Red'],['Fabric','Cotton Pique']].map(([name,defaultValue],i)=>({id:'detail-'+i,name,defaultValue,role:'attribute',mode:'same_for_all',required:false,groupRules:[]})));
 const second=makeOrder('ORDER-B','Navy');second.details.clientName='School <North>';
 const h=handoff(domain.productionDemand([{order:first,version:1},{order:second,version:1}]));h.status='Released';const before=JSON.stringify(h),document=load('app/lib/production-document.ts'),html=document.productionHandoffContent(h);
 for(const value of ['Primary School &amp; Campus','School &lt;North&gt;','Order ORDER-A','Order ORDER-B','Specifications','Collar: Red','Cuff: Red','Buttons: Red','Fabric: Cotton Pique'])assert.ok(html.includes(value),value);
 assert.equal((html.match(/Total Collared T Shirt<\/th><td>4/g)||[]).length,2);assert.equal((html.match(/class="productionTableOrder"/g)||[]).length,2);assert.equal((html.match(/class="productionSourceOrder"/g)||[]).length,0);assert.ok(html.includes("2 Orders"));assert.equal(JSON.stringify(h),before,'printing never changes the issued handoff or quantities');assert.doesNotMatch(html,/<img|placeholder/);
});
test('shared body measurements appear on every linked product in production',()=>{
 const order=makeOrder();order.products=['pant','dress','track'].map(id=>({...order.products[0],id,name:id}));order.measurements=[{id:'waist',name:'Waist',type:'number',shared:true,appliesTo:['pant','dress','track'],requiredMode:'Optional'}];order.records=[{recordId:'one',personId:'one',values:{'measurement:waist:shared':34}}];
 const demand=domain.productionDemand([{order,version:1}]);assert.equal(demand.length,3);assert.ok(demand.every(row=>row.variant.includes('Waist: 34')&&!row.unresolved));assert.equal(demand.reduce((n,row)=>n+row.quantity,0),6);
});
test('production combines matching sizes across orders while preserving colours, waists and exact order quantities',()=>{
 const orders=[{order:makeOrder(),version:1},{order:makeOrder('two','Red'),version:3}];const demand=domain.productionDemand(orders);
 assert.equal(demand.length,4);assert.equal(demand.reduce((n,r)=>n+r.quantity,0),8);assert.equal(demand.filter(r=>r.unresolved).length,0);
 assert.equal(demand.filter(r=>r.variant.includes('Waist: 36')).length,2);
 const groups=domain.cuttingGroups(demand.map(allocation));assert.equal(groups.length,2);assert.equal(groups[0].allocations.length,2);assert.equal(groups[0].quantity,4);
 assert.ok(groups[0].allocations.some(r=>r.specifications.includes('Blue')));assert.ok(groups[0].allocations.some(r=>r.specifications.includes('Red')));
 const different=makeOrder('pattern');different.products[0].specifications.push({...different.products[0].specifications[0],id:'pattern',name:'Pattern',role:'pattern',defaultValue:'Different panels'});assert.equal(domain.cuttingGroups(domain.productionDemand([{order:makeOrder(),version:1},{order:different,version:1}]).map(allocation)).length,4);
 const empty=makeOrder('blank');empty.records[0].values={};assert.ok(domain.productionDemand([{order:empty,version:1}]).some(r=>r.unresolved));
 const total=makeOrder('total');total.products[0].quantityMode='order_total';total.products[0].orderTotal=13;assert.equal(domain.productionDemand([{order:total,version:1}]).reduce((n,r)=>n+r.quantity,0),13);
});
test('release checks partial claims, source revisions, explicit rework and lay compatibility',()=>{
 const demand=domain.productionDemand([{order:makeOrder(),version:1}]);const h=handoff(demand);h.allocations[0].quantity=1;
 domain.validateRelease(h,{handoffs:[]},demand);h.status='Released';const ledger={handoffs:[h]};
 const next=handoff(demand,'h2');assert.throws(()=>domain.validateRelease(next,ledger,demand),/already been issued/);
 next.allocations=[{...demand[0],quantity:1,lay:'',stack:''}];domain.validateRelease(next,ledger,demand);
 const corrected=makeOrder();corrected.records[0].values['measurement:length:product:shirt']=30;const correctedDemand=domain.productionDemand([{order:corrected,version:2}]);const correctedHandoff=handoff([correctedDemand.find(row=>row.variant==='Length: 30')],'correction');assert.throws(()=>domain.validateRelease(correctedHandoff,ledger,correctedDemand),/already been issued/,'Changing a size must not make already-issued person/product quantities available again');
 next.allocations[0].sourceVersion=0;assert.throws(()=>domain.validateRelease(next,ledger,demand),/source order changed/);next.allocations[0].sourceVersion=1;
 next.purpose='rework';assert.throws(()=>domain.validateRelease(next,ledger,demand),/Explain/);next.reason='Approved replacement';domain.validateRelease(next,ledger,demand);
 next.lays=[{id:'L1',pattern:'T28',fabric:'Cotton',width:'60 inches',stretch:'None',grain:'Lengthwise',direction:'None',checks:'None',confirmed:false}];next.allocations[0].lay='L1';next.allocations[0].stack='Blue';assert.throws(()=>domain.validateRelease(next,ledger,demand),/Confirm pattern/);next.lays[0].confirmed=true;domain.validateRelease(next,ledger,demand);
});
test('shared production API protects business permissions, fixed releases, duplicate claims, stale writes and actual work',async()=>{
 const sqlite=new DatabaseSync(':memory:');try{
  for(const file of fs.readdirSync('migrations').sort())sqlite.exec(fs.readFileSync('migrations/'+file,'utf8'));
  let race=false;
  const db={withSession(){return this;},async batch(statements){if(race){race=false;sqlite.prepare("UPDATE erp_orders SET version=version+1 WHERE id='four'").run();}sqlite.exec("BEGIN");try{const results=statements.map(stmt=>stmt.runSync());sqlite.exec("COMMIT");return results;}catch(error){sqlite.exec("ROLLBACK");throw error;}},prepare(sql){
    const stmt=sqlite.prepare(sql);let args=[];
    return {bind(...a){args=a;return this;},async first(){return stmt.get(...args)||null;},async all(){return {results:stmt.all(...args)};},runSync(){return {meta:{changes:Number(stmt.run(...args).changes)}};},async run(){return this.runSync();}};
  }};
  let role='owner';const api=load('app/api/erp/production/route.ts',{'cloudflare:workers':{env:{DB:db}},'../../../lib/server-erp-auth':{authenticateActor:async()=>role?{userId:'owner',email:'owner@example.invalid'}:null,authorizePermission:async(_actor,business,permission)=>business==='seiko'&&(role==='owner'||permission.endsWith('.view'))?{role}:null},'../../../lib/production-handoffs':domain,'../../../lib/garment-catalog':catalog});
  const order=makeOrder();sqlite.prepare("INSERT INTO erp_orders(id,business_id,order_no,status,archived,document_json,version,created_at,created_by_user_id,created_by_email,updated_at,updated_by_user_id,updated_by_email) VALUES(?,'seiko',?,'Active',0,?,1,'now','owner','owner@example.invalid','now','owner','owner@example.invalid')").run(order.orderId,order.details.orderNo,JSON.stringify(order));
  const call=async body=>{const response=await api.POST(new Request('https://test.invalid/api/erp/production',{method:'POST',body:JSON.stringify({businessId:'seiko',...body})}));return {status:response.status,...await response.json()};};
  const insert=sqlite.prepare("INSERT INTO erp_orders SELECT ?,business_id,?,status,archived,?,1,created_at,created_by_user_id,created_by_email,updated_at,updated_by_user_id,updated_by_email FROM erp_orders WHERE id=?");
  sqlite.exec('BEGIN');for(let i=0;i<1005;i++){const bulk=makeOrder('bulk-'+String(i).padStart(4,'0'));bulk.details.clientName='Scale client '+i;bulk.products[0].name=i===1004?'Unique collared shirt':'Scale shirt';bulk.details.deliveryDate='2026-11-20';if(i===1004){bulk.details.contactNumber='9876501234';bulk.details.shipTo='Unique village address';bulk.records[0].values['field:person']='Unique pupil';bulk.products[0].specifications[0].defaultValue='Unique fabric';}insert.run(bulk.orderId,bulk.details.orderNo,JSON.stringify(bulk),order.orderId);}sqlite.exec('COMMIT');
  const firstPage=await call({operation:'list'});assert.equal(firstPage.total,1006);assert.equal(firstPage.choices.length,10);assert.equal(firstPage.orders.length,0);assert.equal(firstPage.ledger.handoffs.length,0);assert.ok(JSON.stringify(firstPage).length<12000,'List contains summaries, not person records');
  assert.equal(firstPage.productChoices.find(p=>p.name==='Scale shirt').orders,1004,'Product catalog spans all pages');
  const byProduct=await call({operation:'list',product:'SCALE SHIRT',page:2});assert.equal(byProduct.total,1004);assert.equal(byProduct.choices.length,10);assert.ok(byProduct.choices.every(row=>row.products==='Scale shirt'));
  assert.equal((await call({operation:'list',product:'shirt'})).total,0,'Product filter matches a complete name, not arbitrary text');
  assert.equal((await call({operation:'list',product:"' OR 1=1 --"})).total,0,'Product filter is bound');
  const selectedProduct=await call({operation:'list',product:'Scale shirt',orderIds:['bulk-0000','bulk-0001']});assert.equal(selectedProduct.orders.length,2);assert.equal(domain.productionDemand(selectedProduct.orders).reduce((n,r)=>n+r.quantity,0),8);
  const secondPage=await call({operation:'list',page:2});assert.equal(secondPage.choices.length,10);assert.ok(secondPage.choices.every(row=>!firstPage.choices.some(first=>first.orderId===row.orderId)));
  const searched=await call({operation:'list',search:'Unique collared'});assert.equal(searched.total,1);assert.equal(searched.choices[0].orderId,'bulk-1004');assert.ok(searched.choices[0].products.includes('Unique collared'));
  for(const detail of ['9876501234','Unique village address','Unique pupil','Unique fabric']){const found=await call({operation:'list',search:detail});assert.equal(found.total,1);assert.equal(found.choices[0].orderId,'bulk-1004');assert.equal(found.orders.length,0);}assert.equal((await call({operation:'list',search:"%' OR 1=1 --"})).total,0,'Search remains literal and bound');
  assert.equal((await call({operation:'list',deliveryFrom:'2026-12-01'})).total,0);
  const selectedPage=await call({operation:'list',page:30,orderIds:[order.orderId,'bulk-1004']});assert.equal(selectedPage.orders.length,2);assert.equal(selectedPage.choices.length,10);
  assert.equal((await call({operation:'list',orderIds:Array.from({length:26},(_,i)=>'bulk-'+i)})).status,400);
  const listed=await call({operation:'list',orderIds:[order.orderId]});assert.equal(listed.version,0);const h={...handoff(domain.productionDemand(listed.orders)),notes:"Cut with navy collar",showNotes:true};
  role='viewer';assert.equal((await call({operation:'save',expectedVersion:0,handoff:h})).status,403);role='owner';assert.equal((await call({operation:'list',orderIds:[order.orderId],businessId:'meth'})).status,403);
  let saved=await call({operation:'save',expectedVersion:0,handoff:h});assert.equal(saved.status,200);assert.equal(saved.version,1);assert.equal(saved.ledger.handoffs[0].notes,h.notes);assert.equal(saved.ledger.handoffs[0].showNotes,true);
  sqlite.prepare("UPDATE erp_orders SET document_json=json_set(document_json,'$.googleSheet',json(?)) WHERE id=?").run(JSON.stringify({id:'unreachable-sheet'}),order.orderId);
  const snapshot=await call({operation:'get',id:h.id});assert.equal(snapshot.status,200);assert.equal(snapshot.snapshotOnly,true);assert.equal(snapshot.orders.length,0);assert.equal(snapshot.ledger.handoffs[0].id,h.id);assert.equal(snapshot.version,1,'viewing does not mutate a saved handoff or synchronize its sheet');
  sqlite.prepare("UPDATE erp_orders SET document_json=? WHERE id=?").run(JSON.stringify(order),order.orderId);
  const replay=await call({operation:'save',expectedVersion:0,handoff:h});assert.equal(replay.status,200);assert.equal(replay.version,1);assert.equal(replay.ledger.handoffs[0].history.length,1,'same save does not add history or reserve quantities twice');
  saved=await call({operation:'release',expectedVersion:1,id:h.id});assert.equal(saved.ledger.handoffs[0].status,'Released');
  const releasedReplay=await call({operation:'save',expectedVersion:2,handoff:h});assert.equal(releasedReplay.status,200);assert.equal(releasedReplay.ledger.handoffs[0].status,'Released','an old save replay cannot undo issuance');
  assert.equal((await call({operation:'save',expectedVersion:2,handoff:{...h,name:'Changed released handoff'}})).status,409);
  const duplicate=await call({operation:'find-duplicate',handoff:{...h,id:'duplicate'}});assert.equal(duplicate.duplicate.id,h.id);assert.equal((await call({operation:'save',expectedVersion:2,handoff:{...h,id:'duplicate'}})).code,'DUPLICATE_DOCUMENT');
  const other={...h,id:'h2',notes:'Different cutting note'};saved=await call({operation:'save',expectedVersion:2,handoff:other});assert.equal(saved.version,3);
  assert.equal((await call({operation:'release',expectedVersion:3,id:'h2'})).status,409);
  const event={allocationKey:h.allocations[0].key,operation:'Cutting',quantity:1,rejects:0,extras:0,reason:''};saved=await call({operation:'event',expectedVersion:3,id:'h1',event});assert.equal(saved.version,4);
  assert.equal((await call({operation:'event',expectedVersion:4,id:'h1',event:{...event,quantity:2}})).status,400);
  assert.equal((await call({operation:'event',expectedVersion:4,id:'h1',event:{...event,quantity:0,extras:1}})).status,400);
  assert.equal((await call({operation:'cancel',expectedVersion:4,id:'h1',reason:'No longer needed'})).status,400);
  saved=await call({operation:'close',expectedVersion:4,id:'h1',reason:'Partial batch closed, team informed'});assert.equal(saved.version,5);
  assert.equal(domain.issuedQuantity(saved.ledger,h.allocations[0].key),2);
  sqlite.prepare('UPDATE erp_orders SET version=2 WHERE id=?').run(order.orderId);
  assert.equal((await call({operation:'release',expectedVersion:5,id:'h2'})).status,409);
  const fresh=await call({operation:'list',orderIds:[order.orderId],id:'h1'});assert.equal(fresh.ledger.handoffs.find(h=>h.id==='h1').events.length,1);assert.equal(fresh.ledger.handoffs.find(h=>h.id==='h1').status,'Closed');
  const third=makeOrder('three');sqlite.prepare("INSERT INTO erp_orders SELECT ?,business_id,?,status,archived,?,1,created_at,created_by_user_id,created_by_email,updated_at,updated_by_user_id,updated_by_email FROM erp_orders WHERE id=?").run(third.orderId,third.details.orderNo,JSON.stringify(third),order.orderId);
  const thirdDemand=domain.productionDemand([{order:third,version:1}]);const h3=handoff([thirdDemand[0]],'h3');h3.allocations[0].quantity=1;const h4={...h3,id:'h4',showNotes:true,notes:'Second batch'};
  assert.equal((await call({operation:'save',expectedVersion:5,handoff:h3})).version,6);assert.equal((await call({operation:'save',expectedVersion:6,handoff:h4})).version,7);
  const concurrent=await Promise.all(['h3','h4'].map(id=>call({operation:'release',expectedVersion:7,id})));assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
  const current=await call({operation:'list',orderIds:[third.orderId]});assert.equal(domain.issuedQuantity(current.ledger,thirdDemand[0].key),1);const pending=current.ledger.handoffs.find(h=>['h3','h4'].includes(h.id)&&h.status==='Draft');assert.equal((await call({operation:'release',expectedVersion:8,id:pending.id})).version,9);
  const fourth=makeOrder('four');sqlite.prepare("INSERT INTO erp_orders SELECT ?,business_id,?,status,archived,?,1,created_at,created_by_user_id,created_by_email,updated_at,updated_by_user_id,updated_by_email FROM erp_orders WHERE id=?").run(fourth.orderId,fourth.details.orderNo,JSON.stringify(fourth),order.orderId);
  const h5=handoff(domain.productionDemand([{order:fourth,version:1}]),'h5');assert.equal((await call({operation:'save',expectedVersion:9,handoff:h5})).version,10);
  race=true;assert.equal((await call({operation:'release',expectedVersion:10,id:'h5'})).status,409,'Source edit racing release must invalidate the atomic write');
  const afterRace=await call({operation:'list',orderIds:[fourth.orderId]});assert.equal(afterRace.version,10);assert.equal(afterRace.ledger.handoffs.find(h=>h.id==='h5').status,'Draft');
  const historyInsert=sqlite.prepare("INSERT INTO jinam_shared_records(scope,collection,id,document_json,version,created_at,updated_at,updated_by_user_id,updated_by_email) VALUES('seiko','production-handoffs-v1',?,?,1,'now','now','owner','owner@example.invalid')");
  for(let i=0;i<55;i++)historyInsert.run('archive-'+i,JSON.stringify({...h,id:'archive-'+i,number:'ARCH-'+i,name:'Archived batch '+i,status:'Closed',allocations:[],events:[]}));
  const history=await call({operation:'list',handoffStatus:'History'});assert.equal(history.handoffTotal,56);assert.equal(history.handoffs.length,25);assert.equal(history.ledger.handoffs.length,0);
  const nextHistory=await call({operation:'list',handoffStatus:'History',handoffPage:2});assert.equal(nextHistory.handoffs.length,25);assert.ok(nextHistory.handoffs.every(row=>!history.handoffs.some(first=>first.id===row.id)));
  const oneHistory=await call({operation:'list',handoffStatus:'History',handoffSearch:'ARCH-54'});assert.equal(oneHistory.handoffs.length,1);assert.equal(oneHistory.handoffs[0].id,'archive-54');
  const quick=makeOrder('quick');sqlite.prepare("INSERT INTO erp_orders SELECT ?,business_id,?,status,archived,?,1,created_at,created_by_user_id,created_by_email,updated_at,updated_by_user_id,updated_by_email FROM erp_orders WHERE id=?").run(quick.orderId,quick.details.orderNo,JSON.stringify(quick),order.orderId);const quickDraft=handoff(domain.productionDemand([{order:quick,version:1}]),'quick-sheet');let issued=await call({operation:'save',expectedVersion:10,handoff:quickDraft,release:true});assert.equal(issued.status,200,JSON.stringify(issued));assert.equal(issued.ledger.handoffs.find(h=>h.id==='quick-sheet').status,'Released');const qrow=quickDraft.allocations[0],qevent={allocationKey:qrow.key,operation:'Cutting',quantity:1,rejects:2,extras:0,reason:'Defects'};assert.equal((await call({operation:'event',expectedVersion:11,id:'quick-sheet',event:qevent})).status,400,'rejects and good pieces share the available allocation');issued=await call({operation:'event',expectedVersion:11,id:'quick-sheet',event:{...qevent,rejects:1}});assert.equal(issued.status,200);assert.equal((await call({operation:'event',expectedVersion:12,id:'quick-sheet',event:{...qevent,rejects:0}})).status,400,'already processed rejects reduce remaining work');
  const reference={...handoff(domain.parseReferenceLines('Collared T Shirt | Size: 26 / Waist: 34 | 3', {order,version:2}),'reference-sheet'),purpose:'reference',reason:'Combined existing work and separately supplied cases'};
  const beforeOrder=sqlite.prepare('SELECT document_json FROM erp_orders WHERE id=?').get(order.orderId).document_json;
  const savedReference=await call({operation:'save',expectedVersion:12,handoff:reference});assert.equal(savedReference.status,200,JSON.stringify(savedReference));
  const persisted=savedReference.ledger.handoffs.find(item=>item.id===reference.id);assert.equal(persisted.allocations[0].variant,'Size: 26 / Waist: 34');assert.equal(persisted.allocations[0].members.length,0);
  assert.equal(sqlite.prepare('SELECT document_json FROM erp_orders WHERE id=?').get(order.orderId).document_json,beforeOrder);
  assert.equal((await call({operation:'release',expectedVersion:13,id:reference.id})).status,409);
  assert.equal((await call({operation:'save',expectedVersion:13,handoff:{...reference,id:'reference-direct-issue'},release:true})).status,409);
  assert.equal((await call({operation:'event',expectedVersion:13,id:reference.id,event})).status,409);
  const unknown={...reference,id:'reference-unknown',allocations:[{...reference.allocations[0],orderId:'not-authorised'}]};assert.equal((await call({operation:'save',expectedVersion:13,handoff:unknown})).status,400);
  const visibleBefore=await call({operation:'list',orderIds:[quick.orderId]});const reservedBefore=domain.issuedQuantity(visibleBefore.ledger,qrow);
  let filing=await call({operation:'archive',id:'quick-sheet',expectedVersion:visibleBefore.version});assert.equal(filing.status,200);assert.equal(filing.ledger.handoffs.find(h=>h.id==='quick-sheet').status,'In progress');
  assert.ok((await call({operation:'list',handoffStatus:'Archived'})).handoffs.some(h=>h.id==='quick-sheet'));
  filing=await call({operation:'delete',id:'quick-sheet',expectedVersion:filing.version});assert.equal(filing.status,200);assert.ok((await call({operation:'list',handoffStatus:'Trash'})).handoffs.some(h=>h.id==='quick-sheet'));
  const retained=await call({operation:'list',orderIds:[quick.orderId]});assert.equal(domain.issuedQuantity(retained.ledger,qrow),reservedBefore,'Archiving/deleting a document never frees issued production');
  filing=await call({operation:'recover',id:'quick-sheet',expectedVersion:filing.version});assert.equal(filing.status,200);
  filing=await call({operation:'restore',id:'quick-sheet',expectedVersion:filing.version});assert.equal(filing.status,200);assert.equal(filing.ledger.handoffs.find(h=>h.id==='quick-sheet').status,'In progress');
  const beforeReplace=filing.ledger.handoffs.find(h=>h.id==='quick-sheet');const replaced=await call({operation:'replace',id:'quick-sheet',expectedVersion:filing.version,handoff:{...structuredClone(beforeReplace),name:'Same work, updated document name'}});assert.equal(replaced.status,200,JSON.stringify(replaced));const afterReplace=replaced.ledger.handoffs.find(h=>h.id==='quick-sheet');assert.equal(afterReplace.status,'In progress');assert.equal(afterReplace.events.length,beforeReplace.events.length);assert.equal(domain.issuedQuantity(replaced.ledger,qrow),reservedBefore);assert.equal(afterReplace.number,beforeReplace.number);const changedCopy=structuredClone(beforeReplace);changedCopy.allocations[0].quantity++;assert.equal((await call({operation:'replace',id:'quick-sheet',expectedVersion:replaced.version,handoff:changedCopy})).status,409,'replacement cannot change issued work');
  const photoOrder=makeOrder('catalog-photo');const entry=catalog.catalogFromOrders([photoOrder])[0];entry.images=[{id:'photo',name:'Catalog Product',mimeType:'image/png',size:68,storageKey:'shared:catalog-product-photo'}];photoOrder.products[0].catalogEntryId=entry.id;photoOrder.products[0].catalogSnapshotSignature=entry.id;assert.equal(catalog.isOriginalCatalogVariant(photoOrder,photoOrder.products[0]),true);
  sqlite.prepare("INSERT INTO erp_preferences(business_id,key,value_json,version,updated_at,updated_by_user_id,updated_by_email) VALUES('seiko',?,?,1,'now','owner','owner@example.invalid')").run('catalog.entry.'+entry.id,JSON.stringify(entry));insert.run(photoOrder.orderId,photoOrder.details.orderNo,JSON.stringify(photoOrder),order.orderId);
  const withPhoto=await call({operation:'list',orderIds:[photoOrder.orderId]});assert.equal(withPhoto.status,200,JSON.stringify(withPhoto));assert.ok(domain.productionDemand(withPhoto.orders).every(row=>row.images[0].storageKey==='shared:catalog-product-photo'),'exact catalog variant supplies its photo without image bytes in business records');
  photoOrder.products[0].specifications[0].defaultValue='Different Colour';sqlite.prepare('UPDATE erp_orders SET document_json=? WHERE id=?').run(JSON.stringify(photoOrder),photoOrder.orderId);const changedPhoto=await call({operation:'list',orderIds:[photoOrder.orderId]});assert.ok(domain.productionDemand(changedPhoto.orders).every(row=>!row.images?.length),'a modified variant cannot borrow an unrelated catalog photo');
  const filterOrder=makeOrder('filtered-claim');delete filterOrder.records[1].values['measurement:waist:product:shirt'];insert.run(filterOrder.orderId,filterOrder.details.orderNo,JSON.stringify(filterOrder),order.orderId);const filterSources=await call({operation:'list',orderIds:[filterOrder.orderId]}),filterSelection={'filtered-claim':{shirt:['a']}},filterRows=domain.productionDemand(filterSources.orders,{},filterSelection),filterDraft={...handoff(filterRows,'filtered-claim-sheet'),sourceMembers:filterSelection};const excess=structuredClone(filterDraft);excess.allocations[0].quantity=4;assert.equal((await call({operation:'save',expectedVersion:filterSources.version,handoff:excess,release:true})).status,409,'filter scope cannot claim unselected students');assert.equal((await call({operation:'save',expectedVersion:filterSources.version,handoff:{...filterDraft,sourceMembers:{'filtered-claim':{shirt:['missing']}}},release:true})).status,409);const filteredSaved=await call({operation:'save',expectedVersion:filterSources.version,handoff:filterDraft,release:true});assert.equal(filteredSaved.status,200,JSON.stringify(filteredSaved));const filteredAllocation=filteredSaved.ledger.handoffs.find(h=>h.id===filterDraft.id).allocations[0];assert.equal(filteredAllocation.quantity,2);assert.equal(filteredAllocation.issuedMembers.length,1);assert.equal(filteredAllocation.issuedMembers[0].recordId,'a');assert.equal(domain.productionRemaining(filteredSaved.ledger,domain.productionDemand(filterSources.orders)[0]),2,'the unselected student remains available for a later handoff');
  role=null;assert.equal((await call({operation:'list',orderIds:[order.orderId]})).status,401);
 }finally{sqlite.close();}
});


test('cancelled people/orders and pending optional colour rules cannot be silently issued',()=>{const order=makeOrder('checks');order.status='Cancelled';assert.equal(domain.productionDemand([{order,version:1}]).length,0);order.status='Active';order.fields=[{id:'name',name:'Name',type:'text',required:true},{id:'class',name:'Class',type:'text'},{id:'state',name:'Status',type:'text'}];order.records=[{recordId:'a',personId:'a',values:{'field:name':'A','field:class':'','measurement:length:product:shirt':28}},{recordId:'b',personId:'b',values:{'field:name':'B','field:state':'Cancelled','measurement:length:product:shirt':28}}];order.products[0].specifications=[{id:'colour',name:'Colour',role:'colour',mode:'by_group',required:false,groupFieldId:'class',groupRules:[{conditions:[{fieldId:'class',match:'11'}],conditionMode:'all',value:'Blue'}],defaultValue:''}];const demand=domain.productionDemand([{order,version:1}]);assert.equal(demand.length,1);assert.equal(demand[0].unresolved,true,'pending group details remain unresolved even when optional');assert.throws(()=>domain.validateRelease(handoff(demand),{handoffs:[]},demand),/needs details/i);order.records[0].values['field:class']='12';order.products[0].specifications[0].groupRules[0].conditions[0].match='11,12';assert.equal(domain.productionDemand([{order,version:2}])[0].unresolved,false);});

test('refreshing a draft preserves partial quantities while accepting unchanged source identities',()=>{const order=makeOrder(),old=domain.productionDemand([{order,version:1}]),draft=handoff(old);draft.allocations[0].quantity=1;const fresh=domain.refreshDraftSources(draft,domain.productionDemand([{order,version:2}]));assert.equal(fresh.allocations[0].quantity,1);assert.ok(fresh.allocations.every(row=>row.sourceVersion===2));const events={...draft,events:[{allocationKey:old[0].key,operation:'Cutting',quantity:1,rejects:1}]};assert.equal(domain.completedQuantity(events,old[0].key,'cutting'),1);assert.equal(domain.processedQuantity(events,old[0].key,'cutting'),2);});

test('portable production documents retain their rendered identity and content',()=>{const print=load('app/lib/production-document.ts');const html=print.productionDocumentHtml('<h2>PH-00001</h2><table><tr><td>Blue &amp; white</td><td>209</td></tr></table>');assert.match(html,/class="copy"/);assert.match(html,/PH-00001/);assert.match(html,/Blue &amp; white/);assert.match(html,/@page/);assert.throws(()=>print.productionDocumentHtml(''),/Prepare a production sheet/i);});


test('the first save-and-issue checks source revisions atomically before creating any handoff',async()=>{const sqlite=new DatabaseSync(':memory:');try{for(const file of fs.readdirSync('migrations').sort())sqlite.exec(fs.readFileSync('migrations/'+file,'utf8'));let race=true;const order=makeOrder('first-issue');sqlite.prepare("INSERT INTO erp_orders(id,business_id,order_no,status,document_json,version,created_at,created_by_user_id,created_by_email,updated_at,updated_by_user_id,updated_by_email) VALUES(?,'seiko',?,'Active',?,1,'now','owner','owner@example.invalid','now','owner','owner@example.invalid')").run(order.orderId,order.details.orderNo,JSON.stringify(order));const db={withSession(){return this;},prepare(sql){let args=[];const stmt=sqlite.prepare(sql);return {bind(...values){args=values;return this;},async first(){return stmt.get(...args)||null;},async all(){return {results:stmt.all(...args)};},runSync(){return {meta:{changes:stmt.run(...args).changes}};}};},async batch(rows){if(race){race=false;sqlite.prepare('UPDATE erp_orders SET version=version+1').run();}sqlite.exec('BEGIN');try{const results=rows.map(row=>row.runSync());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};const api=load('app/api/erp/production/route.ts',{'cloudflare:workers':{env:{DB:db}},'../../../lib/server-erp-auth':{authenticateActor:async()=>({userId:'owner',email:'owner@example.invalid'}),authorizePermission:async()=>({role:'owner'})},'../../../lib/production-handoffs':domain,'../../../lib/garment-catalog':catalog});const issue=async version=>{const response=await api.POST(new Request('https://test.invalid/api/erp/production',{method:'POST',body:JSON.stringify({businessId:'seiko',operation:'save',expectedVersion:0,release:true,handoff:handoff(domain.productionDemand([{order,version}]),'first')})}));return {status:response.status,...await response.json()};};assert.equal((await issue(1)).status,409);assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM jinam_shared_records WHERE collection='production-handoffs-v1'").get().n,0,'a raced first issue writes neither ledger nor handoff');const confirmed=await issue(2);assert.equal(confirmed.status,200,JSON.stringify(confirmed));assert.equal(confirmed.ledger.handoffs[0].status,'Released');}finally{sqlite.close();}});

test('cutting display groups specifications before naturally ordered sizes without changing allocations or compatibility',()=>{
 const rows=domain.productionDemand([{order:makeOrder('one','Blue'),version:1},{order:makeOrder('two','Red'),version:2}]).map(allocation);
 rows.push({...rows[0],key:'small',variant:'Length: 8',quantity:1},{...rows[0],key:'medium',variant:'Length: 10',quantity:3});
 const original=JSON.stringify(rows),sections=domain.cuttingSections(rows);
 assert.deepEqual(Array.from(sections,x=>x.specifications),['Colour: Blue','Colour: Red']);
 assert.equal(sections[0].quantity,8);assert.equal(sections[1].quantity,4);
 assert.deepEqual(Array.from(sections[0].allocations,x=>x.variant),['Length: 8','Length: 10','Length: 28','Length: 28 / Waist: 36']);
 assert.equal(sections.reduce((n,x)=>n+x.quantity,0),rows.reduce((n,x)=>n+x.quantity,0));
 assert.equal(domain.cuttingSections(rows,'size').length,1);assert.equal(JSON.stringify(rows),original,'view settings never mutate saved source allocations');
 const incompatible={...rows[0],key:'other-pattern',cuttingSignature:'different panels'};
 assert.equal(domain.cuttingGroups(domain.cuttingSections([rows[0],incompatible])[0].allocations).length,2,'the display grouping never merges incompatible cutting patterns');
});

test('different collar designs and main colours can share one explicitly confirmed cutting stack',()=>{
 const blue=makeOrder('blue','Blue'),red=makeOrder('red','Red');
 blue.products[0].specifications.push({id:'collar',name:'Collar pattern',role:'pattern',mode:'same_for_all',defaultValue:'Style A',required:true,groupRules:[]});
 red.products[0].specifications.push({id:'collar',name:'Collar pattern',role:'pattern',mode:'same_for_all',defaultValue:'Style B',required:true,groupRules:[]});
 const demand=domain.productionDemand([{order:blue,version:1},{order:red,version:1}]).filter(row=>!row.variant.includes('Waist'));
 const plan=handoff(demand);plan.allocations.forEach(row=>{row.lay='L1';row.stack='Mixed main colours';});plan.lays=[{id:'L1',pattern:'Shared body pattern',fabric:'',width:'',stretch:'',grain:'',direction:'',checks:'',confirmed:false}];
 assert.equal(domain.cuttingGroups(plan.allocations,plan.lays).length,2,'specification differences are not automatically treated as the same cutting pattern');assert.equal(domain.cuttingGroups(plan.allocations,[],true).length,1,'a simple PDF size summary combines quantities without claiming cutting compatibility or requiring a plan');assert.equal(domain.cuttingGroups(plan.allocations,[],true)[0].quantity,4);
 assert.throws(()=>domain.validateRelease(plan,{handoffs:[]},demand),/Confirm pattern/);
 plan.lays[0].confirmed=true;domain.validateRelease(plan,{handoffs:[]},demand);
 const groups=domain.cuttingGroups(plan.allocations,plan.lays);assert.equal(groups.length,1);assert.equal(groups[0].quantity,4);assert.equal(groups[0].allocations.length,2);
 assert.ok(groups[0].allocations.some(row=>row.specifications.includes('Style A')));assert.ok(groups[0].allocations.some(row=>row.specifications.includes('Style B')));
 plan.lays[0].fabric='Cotton';plan.lays[0].width='60 inches';const sections=domain.cuttingSections(plan.allocations,'stack',plan.lays);assert.match(sections[0].details,/Fabric: Cotton.*Width: 60 inches/);assert.equal(sections.length,1);assert.match(sections[0].label,/Shared body pattern.*Mixed main colours/);
 plan.allocations[1].stack='Separate stack';assert.equal(domain.cuttingSections(plan.allocations,'stack',plan.lays).length,2);assert.equal(domain.cuttingGroups(plan.allocations,plan.lays).length,2,'separate physical stacks retain separate quantities');
});

test('addition groups exclude earlier deliveries without double subtracting issued work',()=>{const order=makeOrder();order.records=order.records.slice(0,2);order.records[1].values=structuredClone(order.records[0].values);order.commerce={people:{b:{batch:'Second visit'}},deliveries:[{recordId:'a',productId:'shirt',kind:'delivery',quantity:2}],rules:[],issues:[]};let all=domain.productionDemand([{order,version:1}]);assert.equal(all.length,1);assert.equal(domain.productionRemaining({handoffs:[]},all[0]),2);const selected=domain.productionDemand([{order,version:1}],{one:'batch:Second visit'});assert.equal(selected[0].quantity,2);assert.equal(selected[0].members.length,1);assert.equal(selected[0].members[0].recordId,'b');const old=domain.productionDemand([{order,version:1}],{one:'original'});assert.equal(domain.productionRemaining({handoffs:[]},old[0]),0);const issued={...handoff(old),status:'Issued'};assert.equal(domain.productionRemaining({handoffs:[issued]},all[0]),2);});

test('reference lines retain supplied measurements without borrowing personal values or reserving demand',()=>{
 const source={order:makeOrder(),version:3};
 const rows=domain.parseReferenceLines('Collared T Shirt | Size: 26 | 2\nCollared T Shirt | Size: 26 / Waist: 34 | 1\nCollared T Shirt | Size: 26 | 1',source);
 assert.equal(rows.length,2);assert.equal(rows[0].quantity,3);assert.equal(rows[0].specifications,'');assert.equal(rows[0].members.length,0);
 const ref={...handoff(rows),purpose:'reference',reason:'Supplied sizes'};
 assert.equal(domain.refreshDraftSources(ref,[]),ref);assert.equal(domain.issuedQuantity({handoffs:[ref]},rows[0]),0);
 assert.throws(()=>domain.validateRelease(ref,{handoffs:[]},[]),/Reference sheets cannot be issued/);
 for(const line of ['Unknown | Size: 26 | 1','Collared T Shirt | Size: 26 | -1','Collared T Shirt | Size: 26 | 1.5','Collared T Shirt | | 1'])assert.throws(()=>domain.parseReferenceLines(line,source));
});

test('compact production pages balance six complete garment tables and preserve large-table pagination',()=>{
 const document=load('app/lib/production-document.ts');
 const heights=[180,205,130,175,105,105],plan=document.compactProductionColumns(heights,650);
 assert.deepEqual(Array.from(plan),[0,1,0,1,0,1]);
 assert.equal(document.compactProductionColumns([1000,1000],650),null);
 assert.equal(document.compactProductionColumns([500,500,500],650),null);
 assert.equal(document.compactProductionColumns([NaN],650),null);
});


test('production preserves combined length/waist notation separately for every garment',()=>{
 const order=makeOrder();order.products.push({...order.products[0],id:'pant',name:'Track Pant'});order.measurements[0].appliesTo.push('pant');
 order.records=[{recordId:'one',personId:'one',values:{'measurement:length:product:shirt':'26/34','measurement:length:product:pant':'36/34'}}];
 const demand=domain.productionDemand([{order,version:1}]);assert.equal(demand.length,2);
 assert.ok(demand.some(row=>row.productId==='shirt'&&row.variant.includes('26/34')&&!row.unresolved));
 assert.ok(demand.some(row=>row.productId==='pant'&&row.variant.includes('36/34')&&!row.unresolved));
});

test('cutting diagnostics ignore version-only edits and report real quantities or people changes',()=>{
 const rows=domain.productionDemand([{order:makeOrder(),version:1}]),saved=handoff(rows),unchanged=domain.productionDemand([{order:makeOrder(),version:7}]);assert.equal(domain.productionSourceChanges(saved,unchanged).length,0);
 const changed=structuredClone(unchanged);changed[0].quantity++;assert.ok(domain.productionSourceChanges(saved,changed)[0].reasons.includes('Quantity Changed'));
 const people=structuredClone(unchanged);people[0].members[0].recordId='replacement-person';assert.ok(domain.productionSourceChanges(saved,people)[0].reasons.includes('People Changed'));
});

test('exact handoff content ignores generated identity but distinguishes sizes, people, quantities and specifications',()=>{
 const original=handoff(domain.productionDemand([{order:makeOrder(),version:1}])),copy=structuredClone(original);copy.id='other';copy.name='Renamed';copy.number='PH-999';copy.createdAt='later';assert.equal(domain.productionContentKey(original),domain.productionContentKey(copy));
 for(const field of ['quantity','variant','specifications']){const changed=structuredClone(copy);changed.allocations[0][field]=field==='quantity'?99:'Changed';assert.notEqual(domain.productionContentKey(original),domain.productionContentKey(changed));}
 const changed=structuredClone(copy);changed.allocations[0].members[0].recordId='another-person';assert.notEqual(domain.productionContentKey(original),domain.productionContentKey(changed));
});

test('filtered handoff demand preserves exact people and garment scope within each order',()=>{
 const a=makeOrder('scope-a'),b=makeOrder('scope-b'),orders=[{order:a,version:1},{order:b,version:1}],selection={'scope-a':{shirt:['a']},'scope-b':{shirt:['b']}};
 assert.equal(domain.validProductionMembers(selection,orders),true);assert.equal(domain.validProductionMembers({'scope-a':{shirt:['foreign']}},orders),false);assert.equal(domain.validProductionMembers({'scope-a':{unknown:['a']}},orders),false);assert.equal(domain.validProductionMembers({'foreign':{shirt:['a']}},orders),false);
 const rows=domain.productionDemand(orders,{},selection);assert.equal(rows.reduce((n,r)=>n+r.quantity,0),4);assert.equal(rows.length,2);assert.equal(rows.find(r=>r.orderId==='scope-a').members[0].recordId,'a');assert.equal(rows.find(r=>r.orderId==='scope-b').members[0].recordId,'b');assert.ok(rows.every(r=>r.members.length===1));
});

test('missing logo is pending rather than a production blocker; measurements and non-artwork requirements still apply',()=>{
 const order=makeOrder('pending-logo');order.products[0].specifications.push({id:'logo',name:'Logo',role:'asset',mode:'by_group',required:true,groupFieldId:'class',groupRules:[{match:'1',value:'School Logo'}],defaultValue:'',attachments:[]});
 let rows=domain.productionDemand([{order,version:1}]);assert.ok(rows.every(row=>!row.unresolved));assert.ok(rows.every(row=>row.specifications.includes('Logo: Pending')));assert.equal(rows.reduce((n,r)=>n+r.quantity,0),4);assert.doesNotThrow(()=>domain.validateRelease(handoff(rows),{handoffs:[]},rows));
 const document=load('app/lib/production-document.ts');assert.match(document.productionHandoffContent(handoff(rows)),/Logo: Pending/);assert.doesNotMatch(document.productionHandoffContent(handoff(rows)),/productionProductPhoto/);
 order.products[0].specifications.at(-1).attachments=[{id:'logo-file',name:'School Logo.png',mimeType:'image/png',size:68,storageKey:'shared:school-logo'}];rows=domain.productionDemand([{order,version:2}]);assert.ok(rows.every(row=>!row.unresolved&&row.specifications.includes('Logo: School Logo.png')&&!row.specifications.includes('Logo: Pending')));
 order.products[0].specifications[0].defaultValue='';assert.ok(domain.productionDemand([{order,version:3}]).every(row=>row.unresolved),'required fabric/colour stays protected');order.products[0].specifications[0].defaultValue='Blue';delete order.records[0].values['measurement:length:product:shirt'];assert.ok(domain.productionDemand([{order,version:4}]).some(row=>row.unresolved),'missing measurements are not fabricated');
});
