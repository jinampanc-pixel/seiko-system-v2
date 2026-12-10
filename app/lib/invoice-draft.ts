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

const settingFields = ['showSignatory','showSignature','showStamp','showSigningDate','showTerms','terms','signatory','supplier'] as const;
const settingsKey = (actor:string) => 'jinam:seiko:invoice-settings:v1:' + encodeURIComponent(actor);

export function rememberInvoiceSettings(actor:string,document:SeikoCommercialDocument) {
  if (!actor) return;
  const settings = Object.fromEntries(settingFields.map(field => [field,document[field]]));
  window.localStorage.setItem(settingsKey(actor),JSON.stringify(settings));
}

export function applyInvoiceSettings(actor:string,document:SeikoCommercialDocument):SeikoCommercialDocument {
  if (!actor || document.kind !== 'invoice') return document;
  try {
    const saved = JSON.parse(window.localStorage.getItem(settingsKey(actor)) || 'null');
    if (!saved || typeof saved !== 'object') return document;
    const settings = Object.fromEntries(settingFields.filter(field=>Object.hasOwn(saved,field)).map(field=>[field,saved[field]]));
    return {...document,...settings};
  } catch { return document; }
}
