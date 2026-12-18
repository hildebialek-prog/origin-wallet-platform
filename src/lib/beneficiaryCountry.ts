/** Null preserves the legacy selected destination; it does not attest bank country. */
export const beneficiaryDestinationCountryCode = (beneficiary: {
  country_code: string; bank_country_code?: string | null; destination_country_code?: string;
}) => beneficiary.bank_country_code ?? beneficiary.destination_country_code ?? beneficiary.country_code;
