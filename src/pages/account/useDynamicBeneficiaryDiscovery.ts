import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getDynamicBeneficiaryOptions, type DynamicBeneficiarySelection } from "@/services/niumCustomerFlow";
import type { BeneficiaryForm } from "./AccountBeneficiaries";
import { matchesNiumRequirements } from "./beneficiaryRequirements";

export function resetDynamicBeneficiary(form: BeneficiaryForm, next: BeneficiaryForm): BeneficiaryForm {
  const country = form.bankCountryCode !== next.bankCountryCode;
  const currency = country || form.currency !== next.currency;
  const method = currency || form.payoutMethod !== next.payoutMethod;
  const changed = method || form.countryCode !== next.countryCode || form.beneficiaryType !== next.beneficiaryType || form.providerId !== next.providerId;
  if (!changed) return next;
  return { ...next, currency: country ? "" : next.currency, payoutMethod: currency ? "" : next.payoutMethod,
    ...(form.countryCode !== next.countryCode ? { addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "" } : {}),
    bankName: "", bankCode: "", branchCode: "", accountNumber: "", confirmAccountNumber: "", iban: "", swiftBic: "",
    routingType: "", routingValue: "", secondaryRoutingType: "", secondaryRoutingValue: "", schemaValues: {}, bankAccountType: "" };
}

export function useDynamicBeneficiaryDiscovery(auth: { userId: string; token: string }, form: BeneficiaryForm, enabled: boolean) {
  const selection: DynamicBeneficiarySelection = {
    ...(form.bankCountryCode ? { destination_country: form.bankCountryCode } : {}),
    ...(form.bankCountryCode && form.currency ? { destination_currency: form.currency } : {}),
    ...(form.bankCountryCode && form.currency && form.payoutMethod ? { payout_method: form.payoutMethod,
      ...(form.beneficiaryType && form.countryCode ? { beneficiary_type: form.beneficiaryType, country_code: form.countryCode } : {}) } : {}),
  };
  // Each identity and selection has its own query. Late responses cannot replace another selection's schema.
  const query = useQuery({ queryKey: ["dynamic-beneficiary-options", auth.userId, auth.token, form.providerId, selection],
    enabled: enabled && !!auth.userId && !!auth.token, retry: false, staleTime: 0,
    queryFn: ({ signal }) => getDynamicBeneficiaryOptions(auth, selection, signal) });
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!enabled || !query.data) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [enabled, query.data]);
  const data = enabled && !query.isFetching && !query.isError && query.data?.provider_id === Number(form.providerId) ? query.data : undefined;
  const expired = !!data && Date.parse(data.expires_at) <= Math.max(now, Date.now());
  const requirements = data && !expired && data.registration_eligible === true && data.status === "READY_FOR_REGISTRATION"
    && matchesNiumRequirements(data, form) ? data : undefined;
  return { query, data, expired, requirements };
}
