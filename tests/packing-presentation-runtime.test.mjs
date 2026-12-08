import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import vm from "node:vm";

function load(path, imports = {}, expose = "") {
  const exports = {};
  const source = fs.readFileSync(new URL(path, import.meta.url), "utf8") + expose;
  const code = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  vm.runInNewContext(code, { exports, require: name => {
    assert.ok(imports[name], `Unexpected import ${name}`); return imports[name];
  }, crypto: globalThis.crypto });
  return exports;
}
const domain = load("../app/lib/order-domain.ts", { "./order-statuses": load("../app/lib/order-statuses.ts") });
const model = load("../app/lib/packing-label-model.ts", { "./order-domain": domain });
const designer = load("../app/packing-person-label-designer.tsx", {
  "./app-navigation": {}, "./dismissible-message": {},
  "./lib/label-record-selection": load("../app/lib/label-record-selection.ts"),
  "./output-record-menu": {}, "./outputs/outputs.css": {},
  "./ui-icons": load("../app/ui-icons.tsx", {"react/jsx-runtime": {}, "./chevron-consistency.css": {}, "./lib/chevrons": load("../app/lib/chevrons.ts")}),
  "./lib/label-sources": load("../app/lib/label-sources.ts", {"./order-domain":domain}),
  "./lib/output-activity": {recordOutput:async()=>{}},
  "./label-set-name": {}, "./document-save-choice": {}, "./lib/document-content-key": {},
  "./lib/label-storage": load("../app/lib/label-storage.ts"), react: {}, "react-dom": {}, "react/jsx-runtime": {}, "./physical-label-canvas": {},
  "./physical-label-editor.css": {}, "./lib/physical-output": load("../app/lib/physical-output.ts"),
  "./lib/order-sheet-client": {ensureOrderSheetFreshForOutput:async()=>{}}, "./lib/order-domain": domain, "./lib/packing-label-model": model,
}, "\nexports.mergeRules = mergeRules; exports.migrateItems = migrateItems; exports.freePlacement = freePlacement;");

function fixture() {
  return {
    orderId: "packing-runtime", details: { clientName: "Test school", orderNo: "TEST-001" },
    fields: [{ id: "name", name: "Name" }],
    products: ["shirt", "pant"].map(id => ({ ...domain.blankProduct(), id, name: id, quantityMode: "per_person", defaultQuantity: 0 })),
    measurements: [{ id: "size", name: "Size", appliesTo: ["shirt"] }],
    records: [
      { recordId: "both", values: { "field:name": "A", "product:shirt:qty": 2, "product:pant:qty": 1, "measurement:size:product:shirt": "M" } },
      { recordId: "shirt-only", values: { "field:name": "B", "product:shirt:qty": 1, "product:pant:qty": 0 } },
      { recordId: "held", held: true, values: { "product:shirt:qty": 1, "product:pant:qty": 1 } },
    ],
  };
}

test("packing renderer uses actual quantities, excludes held/zero products and preserves conditional details", () => {
  const order = fixture(); const rules = designer.mergeRules(order);
  rules.shirt.alias = "Top"; rules.shirt.showQuantity = true;
  rules.shirt.primaryMeasurementId = "size"; rules.shirt.measurementModes.size = "when_present";
  const all = designer.buildPersonRecords(order, rules, { matchMode: "all", layoutMode: "flow", delimiter: " / " });
  assert.equal(all.length, 1); assert.equal(all[0].id, "both");
  assert.match(all[0].packageText, /Top.*M.*Qty 2/);
  const any = designer.buildPersonRecords(order, rules, { matchMode: "any", layoutMode: "inline", delimiter: " | " });
  assert.equal(any.length, 2); assert.match(any[0].packageText, / \| /);
  assert.equal(any[1].packageLines.length, 1); assert.doesNotMatch(any[1].packageText, /pant|Size|—/);
  rules.pant.included = false;
  assert.equal(designer.buildPersonRecords(order, rules, { matchMode: "all", layoutMode: "separate", delimiter: " / " }).length, 2);
});

