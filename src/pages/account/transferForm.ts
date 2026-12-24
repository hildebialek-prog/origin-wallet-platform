import { beneficiaryDestinationCountryCode } from "@/lib/beneficiaryCountry";
import type { Balance, Beneficiary, Transfer, TransferPayload } from "@/services/moneyMovementService";
import type { ProviderSummary, PurposeCodeOption } from "@/services/fxOrderService";
import { normalizeStatus } from "@/lib/status";
import { resolvedPaymentAction, type PaymentFlowResolution } from "@/services/niumCustomerFlow";

export const NIUM_HK_USD_SWIFT_CONFIG = {
  providerCode: "nium",
  destinationCountry: "HK",
  sourceCurrency: "USD",
  destinationCurrency: "USD",
  payoutMethod: "SWIFT",
  purposes: [{ code: "IR01811", label: "Business payment (IR01811)" }],
  sourceOfFunds: ["Corporate Account"],
  swiftFeeTypes: ["SHA"],
} as const;

export const NIUM_SG_SGD_LOCAL_UNAVAILABLE =
  "SGD Local payments are temporarily unavailable while payout and FX support are being verified.";

export type TransferPayloadValues = {
  providerId: string;
  beneficiaryId: string;
  sourceBankAccountId: string;
  transferType: string;
  sourceCurrency: string;
  targetCurrency: string;
  sourceAmount: number;
  targetAmount: number;
  fxRate: string;
  feeAmount: string;
  feeCurrency: string;
  purposeCode: string;
  referenceText: string;
  clientReference: string;
  providerCode: string;
  beneficiaryName: string;
};

export const isNiumProvider = (providerCode?: string | null) =>
  providerCode?.trim().toLowerCase() === NIUM_HK_USD_SWIFT_CONFIG.providerCode;

/** Display only. A synchronized row never grants payment authority or spendable capacity. */
export function accountBalanceDisplay({ balances, ownerId, providerId, currency, loading, failed, resolution }: {
  balances: Balance[]; ownerId: string; providerId: string; currency: string; loading: boolean; failed: boolean;
  resolution?: PaymentFlowResolution | null;
}): { balance?: Balance; message: string } {
  if (loading) return { message: "Loading balance…" };
  if (failed) return { message: "Balance request failed. Please refresh balances." };
  if (!providerId) return { message: "Select a recipient or wallet to view its balance." };
  const rows = balances.filter((b) => String(b.provider_id) === providerId && b.currency === currency
    && String(b.user_id) === ownerId);
  if (resolution && (String(resolution.provider_id) !== providerId
    || resolution.source_currency !== currency || resolution.reason_codes.includes("source_wallet_binding_unavailable"))) {
    return { message: "Wallet binding mismatch. Refresh your balances before continuing." };
  }
  if (resolution?.balance_id !== undefined) {
    const balance = rows.find((b) => String(b.id) === String(resolution.balance_id));
    return balance ? { balance, message: "Available synchronized balance" }
      : { message: "Wallet binding mismatch. Refresh your balances before continuing." };
  }
  if (!rows.length) return { message: `No ${currency} balance is synchronized for this wallet.` };
  if (rows.length !== 1) return { message: "Wallet selection required. Refresh payment availability to select the matching wallet." };
  return { balance: rows[0], message: "Available synchronized balance" };
}

export const purposeOptionsForProvider = (providerCode?: string | null) =>
  isNiumProvider(providerCode) ? NIUM_HK_USD_SWIFT_CONFIG.purposes : [];

export const shouldFetchNiumPurposeCodes = (providerCode?: string | null) => isNiumProvider(providerCode);

export const purposeOptionsForTransferProvider = (
  providerCode: string | null | undefined,
  niumPurposeOptions: PurposeCodeOption[],
): readonly PurposeCodeOption[] =>
  isNiumProvider(providerCode) ? niumPurposeOptions : purposeOptionsForProvider(providerCode);

export const createClientReference = () => `OW-${crypto.randomUUID()}`;

export const transferFormFromTransfer = (transfer: Transfer) => ({
  providerId: String(transfer.provider_id),
  beneficiaryId: String(transfer.beneficiary_id ?? ""),
  transferType: transfer.transfer_type,
  sourceCurrency: transfer.source_currency,
  targetCurrency: transfer.target_currency,
  sourceAmount: String(transfer.source_amount),
  purposeCode: transfer.purpose_code ?? "",
  referenceText: transfer.reference_text ?? "",
});

