import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
const load=(path,imports={})=>{const exports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>{assert.ok(imports[n],n);return imports[n];},crypto,structuredClone,Response,Request,Headers,Intl});return exports;};
const statuses=load('app/lib/order-statuses.ts');
const domain=load('app/lib/order-domain.ts',{'./order-statuses':statuses});
const assistant=load('app/lib/assistant-domain.ts',{'./order-domain':domain});
const prompt=load('app/lib/assistant-prompt.ts');

test('proposal review displays nested recipient conditions before confirmation',()=>{
  const exports={};
  const compiled=ts.transpileModule(fs.readFileSync('app/assistant-review.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(compiled,{exports,require:name=>{assert.equal(name,'react/jsx-runtime');return jsxRuntime;}});
  const order={...structuredClone(prompt.assistantOrderExample),orderId:'review-test',records:[],fields:[{id:'class',name:'Class / Section'},{id:'gender',name:'Gender'}]};
  order.products[0].specifications[0].groupRules=[{conditionMode:'all',conditions:[{fieldId:order.fields[0].id,match:'11,12'},{fieldId:order.fields[1].id,match:'Male'}],value:'Blue Milange'}];
  const html=renderToStaticMarkup(createElement(exports.AssistantReview,{value:{resultingOrder:assistant.assistantOrderReview(order)}}));
  assert.ok(html.includes(`${order.fields[0].name}: 11,12`));
  assert.ok(html.includes(`${order.fields[1].name}: Male`));
  assert.match(html,/Blue Milange/);
  assert.doesNotMatch(html,/Expand the order/);
  // The generic depth guard still applies to unrelated oversized payloads.
  const guarded=renderToStaticMarkup(createElement(exports.AssistantReview,{value:{nested:{}},depth:9}));
  assert.match(guarded,/Additional Details/);
});
test('real edit tool proposes from authoritative order and preserves its version and untouched data',async()=>{
  const order={...structuredClone(prompt.assistantOrderExample),orderId:'test-existing-order',status:'Draft',archived:false,details:{...prompt.assistantOrderExample.details,clientName:'TEST CLIENT',contactNumber:'0000000000',orderNo:'2099-01-001',attnRequired:false},updatedAt:'2099-01-01',records:[{recordId:'r1',personId:'P-0001',values:{'field:f-name':'TEST PERSON'}}]};
  order.products[0].specifications[0].groupRules=[{match:'misleading old label',conditions:[{fieldId:'f-name',match:'actual group'}],conditionMode:'all',value:'Blue'}];
  const original=JSON.stringify(order);let writes=0;
  const orders={POST:async request=>{const body=await request.json();if(body.operation==='list')return Response.json({ok:true,data:{orders:[{order,version:7}]}});writes++;assert.equal(body.expectedVersion,7);return Response.json({ok:false,message:'Order changed on another device'},{status:409});}};
  const stub={POST:async()=>Response.json({ok:true})};
  const searched=[];
  const lookup={POST:async request=>{const {query}=await request.json();searched.push(query);return Response.json({ok:true,results:[],related:query==='Example'?[{id:'candidate',kind:'Order',title:'2099-01-001'}]:[],hasMore:false});}};
  const tools=load('app/lib/server-assistant-tools.ts',{
    'cloudflare:workers':{env:{DB:{prepare:()=>({bind:()=>({first:async()=>({document_json:JSON.stringify(order),version:7})})})}}},'../api/erp/orders/route':orders,'../api/erp/search/route':lookup,'../api/erp/people/route':stub,'../api/erp/production/route':stub,'../api/erp/billing/route':stub,'../api/erp/order-billing/route':stub,'../api/seiko/route':stub,
    './server-erp-auth':{authenticateActor:async()=>({userId:'owner'}),authorizePermission:async()=>({role:'owner'})},'./assistant-prompt':prompt,'./assistant-order-plan':load('app/lib/assistant-order-plan.ts'),'./order-commerce':{redactCommercialPrices:o=>o},'./assistant-queries':load('app/lib/assistant-queries.ts',{'./order-domain':domain}),'./assistant-domain':assistant,'./order-domain':domain,'./seiko-billing':{},
  });
  const ctx={request:new Request('https://test.invalid'),business:'seiko',userId:'owner'};
  const setup=await tools.readAssistantTool(ctx,'order_setup',{orderId:'2099-01-001'});
  assert.equal(setup.personCount,1);assert.equal(setup.version,7);assert.equal(setup.records,undefined);
  assert.match(setup.note,/No fresh Google Sheets/);
  assert.equal(setup.products[0].specifications[0].groupRules[0].match,undefined);
  assert.equal(setup.interpretation.garments[0].specifications[0].rules[0].conditions[0].values,'actual group');
  const found=await tools.readAssistantTool(ctx,'search',{query:'Example Academy, Fictional Village'});
  assert.equal(found.related.length,1);assert.equal(found.related[0].id,'candidate');assert.ok(searched.includes('Example'));assert.match(found.note,/candidates/);
  const added=await tools.prepareAssistantAction(ctx,'add_order_specifications',{orderId:order.orderId,productName:'Shirt',specifications:[{name:'Logo',value:'Required; artwork awaiting confirmation',role:'asset'},{name:'Logo status',value:'Awaiting design',role:'attribute'}]});
  assert.equal(added.tool,'edit_order');assert.equal(added.payload.expectedVersion,7);
  assert.deepEqual(JSON.parse(JSON.stringify(added.payload.order.products[0].specifications[0])),order.products[0].specifications[0]);
  assert.equal(added.payload.order.products[0].specifications.length,3);assert.equal(added.payload.order.products[0].specifications[1].required,true);
  assert.equal(added.payload.order.records[0].personId,'P-0001');assert.equal(JSON.stringify(order),original);
  await assert.rejects(()=>tools.prepareAssistantAction(ctx,'add_order_specifications',{orderId:order.orderId,productName:'Shirt',specifications:[{name:'Body colour',value:'Changed'}]}),/already exists/);
  const prepared=await tools.prepareAssistantAction(ctx,'edit_order',{orderId:order.orderId,patches:[{path:'/products/0/specifications/0/defaultValue',value:'Navy blue'}]});
  assert.equal(writes,0);assert.equal(JSON.stringify(order),original);assert.equal(prepared.payload.expectedVersion,7);assert.equal(prepared.payload.order.records[0].values['field:f-name'],'TEST PERSON');
  await assert.rejects(()=>tools.executeAssistantAction(ctx,prepared),/changed on another device/);assert.equal(writes,1);assert.equal(JSON.stringify(order),original);
});
test('fictional class/gender order preserves the agreed package quantities and prices',()=>{
  const order={...structuredClone(prompt.assistantOrderExample),orderId:'test-rules-order',status:'Draft',archived:false,updatedAt:'2099-01-01',details:{...prompt.assistantOrderExample.details,clientName:'TEST CLIENT',contactNumber:'0000000000',orderNo:'2099-01-002',attnRequired:false},fields:[{id:'class',name:'Class',type:'text',options:[],required:false},{id:'gender',name:'Gender',type:'text',options:[],required:false}]};
  const group=(classes,gender,quantity)=>({match:'',quantity,conditionMode:'all',conditions:[{fieldId:'class',match:classes},{fieldId:'gender',match:gender}]});
  const base=order.products[0];
  order.products=[{...base,id:'pants',name:'Pant',defaultQuantity:0,quantityMode:'by_group',quantityGroupRules:[group('BV, 1-7','Male',2),group('8','Male',1)],specifications:[]},{...base,id:'leggings',name:'Long Leggings',defaultQuantity:0,quantityMode:'by_group',quantityGroupRules:[group('BV, 1-4','Female',1)],specifications:[]},{...base,id:'tops',name:'Top',defaultQuantity:0,quantityMode:'by_group',quantityGroupRules:[group('5-7','Female',2),group('8','Female',1)],specifications:[]}];order.measurements=[];
  const record=(c,g)=>({recordId:'test',personId:'P-0001',values:{'field:class':c,'field:gender':g}});
  assert.equal(domain.quantityForRecord(order.products[0],record('4','Male')),2);
  assert.equal(domain.quantityForRecord(order.products[0],record('8','Male')),1);
  assert.equal(domain.quantityForRecord(order.products[1],record('BV','Female')),1);
  assert.equal(domain.quantityForRecord(order.products[1],record('5','Female')),0);
  assert.equal(domain.quantityForRecord(order.products[2],record('8','Female')),1);
  assert.equal(domain.quantityForRecord(order.products[2],record('7','Female')),2);
});

test('count tool resolves misspelling, reads one live snapshot, returns no student rows and enforces business permissions',async()=>{
 const order={orderId:'aggregate-test',status:'Active',details:{orderNo:'TEST-001',clientName:'M S Dosvada'},googleSheet:{id:'test-sheet'},fields:[{id:'name',name:'Name'},{id:'class',name:'Class / Section'}],measurements:[],products:['T-Shirt','Track Pant'].map((name,i)=>({id:'p'+i,name,quantityMode:'same_for_all',defaultQuantity:1,quantityGroupRules:[],specifications:[]})),records:[]};
 const snapshot={...order,records:Array.from({length:80},(_,i)=>({recordId:'r'+i,personId:'P'+i,values:{'field:name':'Test person '+i,'field:class':i<60?'6':'7'}}))};
 let allowed=true,reads=0,snapshots=0,broken=false;
 const stub={POST:async()=>{throw Error('Unrelated person, finance or search API must not be called');}};
 const exports=load('app/lib/server-assistant-tools.ts',{
  'cloudflare:workers':{env:{DB:{prepare(){return {bind(...args){reads++;assert.equal(args[0],'seiko');return {all:async()=>({results:[{id:order.orderId,order_no:order.details.orderNo,status:order.status,client:order.details.clientName,person_count:0}]}),first:async()=>({document_json:JSON.stringify(order),version:7})};}};}}}},
  '../api/erp/orders/route':stub,'../api/erp/search/route':stub,'../api/erp/people/route':stub,'../api/erp/production/route':stub,'../api/erp/billing/route':stub,'../api/erp/order-billing/route':stub,'../api/seiko/route':stub,
  './server-erp-auth':{authenticateActor:async()=>({userId:'owner'}),authorizePermission:async()=>allowed},'./assistant-prompt':prompt,'./assistant-order-plan':load('app/lib/assistant-order-plan.ts'),'./order-commerce':{},'./assistant-domain':assistant,'./order-domain':domain,'./seiko-billing':{},
  './assistant-queries':load('app/lib/assistant-queries.ts',{'./order-domain':domain}),'./server-order-sheets':{readOrderSheetSnapshot:async()=>{snapshots++;if(broken)throw Error('Sheets unavailable');return {order:snapshot,checkedAt:'test-time',source:'Validated live Google Sheet snapshot'};}},
 });
 const ctx={request:new Request('https://test.invalid'),business:'seiko',userId:'owner'};
 const result=await exports.readAssistantTool(ctx,'order_counts',{query:'MS Doswada',products:['TS','TP'],filters:[{field:'Class',match:'6'}]});
 assert.equal(result.allSelectedProductsPeople,60);assert.equal(result.matchedPeople,60);assert.equal(snapshots,1);assert.equal(result.records,undefined);assert.equal(result.source,'Validated live Google Sheet snapshot');assert.match(result.answer,/60 people/);assert.equal(order.records.length,0);
 broken=true;await assert.rejects(()=>exports.readAssistantTool(ctx,'order_counts',{orderId:order.orderId,products:['TP']}),/Sheets unavailable/);
 allowed=false;const before=reads;await assert.rejects(()=>exports.readAssistantTool(ctx,'order_counts',{query:'MS Doswada',products:['TP']}),/permission/);assert.equal(reads,before);
});

test('client details tool reads only same-business saved client metadata, with no mutation or student rows',async()=>{let allowed=true,reads=0;const stub={POST:async()=>{throw Error('No other API is needed for client metadata');}};const tools=load('app/lib/server-assistant-tools.ts',{'cloudflare:workers':{env:{DB:{prepare(sql){assert.match(sql,/json_extract\(document_json,'\$\.details'\)/);assert.doesNotMatch(sql,/\$\.records|billing|INSERT|UPDATE/);return {bind(business){assert.equal(business,'seiko');reads++;return {all:async()=>({results:[{id:'old-order',order_no:'2099-01-001',status:'Completed',details:JSON.stringify({clientName:'Example Primary School',contactPerson:'Test Contact',contactNumber:'0000000000'})}]})};}};}}}},'../api/erp/orders/route':stub,'../api/erp/search/route':stub,'../api/erp/people/route':stub,'../api/erp/production/route':stub,'../api/erp/billing/route':stub,'../api/erp/order-billing/route':stub,'../api/seiko/route':stub,'./server-erp-auth':{authenticateActor:async()=>({userId:'owner'}),authorizePermission:async()=>allowed},'./assistant-prompt':prompt,'./assistant-order-plan':load('app/lib/assistant-order-plan.ts'),'./order-commerce':{},'./assistant-domain':assistant,'./order-domain':domain,'./seiko-billing':{},'./assistant-queries':load('app/lib/assistant-queries.ts',{'./order-domain':domain})});const ctx={request:new Request('https://test.invalid'),business:'seiko',userId:'owner'};const result=await tools.readAssistantTool(ctx,'client_details',{query:'P S Example'});assert.equal(result.clientDetails.contactNumber,'0000000000');assert.equal(result.sourceOrders[0].orderId,'old-order');assert.equal(result.records,undefined);allowed=false;const before=reads;await assert.rejects(()=>tools.readAssistantTool(ctx,'client_details',{query:'Example'}),/permission/);assert.equal(reads,before);});
