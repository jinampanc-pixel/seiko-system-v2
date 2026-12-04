import { env } from 'cloudflare:workers';
import { authenticateActor, authorizePermission } from '../../../lib/server-erp-auth';
import { validProductionMembers, productionContentKey, referenceAllocations, validOrderGroup, processedQuantity, productionDemand, reserveMembers, validateRelease, type ProductionHandoff, type ProductionLedger, type ProductionOrder } from '../../../lib/production-handoffs';

const collection = 'production-handoffs-v1';
const reply = (message:string,status=400,code?:string) => Response.json({ok:false,message,...(code?{code}:{})},{status,headers:{'Cache-Control':'no-store'}});
type Body = { includeSources?:boolean; product?:string; requestedBy?:string; release?:boolean; refreshSources?:boolean; orderIds?:string[]; search?:string; status?:string; deliveryFrom?:string; deliveryTo?:string; page?:number; handoffPage?:number; handoffSearch?:string; handoffStatus?:string; businessId?:string; operation?:string; expectedVersion?:number; handoff?:ProductionHandoff; id?:string; reason?:string; event?:{allocationKey:string;operation:string;quantity:number;rejects:number;extras:number;reason:string} };
export async function POST(request:Request) {
  if (request.headers.get('origin') && request.headers.get('origin') !== new URL(request.url).origin) return reply('Invalid request origin.',403);
  try {
    const actor = await authenticateActor(request);
    if (!actor) return reply('Sign in is required.',401);
    const reader=request.body?.getReader(); const chunks:Uint8Array[]=[]; let size=0;
    if(reader) for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>1024*1024){await reader.cancel();return reply('Handoff request is too large.',413);}chunks.push(part.value);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    let body:Body;try{body=JSON.parse(new TextDecoder().decode(bytes));}catch{return reply('Invalid request.');}
    if(!body||typeof body!=="object"||Array.isArray(body))return reply("Invalid request.");
    if(body.requestedBy&&body.requestedBy!==actor.email)return reply('This pending document belongs to another signed-in user.',403);
    const business=body.businessId;
    if (!business || !['seiko','meth','veyn-health'].includes(business)) return reply('Select a valid business.');
    if (!await authorizePermission(actor,business,'production.view') || !await authorizePermission(actor,business,'orders.view')) return reply('You cannot view production for this business.',403);
    const db=env.DB?.withSession('first-primary'); if(!db)return reply('Shared production storage is unavailable.',503);
    const stored=await db.prepare("SELECT version FROM jinam_shared_records WHERE scope=? AND collection=? AND id='ledger'").bind(business,collection).first<{version:number}>();
    const version=stored?.version||0;
    const requested=body.orderIds??[];
    if(!Array.isArray(requested)||requested.length>25||requested.some(id=>typeof id!=='string'||id.length>100))return reply('Select at most 25 orders for one handoff.');
    const ids=[...new Set([...requested,...(body.handoff?.allocations||[]).map(row=>row.orderId)])];
    const targetId=body.id||body.handoff?.id;
    const targetRecord=targetId?await db.prepare("SELECT document_json FROM jinam_shared_records WHERE scope=? AND collection=? AND id=? AND id!='ledger'").bind(business,collection,targetId).first<{document_json:string}>():null;
    // Viewing an immutable saved snapshot never waits for live source/sheet synchronization.
    // All mutations and explicit source refresh still follow the full validation path below.
    if(body.operation==='find-duplicate'){
      if(!body.handoff||!Array.isArray(body.handoff.allocations)||body.handoff.allocations.length>3000||ids.length>25)return reply('Choose a valid handoff.');
      const candidates=await db.prepare("SELECT document_json FROM jinam_shared_records WHERE scope=? AND collection=? AND id!='ledger' AND json_extract(document_json,'$.deletedAt') IS NULL AND EXISTS(SELECT 1 FROM json_each(document_json,'$.allocations') a WHERE json_extract(a.value,'$.orderId') IN (SELECT value FROM json_each(?)))").bind(business,collection,JSON.stringify(ids)).all<{document_json:string}>();
      const duplicate=candidates.results.map(row=>JSON.parse(row.document_json) as ProductionHandoff).find(h=>productionContentKey(h)===productionContentKey(body.handoff!));
      return Response.json({ok:true,version,orders:[],ledger:{handoffs:[]},duplicate:duplicate?{id:duplicate.id,number:duplicate.number,name:duplicate.name,status:duplicate.status}:null},{headers:{'Cache-Control':'no-store'}});
    }
    if(body.operation==='get'){
      if(!targetRecord)return reply('Handoff unavailable.',404);
      const handoff=JSON.parse(targetRecord.document_json) as ProductionHandoff;
      return Response.json({ok:true,ledger:{handoffs:[handoff]},version,orders:[],snapshotOnly:true},{headers:{'Cache-Control':'no-store'}});
    }
    if(targetRecord)for(const row of (JSON.parse(targetRecord.document_json) as ProductionHandoff).allocations)if(!ids.includes(row.orderId))ids.push(row.orderId);
    if(ids.length>25)return reply('Select at most 25 source orders.');
    const placeholders=ids.map(()=>'?').join(',');
    let result=ids.length?await db.prepare(`SELECT document_json,version FROM erp_orders WHERE business_id=? AND id IN (${placeholders}) AND archived=0 AND json_extract(document_json,'$.deletedAt') IS NULL`).bind(business,...ids).all<{document_json:string;version:number}>():{results:[]};
    if(business==='seiko'){for(const source of result.results){const order=JSON.parse(source.document_json);if(order.googleSheet){try{await (await import('../../../lib/server-order-sheets')).syncOrderSheet(db,actor,order.orderId,body.operation!=="list"||Boolean(body.refreshSources));}catch(e){return reply((e as Error).message,409,(e as {code?:string}).code);}}}if(result.results.some(source=>JSON.parse(source.document_json).googleSheet))result=await db.prepare(`SELECT document_json,version FROM erp_orders WHERE business_id=? AND id IN (${placeholders}) AND archived=0 AND json_extract(document_json,'$.deletedAt') IS NULL`).bind(business,...ids).all<{document_json:string;version:number}>();}
    const orders:ProductionOrder[]=result.results.map(row=>({order:JSON.parse(row.document_json),version:row.version}));
    const imageEntries=new Map<string,import('../../../lib/garment-catalog').CatalogEntry|null>();
    for(const source of orders)for(const product of source.order.products){
      if(!product.catalogEntryId||!(await import('../../../lib/garment-catalog')).isOriginalCatalogVariant(source.order,product))continue;
      if(!imageEntries.has(product.catalogEntryId)){
        const entry=await db.prepare('SELECT value_json FROM erp_preferences WHERE business_id=? AND key=?').bind(business,'catalog.entry.'+product.catalogEntryId).first<{value_json:string}>();
        imageEntries.set(product.catalogEntryId,entry?JSON.parse(entry.value_json):null);
      }
      const entry=imageEntries.get(product.catalogEntryId);
      if(entry&&!entry.archived){const images=[...entry.images,...entry.garment?.specifications.flatMap(spec=>spec.attachments)||[]].filter(file=>file.mimeType.startsWith('image/')&&file.storageKey.startsWith('shared:')).map(file=>({name:file.name,storageKey:file.storageKey}));if(images.length)(source.productImages??={})[product.id]=images;}
    }
    // Only reservations touching selected orders and the open handoff are transferred.
    const relevant=ids.length?` OR EXISTS(SELECT 1 FROM json_each(document_json,'$.allocations') a WHERE json_extract(a.value,'$.orderId') IN (${placeholders}))`:'';
    const records=await db.prepare(`SELECT id,document_json FROM jinam_shared_records WHERE scope=? AND collection=? AND id!='ledger' AND (id=?${relevant}) ORDER BY created_at,id`).bind(business,collection,targetId||'',...ids).all<{id:string;document_json:string}>();
    const ledger:ProductionLedger={handoffs:records.results.map(row=>{const item:ProductionHandoff=JSON.parse(row.document_json);return item.id===targetId?item:{...item,allocations:item.allocations.filter(allocation=>ids.includes(allocation.orderId)),events:[],history:[],lays:[]};})};
    if(body.operation==='list'){
      const page=Math.max(1,Math.min(100000,Math.trunc(Number(body.page)||1))),handoffPage=Math.max(1,Math.min(100000,Math.trunc(Number(body.handoffPage)||1)));
      const search=String(body.search||'').trim().toLowerCase().slice(0,120);
      const product=String(body.product||'').trim().slice(0,240);
      let where="business_id=? AND archived=0 AND json_extract(document_json,'$.deletedAt') IS NULL";
      const args:unknown[]=[business];
      if(body.status&&body.status!=='All'&&body.status!=='Open'){where+=' AND status=?';args.push(body.status);}else if(body.status!=='All')where+=" AND status NOT IN ('Cancelled','Completed')";
      if(search){where+=" AND (instr(lower(order_no),?)>0 OR instr(lower(status),?)>0 OR EXISTS(SELECT 1 FROM json_tree(document_json) detail WHERE detail.type IN ('text','integer','real') AND instr(lower(CAST(detail.atom AS TEXT)),?)>0))";args.push(search,search,search);}
      for(const [value,operator] of [[body.deliveryFrom,'>='],[body.deliveryTo,'<=']])if(value){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(value)))return reply('Choose a valid delivery date.');where+=` AND json_extract(document_json,'$.details.deliveryDate')${operator}?`;args.push(value);}
      const productChoices=body.includeSources===false?{results:[]}:await db.prepare(`SELECT min(trim(json_extract(p.value,'$.name'))) AS name,COUNT(DISTINCT erp_orders.id) AS orders FROM erp_orders,json_each(document_json,'$.products') p WHERE ${where} AND trim(json_extract(p.value,'$.name'))!='' GROUP BY lower(trim(json_extract(p.value,'$.name'))) ORDER BY name COLLATE NOCASE`).bind(...args).all();
      if(product){where+=" AND EXISTS(SELECT 1 FROM json_each(document_json,'$.products') p WHERE trim(json_extract(p.value,'$.name'))=? COLLATE NOCASE)";args.push(product);}
      const total=body.includeSources===false?{total:0}:await db.prepare(`SELECT COUNT(*) AS total FROM erp_orders WHERE ${where}`).bind(...args).first<{total:number}>();
      const choices=body.includeSources===false?{results:[]}:await db.prepare(`SELECT id AS orderId,order_no AS orderNo,status,json_extract(document_json,'$.details.clientName') AS client,json_extract(document_json,'$.details.deliveryDate') AS deliveryDate,(SELECT group_concat(name,', ') FROM (SELECT DISTINCT trim(json_extract(p.value,'$.name')) AS name FROM json_each(document_json,'$.products') p WHERE trim(json_extract(p.value,'$.name'))!='')) AS products FROM erp_orders WHERE ${where} ORDER BY updated_at DESC,id DESC LIMIT 10 OFFSET ?`).bind(...args,(page-1)*10).all();
      const hs=String(body.handoffSearch||'').trim().toLowerCase().slice(0,120);
      let hw="scope=? AND collection=? AND id!='ledger'";const ha:unknown[]=[business,collection];
      if(body.handoffStatus==='Trash')hw+=" AND json_extract(document_json,'$.deletedAt') IS NOT NULL";
      else {hw+=" AND json_extract(document_json,'$.deletedAt') IS NULL";if(body.handoffStatus==='Archived')hw+=" AND json_extract(document_json,'$.archivedAt') IS NOT NULL";else {hw+=" AND json_extract(document_json,'$.archivedAt') IS NULL";if(body.handoffStatus==='History')hw+=" AND json_extract(document_json,'$.status') IN ('Closed','Cancelled')";else if(body.handoffStatus!=='All')hw+=" AND json_extract(document_json,'$.status') NOT IN ('Closed','Cancelled')";}}
      if(hs){hw+=" AND (instr(lower(json_extract(document_json,'$.name')),?)>0 OR instr(lower(json_extract(document_json,'$.number')),?)>0)";ha.push(hs,hs);}
      const ht=await db.prepare(`SELECT COUNT(*) AS total FROM jinam_shared_records WHERE ${hw}`).bind(...ha).first<{total:number}>();
      const handoffs=await db.prepare(`SELECT id,json_extract(document_json,'$.number') AS number,json_extract(document_json,'$.name') AS name,json_extract(document_json,'$.status') AS status,json_extract(document_json,'$.purpose') AS purpose,json_extract(document_json,'$.archivedAt') AS archivedAt,json_extract(document_json,'$.deletedAt') AS deletedAt FROM jinam_shared_records WHERE ${hw} ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET ?`).bind(...ha,(handoffPage-1)*25).all();
      return Response.json({ok:true,ledger,version,orders,product,productChoices:productChoices.results,choices:choices.results,total:total?.total||0,page,handoffs:handoffs.results,handoffTotal:ht?.total||0,handoffPage},{headers:{'Cache-Control':'no-store'}});
    }
    if(!await authorizePermission(actor,business,'production.manage'))return reply('You cannot change production for this business.',403);
    let saveFingerprint="";
    if(body.operation==='save'&&body.handoff){
      saveFingerprint=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([body.handoff,Boolean(body.release)]))))).map(n=>n.toString(16).padStart(2,"0")).join("");
      const saved=ledger.handoffs.find(item=>item.id===body.handoff!.id);
      if(saved?.saveFingerprint===saveFingerprint)return Response.json({ok:true,ledger,version,orders},{headers:{'Cache-Control':'no-store'}});
    }
    if(body.expectedVersion!==version)return reply('Production changed on another device. Your open edits remain; refresh and review before retrying.',409);
    const now=new Date().toISOString();let target:ProductionHandoff|undefined;
    const guards:ProductionOrder[]=[];
    if(body.operation==='save'){
      const input=body.handoff;
      if(!input || input.id==='ledger' || typeof input.id!=='string' || input.id.length>100 || !input.id || typeof input.name!=='string' || !input.name.trim() || !Array.isArray(input.allocations) || !Array.isArray(input.lays) || !input.allocations.length||input.allocations.length>3000 || input.lays.length>100)return reply('Invalid handoff.');
      const previous=ledger.handoffs.find(item=>item.id===input.id);
      if(!previous&&ledger.handoffs.some(item=>!item.deletedAt&&productionContentKey(item)===productionContentKey(input)))return reply('This handoff is already saved. Choose Replace or Don’t Replace. Production quantities were not duplicated.',409,'DUPLICATE_DOCUMENT');
      if(previous && previous.status!=='Draft')return reply('Released handoffs are fixed. Create an additional handoff for changes.',409);
      if(!['normal','rework','extra','reference'].includes(input.purpose)||typeof input.reason!=='string')return reply('Invalid handoff purpose.');
      if(input.notes!==undefined&&(typeof input.notes!=='string'||input.notes.length>4000)||input.showNotes!==undefined&&typeof input.showNotes!=='boolean')return reply('Invalid handoff notes.');
      if(input.sourceGroups&&(typeof input.sourceGroups!=='object'||Array.isArray(input.sourceGroups)||Object.entries(input.sourceGroups).some(([id,group])=>!ids.includes(id)||!validOrderGroup(group))))return reply('Choose valid source order groups.');
      if(!validProductionMembers(input.sourceMembers,orders))return reply("The filtered people or garments changed. Reopen the order filters before creating this handoff.",409);
      const demand=productionDemand(orders,input.sourceGroups,input.sourceMembers);const seen=new Set<string>();
      let allocations=[];
      if(input.purpose==='reference'){
        if(!input.reason.trim()||input.lays.length)return reply('Reference sheets need instructions and cannot reserve cutting lays.');
        try{allocations=referenceAllocations(input.allocations,orders);}catch(error){return reply((error as Error).message);}
      }else for(const row of input.allocations){
        const source=demand.find(item=>item.key===row.key);
        if(!source || seen.has(row.key) || !Number.isSafeInteger(row.quantity)||row.quantity<=0||row.quantity>100000||typeof row.lay!=='string'||typeof row.stack!=='string')return reply('Review the allocation quantities and refresh changed orders.');
        if(source.sourceVersion!==row.sourceVersion)return reply('A source order changed. Refresh demand and review quantities.',409);
        seen.add(row.key);allocations.push({...source,quantity:row.quantity,lay:row.lay,stack:row.stack});
      }
      const layIds=new Set<string>();
      for(const lay of input.lays){if(typeof lay.id!=='string'||!lay.id||layIds.has(lay.id)||['pattern','fabric','width','stretch','grain','direction','checks'].some(key=>typeof lay[key as keyof typeof lay]!=='string')||typeof lay.confirmed!=='boolean')return reply('Invalid cutting lay.');layIds.add(lay.id);}
      target={id:input.id,number:previous?.number||`PH-${String((await db.prepare("SELECT COUNT(*) AS total FROM jinam_shared_records WHERE scope=? AND collection=? AND id!='ledger'").bind(business,collection).first<{total:number}>())!.total+1).padStart(5,'0')}`,name:input.name.trim(),status:'Draft',...(input.sourceGroups?{sourceGroups:input.sourceGroups}:{}),...(input.sourceMembers?{sourceMembers:input.sourceMembers}:{}),purpose:input.purpose,reason:input.reason,allocations,lays:input.lays,events:[],createdAt:previous?.createdAt||now,history:[...(previous?.history||[]),{at:now,actor:actor.email,action:'Draft saved'}]};
      target.notes=input.notes??previous?.notes??'';target.showNotes=input.showNotes??previous?.showNotes??false;
      target.saveFingerprint=saveFingerprint;
      if(previous)ledger.handoffs=ledger.handoffs.map(item=>item.id===target!.id?target!:item);else ledger.handoffs.push(target);
      if(body.release){try{validateRelease(target,ledger,demand);reserveMembers(target,ledger,demand);}catch(error){return reply((error as Error).message,409);}guards.push(...orders.filter(item=>target!.allocations.some(row=>row.orderId===item.order.orderId)));target.status="Released";target.history.push({at:now,actor:actor.email,action:"Released to production"});}
    }else{
      target=ledger.handoffs.find(item=>item.id===body.id);if(!target)return reply('Handoff not found.',404);
      if(['archive','restore','delete','recover'].includes(body.operation||'')){
        if(body.operation==='archive')target.archivedAt=now;
        if(body.operation==='restore')delete target.archivedAt;
        if(body.operation==='delete')target.deletedAt=now;
        if(body.operation==='recover')delete target.deletedAt;
        // Document visibility never cancels issued work or releases its reserved quantities.
      }else if(target.deletedAt)return reply('Restore this document from Trash before changing it.',409);
      else if(body.operation==='replace'){
        if(!body.handoff||productionContentKey(target)!==productionContentKey(body.handoff))return reply('The saved handoff changed. Reopen and review it before replacing.',409);
        target.name=body.handoff.name.trim().slice(0,120)||target.name;
        // Identical replacement preserves allocations, reservations, status and work history.
      }
      else if(body.operation==='release'){
        if(target.status!=='Draft')return reply('Only a draft can be released.',409);
        try{const demand=productionDemand(orders,target.sourceGroups,target.sourceMembers);validateRelease(target,ledger,demand);reserveMembers(target,ledger,demand);}catch(error){return reply((error as Error).message,409);}
        guards.push(...orders.filter(item=>target!.allocations.some(row=>row.orderId===item.order.orderId)));
        target.status='Released';
      }else if(body.operation==='event'){
        if(!['Released','In progress'].includes(target.status))return reply('Only released or active handoffs can record work.',409);
        const event=body.event;const row=target.allocations.find(item=>item.key===event?.allocationKey);
        if(!row || !event || typeof event.operation!=='string'||!event.operation.trim()||event.operation.length>80||[event.quantity,event.rejects,event.extras].some(value=>!Number.isSafeInteger(value)||value<0)||event.quantity+event.rejects+event.extras===0)return reply('Enter an operation and positive whole quantities.');
        if(event.quantity+event.rejects+processedQuantity(target,row.key,event.operation.trim())>row.quantity)return reply('Good pieces and rejects exceed the remaining allocation. Record authorised extras separately.');
        if((event.rejects||event.extras)&&!event.reason?.trim())return reply('Explain rejects or authorised extras.');
        target.events.push({...event,id:crypto.randomUUID(),operation:event.operation.trim(),at:now,actor:actor.email});target.status='In progress';
      }else if(body.operation==='close'){
        if(!['Released','In progress'].includes(target.status)||!body.reason?.trim())return reply('Provide a closure note for a released handoff.');
        target.status='Closed';
      }else if(body.operation==='cancel'){
        if(target.events.length || ['Closed','Cancelled'].includes(target.status)||!body.reason?.trim())return reply('Only unused handoffs can be cancelled, with a reason.');
        target.status='Cancelled';
      }else return reply('Choose a valid production operation.');
      target.history.push({at:now,actor:actor.email,action:`${body.operation}${body.reason?`: ${body.reason}`:''}`});
    }
    const json=JSON.stringify(target);
    if(new TextEncoder().encode(json).length>1536*1024)return reply('This handoff reached its history limit. Existing work is preserved; split further work into a new handoff.',413);
    if(new Set(target!.allocations.map(row=>row.orderId)).size>25)return reply('Use at most 25 orders in one handoff; split larger groups.');
    // A small business revision lock serialises claims, while each handoff has its own durable row.
    // The random nonce makes a losing CAS incapable of writing another request's handoff.
    const nonce=crypto.randomUUID(),lock=JSON.stringify({nonce});
    const condition=guards.map(()=>" AND EXISTS(SELECT 1 FROM erp_orders WHERE business_id=? AND id=? AND version=? AND archived=0 AND json_extract(document_json,'$.deletedAt') IS NULL)").join('');
    const args=guards.flatMap(item=>[business,item.order.orderId,item.version]);
    const claim=stored
      ? db.prepare(`UPDATE jinam_shared_records SET document_json=?,version=version+1,updated_at=?,updated_by_user_id=?,updated_by_email=? WHERE scope=? AND collection=? AND id='ledger' AND version=?${condition}`).bind(lock,now,actor.userId,actor.email,business,collection,version,...args)
      : db.prepare(`INSERT INTO jinam_shared_records(scope,collection,id,document_json,version,created_at,updated_at,updated_by_user_id,updated_by_email) SELECT ?,?,'ledger',?,1,?,?,?,? WHERE 1=1${condition} ON CONFLICT(scope,collection,id) DO NOTHING`).bind(business,collection,lock,now,now,actor.userId,actor.email,...args);
    const write=db.prepare(`INSERT INTO jinam_shared_records(scope,collection,id,document_json,version,created_at,updated_at,updated_by_user_id,updated_by_email)
      SELECT ?,?,?,?,1,?,?,?,? WHERE EXISTS(SELECT 1 FROM jinam_shared_records WHERE scope=? AND collection=? AND id='ledger' AND version=? AND json_extract(document_json,'$.nonce')=?)
      ON CONFLICT(scope,collection,id) DO UPDATE SET document_json=excluded.document_json,version=jinam_shared_records.version+1,updated_at=excluded.updated_at,updated_by_user_id=excluded.updated_by_user_id,updated_by_email=excluded.updated_by_email`)
      .bind(business,collection,target!.id,json,target!.createdAt,now,actor.userId,actor.email,business,collection,version+1,nonce);
    const written=await db.batch([claim,write]);
    if(!written[0].meta?.changes||!written[1].meta?.changes){
      if(saveFingerprint){
        const row=await db.prepare("SELECT document_json FROM jinam_shared_records WHERE scope=? AND collection=? AND id=?").bind(business,collection,target!.id).first<{document_json:string}>();
        const confirmed=row?JSON.parse(row.document_json) as ProductionHandoff:null;
        if(confirmed?.saveFingerprint===saveFingerprint){const latest=await db.prepare("SELECT version FROM jinam_shared_records WHERE scope=? AND collection=? AND id='ledger'").bind(business,collection).first<{version:number}>();return Response.json({ok:true,ledger:{handoffs:ledger.handoffs.filter(h=>h.id!==confirmed.id).concat(confirmed)},version:latest?.version||version,orders},{headers:{'Cache-Control':'no-store'}});}
      }
      return reply('Production or a source order changed. Refresh and review before retrying.',409);
    }
    return Response.json({ok:true,ledger,version:version+1,orders},{headers:{'Cache-Control':'no-store'}});
  }catch{return reply('Shared production storage is unreachable. Your open edits remain; retry when connected.',503);}
}
