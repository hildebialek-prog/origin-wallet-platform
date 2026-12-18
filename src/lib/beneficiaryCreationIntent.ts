/** Only hashes and opaque IDs are retained. Never persist bank/customer payloads. */
export type BeneficiaryCreationIntent = { id: string; storageKey: string };

const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
  }
  return value;
};

export async function beneficiaryCreationIntent(owner: string, provider: string, payload: unknown, storage: Storage = sessionStorage): Promise<BeneficiaryCreationIntent> {
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(JSON.parse(JSON.stringify([owner, provider, payload])))));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (v) => v.toString(16).padStart(2, "0")).join("");
  const storageKey = `origin:beneficiary-intent:v1:${hash}`;
  const existing = storage.getItem(storageKey);
  if (existing) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existing)) throw new Error("Stored beneficiary request identifier is invalid.");
    return { id: existing, storageKey };
  }
  const id = crypto.randomUUID();
  storage.setItem(storageKey, id); // Storage failure stops submission, rather than losing retry identity.
  return { id, storageKey };
}

/** Call only after the server confirms that this intent never authorized provider mutation. */
export function discardRejectedBeneficiaryIntent(intent: BeneficiaryCreationIntent, storage: Storage = sessionStorage): void {
  if (storage.getItem(intent.storageKey) === intent.id) storage.removeItem(intent.storageKey);
}

/** An acknowledged success ends this form action; a later Add is a new intent.
 * The backend keeps the durable key/result even after the browser retires its entry.
 */
export function completeBeneficiaryCreationIntent(intent: BeneficiaryCreationIntent, storage: Storage = sessionStorage): void {
  if (storage.getItem(intent.storageKey) === intent.id) storage.removeItem(intent.storageKey);
}
