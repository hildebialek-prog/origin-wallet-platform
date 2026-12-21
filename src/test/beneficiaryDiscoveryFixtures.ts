import type { DynamicBeneficiaryOptions, DynamicBeneficiarySelection } from "@/services/niumCustomerFlow";
import type { getBeneficiaryPayoutMethods, getBeneficiaryRequirements } from "@/services/moneyMovementService";
import { matchesPayoutMethods } from "@/pages/account/beneficiaryPayoutMethods";

// Adapt the existing synthetic method/schema cases to the unified discovery envelope.
// These callbacks are test doubles, not frontend requests to the legacy endpoints.
export async function beneficiaryDiscoveryFromFixtures(
  auth: { userId: string; token: string }, selection: DynamicBeneficiarySelection,
  methods: typeof getBeneficiaryPayoutMethods, requirements: typeof getBeneficiaryRequirements,
): Promise<DynamicBeneficiaryOptions> {
  const params = { ...auth, providerId: "7", countryCode: selection.country_code ?? selection.destination_country ?? "HK",
    bankCountryCode: selection.destination_country, beneficiaryType: selection.beneficiary_type ?? "individual",
    currency: selection.destination_currency ?? "", payoutMethod: selection.payout_method ?? "" };
  let payoutMethods: string[] = [];
  if (selection.destination_currency) {
    const metadata = await methods(params);
    if (!matchesPayoutMethods(metadata, params)) throw new Error("Mismatched discovery fixture.");
    payoutMethods = metadata.payout_methods;
  }
  const schema = selection.beneficiary_type ? await requirements(params) : undefined;
  return { fields: [], routing_code_types: [], ...schema,
    provider_id: 7, provider_account_id: 2, source_currency: "USD", countries: ["HK", "BH", "SG"],
    currencies: selection.destination_country ? [selection.destination_country === "SG" ? "SGD" : "USD"] : [],
    payout_methods: payoutMethods,
    selection: { beneficiary_country: selection.country_code ?? null, destination_country: selection.destination_country ?? null,
      destination_currency: selection.destination_currency ?? null, payout_method: selection.payout_method ?? null, beneficiary_type: selection.beneficiary_type ?? null },
    status: selection.beneficiary_type ? "READY_FOR_REGISTRATION" : "SELECTION_REQUIRED",
    expires_at: new Date(Date.now() + 60000).toISOString(), registration_eligible: !!selection.beneficiary_type,
    confirmable: false, eligibility_scope: "BENEFICIARY_REQUIREMENTS_ONLY" };
}
