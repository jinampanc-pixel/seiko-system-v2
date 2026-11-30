import {predicateState,quantityForRecord,type SeikoOrder,type OrderRecord} from './order-domain';
/** Resolve visibility from current draft values, without changing stored exceptions. */
export function personEntryContext(order:SeikoOrder,record:OrderRecord){
 const products=order.products.filter(p=>p.quantityMode!=='order_total'&&(!p.recipientWhen||predicateState(p.recipientWhen,record)==='match'));
 const assigned=products.filter(p=>quantityForRecord(p,record)>0);
 return {products,assigned,quantityProductIds:new Set(products.map(p=>p.id)),specificationIds:new Set(assigned.flatMap(p=>p.specifications.filter(s=>s.role!=='asset').map(s=>s.id)))};
}