export const validateTransferAmount = (value: string, maximumFractionDigits = 8) => {
  const normalized = value.trim();
  const pattern = new RegExp(`^\\d+(?:\\.\\d{1,${maximumFractionDigits}})?$`);
  if (!pattern.test(normalized) || !Number.isFinite(Number(normalized)) || Number(normalized) <= 0) {
    return "Enter a valid positive amount with no more than 8 decimal places.";
  }

  return "";
};

export const isTransferAmountInput = (value: string, maximumFractionDigits = 8) =>
  new RegExp(`^\\d*(?:\\.\\d{0,${maximumFractionDigits}})?$`).test(value);

export const recipientAmountPresentation = (providerCode?: string | null, targetCurrency?: string | null) =>
  isNiumProvider(providerCode)
    ? targetCurrency === "SGD" ? "SGD amount unavailable — FX confirmation pending" : "Determined during processing"
    : null;

export const payoutFeePresentation = (payoutMethod?: string | null) =>
  payoutMethod === "LOCAL"
    ? "Provider fees must be verified before Submit"
    : "Provider and intermediary bank fees may apply (SHA)";

export const buildTransferPayload = (values: TransferPayloadValues): TransferPayload => {
  const nium = isNiumProvider(values.providerCode);
  const providerMetadata = nium
    ? {
        nium: {
          sourceOfFunds: NIUM_HK_USD_SWIFT_CONFIG.sourceOfFunds[0],
          ...(values.targetCurrency === "USD"
            ? { payout: { swiftFeeType: NIUM_HK_USD_SWIFT_CONFIG.swiftFeeTypes[0] } }
            : {}),
        },
      }
    : {};

  return {
    provider_id: Number(values.providerId),
    source_bank_account_id: nium ? null : values.sourceBankAccountId ? Number(values.sourceBankAccountId) : null,
    beneficiary_id: Number(values.beneficiaryId),
    transfer_type: values.transferType,
    source_currency: values.sourceCurrency,
    target_currency: values.targetCurrency,
    source_amount: values.sourceAmount,
    target_amount: nium ? null : values.targetAmount > 0 ? values.targetAmount : null,
    fx_rate: nium ? null : values.fxRate ? Number(values.fxRate) : null,
    fee_amount: nium ? 0 : values.feeAmount ? Number(values.feeAmount) : 0,
    fee_currency: nium ? NIUM_HK_USD_SWIFT_CONFIG.sourceCurrency : values.feeCurrency,
    purpose_code: values.purposeCode,
    reference_text: values.referenceText.trim() || null,
    client_reference: values.clientReference,
    raw_data: {
      source: "origin_wallet_web",
      flow: "customer_single_payment",
      provider_code: values.providerCode,
      beneficiary_name: values.beneficiaryName,
      ...providerMetadata,
    },
  };
};

const beneficiaryPayoutMethod = (beneficiary: Beneficiary | null) => {
  return beneficiary?.payout_method ?? "";
};

const isSgdLocalBeneficiary = (beneficiary: Beneficiary) =>
  beneficiaryDestinationCountryCode(beneficiary).toUpperCase() === beneficiary.country_code.toUpperCase() &&
  beneficiary.country_code === "SG" && beneficiary.currency === "SGD" && beneficiary.payout_method === "LOCAL" &&
  ["personal", "individual"].includes(beneficiary.beneficiary_type);

const hasSgdLocalAdmission = (beneficiary: Beneficiary, sourceCurrency = "USD", targetCurrency = "SGD") => {
  const admission = beneficiary.payout_admission;
  return isSgdLocalBeneficiary(beneficiary) && admission?.allowed === true && admission.reason === null &&
    admission.beneficiary_id === beneficiary.id && admission.provider_id === beneficiary.provider_id &&
    admission.source_currency === sourceCurrency && admission.destination_country === beneficiary.country_code &&
    admission.destination_currency === targetCurrency && admission.payout_method === beneficiary.payout_method;
};

