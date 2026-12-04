import { requestApi } from "./apiClient";
import type { VerifiedConfirmation } from "./niumDynamicVerified";

export const confirmationOutcomeVersion = "nium-dynamic-confirmation-outcome-v1";
const requestKeys = ["provider_account_id", "balance_id", "beneficiary_id", "destination_country", "destination_currency",
  "payout_rail", "amount_mode", "entered_amount", "instruction", "authority_id", "authority_fingerprint",
  "review_fingerprint", "accepted", "client_reference"].sort();
const encoder = new TextEncoder();
// UTF-8 byte order agrees with PHP SORT_STRING, including supplementary Unicode keys.
const byteOrder = (a: string, b: string) => {
  const x = encoder.encode(a), y = encoder.encode(b);
  for (let i = 0; i < Math.min(x.length, y.length); ++i) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
};
const unicode = (s: string) => {
  for (let i = 0; i < s.length; ++i) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) { const next = s.charCodeAt(++i); if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error("Invalid UTF-8 string."); }
    else if (c >= 0xdc00 && c <= 0xdfff) throw new Error("Invalid UTF-8 string.");
  }
  return s;
};
/** Exact JSON types; byte-sorted object keys; ordered arrays; no numeric/Unicode normalization. */
export function canonicalConfirmationJson(value: unknown): string {
  const seen = new Set<object>();
  const visit = (v: unknown): string => {
    if (v === null || typeof v === "boolean") return JSON.stringify(v);
    if (typeof v === "string") return JSON.stringify(unicode(v));
    if (typeof v === "number" && Number.isSafeInteger(v) && !Object.is(v, -0)) return JSON.stringify(v);
    if (typeof v !== "object" || !v || seen.has(v)) throw new Error("Invalid canonical JSON value.");
    if (!Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
      throw new Error("Invalid canonical JSON object.");
    seen.add(v);
    const keys = Reflect.ownKeys(v);
    if (keys.some((key) => typeof key !== "string" || (key !== "length" && !Object.getOwnPropertyDescriptor(v, key)?.enumerable)
      || !Object.prototype.hasOwnProperty.call(Object.getOwnPropertyDescriptor(v, key), "value"))) throw new Error("Invalid canonical JSON properties.");
    let result: string;
    if (Array.isArray(v)) {
      if (keys.length !== v.length + 1 || !Array.from({ length: v.length }, (_, i) => Object.prototype.hasOwnProperty.call(v, i)).every(Boolean))
        throw new Error("Sparse or extended JSON array.");
      result = `[${v.map(visit).join(",")}]`;
    } else result = `{${Object.keys(v).sort(byteOrder).map((key) => `${visit(key)}:${visit((v as Record<string, unknown>)[key])}`).join(",")}}`;
    seen.delete(v); return result;
  };
  return visit(value);
}

export function canonicalConfirmationRequest(ownerId: string, request: VerifiedConfirmation): string {
  const selector = (id: unknown) => typeof id === "number" ? Number.isSafeInteger(id) && id > 0
    : typeof id === "string" && /^[1-9][0-9]{0,15}$/.test(id) && (id.length < 16 || id <= "9007199254740991");
  const owner = Number(ownerId);
  if (!Number.isSafeInteger(owner) || owner < 1 || String(owner) !== ownerId
    || JSON.stringify(Object.keys(request).sort()) !== JSON.stringify(requestKeys)
    || ![request.provider_account_id, request.balance_id, request.beneficiary_id].every(selector)
    || typeof request.entered_amount !== "string" || !/^(?:0|[1-9][0-9]{0,11})(?:\.[0-9]{1,8})?$/.test(request.entered_amount)
    || request.accepted !== true) throw new Error("Invalid saved confirmation identity.");
  return canonicalConfirmationJson({ contract_version: confirmationOutcomeVersion, authenticated_owner_id: owner, request });
}
export async function confirmationRequestDigest(ownerId: string, request: VerifiedConfirmation): Promise<string> {
  const bytes = encoder.encode(canonicalConfirmationRequest(ownerId, request));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
export type DefinitiveRejection = {
  contract_version: typeof confirmationOutcomeVersion; receipt_id: string; authenticated_owner_id: number;
  client_reference: string; authority_id: string; authority_fingerprint: string; review_fingerprint: string;
  confirmation_request_sha256: string; outcome: "DEFINITIVELY_REJECTED"; committed_financial_obligation: "NONE";
  dispatch: "PERMANENTLY_FENCED"; retry_same_attempt: "FORBIDDEN"; reason_code: string; recorded_at: string;
};
const rejectionReasons = new Set(["dynamic_financial_terms_changed", "dynamic_confirmation_evidence_expired", "dynamic_quote_expired",
  "dynamic_financial_authority_revoked", "dynamic_insufficient_available_funds", "dynamic_confirmation_operator_closed"]);
const receiptKeys = ["contract_version", "receipt_id", "authenticated_owner_id", "client_reference", "authority_id", "authority_fingerprint",
  "review_fingerprint", "confirmation_request_sha256", "outcome", "committed_financial_obligation", "dispatch", "retry_same_attempt", "reason_code", "recorded_at"].sort();
export async function matchDefinitiveRejection(raw: unknown, owner: string, request: VerifiedConfirmation): Promise<DefinitiveRejection | null> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as DefinitiveRejection;
  if (JSON.stringify(Object.keys(r).sort()) !== JSON.stringify(receiptKeys)
    || r.contract_version !== confirmationOutcomeVersion || r.outcome !== "DEFINITIVELY_REJECTED"
    || r.committed_financial_obligation !== "NONE" || r.dispatch !== "PERMANENTLY_FENCED" || r.retry_same_attempt !== "FORBIDDEN"
    || r.authenticated_owner_id !== Number(owner) || !Number.isSafeInteger(r.authenticated_owner_id)
    || typeof r.receipt_id !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(r.receipt_id)
    || r.client_reference !== request.client_reference || r.authority_id !== request.authority_id
    || r.authority_fingerprint !== request.authority_fingerprint || r.review_fingerprint !== request.review_fingerprint
    || typeof r.confirmation_request_sha256 !== "string" || !/^[a-f0-9]{64}$/.test(r.confirmation_request_sha256)
    || !rejectionReasons.has(r.reason_code) || typeof r.recorded_at !== "string"
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(r.recorded_at) || !Number.isFinite(Date.parse(r.recorded_at))) return null;
  try { return r.confirmation_request_sha256 === await confirmationRequestDigest(owner, request) ? r : null; }
  catch { return null; }
}
export const dynamicConfirmationOutcome = (auth: { userId: string; token: string }, reference: string) => requestApi<unknown>(
  `/user/users/${encodeURIComponent(auth.userId)}/nium/dynamic-payouts/financial-v2/verified/confirmation-outcome?client_reference=${encodeURIComponent(reference)}`,
  { token: auth.token });
