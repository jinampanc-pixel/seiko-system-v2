import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
const modules={};function load(path){if(modules[path])return modules[path];const exports={};modules[path]=exports;vm.runInNewContext(ts.transpileModule(fs.readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:n=>load('app/lib/'+n.replace('./','')+'.ts'),crypto,Map,Set,WeakMap});return exports;}
const model=load('app/lib/order-sheet-model.ts');
function order(){return {orderId:'sheet-order',status:'Active',archived:false,updatedAt:'old',revisions:[],details:{orderNo:'SHEET-001',clientName:'Sample school'},fields:[{id:'name',name:'Name',type:'text',required:true,options:[]},{id:'gender',name:'Gender',type:'dropdown',options:['Boy','Girl']}],products:[{id:'shirt',name:'Shirt',quantityMode:'same_for_all',defaultQuantity:2,specifications:[]},{id:'pant',name:'Trousers',quantityMode:'same_for_all',defaultQuantity:2,specifications:[]}],measurements:[{id:'waist',name:'Waist',shared:true,type:'number',requiredMode:'Always',appliesTo:['pant']}],records:[{recordId:'one',personId:'P-0001',values:{'field:name':'Student A','field:gender':'Boy','measurement:waist:shared':28}},{recordId:'two',personId:'P-0002',values:{'field:name':'Student B','field:gender':'Girl','measurement:waist:shared':26}}]};}
const table=o=>{const cols=model.orderSheetColumns(o);return [cols.map(c=>c.id),cols.map(c=>c.groupLabel),cols.map(c=>c.label),...model.orderSheetRows(o,cols)];};

test('single-product shared waist cannot move trousers ahead of the setup product order',()=>{
 const o=order();o.measurements.push({id:'shirt-length',name:'Length',type:'number',requiredMode:'Optional',appliesTo:['shirt']},{id:'pant-length',name:'Length',type:'number',requiredMode:'Optional',appliesTo:['pant']});
 o.records.forEach(r=>Object.assign(r.values,{'measurement:shirt-length:product:shirt':19,'measurement:pant-length:product:pant':26}));
 const original=JSON.stringify(o),cols=model.orderSheetColumns(o);
 assert.deepEqual([...new Set(cols.filter(c=>c.groupId.startsWith('product:')).map(c=>c.groupId))],['product:shirt','product:pant']);
 const t=table(o),reversedIndexes=[...t[0].keys()].sort((a,b)=>(cols[a].groupId==='product:pant'?0:1)-(cols[b].groupId==='product:pant'?0:1));
 // The stable identity columns stay first; all remaining columns may arrive in a historic order.
 const indexes=[0,1,...reversedIndexes.filter(i=>i!==0&&i!==1)],historic=t.map(row=>indexes.map(i=>row[i]));
 const imported=model.readOrderSheet(o,historic,()=> 'new').order;
 for(const r of imported.records){assert.equal(r.values['measurement:shirt-length:product:shirt'],19);assert.equal(r.values['measurement:pant-length:product:pant'],26);assert.equal(r.values['measurement:waist:shared'],o.records.find(p=>p.recordId===r.recordId).values['measurement:waist:shared']);}
 o.products.reverse();assert.deepEqual([...new Set(model.orderSheetColumns(o).filter(c=>c.groupId.startsWith('product:')).map(c=>c.groupId))],['product:pant','product:shirt']);
 o.products.reverse();assert.equal(JSON.stringify(o),original,'rendering and import must not relabel or swap stored values');
});

