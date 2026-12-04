/** Compare saved content independently of generated IDs, names and save timestamps. */
function canonical(value:unknown):unknown{
 if(Array.isArray(value))return value.map(canonical);
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!['id','createdAt','updatedAt','archivedAt','deletedAt','savedBy','name'].includes(k)).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)]));
 return value;
}
export function labelContentKey(value:unknown){return JSON.stringify(canonical(value));}
