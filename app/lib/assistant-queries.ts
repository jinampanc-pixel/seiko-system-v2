import { predicateState, groupRuleMatches, quantityForRecord, resolveRuleValue, type SeikoOrder } from "./order-domain";

/** Search normalization is only for finding candidates, never for changing stored names. */
export function searchKey(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/w/g, "v").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  let beforePrevious = previous;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], beforePrevious[j - 2] + 1);
    }
    beforePrevious = previous;
    previous = row;
  }
  return previous[b.length];
}
export type OrderCandidate = { orderId: string; orderNo: string; client: string; status: string; personCount: number };
export function findOrderCandidates(rows: OrderCandidate[], query: string) {
  const q = searchKey(query);
  if (q.length < 3 || q.length > 120) throw new Error("Supply a client name or order number of 3–120 characters.");
  const words=query.split(/[\s.,/()-]+/u).map(searchKey).filter(w=>w.length>=3&&!/^(primary|school|institution|vidyalay|vidhyalay|prathmik|shala)$/i.test(w));
  const ranked = rows.map(row => {
    const name = searchKey(row.client), number = searchKey(row.orderNo);
    let score = name === q || number === q ? 1 : name.includes(q) || number.includes(q) ? 0.92 : 0;
    if (!score && q.length >= 5) {
      const choices = [name, ...row.client.split(/\s+/).map(searchKey).filter(s => s.length >= 4)];
      score = Math.max(...choices.map(s => Math.abs(s.length - q.length) > Math.max(s.length, q.length) * 0.22 ? 0 : 1 - distance(s, q) / Math.max(s.length, q.length)));
      if (score < 0.78) score = 0;
    }
    if(!score&&words.length){const parts=row.client.split(/[\s.,/()-]+/u).map(searchKey);if(words.every(word=>parts.some(part=>part===word||word.length>=5&&part.length>=5&&distance(part,word)/Math.max(part.length,word.length)<=0.2)))score=0.88;}
    return { ...row, score: Math.round(score * 1000) / 1000 };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score || a.orderNo.localeCompare(b.orderNo));
  const uniqueBest = ranked.length === 1 || ranked.length > 1 && ranked[0].score === 1 && ranked[1].score < 1;
  return { candidates: ranked.slice(0, 8), matchedOrderId: uniqueBest ? ranked[0]?.orderId : undefined, requiresSelection: ranked.length > 0 && !uniqueBest, totalCandidates: ranked.length };
}
const productKey = (name: string) => {
  const key = searchKey(name);
  return ["ts", "tshirt", "tshirts", "tee", "tees"].includes(key) ? "tshirt" : ["tp", "trackpant", "trackpants", "tracksuitpant", "tracksuitpants"].includes(key) ? "trackpant" : key;
};
const fieldKey = (name: string) => /^(class|classsection|std|standard|grade)$/i.test(searchKey(name)) ? "class" : searchKey(name);
const classValue = (value: string) => value.trim().match(/^(\d{1,2})(?:\s*[-/ ]?\s*[a-z]+)?$/i)?.[1] || value;
export type CountFilter = { field: string; match: string };
/** Only user requests establish garment intent; assistant replies cannot introduce it. */
export function countRequestScope(message: string, history: {role:string;content:string}[] = []): "people" | "requested" {
  const headcount = /\b(?:how many|count(?: of)?|total(?: number of)?)\s+(?:(?:the|all)\s+)?(?:people|students|persons|pupils|children|boys|girls|employees|staff)\b|(?:કેટલા|કેટલી)\s*(?:લોકો|વિદ્યાર્થી|બાળકો)|(?:कितने|कितनी)\s*(?:लोग|छात्र|विद्यार्थी|बच्चे)/iu;
  // A headcount qualified by a requested item/action must keep that qualification.
  // Unknown/custom products are deliberately not reduced to a fixed garment vocabulary.
  const qualified = /\b(?:ordered?|receiv\w*|getting|gets?|wear\w*|need\w*|want\w*|with|without|have|has|having|for|pieces?|garments?|products?|tp|ts|shirt\w*|pant\w*)\b|મેળવ|ઓર્ડર|પહેર|શર્ટ|પેન્ટ|चाहिए|ऑर्डर|शर्ट|पैंट/iu;
  // Short order selections and class-only follow-ups inherit the last user question.
  const followup = /^(?:(?:order\s*)?\d{2,4}[-/]\d{2,3}(?:[-/]\d{2,3})?|(?:and\s+)?(?:class|std|grade)\s*\d{1,2}[a-z]?|(?:the\s+)?(?:first|second|that|this|same)\s*(?:one|order)?)\s*[?.!]*$/iu.test(message.trim());
  if (followup) {
    for (const item of [...history].reverse()) {
      if (item.role !== "user") continue;
      if (/how many|count|total|people|students|persons|કેટલા|કેટલી|વિદ્યાર્થી|कितने|कितनी|छात्र/iu.test(item.content)) return headcount.test(item.content) && !qualified.test(item.content) ? "people" : "requested";
    }
  }
  return headcount.test(message) && !qualified.test(message) ? "people" : "requested";
}
export function countOrderPeople(order: SeikoOrder, requested: string[] = [], filters: CountFilter[] = []) {
  if (!Array.isArray(requested) || requested.length > 12 || requested.some(p => typeof p !== "string" || !p.trim() || p.length > 150)) throw new Error("Specify up to 12 garment names, or omit products for a people count.");
  if (!Array.isArray(filters) || filters.length > 10) throw new Error("Supply up to 10 person-detail filters.");
  const products = requested.map(name => {
    const matches = order.products.filter(p => p.id === name || productKey(p.name) === productKey(name));
    if (matches.length !== 1) throw new Error("Choose one garment for '" + name + "'. Available: " + order.products.map(p => p.name).join(", "));
    if (matches[0].quantityMode === "order_total") throw new Error(matches[0].name + " has an order total; it cannot establish individual recipients.");
    return matches[0];
  }).filter((p, i, all) => all.findIndex(x => x.id === p.id) === i);
  const resolved = filters.map(filter => {
    if (!filter || typeof filter.field !== "string" || typeof filter.match !== "string" || !filter.match.trim() || filter.match.length > 150) throw new Error("Each filter needs a person-detail field and value.");
    const matches = order.fields.filter(f => f.id === filter.field.replace(/^field:/, "") || fieldKey(f.name) === fieldKey(filter.field));
    if (matches.length !== 1) throw new Error("Choose one detail field for '" + filter.field + "'. Available: " + order.fields.map(f => f.name).join(", "));
    return { field: matches[0], match: filter.match };
  });
  const nameField = order.fields.find(f => /name/i.test(f.name));
  const rows = order.records.filter(r => (!nameField || String(r.values["field:" + nameField.id] ?? "").trim()) && resolved.every(f => {
    const value = String(r.values["field:" + f.field.id] ?? "");
    return groupRuleMatches(f.match, fieldKey(f.field.name) === "class" ? classValue(value) : value);
  }));
  const cancelled = rows.filter(r => order.status === "Cancelled" || order.commerce?.people[r.recordId]?.state === "cancelled" || order.fields.some(f => /status|cancel/i.test(f.name) && /^(cancelled|canceled|removed)$/i.test(String(r.values["field:" + f.id] || "").trim())));
  const included = rows.filter(r => !cancelled.includes(r));
  const totals = products.map(p => ({ productId: p.id, name: p.name, people: 0, pieces: 0 }));
  let allSelectedProductsPeople = 0, anySelectedProductsPeople = 0, unresolvedPeople = 0;
  for (const record of products.length ? included : []) {
    let unresolved = false;
    const quantities = products.map(p => {
      if(p.recipientWhen){const state=predicateState(p.recipientWhen,record);if(state!=="match"){if(state==="pending")unresolved=true;return 0;}}
      const override = ["assigned_qty", "qty_override", "qty"].some(key => String(record.values[`product:${p.id}:${key}`] ?? "").trim() !== "");
      if (!override && p.quantityMode === "by_group" && resolveRuleValue(p.quantityGroupRules, record, p.quantityGroupFieldId, r => r.quantity, p.defaultQuantity).state !== "ready") unresolved = true;
      return quantityForRecord(p, record);
    });
    if (unresolved) { unresolvedPeople++; continue; }
    quantities.forEach((q, i) => { if (q > 0) totals[i].people++; totals[i].pieces += q; });
    if (quantities.every(q => q > 0)) allSelectedProductsPeople++;
    if (quantities.some(q => q > 0)) anySelectedProductsPeople++;
  }
  return { orderId: order.orderId, orderNo: order.details.orderNo, client: order.details.clientName, filters: resolved.map(f => ({ field: f.field.name, match: f.match })), matchedPeople: included.length, excludedCancelledPeople: cancelled.length, unresolvedPeople, products: totals, allSelectedProductsPeople, anySelectedProductsPeople, coverage: "Complete order snapshot, not a search page or sample", basis: products.length ? "Ordered quantities, including holds/awaiting entries; cancelled people excluded. This is not a delivery or production-readiness count." : "People matching the requested person details, including holds/awaiting entries; cancelled people excluded. Independent of garment assignments." };
}
export function countAnswer(result: ReturnType<typeof countOrderPeople>, asOf: string) {
  const scope = result.filters.map(f => f.field + " " + f.match).join(", ");
  const checked = Number.isNaN(Date.parse(asOf)) ? asOf : new Intl.DateTimeFormat("en-IN", {timeZone:"Asia/Kolkata",dateStyle:"medium",timeStyle:"short"}).format(new Date(asOf)) + " IST";
  if (!result.products.length) return `${result.client} (${result.orderNo})${scope ? " — " + scope : ""}: ${result.matchedPeople} people.` + (result.excludedCancelledPeople ? `\nExcluded ${result.excludedCancelledPeople} cancelled people.` : "") + `\nChecked the complete order at ${checked}.`;
  return `${result.client} (${result.orderNo})${scope ? " — " + scope : ""}:\n` + result.products.map(p => `${p.name}: ${p.people} people, ${p.pieces} pieces.`).join("\n") + (result.products.length > 1 ? `\n${result.products.length === 2 ? "Both garments" : "All selected garments"}: ${result.allSelectedProductsPeople} people; at least one: ${result.anySelectedProductsPeople}.` : "") + (result.unresolvedPeople ? `\n${result.unresolvedPeople} people have unresolved quantity rules and are excluded from garment counts; those counts are lower bounds.` : "") + (result.excludedCancelledPeople ? `\nExcluded ${result.excludedCancelledPeople} cancelled people.` : "") + `\nChecked the complete order at ${checked}. Counts are ordered quantities, not deliveries.`;
}

/** Only the user's requests establish a deferred-entry setup task. Assistant mistakes are not requirements. */
export function setupResponseCorrection(message:string,history:{role:string;content:string}[],answer:string,checkedTools:string[]=[]):string|null{
 const users=[...history.filter(item=>item.role==='user').map(item=>item.content),message];
 const newOrder=users.findLastIndex(text=>/\b(?:create\b[\s\S]{0,90}\border|new order)\b/i.test(text));
 const start=newOrder>=0?newOrder:users.findLastIndex(text=>/\b(?:prepare|set[ -]?up|make)\b[\s\S]{0,90}\border\b/i.test(text));
 if(start<0||/^(?:how many|count|show|find|cancel|forget|stop|delete|what (?:is|are)|why)\b/i.test(message.trim()))return null;
 const task=users.slice(start).join('\n'),deferred=/(?:\b(?:later|afterwards|at school|go to school)\b[\s\S]{0,180}(?:student|person|people|measurement|entr)|(?:student|person|people|measurement|entr)[\s\S]{0,180}\b(?:later|at school|go to school)\b|(?:empty|no) (?:person|student|people) (?:records|workspace)|setup only)/i.test(task);
 if(deferred&&/(?:I (?:still )?(?:need|require)|please (?:provide|send|share)|(?:cannot|can't|unable to)[\s\S]{0,100}(?:create|prepare))[\s\S]{0,160}(?:list of students|student (?:details|list|names)|names,? classes|person (?:details|records))|(?<!no\s)(?:student list|student details|student names)\s+(?:(?:is|are)\s+)?(?:required|needed|prerequisite)/i.test(answer))return 'The user requested ORDER SETUP with student/person entries deferred. Do not require student names, genders, classes, counts or measurement VALUES. Define the requested person fields and measurement headings and prepare create_order with an EMPTY workspace. Use only genuinely required missing setup information for clarification.';
 if(/(?:need|provide|share|send|what|confirm)[\s\S]{0,90}(?:client details|contact (?:details|person|number)|phone|address)/i.test(answer)&&!checkedTools.some(tool=>['client_details','order_setup'].includes(tool)))return 'Before asking the user for client contact details, call client_details with the client name. Reuse only consistent authoritative saved client details in the reviewed new-order proposal. Conflicting clients/contacts require a choice. Do not invent details or copy old students, products or prices.';
 return null;
}

export function clientDetailsFromOrders(rows:(OrderCandidate&{details:Partial<SeikoOrder['details']>})[],query:string){
 const lookup=findOrderCandidates(rows,query),matched=rows.find(row=>row.orderId===lookup.matchedOrderId);
 const candidates=matched?(searchKey(query)===searchKey(matched.orderNo)?[matched]:rows.filter(row=>searchKey(row.client)===searchKey(matched.client))):rows.filter(row=>lookup.candidates.some(candidate=>candidate.orderId===row.orderId));
 if(!matched&&lookup.totalCandidates>lookup.candidates.length)return {ok:true,requiresSelection:true,lookup,message:'More matching orders exist. Refine the client name before reusing contacts.'};
 const names=[...new Set(candidates.map(row=>searchKey(row.client)))];
 if(names.length!==1)return {ok:true,requiresSelection:names.length>1,lookup,clientDetails:null,message:names.length?'Choose the client before reusing contact details.':'No matching saved client details found.'};
 const keys=['contactPerson','contactNumber','shipTo','billTo','clientType'] as const;
 const values=Object.fromEntries(keys.map(key=>[key,[...new Set(candidates.map(row=>String(row.details[key]||'').trim()).filter(Boolean))]])) as Record<typeof keys[number],string[]>;
 const conflicts=keys.filter(key=>values[key].length>1),sourceOrders=candidates.slice(0,20).map(row=>({orderId:row.orderId,orderNo:row.orderNo}));
 if(conflicts.length)return {ok:true,requiresSelection:true,client: candidates[0].client,conflicts,sourceOrders,sourceOrderCount:candidates.length,variants:candidates.slice(0,8).map(row=>({orderId:row.orderId,orderNo:row.orderNo,details:Object.fromEntries(keys.map(key=>[key,row.details[key]||'']))})),message:'Saved contact details conflict. Ask which source to use; do not choose a phone or address automatically.'};
 return {ok:true,requiresSelection:false,clientDetails:{clientName:candidates[0].client,...Object.fromEntries(keys.map(key=>[key,values[key][0]||'']))},sourceOrders,sourceOrderCount:candidates.length,note:'Client metadata only. Student records, garment assignments and pricing have not been copied. Review these details in the new-order proposal.'};
}
