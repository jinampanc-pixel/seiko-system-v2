import type { SeikoCommercialDocument } from "./seiko-billing";

type BillingBasis = "eligible" | "delivered";
type InvoiceDraft = { document: SeikoCommercialDocument; basis: BillingBasis };
const key = (actor: string, orderId: string) =>
  "jinam:seiko:invoice-draft:v1:" + encodeURIComponent(actor) + ":" + encodeURIComponent(orderId);

export function readInvoiceDraft(actor: string, orderId: string): InvoiceDraft | null {
  if (!actor) return null;
  try {
    const draft = JSON.parse(window.localStorage.getItem(key(actor, orderId)) || "null") as InvoiceDraft | null;
    return draft?.document?.kind === "invoice" && draft.document.status === "draft" &&
      draft.document.orderId === orderId && Array.isArray(draft.document.lines) ? draft : null;
  } catch {
    return null;
  }
}

export function storeInvoiceDraft(actor: string, document: SeikoCommercialDocument, basis: BillingBasis) {
  if (!actor) throw new Error("Sign in before saving an invoice draft.");
  window.localStorage.setItem(key(actor, document.orderId), JSON.stringify({
    document: { ...document, status: "draft", number: "Draft" }, basis,
  }));
}

export function clearIssuedInvoiceDraft(actor: string, orderId: string, invoiceId: string) {
  try {
    if (readInvoiceDraft(actor, orderId)?.document.id === invoiceId) {
      window.localStorage.removeItem(key(actor, orderId));
    }
  } catch {
    // Issuing succeeded even if this device could not clear its local draft.
  }
}
