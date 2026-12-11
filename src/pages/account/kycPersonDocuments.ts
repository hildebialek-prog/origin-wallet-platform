import type { IdentityVerificationSubject, KycDocumentPayload } from "@/services/kycService";

export type IdentityDocumentType = "national_id" | "passport" | "driver_license" | "identity_document";

export type ProfileForm = {
  legalName: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  nationality: string;
  residence: string;
  occupation: string;
  sourceOfFunds: string;
  expectedMonthlyVolume: string;
  countryCode: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  idDocumentType: IdentityDocumentType;
  idNiumDocumentType: string;
  idDocumentNumber: string;
  idIssuingCountry: string;
  idIssuedAt: string;
  idExpiresAt: string;
  idFrontUrl: string;
  idBackUrl: string;
  proofOfAddressUrl: string;
  selfieLivenessUrl: string;
  livenessSessionId: string;
};

export type PersonForm = {
  clientId: string;
  subjectId: number | null;
  legalName: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  nationality: string;
  residence: string;
  ownershipPercentage: string;
  role: string;
  phoneCallingCode: string;
  phoneNumber: string;
  addressLine1: string;
  city: string;
  state: string;
  postalCode: string;
  countryCode: string;
  idDocumentType: IdentityDocumentType;
  idNiumDocumentType: string;
  idDocumentNumber: string;
  idIssuingCountry: string;
  idIssuedAt: string;
  idExpiresAt: string;
  idFrontUrl: string;
  idBackUrl: string;
  proofOfAddressUrl: string;
  selfieLivenessUrl: string;
  livenessSessionId: string;
};

export const normalizeCountryCode = (value?: string | null) => {
  const normalized = String(value ?? "").trim().toUpperCase();

  return /^[A-Z]{2}$/.test(normalized) ? normalized : "";
};

export const normalizeDateValue = (value?: string | null) => {
  const normalized = String(value ?? "").trim();

  return /^\d{4}-\d{2}-\d{2}$/.test(normalized) ? normalized : "";
};

export const toDateInputValue = (value?: string | null) => {
  const normalized = String(value ?? "").trim();
  const match = normalized.match(/^(\d{4}-\d{2}-\d{2})/);

  return match?.[1] ?? "";
};

export const providerIdentityDocumentType = (type: IdentityDocumentType) => type === "passport" ? "passport" : "national_id";

export const normalizeDocumentType = (type?: string): IdentityDocumentType => {
  if (type === "passport" || type === "driver_license" || type === "identity_document") return type;
  return "national_id";
};

export const stringifyMetadata = (value: unknown) => (value === undefined || value === null ? "" : String(value));

export const uniqueCorporateApplicant = <T extends { ownershipPercentage: string }>(forms: T[]): T | null => {
  const eligible = forms.filter((form) => Number.isFinite(Number(form.ownershipPercentage)) && Number(form.ownershipPercentage) > 0);
  return eligible.length === 1 ? eligible[0] : null;
};

export const buildPersonDocuments = (
  form: ProfileForm | PersonForm,
  subject: IdentityVerificationSubject,
  evidence: (captureType: string) => Partial<KycDocumentPayload>,
  corporate = false,
): KycDocumentPayload[] => {
  const issuingCountry = normalizeCountryCode(form.idIssuingCountry) || normalizeCountryCode("nationality" in form ? form.nationality : "");
  const documentType = form.idDocumentType || "identity_document";
  const baseMetadata = {
    subject,
    document_type: documentType,
    nium_document_type: form.idNiumDocumentType,
  };

  const documents: KycDocumentPayload[] = [{
      type: `${documentType}_front`,
      file_url: form.idFrontUrl.trim(),
      side: "front",
      document_number: form.idDocumentNumber.trim(),
      issuing_country_code: issuingCountry || null,
      issued_at: normalizeDateValue(form.idIssuedAt) || null,
      expires_at: normalizeDateValue(form.idExpiresAt) || null,
      metadata: baseMetadata,
      ...evidence("identity_front"),
    }];

  if (!corporate || form.proofOfAddressUrl.trim()) {
    documents.push({
      type: "proof_of_address",
      file_url: form.proofOfAddressUrl.trim(),
      issuing_country_code: "countryCode" in form ? normalizeCountryCode(form.countryCode) || null : null,
      ...evidence("proof_of_address"),
      metadata: { ...evidence("proof_of_address").metadata, subject, ...(corporate ? { nium_document_type: "proof_of_address" } : {}) },
    });
  }

  if (!corporate || documentType !== "passport") {
    documents.splice(1, 0, {
      type: `${documentType}_back`,
      file_url: form.idBackUrl.trim(),
      side: "back",
      document_number: form.idDocumentNumber.trim(),
      issuing_country_code: issuingCountry || null,
      issued_at: normalizeDateValue(form.idIssuedAt) || null,
      expires_at: normalizeDateValue(form.idExpiresAt) || null,
      metadata: baseMetadata,
      ...evidence("identity_back"),
    });
  }

  if (form.selfieLivenessUrl.trim()) {
    documents.push({
      type: "selfie_liveness",
      file_url: form.selfieLivenessUrl.trim(),
      metadata: {
        subject,
        liveness_session_id: form.livenessSessionId.trim() || null,
        captured_at: new Date().toISOString(),
      },
      ...evidence("selfie_liveness"),
    });
  }

  return documents;
};

export const readPersonDocuments = (documents: KycDocumentPayload[]) => {
  const front = documents.find((document) => document.type.toLowerCase().endsWith("_front"));
  const back = documents.find((document) => document.type.toLowerCase().endsWith("_back"));
  const proofOfAddress = documents.find((document) => document.type.toLowerCase() === "proof_of_address");
  const selfie = documents.find((document) => document.type.toLowerCase() === "selfie_liveness");
  const documentType = normalizeDocumentType(front?.type?.replace(/_front$/i, ""));

  return {
    idDocumentType: documentType,
    idNiumDocumentType: stringifyMetadata(front?.metadata?.nium_document_type ?? back?.metadata?.nium_document_type) || providerIdentityDocumentType(documentType),
    idDocumentNumber: front?.document_number ?? back?.document_number ?? "",
    idIssuingCountry: normalizeCountryCode(front?.issuing_country_code ?? back?.issuing_country_code),
    idIssuedAt: toDateInputValue(front?.issued_at ?? back?.issued_at),
    idExpiresAt: toDateInputValue(front?.expires_at ?? back?.expires_at),
    idFrontUrl: front?.file_url ?? "",
    idBackUrl: back?.file_url ?? "",
    proofOfAddressUrl: proofOfAddress?.file_url ?? "",
    selfieLivenessUrl: selfie?.file_url ?? "",
    livenessSessionId: stringifyMetadata(selfie?.metadata?.liveness_session_id),
  };
};