export const hasSgdLocalPreparation = (beneficiary: Beneficiary) => {
  const admission = beneficiary.payout_admission;
  return isSgdLocalBeneficiary(beneficiary) && normalizeStatus(beneficiary.status) === "active" &&
    admission?.preparation_allowed === true &&
    admission.beneficiary_id === beneficiary.id && admission.provider_id === beneficiary.provider_id &&
    admission.source_currency === "USD" && admission.destination_country === "SG" &&
    admission.destination_currency === "SGD" && admission.payout_method === "LOCAL";
};

export const hasStandardUsdSwiftAdmission = (b: Beneficiary) => {
  const a = b.standard_usd_swift_admission;
  return b.currency === "USD" &&
    b.payout_method === "SWIFT" && ["business", "company", "corporate"].includes(b.beneficiary_type) &&
    b.is_registered === true && a?.allowed === true && a.reason === null &&
    a.beneficiary_id === b.id && a.provider_id === b.provider_id && a.company_country === b.country_code &&
    a.destination_country === beneficiaryDestinationCountryCode(b) && a.source_currency === "USD" && a.destination_currency === "USD" &&
    a.payout_method === "SWIFT" && (a.expires_at !== null ? Date.parse(a.expires_at) > Date.now()
      : ["PERMANENT_POPULATION", "PERMANENT_CORRIDOR"].includes(a.authorization_mode ?? ""));
};

export const isNiumBeneficiaryAvailable = (beneficiary: Beneficiary) => {
  if (normalizeStatus(beneficiary.status) !== "active") return false;
  if (hasStandardUsdSwiftAdmission(beneficiary)) return true;
  if (beneficiaryDestinationCountryCode(beneficiary).toUpperCase() !== beneficiary.country_code.toUpperCase()) return false;
  return (beneficiary.country_code === NIUM_HK_USD_SWIFT_CONFIG.destinationCountry &&
    beneficiary.currency === NIUM_HK_USD_SWIFT_CONFIG.destinationCurrency &&
    beneficiaryPayoutMethod(beneficiary) === NIUM_HK_USD_SWIFT_CONFIG.payoutMethod) || hasSgdLocalAdmission(beneficiary);
};

export const validateNiumTransferConfiguration = ({ provider, beneficiary, sourceCurrency, targetCurrency, purposeCode, purposeOptions, allowSgdPreparation = false, resolution, userId }: {
  provider: ProviderSummary;
  beneficiary: Beneficiary;
  sourceCurrency: string;
  targetCurrency: string;
  purposeCode: string;
  purposeOptions?: readonly PurposeCodeOption[];
  // The customer wizard can prepare a review without granting dispatch admission.
  allowSgdPreparation?: boolean;
  resolution?: PaymentFlowResolution | null;
  userId?: string;
}) => {
  if (!isNiumProvider(provider.code)) return "";
  if (resolution && userId && resolvedPaymentAction(resolution, userId) === "standard"
    && resolution.beneficiary_id === beneficiary.id && resolution.provider_id === provider.id
    && resolution.source_currency === sourceCurrency && resolution.destination_currency === targetCurrency
    && beneficiary.currency === targetCurrency && resolution.destination_country === beneficiaryDestinationCountryCode(beneficiary)
    && resolution.payout_method === beneficiary.payout_method) {
    return purposeCode && purposeOptions?.some((purpose) => purpose.code === purposeCode)
      ? "" : "Select a supported Nium payment purpose.";
  }
  if (beneficiaryDestinationCountryCode(beneficiary).toUpperCase() !== beneficiary.country_code.toUpperCase() && !hasStandardUsdSwiftAdmission(beneficiary)) {
    return "This receiving account requires separately verified cross-border payout authorization.";
  }
  const config = NIUM_HK_USD_SWIFT_CONFIG;
  if (sourceCurrency !== config.sourceCurrency) return "Nium transfers currently require source currency USD.";
  if (isSgdLocalBeneficiary(beneficiary) && targetCurrency === "SGD") {
    if (!hasSgdLocalAdmission(beneficiary, sourceCurrency, targetCurrency) && !(allowSgdPreparation && hasSgdLocalPreparation(beneficiary))) {
      return NIUM_SG_SGD_LOCAL_UNAVAILABLE;
    }
    if (!purposeCode || !purposeOptions?.some((purpose) => purpose.code === purposeCode)) return "Select a supported Nium payment purpose.";
    return "";
  }
  if (targetCurrency !== config.destinationCurrency || beneficiary.currency !== config.destinationCurrency
    || (!hasStandardUsdSwiftAdmission(beneficiary) && beneficiary.country_code !== config.destinationCountry)) {
    return "This Nium beneficiary corridor is not currently available. Select an active HK beneficiary receiving USD.";
  }
  if (beneficiaryPayoutMethod(beneficiary) !== config.payoutMethod) return "The Nium beneficiary payout method must be SWIFT.";
  const supportedPurposes = purposeOptions ?? (hasStandardUsdSwiftAdmission(beneficiary) ? [] : config.purposes);
  if (!purposeCode || !supportedPurposes.some((purpose) => purpose.code === purposeCode)) return "Select a supported Nium payment purpose.";
  return "";
};

