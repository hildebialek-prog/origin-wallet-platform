import { ApiRequestError } from "@/services/apiClient";
import type { NiumBeneficiaryPayoutMethods } from "@/services/moneyMovementService";
import { beneficiaryDestinationCountry } from "./beneficiaryRequirements";

export const matchesPayoutMethods = (metadata: NiumBeneficiaryPayoutMethods, form: {
  providerId: string; beneficiaryType: string; countryCode: string; bankCountryCode?: string; currency: string;
}) => metadata?.provider_id === Number(form.providerId) && metadata.beneficiary_type === form.beneficiaryType &&
  metadata.country_code === form.countryCode && metadata.currency === form.currency &&
  // Old metadata is compatible only with the same legacy selected destination.
  (metadata.destination_country_code ?? metadata.bank_country_code ?? metadata.country_code) === beneficiaryDestinationCountry(form) &&
  Array.isArray(metadata.payout_methods) && metadata.payout_methods.length > 0 &&
  metadata.payout_methods.every((method) => method === "LOCAL" || method === "SWIFT");

export const beneficiaryRequirementsError = (error: unknown) => {
  if (error instanceof ApiRequestError) {
    if (error.status === 0) return "Cannot connect to the beneficiary service. Check your connection and retry. If it continues, contact support; network or browser access restrictions may be involved.";
    if (error.payload?.code === "dynamic_capability_evidence_expired") return "Supported destination information expired. Refresh before continuing.";
    if (error.payload?.code === "dynamic_entitlement_unavailable") return "Beneficiary availability could not be verified for your account. Please retry or contact support.";
    if (["dynamic_provider_unavailable", "dynamic_provider_response_malformed", "dynamic_client_evidence_unavailable"].includes(String(error.payload?.code))) return "Supported destinations are temporarily unavailable. Please retry later.";
    if (error.payload?.code === "beneficiary_corridor_unsupported" || error.status === 422) {
      return "This beneficiary corridor is not supported. Change the country, currency or payout method.";
    }
    if (error.payload?.code === "beneficiary_schema_unavailable") {
      return "NIUM validation requirements could not be verified. Retry; if this continues, contact support before saving.";
    }
    if (error.payload?.code === "beneficiary_corridors_unavailable") {
      return "Supported payout methods could not be verified. Retry before continuing.";
    }
  }
  return "Beneficiary requirements are unavailable. Check the country, currency and payout method, then retry before continuing.";
};