test('truly shared measurements keep their existing keyboard position while product groups follow setup',()=>{
 const o=order();o.measurements[0].appliesTo=['shirt','pant'];
 o.measurements.push({id:'shirt-length',name:'Length',type:'number',appliesTo:['shirt']},{id:'pant-length',name:'Length',type:'number',appliesTo:['pant']});
 const grid=load('app/lib/measurement-entry-grid.ts'),columns=[{id:'field:name',label:'Name',groupId:'record',groupLabel:'Person'},{id:'measurement:shirt-length:product:shirt',label:'Length',groupId:'product:shirt',groupLabel:'Shirt'},{id:'measurement:waist:shared',label:'Waist',groupId:'shared',groupLabel:'Shared'},{id:'measurement:pant-length:product:pant',label:'Length',groupId:'product:pant',groupLabel:'Trousers'}];
 const before=JSON.stringify(columns),displayed=grid.entryDisplayColumns(o,columns);
 assert.deepEqual(Array.from(displayed,c=>c.id),columns.map(c=>c.id),'a shared waist must not become the first measurement reached by Enter');
 o.products.reverse();assert.deepEqual(Array.from(grid.entryDisplayColumns(o,columns),c=>c.groupId),['record','product:pant','shared','product:shirt']);
 assert.equal(JSON.stringify(columns),before);
});
test('saved-person summaries preserve combined/shared measurements and exact zero exceptions without editing data',()=>{
 const summary=load('app/lib/order-person-summary.ts'),o=order();o.measurements.push({id:'length',name:'Length',type:'text',requiredMode:'Optional',appliesTo:['shirt']});o.records[0].values['measurement:length:product:shirt']='36/34';o.records[0].values['product:shirt:assigned_qty']=1;
 const before=JSON.stringify(o),rows=summary.personGarmentSummary(o,o.records[0]);assert.equal(rows.find(row=>row.id==='shirt').measurements,'Length: 36/34');assert.equal(rows.find(row=>row.id==='pant').measurements,'Waist: 28');assert.equal(rows.find(row=>row.id==='shirt').quantity,1);assert.equal(JSON.stringify(o),before);
 o.records[0].values['product:pant:assigned_qty']=0;assert.equal(summary.personGarmentSummary(o,o.records[0]).some(row=>row.id==='pant'),false);
});

test('Awaiting imported after reconnect permits logo setup saves without making the student billable',()=>{
 const o=order(),t=table(o);t[3][t[0].indexOf('_state')]='Awaiting';
 const synced=model.readOrderSheet(o,t,()=> 'new').order;
 const commerce=load('app/lib/order-commerce.ts');
 assert.equal(synced.commerce.people.one.reason,'');
 assert.equal(commerce.validateCommerce(synced),'');
 const saved=structuredClone(synced);saved.products[0].specifications.push({id:'logo',name:'Logo',role:'asset',mode:'same_for_all',defaultValue:'Awaiting file',groupRules:[],attachments:[],required:true});
 assert.equal(commerce.validateCommerce(saved,synced),'');
 assert.equal(commerce.recordEligibility(saved,saved.records[0]).eligible,false);
 assert.equal(JSON.stringify(saved.records),JSON.stringify(synced.records));assert.equal(JSON.stringify(saved.commerce),JSON.stringify(synced.commerce));
 saved.commerce.people.one={state:'hold',reason:''};assert.match(commerce.validateCommerce(saved),/hold reason.*P-0001/);
 saved.commerce.people.one={state:'active',reason:'',overrideReason:''};assert.equal(commerce.validateCommerce(saved),'');
 saved.commerce.people.one.rateOverrides={price:-1};assert.match(commerce.validateCommerce(saved),/prices.*P-0001/);
});
test('sheet schema retains field identities, shared measurements and explicit piece quantities',()=>{const o=order(),t=table(o);assert.equal(t[0][0],'_record_id');assert.ok(t[0].includes('measurement:waist:shared'));assert.ok(t[0].includes('product:shirt:assigned_qty'));assert.equal(t[3][t[0].indexOf('product:shirt:assigned_qty')],2);const built=model.sheetInitialRequests(o);assert.ok(built.requests.some(r=>r.addProtectedRange));assert.ok(built.requests.some(r=>r.setDataValidation));});
test('sheet edits and additions retain stable identities and never modify prices, deliveries or invoices',()=>{const o=order();o.commerce={rules:[{id:'price',rate:900}],people:{one:{state:'active',reason:'',rateOverrides:{price:850}}},deliveries:[{id:'del'}],issues:[]};const t=table(o);t[3][t[0].indexOf('measurement:waist:shared')]=30;const added=t[4].slice();added[0]='';added[1]='';added[t[0].indexOf('field:name')]='Added student';t.push(added);const result=model.readOrderSheet(o,t,()=> 'new-person');assert.equal(result.order.records.length,3);assert.equal(result.order.records[0].recordId,'one');assert.equal(result.order.records[0].values['measurement:waist:product:pant'],30);assert.equal(result.identities[0].row,5);assert.equal(result.order.records[2].recordId,'new-person');assert.equal(result.order.commerce.rules[0].rate,900);assert.equal(result.order.commerce.people.one.rateOverrides.price,850);assert.equal(result.order.commerce.deliveries[0].id,'del');});
test('duplicates, invalid sizes/quantities, missing people and removed structural headers stop the entire import',()=>{const o=order();let t=table(o);t[4][0]='one';assert.throws(()=>model.readOrderSheet(o,t,()=> 'id'),/duplicate/i);t=table(o);t.pop();assert.throws(()=>model.readOrderSheet(o,t,()=> 'id'),/missing from the sheet/i);t=table(o);t[3][t[0].indexOf('product:shirt:assigned_qty')]=-1;assert.throws(()=>model.readOrderSheet(o,t,()=> 'id'),/whole quantity/i);t=table(o);t[0][t[0].indexOf('field:name')]='broken';assert.throws(()=>model.readOrderSheet(o,t,()=> 'id'),/column is missing/i);});
test('cancellation preserves a person and their history instead of deleting their row',()=>{const o=order(),t=table(o);t[3][t[0].indexOf('_state')]='Cancelled';const result=model.readOrderSheet(o,t,()=> 'id');assert.equal(result.order.records.length,2);assert.equal(result.order.commerce.people.one.state,'cancelled');});
test('user strings are exported as literal values rather than executable formulas',()=>{assert.equal(model.sheetCell('=IMPORTXML("https://example.invalid")').userEnteredValue.stringValue,'=IMPORTXML("https://example.invalid")');});