test("legacy packing slots and measurement boxes migrate once with bounded saved geometry", () => {
  const order = fixture();
  const migrated = designer.migrateItems(order, [
    { id: "slot", field: "product_name:__packing_product_slot_1", x: 2, y: 3, w: 20, h: 5, font: 9 },
    { id: "measurement", field: "measurement:size" },
    { id: "person", field: "field:name", x: 3, y: 1, w: 20, h: 4, font: 10 },
  ]);
  assert.equal(migrated.length, 2); assert.equal(migrated[0].field, "package_contents");
  assert.equal(migrated[1].field, "field:name"); assert.equal(migrated[0].font, 9);
  assert.equal(migrated[0].x, 2); assert.equal(migrated[0].y, 3);
});

test("new fields occupy a free bounded area when space is available", () => {
  const existing = [{ x: 2, y: 2, w: 22, h: 4.5 }];
  const next = designer.freePlacement(existing, "field:name");
  assert.ok(next.x >= existing[0].x + existing[0].w || next.y >= existing[0].y + existing[0].h);
  assert.ok(next.x + next.w <= 50 && next.y + next.h <= 25);
});

test("quantity fields retain assigned quantities and saved free text survives reopening",()=>{
 const order=fixture(),rules=designer.mergeRules(order);
 const rows=designer.buildPersonRecords(order,rules,{matchMode:"any",layoutMode:"flow",delimiter:" / "});
 assert.equal(rows[0].values['quantity:shirt'],2);assert.equal(rows[0].values['quantity:pant'],1);
 assert.equal(rows[1].values['quantity:pant'],0);
 rules.pant.included=false;
 assert.equal(designer.buildPersonRecords(order,rules,{matchMode:"any",layoutMode:"flow",delimiter:" / "})[0].values['quantity:pant'],0);
 const items=designer.migrateItems(order,[{id:'qty',field:'quantity:shirt',font:12,x:2,y:3,w:5,h:4,showLabel:false,printedLabel:'Qty'},{id:'separator',field:'text:separator',text:'- •',font:9,x:8,y:3,w:5,h:4}]);
 assert.equal(items.length,2);assert.equal(items[0].font,12);assert.equal(items[0].showLabel,false);assert.equal(items[1].text,'- •');
});


test("multiple uniform orders keep original identities, clients and arbitrary person fields", () => {
  const first=fixture(), second=fixture(); first.orderId="factory-a"; second.orderId="factory-b";
  first.details={clientName:"Factory A",orderNo:"A"}; second.details={clientName:"Factory B",orderNo:"B"};
  first.fields=[{id:"name",name:"Name",type:"text"},{id:"dept-a",name:"Department",type:"text"}];
  second.fields=[{id:"other-name",name:"Name",type:"text"},{id:"dept-b",name:"Department",type:"text"}];
  first.records[0].values["field:dept-a"]="Cutting";
  second.records[0].values["field:other-name"]="Worker B";second.records[0].values["field:dept-b"]="Packing";
  first.products[0].specifications=[{...domain.blankSpecification("colour"),id:"colour",name:"Main colour",defaultValue:"Blue"}];
  const before=JSON.stringify([first,second]);
  const sources=load("../app/lib/label-sources.ts",{"./order-domain":domain}).labelSources([first,second]);
  assert.equal(sources.schema.fields.length,2);
  assert.equal(sources.fieldId(first,"dept-a"),sources.fieldId(second,"dept-b"));
  const rules=designer.mergeRules(sources.schema);
  const rows=designer.buildSourcePersonRecords(sources,rules,{matchMode:"all",layoutMode:"flow",delimiter:" / "});
  assert.equal(rows.length,2); assert.equal(new Set(rows.map(row=>row.id)).size,2);
  assert.equal(rows[0].values[`spec:${sources.specificationId(first,"colour")}`],"Blue");
  assert.equal(rows[0].sourceClient,"Factory A");assert.equal(rows[1].sourceClient,"Factory B");
  assert.equal(rows[1].values[`field:${sources.fieldId(first,"dept-a")}`],"Packing");
  assert.equal(rows[0].values[`quantity:${sources.productId(first,'shirt')}`],2);
  assert.equal(rows[1].values[`quantity:${sources.productId(second,'shirt')}`],2);
  assert.match(rows[0].packageText,/shirt: M/);assert.match(rows[1].packageText,/shirt: M/);
  const onlyFirst=designer.mergeRules(sources.schema);
  for(const product of second.products)onlyFirst[sources.productId(second,product.id)].included=false;
  assert.equal(designer.buildSourcePersonRecords(sources,onlyFirst,{matchMode:"all",layoutMode:"flow",delimiter:" / "}).length,1);
  assert.equal(JSON.stringify([first,second]),before);
});
