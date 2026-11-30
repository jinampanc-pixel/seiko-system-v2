import { redactCommercialPrices } from "../../../lib/order-commerce";
import { env } from "cloudflare:workers";
import { authenticateActor, authorizePermission } from "../../../lib/server-erp-auth";
import { SheetError, sheetConnectionStatus, beginSheetConnection, createOrderSheet, prepareOrderSheet, refreshOrderSheetStructure, orderSheetLink, syncOrderSheet, saveSheetPerson, saveSheetGroup, deleteSheetPerson, restoreSheetPerson, deletedSheetPeople } from "../../../lib/server-order-sheets";
const fail=(message:string,status=400,code?:string)=>Response.json({ok:false,message,...(code?{code}:{})},{status,headers:{"Cache-Control":"no-store"}});
export async function POST(request:Request){
 if(request.headers.get("origin")&&request.headers.get("origin")!==new URL(request.url).origin)return fail("Invalid request origin.",403);
 const actor=await authenticateActor(request);if(!actor)return fail("Sign in required.",401);
 if(!await authorizePermission(actor,"seiko","orders.view"))return fail("Order access required.",403);
 const db=env.DB?.withSession("first-primary");if(!db)return fail("Shared storage is unavailable.",503);
 try{
 const text=await request.text();if(text.length>100000)return fail("Request too large.",413);const body=JSON.parse(text) as {operation?:string;orderId?:string;groupEdit?:import("../../../lib/order-sheet-model").SheetGroupEdit;edit?:import("../../../lib/order-sheet-model").SheetPersonEdit};
 const membership=await authorizePermission(actor,"seiko","settings.manage"),owner=membership?.role==="owner",canEdit=Boolean(await authorizePermission(actor,"seiko","orders.edit"));
 if(body.operation==="connect"){if(!owner)return fail("The owner must connect the Google account.",403);return Response.json({ok:true,authorizationUrl:await beginSheetConnection(db,actor,request)});}
 if(!["status","create","sync","check","refresh","prepare","save-person","group-people","delete-person","restore-person"].includes(body.operation||""))return fail("Choose a sheet action.");
 if(typeof body.orderId!=="string"||!body.orderId||body.orderId.length>128)return fail("Choose an order.");
 const exists=await db.prepare("SELECT id FROM erp_orders WHERE id=? AND business_id='seiko' AND json_extract(document_json,'$.deletedAt') IS NULL").bind(body.orderId).first();if(!exists)return fail("Order not found.",404);
 let savedPerson:Awaited<ReturnType<typeof saveSheetPerson>>=null;
 if(body.operation==="create"){if(!canEdit)return fail("Order edit access is required to create its Google Sheet.",403);await createOrderSheet(db,actor,body.orderId);savedPerson=await syncOrderSheet(db,actor,body.orderId);}
 if(body.operation==="prepare"){if(!canEdit)return fail("Order edit access is required to update sheet columns.",403);savedPerson=await prepareOrderSheet(db,actor,body.orderId);}
 if(body.operation==="refresh"){if(!canEdit)return fail("Order edit access is required to update sheet columns.",403);savedPerson=await refreshOrderSheetStructure(db,actor,body.orderId);}
 if(body.operation==="save-person"){if(!canEdit)return fail("Order edit access is required to save a person.",403);if(!body.edit||typeof body.edit.changes!=="object"||!body.edit.changes||!body.edit.expected||typeof body.edit.expected!=="object")return fail("Enter person details.");savedPerson=await saveSheetPerson(db,actor,body.orderId,body.edit);}
 if(body.operation==="group-people"){if(!canEdit)return fail("Order edit access is required.",403);if(!body.groupEdit)return fail("Choose entries to group.");savedPerson=await saveSheetGroup(db,actor,body.orderId,body.groupEdit);}
 if(body.operation==="delete-person"){if(!canEdit)return fail("Order edit access is required.",403);if(!body.edit?.recordId||!body.edit.expected)return fail("Choose the entry to delete.");savedPerson=await deleteSheetPerson(db,actor,body.orderId,body.edit);}
 if(body.operation==="restore-person"){if(!canEdit)return fail("Order edit access is required.",403);if(!body.edit?.recordId)return fail("Choose the entry to restore.");savedPerson=await restoreSheetPerson(db,actor,body.orderId,body.edit.recordId);}
 if(body.operation==="sync"||body.operation==="check")savedPerson=await syncOrderSheet(db,actor,body.orderId,body.operation!=="check");
 const link=await orderSheetLink(db,body.orderId),connection=await sheetConnectionStatus(db);
 const envelope=savedPerson?{order:await authorizePermission(actor,"seiko","financials.view")?savedPerson.order:redactCommercialPrices(savedPerson.order),version:savedPerson.version,updatedAt:savedPerson.order.updatedAt,updatedBy:actor.email}:undefined;
 return Response.json({ok:true,envelope,deletedPeople:canEdit?(await deletedSheetPeople(db,body.orderId)).map(p=>({recordId:p.recordId,name:p.name,deletedAt:p.deletedAt})):[],connection,canConnect:owner,canCreate:canEdit,link:link?{id:link.spreadsheet_id,url:link.spreadsheet_url,status:link.status,syncedAt:link.synced_at,error:link.error}:null},{headers:{"Cache-Control":"no-store"}});
 }catch(e){return fail(e instanceof SheetError?e.message:"Google Sheets could not be loaded. Your saved order records remain safe.",e instanceof SheetError?e.status:503,e instanceof SheetError?e.code:undefined);}
}