test('guided person entry changes only selected cells, rejects conflicting edits and preserves sheet-only work',()=>{const o=order(),t=table(o),key='measurement:waist:shared';let edit={recordId:'one',isNew:false,changes:{[key]:'30'},expected:{[key]:28}};t[3][t[0].indexOf('field:name')]='Edited in sheet';const plan=model.prepareSheetPersonEdit(o,t,edit);assert.equal(plan.updates.length,1);assert.equal(plan.updates[0].value,30);assert.equal(plan.values[t[0].indexOf('field:name')],'Edited in sheet');t[3][t[0].indexOf(key)]=31;assert.throws(()=>model.prepareSheetPersonEdit(o,t,edit),/changed in Sheets/);});
test('guided additions use stable retry identities and fill assigned product quantities from order rules',()=>{const o=order(),t=table(o),edit={recordId:'new-unique-person',isNew:true,changes:{'field:name':'Site addition','field:gender':'Boy'},expected:{}};const plan=model.prepareSheetPersonEdit(o,t,edit);assert.equal(plan.adding,true);assert.equal(plan.values[0],edit.recordId);assert.equal(plan.values[t[0].indexOf('product:shirt:assigned_qty')],2);t.push(plan.values);assert.equal(model.prepareSheetPersonEdit(o,t,edit).adding,false);assert.throws(()=>model.prepareSheetPersonEdit(o,table(o),{...edit,changes:{'product:shirt:assigned_qty':-1,'field:name':'Invalid'}}),/whole quantity/);});

test('spoken measurements accept single values and common fractions without merging ambiguous numbers',()=>{const voice=load('app/lib/voice-entry.ts');for(const [text,value] of [['28.5',28.5],['twenty eight and a half',28.5],['twenty-eight point five',28.5],['28 1/2',28.5],['૨૮.૫',28.5],['२८.५',28.5],['quarter',.25],['zero',0]])assert.equal(voice.spokenNumber(text),value,text);for(const text of ['28 30','twenty eight thirty','-28','name Ramesh','28, 30'])assert.equal(voice.spokenNumber(text),null,text);});

test('sheet group headings never merge across the frozen name column',()=>{const o=order(),layout=model.sheetLayoutRequests(model.orderSheetColumns(o));const frozen=layout.find(r=>r.updateSheetProperties).updateSheetProperties.properties.gridProperties.frozenColumnCount;assert.equal(frozen,6);for(const r of layout.filter(r=>r.mergeCells)){const range=r.mergeCells.range;assert.ok(!(range.startColumnIndex<frozen&&range.endColumnIndex>frozen),'Google rejects merges spanning frozen and scrolling columns');}});

test('site entry waits for the order grouping field and aligns fields by label without mixing IDs',()=>{const grid=load('app/lib/measurement-entry-grid.ts'),o=order();Object.assign(o.products[0],{quantityMode:'by_group',quantityGroupFieldId:'gender',quantityGroupRules:[{match:'Boy',quantity:2}]});assert.equal(grid.missingEntryGroups(o,{}).length,1);assert.equal(grid.missingEntryGroups(o,{'field:gender':'Boy'}).length,0);const cols=[{id:'a-length',label:'Length',groupId:'product:a',groupLabel:'A'},{id:'a-waist',label:'Waist',groupId:'product:a',groupLabel:'A'},{id:'b-length',label:'Length',groupId:'product:b',groupLabel:'B'},{id:'b-waist',label:'Waist',groupId:'product:b',groupLabel:'B'}];const result=grid.measurementEntryGrid(cols,[['product:a','A'],['product:b','B']]);assert.equal(result.headings.join(','),'Length,Waist');assert.equal(result.rows[1].cells.get('Waist').id,'b-waist');assert.equal(result.rows[1].cells.get('Length').id,'b-length');});