// These checks improve UX only. The API remains authoritative for authenticated ownership,
// provider/beneficiary association, active/clear/reconciled provider accounts, fees, corridor,
// currency, amount and purpose/source-of-funds/SWIFT-fee allowlists, idempotency, and submission.
export const validateTransferConfiguration = ({ provider, beneficiary, sourceCurrency, targetCurrency, purposeCode, purposeOptions, allowSgdPreparation = false, resolution, userId }: {
  provider: ProviderSummary | null;
  beneficiary: Beneficiary | null;
  sourceCurrency: string;
  targetCurrency: string;
  purposeCode: string;
  purposeOptions?: readonly PurposeCodeOption[];
  allowSgdPreparation?: boolean;
  resolution?: PaymentFlowResolution | null;
  userId?: string;
}) => {
  if (!provider?.supports_transfers) return "The selected provider does not support transfers.";
  if (!beneficiary || normalizeStatus(beneficiary.status) !== "active") return "The selected beneficiary must be active.";
  if (beneficiary.provider_id !== provider.id) return "The selected beneficiary is not associated with this provider.";
  if (!isNiumProvider(provider.code)) return "This provider transfer rail is not currently available.";
  return validateNiumTransferConfiguration({ provider, beneficiary, sourceCurrency, targetCurrency, purposeCode, purposeOptions, allowSgdPreparation, resolution, userId });
};

export const beneficiaryTransferOption = (beneficiary: Beneficiary, provider?: ProviderSummary) => {
  if (normalizeStatus(beneficiary.status) !== "active") {
    return { visible: false, selectable: false, reason: "The selected beneficiary must be active." };
  }

  if (!provider) {
    return { visible: true, selectable: false, reason: "Transfer rail is not available yet." };
  }

  // Selection needs backend admission; payment-purpose validation happens when
  // the user chooses from the fetched provider list on the details screen.
  if (isNiumProvider(provider.code) && hasStandardUsdSwiftAdmission(beneficiary)) {
    const selectable = provider.supports_transfers && beneficiary.provider_id === provider.id;
    return { visible: true, selectable, reason: selectable ? "" : "The selected provider is unavailable." };
  }
  if (isNiumProvider(provider.code) && isSgdLocalBeneficiary(beneficiary)) {
    if (provider.supports_transfers && beneficiary.provider_id === provider.id && hasSgdLocalPreparation(beneficiary)) {
      return { visible: true, selectable: true, reason: "Payment terms and fees must be verified before Submit." };
    }
    const admissionReason = !provider.supports_transfers ? "The selected provider does not support transfers."
      : beneficiary.provider_id !== provider.id ? "The selected beneficiary is not associated with this provider."
      : hasSgdLocalAdmission(beneficiary) ? "" : NIUM_SG_SGD_LOCAL_UNAVAILABLE;
    return { visible: true, selectable: admissionReason === "", reason: admissionReason };
  }

  const reason = validateTransferConfiguration({
    provider,
    beneficiary,
    sourceCurrency: NIUM_HK_USD_SWIFT_CONFIG.sourceCurrency,
    targetCurrency: beneficiary.currency,
    purposeCode: NIUM_HK_USD_SWIFT_CONFIG.purposes[0].code,
  });

  return { visible: true, selectable: reason === "", reason };
};