test('entry keeps single-product shared keys beside their product and true shared fields together',()=>{const grid=load('app/lib/measurement-entry-grid.ts'),o=order();o.products=[{...o.products[0],id:'tee',name:'T Shirt'},{...o.products[0],id:'pant',name:'Track Pant'}];o.measurements=[{id:'tee-length',name:'Length',shared:true,appliesTo:['tee'],type:'number',requiredMode:'Always'},{id:'pant-length',name:'Length',appliesTo:['pant'],type:'number',requiredMode:'Always'},{id:'waist',name:'Waist',shared:true,appliesTo:['tee','pant'],type:'number',requiredMode:'Optional'},{id:'unused',name:'Length',shared:true,appliesTo:[],type:'number',requiredMode:'Optional'}];const cols=grid.entryDisplayColumns(o,model.orderSheetColumns(o));const tee=cols.find(c=>c.id==='measurement:tee-length:shared');assert.equal(tee.groupId,'product:tee');assert.equal(cols.find(c=>c.id==='measurement:waist:shared').groupLabel,'Shared: T Shirt, Track Pant');assert.ok(!cols.some(c=>c.id.includes('unused')));const groups=[...new Map(cols.filter(c=>c.groupId!=='record'&&!c.id.startsWith('_')).map(c=>[c.groupId,c.groupLabel])).entries()];const matrix=grid.measurementEntryGrid(cols,groups);assert.equal(matrix.rows.find(r=>r.id==='product:tee').cells.get('Length').id,'measurement:tee-length:shared');assert.equal(matrix.rows.find(r=>r.id==='product:pant').cells.get('Length').id,'measurement:pant-length:product:pant');});

test('sheet headings match app measurement ownership and unused exception columns stay out of normal entry',()=>{const o=order();o.measurements[0].shared=true;o.products[0].quantityGroupRules=[{conditions:[{fieldId:'gender',match:'Boy'}],quantity:2}];const cols=model.orderSheetColumns(o),waist=cols.find(c=>c.id==='measurement:waist:shared');assert.equal(waist.groupLabel,'Trousers');assert.equal(waist.groupId,'product:pant');const requests=model.sheetLayoutRequests(cols,0,o),qtyIndex=cols.findIndex(c=>c.id==='product:shirt:assigned_qty');assert.ok(requests.some(r=>r.updateDimensionProperties?.range.startIndex===qtyIndex&&r.updateDimensionProperties.properties.hiddenByUser===true));o.records[0].values['product:shirt:assigned_qty']=3;assert.ok(model.sheetLayoutRequests(cols,0,o).some(r=>r.updateDimensionProperties?.range.startIndex===qtyIndex&&r.updateDimensionProperties.properties.hiddenByUser===false));});


test('sheet totals exclude empty-name placeholders and whitespace, even when default quantities exist',()=>{const o=order();o.fields=[o.fields[1],o.fields[0]];const cols=model.orderSheetColumns(o),requests=model.sheetCountRequests(o,cols),rows=requests.find(r=>r.updateCells).updateCells.rows,formulas=rows.map(r=>r.values[1].userEnteredValue.formulaValue);assert.match(formulas[0],/LEN\(TRIM\('People'!G4:G&""\)\)>0/,'counts use the actual Name column, not the first person field');assert.ok(formulas.every(f=>f.includes('SUMPRODUCT')&&f.includes('LEN(TRIM(')));assert.match(formulas[1],/LOWER\(TRIM\(/,'status comparisons ignore case and spaces');assert.ok(formulas.slice(2).every(f=>f.includes('IFERROR(')&&f.includes('*1,0)')));});

test('bulk grouping changes only batch cells and rejects conflicts before any update',()=>{const o=order(),t=table(o),before=JSON.stringify(t),edit={recordIds:['one','two'],batch:'Second visit',expected:{one:'',two:''}};const plan=model.prepareSheetGroupEdit(o,t,edit);assert.equal(plan.length,2);assert.ok(plan.every(p=>p.column===t[0].indexOf('_batch')&&p.value==='Second visit'));assert.equal(JSON.stringify(t),before);t[4][t[0].indexOf('_batch')]='Another visit';assert.throws(()=>model.prepareSheetGroupEdit(o,t,edit),/another device/);t[4][t[0].indexOf('_batch')]='Second visit';assert.equal(model.prepareSheetGroupEdit(o,t,edit).length,2);assert.throws(()=>model.prepareSheetGroupEdit(o,t,{...edit,recordIds:['one','one']}),/Select/);});

test('compound text measurements round-trip through Sheets without losing slash or changing existing numeric readings',()=>{
 const o=order();o.measurements[0].name='Length / Waist (when required)';o.measurements[0].type='text';
 const cols=model.orderSheetColumns(o),key='measurement:waist:shared';
 assert.equal(cols.find(c=>c.id===key).numeric,false);
 const t=table(o);t[3][t[0].indexOf(key)]='26/34';t[4][t[0].indexOf(key)]='36/34';
 const result=model.readOrderSheet(o,t,()=> 'unused').order;
 assert.equal(result.records[0].values[key],'26/34');assert.equal(result.records[1].values[key],'36/34');
 const again=table(result);assert.equal(again[3][again[0].indexOf(key)],'26/34');
 assert.equal(o.records[0].values[key],28);assert.equal(result.records[0].recordId,o.records[0].recordId);
});


test('combined size/waist values survive person saves and sheet round trips for every product',()=>{
 const o=order();o.measurements.push({id:'length',name:'Length',shared:false,type:'number',requiredMode:'Always',appliesTo:['shirt']});
 for(const [key,value] of [['measurement:waist:shared','36/34'],['measurement:length:product:shirt','26/34']]){
  const t=table(o),plan=model.prepareSheetPersonEdit(o,t,{recordId:'one',isNew:false,changes:{[key]:value},expected:{[key]:o.records[0].values[key]??''}});
  assert.equal(plan.values[t[0].indexOf(key)],value);t[plan.row]=plan.values;
  const saved=model.readOrderSheet(o,t,()=> 'new').order;
  assert.equal(saved.records[0].values[key],value);
  assert.equal(model.orderSheetRows(saved)[0][t[0].indexOf(key)],value);
 }
 const t=table(o),bad=changes=>model.prepareSheetPersonEdit(o,t,{recordId:'one',isNew:false,changes,expected:{}});
 assert.throws(()=>bad({'product:pant:assigned_qty':'36/34'}),/number/);
 assert.throws(()=>bad({'measurement:waist:shared':'36/'}),/size\/waist/);
 assert.throws(()=>bad({'measurement:waist:shared':'nonsense'}),/valid number/);
});

test('person options follow current recipient rules, class rules and quantity exceptions without mutating the draft',()=>{
 const {personEntryContext}=load('app/lib/person-entry-context.ts'),o=order();o.products[0].recipientWhen={conditions:[{fieldId:'gender',match:'Boy'}]};o.products[1].recipientWhen={conditions:[{fieldId:'gender',match:'Girl'},{fieldId:'class',match:'1-4'}]};o.products.forEach((p,i)=>p.specifications=[{id:'spec-'+i,role:'colour',mode:'same_for_all',defaultValue:'Blue'}]);
 const r={recordId:'draft',personId:'',values:{'field:gender':'Boy','field:class':'3'}};let c=personEntryContext(o,r);assert.deepEqual([...c.quantityProductIds],['shirt']);assert.deepEqual([...c.specificationIds],['spec-0']);r.values['field:gender']='Girl';c=personEntryContext(o,r);assert.deepEqual([...c.quantityProductIds],['pant']);assert.deepEqual([...c.specificationIds],['spec-1']);r.values['field:class']='6';assert.equal(personEntryContext(o,r).products.length,0);r.values['field:class']='3';r.values['product:pant:assigned_qty']=0;const before=JSON.stringify(r);c=personEntryContext(o,r);assert.ok(c.quantityProductIds.has('pant'),'zero quantity can be changed again');assert.equal(c.specificationIds.size,0,'no specifications for an excluded garment');assert.equal(JSON.stringify(r),before);r.values['field:gender']='';assert.equal(personEntryContext(o,r).products.length,0,'pending recipient details do not expose unrelated exceptions');
});
test('opening one person projects the same editable cells without projecting the entire order',()=>{const o=order(),cols=model.orderSheetColumns(o).filter(c=>!c.derived),all=model.orderSheetRows(o,cols);o.records.forEach((record,i)=>assert.deepEqual(model.orderSheetRows({...o,records:[record]},cols)[0],all[i]));});

test('short person references preserve record links and never reuse a deleted highest reference',()=>{
 const o=order();o.records[0].personId='ADD-1234abcd';o.personSequence=450;o.commerce={rules:[],deliveries:[{id:'delivery',recordId:'one',productId:'shirt',quantity:1}],issues:[],people:{one:{state:'active',batch:'original'}}};const before=JSON.stringify(o),parsed=model.readOrderSheet(o,table(o),()=> 'new');
 assert.equal(parsed.order.records[0].personId,'P-451');assert.equal(parsed.order.records[0].recordId,'one');assert.equal(parsed.order.commerce.deliveries[0].recordId,'one');assert.equal(parsed.order.commerce.people.one.batch,'original');assert.equal(parsed.order.personSequence,451);assert.equal(parsed.identities[0].personId,'P-451');assert.equal(JSON.stringify(o),before);
 const t=table(parsed.order);t[3][t[0].indexOf('_person_id')]='P-451';const again=model.readOrderSheet(parsed.order,t,()=> 'new');assert.equal(again.order.records[0].personId,'P-451');assert.equal(again.identities.length,0);assert.equal(load('app/lib/order-domain.ts').nextPersonReference(['P-001'],451),'P-452');
});

test('detail filters correlate person, garment, measurements and applicable pricing across order-specific field IDs',()=>{
 const filters=load('app/lib/order-detail-filters.ts'),o=order();o.fields.push({id:'class',name:'Class',type:'text'});o.records[0].values['field:class']='1';o.records[1].values['field:class']='5';o.measurements=[{id:'shirt-length',name:'Length',appliesTo:['shirt']},{id:'pant-length',name:'Length',appliesTo:['pant']}];o.records[0].values['measurement:shirt-length:product:shirt']='26/34';o.records[0].values['measurement:pant-length:product:pant']='36';o.records[1].values['measurement:shirt-length:product:shirt']='30';o.commerce={rules:[{id:'r',name:'Junior Pair',mode:'package',packageCharge:'set',fieldId:'class',match:'1',rate:320,contents:[{productId:'shirt',quantity:1},{productId:'pant',quantity:1}]}],people:{},deliveries:[],issues:[]};
 const f=(field,value,operator='is')=>({id:field,field,operator,value});const result=filters.matchingOrderDetails(o,[f('person:class','1'),f('product','Shirt'),f('measurement:length','26/34'),f('price:rate','320')]);assert.equal(result.matches,true);assert.equal(result.quantity,2);assert.equal(result.recordIds.size,1);assert.equal(result.rows[0].recordId,'one');assert.equal(filters.matchingOrderDetails(o,[f('product','Shirt'),f('measurement:length','36')]).matches,false);assert.equal(filters.matchingOrderDetails(o,[f('person:class','5'),f('price:rate','320')]).matches,false);
 const second=structuredClone(o);second.fields.find(f=>f.id==='class').id='other-class';second.records[0].values['field:other-class']='1';assert.equal(filters.matchingOrderDetails(second,[f('person:class','1')]).recordIds.has('one'),true);assert.equal(filters.matchingOrderDetails(o,[f('person:class','1'),f('person:class','5')]).recordIds.size,2,'multiple values of a person field match either value');assert.ok(filters.detailFilterFields([o,second],true).find(f=>f.key==='person:class').values.includes('5'));assert.equal(filters.detailFilterFields([o],false).some(f=>f.key.startsWith('price:')),false);
});

test('saving a new person during legacy ID migration keeps old rows first in the reference sequence',()=>{
 const o=order();o.records[0].personId='ADD-11111111';o.records[1].personId='ADD-22222222';const t=table(o),edit={recordId:'third',isNew:true,changes:{'field:name':'Third'},expected:{}};const plan=model.prepareSheetPersonEdit(o,t,edit);assert.equal(plan.values[1],'P-003');const proposed=[...t,plan.values];const parsed=model.readOrderSheet(o,proposed,()=> 'new');assert.deepEqual(Array.from(parsed.order.records,r=>r.personId),['P-001','P-002','P-003']);assert.equal(parsed.order.personSequence,3);
});

test('short references do not duplicate existing references with longer zero padding',()=>{const o=order();o.records[0].personId='ADD-11111111';o.records[1].personId='P-0001';const synced=model.readOrderSheet(o,table(o),()=> 'new');assert.equal(synced.order.records[0].personId,'P-002');assert.equal(synced.order.records[1].personId,'P-0001');});
