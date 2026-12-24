import { useEffect, useRef, useState } from "react";
import { beneficiaryDestinationCountryCode } from "@/lib/beneficiaryCountry";
import { useAuth } from "@/contexts/AuthContext";
import { ApiRequestError } from "@/services/apiClient";
import type { Balance, Beneficiary } from "@/services/moneyMovementService";
import { getNiumPurposeCodes, type ProviderSummary, type PurposeCodeOption } from "@/services/fxOrderService";
import { normalizeStatus } from "@/lib/status";
import { isNiumProvider } from "./transferForm";
import { dynamicOptions, dynamicFinancialQuote, dynamicFinancialReview, dynamicStatus, dynamicTransfers,
  type DynamicMode, type DynamicOptions, type DynamicSubmission,
  type DynamicTransfer, type DynamicTransferPage, type DynamicInstruction } from "@/services/niumDynamicService";
import { fitsScale, hasControlCharacters, instructionError, purposeCodeError, matchesTransfer, matchesTransferPage, reasonCodes, walletDebitError } from "./dynamicPaymentTerms";
import { parsePreparationCandidate, parsePreparationOptions, preparationAmountError, samePreparationInput, matchesPreparationCountries,
  type PreparationCandidate, type PreparationInput } from "@/services/niumDynamicPreparation";

import { verifiedDestination, parseVerifiedOptions, parseVerifiedPayment, parseReferencePayment, isVerifiedPayment, sameVerifiedInstruction, sameFinancialValues, verifiedQuote, verifiedReview, verifiedConfirm,
  type ReferencePayment, type VerifiedPayment, type VerifiedConfirmation } from "@/services/niumDynamicVerified";

import { dynamicQuoteOnly, parseQuoteOnly, sameQuoteOnlyInput, type QuoteOnly } from "@/services/niumDynamicQuoteOnly";

import { canonicalConfirmationRequest, dynamicConfirmationOutcome, matchDefinitiveRejection } from "@/services/niumDynamicConfirmationOutcome";

import { dynamicCustomerMessages, dynamicErrorMessage, dynamicReasonMessage } from "./dynamicPaymentPresentation";

type QuoteState = "idle" | "debouncing" | "loading" | "valid" | "unavailable" | "expired" | "insufficient_funds" | "connection_error" | "invalid_amount";
type PurposeState = { scope: string; status: "idle" | "loading" | "ready" | "empty" | "error"; options: PurposeCodeOption[] };

type Saved = { request: DynamicSubmission | VerifiedConfirmation; id?: string; beneficiaryId?: never }
  | { request?: never; id: string; beneficiaryId: number };
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const clientReference = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const historicalTerminal = new Set(["paid", "failed", "returned", "requires_attention", "cancelled"]);
const financialTerminal = new Set(["cancelled", "refunded"]);
// Non-USD Nium recipients may request Dynamic options. Only the backend grants corridor availability.
export const isDynamicBeneficiaryCandidate = (beneficiary: Beneficiary, provider?: ProviderSummary) =>
  isNiumProvider(provider?.code) && provider?.status === "active" && provider.supports_transfers
  && beneficiary.provider_id === provider.id && ["active", "approved", "verified"].includes(normalizeStatus(beneficiary.status))
  && /^[A-Z]{2}$/.test(beneficiary.country_code) && /^[A-Z]{2}$/.test(beneficiaryDestinationCountryCode(beneficiary))
  && typeof beneficiary.currency === "string" && /^[A-Z]{3}$/.test(beneficiary.currency) && beneficiary.currency !== "USD";

export function useDynamicPayment(selected: Beneficiary | null, canWrite: boolean, balances: readonly Balance[], resolution?: { balance_id?: number; provider_account_id?: number; contract_version_required?: string }) {
  const { user, token } = useAuth();
  const auth = { userId: String(user?.id ?? ""), token: token ?? "" };
  const storageKey = `origin-dynamic-payment:${auth.userId}`;
  const beneficiaryId = selected?.id ?? 0;
  const [currency, setCurrency] = useState("");
  const [mode, setMode] = useState<DynamicMode>("SOURCE_AMOUNT");
  const [amount, setAmount] = useState("");
  const [instruction, setInstruction] = useState<DynamicInstruction>({ purpose_code: "", source_of_funds: "", comment: "" });
  const [purposes, setPurposes] = useState<PurposeState>({ scope: "", status: "idle", options: [] });
  const [options, setOptions] = useState<DynamicOptions | null>(null);
  const [storedRate, setRate] = useState<{ scope: string; value: QuoteOnly } | null>(null);
  const [storedQuote, setQuote] = useState<PreparationCandidate | VerifiedPayment | null>(null);
  const [storedReview, setReview] = useState<PreparationCandidate | VerifiedPayment | null>(null);
  const [storedReference, setReference] = useState<{ scope: string; value: ReferencePayment } | null>(null);
  const [acceptedScope, setAcceptedScope] = useState("");
  const submitFlight = useRef(false);
  const [saved, updateSaved] = useState<Saved | null>(null);
  const savedRef = useRef<Saved | null>(null);
  const setSaved = (value: Saved | null) => { savedRef.current = value; updateSaved(value); };
  const [definitiveRejection, setDefinitiveRejection] = useState("");
  const [rejectedBeneficiaryId, setRejectedBeneficiaryId] = useState<number | null>(null);
  const [preparationRevision, setPreparationRevision] = useState(0);
  const [transfer, setTransfer] = useState<DynamicTransfer | null>(null);
  const [activity, setActivity] = useState<DynamicTransfer[]>([]);
  const [busy, setBusy] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [error, setError] = useState("");
  const [refusalCodes, setRefusalCodes] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now());
  const [ready, setReady] = useState(false);
  const [statusRefresh, setStatusRefresh] = useState(0);
  const [recovering, setRecovering] = useState(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryPage, setRecoveryPage] = useState<DynamicTransferPage | null>(null);
  const lookupSequence = useRef(0);
  const lookupActive = useRef(false);
  const generation = useRef(0);
  const pendingQuote = useRef<number | null>(null);
  const reviewFlight = useRef(false);
  const requestIdentity = useRef<{ scope: string; reference: string } | null>(null);
  const quoteAbort = useRef<AbortController | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [editRevision, setEditRevision] = useState(0);
  const [quoteFailure, setQuoteFailure] = useState<QuoteState>("idle");
  const quoteScope = useRef("");
  const cancelQuoteWork = () => {
    if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
    debounceTimer.current = null;
    quoteAbort.current?.abort(); quoteAbort.current = null;
  };
  const identity = `${auth.userId}:${auth.token}`;
  const [stateIdentity, setStateIdentity] = useState(identity);
  const sameIdentity = stateIdentity === identity;
  const currentIdentity = useRef(identity);
  currentIdentity.current = identity;
  const destinationCountry = selected ? beneficiaryDestinationCountryCode(selected) : undefined;
  const resolverBinding = JSON.stringify(resolution ? [resolution.balance_id, resolution.provider_account_id, resolution.contract_version_required] : null);
  const beneficiaryScope = `${resolverBinding}:${identity}:${beneficiaryId}:${selected?.provider_id}:${selected?.country_code}:${selected?.bank_country_code ?? "LEGACY_NULL"}:${destinationCountry}:${selected?.currency}:${selected?.payout_method}`;
  const currentBeneficiaryScope = useRef(beneficiaryScope);
  currentBeneficiaryScope.current = beneficiaryScope;
  const purposeStatus = sameIdentity && purposes.scope === beneficiaryScope ? purposes.status
    : beneficiaryId && auth.userId && auth.token ? "loading" : "idle";
  const purposeOptions = sameIdentity && purposes.scope === beneficiaryScope && purposeStatus === "ready" ? purposes.options : [];
  const invalidPurpose = purposeCodeError(instruction.purpose_code, purposeOptions);
  const locked = (busy && !quoting) || recovering || saved !== null;
  const recoveryBeneficiaryId = saved?.request?.beneficiary_id ?? saved?.beneficiaryId;
  const availabilityReasons = [...new Set([...reasonCodes(options?.reason_codes), ...reasonCodes(options?.quote_availability?.reason_codes)])];
  const verifiedOptions = parseVerifiedOptions(options?.verified_preparation);
  const preparation = verifiedOptions ? { ...verifiedOptions, currency_scales: { USD: 8, [verifiedOptions.destination_currency]: 8 } }
    : parsePreparationOptions(options?.financial_preparation);
  const available = (!resolution || (!!verifiedOptions && verifiedOptions.contract_version === resolution.contract_version_required
    && verifiedOptions.balance_id === resolution.balance_id && verifiedOptions.provider_account_id === resolution.provider_account_id)) && !!preparation && options?.beneficiary.id === beneficiaryId
    && options.beneficiary.currency === selected?.currency && options.beneficiary.country_code === selected?.country_code
    && beneficiaryDestinationCountryCode(options.beneficiary) === destinationCountry
    && preparation.beneficiary_id === beneficiaryId && preparation.destination_currency === selected?.currency
    && !!selected && matchesPreparationCountries(preparation, selected)
    && preparation.destination_country === destinationCountry && preparation.payout_rail === selected?.payout_method;
  const currencies = available ? [preparation.destination_currency] : [];
  const rails = available ? [preparation.payout_rail] : [];
  const payoutRail = rails[0] ?? "";
  const amountModes = available ? preparation.supported_amount_modes : [];
  const scales = available ? preparation.currency_scales : undefined;
  const authorizedSourceCurrency = available ? "USD" : "";
  const sourceScale = scales?.USD;
  const destinationScale = scales?.[currency];
  const availabilityReason = options && !available
    ? dynamicReasonMessage(availabilityReasons) || dynamicCustomerMessages.unavailable
    : "";
  const wallets = balances.filter((balance) => available && balance.provider_id === selected?.provider_id && balance.currency === authorizedSourceCurrency
    && balance.id === preparation?.balance_id
    && (balance.user_id === undefined || String(balance.user_id) === auth.userId));
  const wallet = wallets.length === 1 ? wallets[0] : null;
  const sourceCurrency = wallet?.currency ?? authorizedSourceCurrency;
  // Wallet identity, pair, rail and precision bind the reference; balance updates are checked separately.
  const fundingBinding = JSON.stringify([wallet?.id, wallet?.user_id, wallet?.provider_id, wallet?.external_account_id, sourceCurrency,
    preparation?.balance_id, preparation?.provider_account_id, preparation?.source_currency]);
  const scope = JSON.stringify([beneficiaryScope, fundingBinding, currency, payoutRail, sourceScale, destinationScale, amountModes, mode, amount, instruction]);
  const currentScope = useRef(scope);
  currentScope.current = scope;
  // An indicative quote binds only the selectors actually sent to quote-only.
  const rateScope = JSON.stringify([beneficiaryScope, fundingBinding, currency, payoutRail, sourceScale, destinationScale, amountModes, mode, amount]);
  const currentRateScope = useRef(rateScope);
  currentRateScope.current = rateScope;
  const rateFlight = useRef(false);
  const rateQuote = storedRate?.scope === rateScope ? storedRate.value : null;
  const quote = quoteScope.current === scope ? storedQuote : null;
  const referenceQuote = storedReference?.scope === scope ? storedReference.value : null;
  const review = quote ? storedReview : null;
  const verified = isVerifiedPayment(review);
  const acceptanceBinding = verified ? `${scope}:${review.authority_id}:${review.authority_fingerprint}:${review.review_fingerprint}:${JSON.stringify(review.financial_values)}` : "";
  const confirmationUnavailableReason = (quote || review) && !isVerifiedPayment(quote) ? dynamicCustomerMessages.temporary : "";

  const quoteDeadline = quote?.financial_valid_until ?? rateQuote?.quote.expires_at ?? referenceQuote?.quote.expires_at;
  const expired = !!quoteDeadline && Date.parse(quoteDeadline) <= Math.max(now, Date.now());
  const reviewExpired = !!review?.financial_valid_until && Date.parse(review.financial_valid_until) <= Math.max(now, Date.now());
  const exactWalletBalance = fitsScale(wallet?.available_balance, 8);
  const debit = review?.financial_values.total_usd_debit ?? quote?.financial_values.total_usd_debit;
  const balanceError = wallet && !exactWalletBalance ? "Your USD balance is currently unavailable. Please refresh your balances."
    : debit ? walletDebitError(debit, wallet?.available_balance) : "";
  const accepted = !!acceptanceBinding && acceptedScope === acceptanceBinding && !expired && !reviewExpired && !balanceError;
  useEffect(() => {
    if (expired || reviewExpired || balanceError) setAcceptedScope("");
  }, [expired, reviewExpired, balanceError]);
  const displayValues = isVerifiedPayment(quote) ? quote.financial_values : null;
  const sendAmount = mode === "SOURCE_AMOUNT" ? amount : displayValues?.total_usd_debit ?? (!expired ? rateQuote?.quote.source_amount : "") ?? "";
  const receiveAmount = mode === "DESTINATION_AMOUNT" ? amount : (isVerifiedPayment(quote) ? verifiedDestination(quote) : !expired ? rateQuote?.quote.destination_amount ?? "" : "");
  const input: PreparationInput | null = available && wallet ? {
    provider_account_id: preparation.provider_account_id, balance_id: wallet.id, beneficiary_id: beneficiaryId,
    destination_country: preparation.destination_country, destination_currency: currency, payout_rail: payoutRail,
    amount_mode: mode, entered_amount: amount, instruction,
  } : null;
  const reportError = (failure: unknown, uncertain = false) => {
    setRefusalCodes(failure instanceof ApiRequestError ? reasonCodes(failure.payload?.reason_codes) : []);
    setError(dynamicErrorMessage(failure, uncertain));
  };

  useEffect(() => {
    if (!quoteDeadline && !review?.financial_valid_until) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [quoteDeadline, review?.financial_valid_until]);
  useEffect(() => {
    setStateIdentity(identity);
    ++lookupSequence.current; lookupActive.current = false;
    setRecovering(false); setRecoveryPage(null); setRecoveryError("");
    cancelQuoteWork(); rateFlight.current = false; setQuoteFailure("idle");
    ++generation.current;
    requestIdentity.current = null; reviewFlight.current = false;
    pendingQuote.current = null;
    setSaved(null); setTransfer(null); setRate(null); setQuote(null); setReview(null); setOptions(null);
    setReady(false); setBusy(false); setQuoting(false); setCurrency(""); setActivity([]); setError("");
    setRefusalCodes([]); setDefinitiveRejection(""); setRejectedBeneficiaryId(null);
    setMode("SOURCE_AMOUNT"); setAmount(""); setInstruction({ purpose_code: "", source_of_funds: "", comment: "" });
    if (!auth.userId || !auth.token) return;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const candidate: Saved = JSON.parse(raw);
        const request = candidate.request;
        const requestValid = request && "authority_id" in request
          ? uuid.test(request.authority_id) && /^[a-f0-9]{64}$/.test(request.authority_fingerprint) && clientReference.test(request.client_reference)
            && [request.provider_account_id,request.balance_id,request.beneficiary_id].every((id) => Number.isSafeInteger(id) && id > 0)
          : request && "accepted_fingerprint" in request ? /^[a-f0-9]{64}$/.test(request.accepted_fingerprint) && request.client_reference === `DYN-${request.accepted_fingerprint}`
            && [request.provider_account_id,request.balance_id,request.beneficiary_id].every((id) => Number.isSafeInteger(id) && id > 0) : false;
        if (request ? !requestValid || (candidate.id !== undefined && !uuid.test(candidate.id))
          : !uuid.test(candidate.id!) || !Number.isInteger(candidate.beneficiaryId) || Number(candidate.beneficiaryId) <= 0) {
          throw new Error("Saved payment recovery data is invalid. Use the read-only lookup or contact support before submitting again.");
        }
        setSaved(candidate);
      }
      setReady(true);
    } catch (failure) { reportError(failure, true); }
    // Session/identity changes discard all in-memory quote and consent state.
  }, [identity]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let active = true;
    const generationRef = generation;
    cancelQuoteWork(); rateFlight.current = false; setQuoteFailure("idle");
    ++generationRef.current; pendingQuote.current = null;
    requestIdentity.current = null; reviewFlight.current = false;
    setQuoting(false);
    setRate(null); setQuote(null); setReview(null); setOptions(null); setCurrency("");
    setRefusalCodes([]);
    setAmount(""); setInstruction({ purpose_code: "", source_of_funds: "", comment: "" });
    if (!beneficiaryId || saved) { setBusy(false); return; }
    setBusy(true); setError(""); setRefusalCodes([]);
    dynamicOptions(auth, beneficiaryId).then((result) => {
      if (!active || currentBeneficiaryScope.current !== beneficiaryScope) return;
      if (!result?.beneficiary || result.beneficiary.id !== beneficiaryId || result.beneficiary.currency !== selected?.currency
        || result.beneficiary.country_code !== selected?.country_code
        || beneficiaryDestinationCountryCode(result.beneficiary) !== destinationCountry) throw new Error("Beneficiary response changed or is incomplete. Refresh the beneficiary list.");
      setOptions(result);
      setRefusalCodes([...new Set([...reasonCodes(result.reason_codes), ...reasonCodes(result.quote_availability?.reason_codes)])]);
      const verifiedInput = parseVerifiedOptions(result.verified_preparation);
      const admitted = verifiedInput ?? parsePreparationOptions(result.financial_preparation);
      if (admitted && selected && matchesPreparationCountries(admitted, selected) && admitted.beneficiary_id === beneficiaryId && admitted.destination_country === destinationCountry
        && admitted.destination_currency === selected?.currency && admitted.payout_rail === selected?.payout_method) {
        setCurrency(admitted.destination_currency);
        setMode(admitted.supported_amount_modes[0]);
      }
    }).catch((failure) => { if (active && currentBeneficiaryScope.current === beneficiaryScope) reportError(failure); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; cancelQuoteWork(); ++generationRef.current; pendingQuote.current = null; };
  }, [beneficiaryScope, preparationRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let active = true;
    setPurposes({ scope: beneficiaryScope, status: "loading", options: [] });
    if (!beneficiaryId || !auth.userId || !auth.token || saved) {
      setPurposes({ scope: beneficiaryScope, status: "idle", options: [] });
      return;
    }
    // Existing backend vocabulary only; no hardcoded defaults or inferred corridor permission.
    getNiumPurposeCodes(auth).then((result) => {
      if (!active || currentBeneficiaryScope.current !== beneficiaryScope) return;
      if (!Array.isArray(result?.data) || result.data.some((option) => !option
        || typeof option.code !== "string" || !option.code || option.code.trim() !== option.code
        || new TextEncoder().encode(option.code).length > 255 || hasControlCharacters(option.code)
        || typeof option.label !== "string" || !option.label.trim()
        || hasControlCharacters(option.label))
        || new Set(result.data.map((option) => option.code)).size !== result.data.length) {
        throw new Error("Invalid payment purpose catalogue.");
      }
      setPurposes({ scope: beneficiaryScope, status: result.data.length ? "ready" : "empty", options: result.data });
      setInstruction((current) => !current.purpose_code || result.data.some((option) => option.code === current.purpose_code)
        ? current : { ...current, purpose_code: "" });
    }).catch(() => {
      if (active && currentBeneficiaryScope.current === beneficiaryScope) {
        setPurposes({ scope: beneficiaryScope, status: "error", options: [] });
        setInstruction((current) => ({ ...current, purpose_code: "" }));
      }
    });
    return () => { active = false; };
  }, [beneficiaryScope, preparationRevision]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!sameIdentity || !saved?.id || !auth.token) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const pollGeneration = generation.current;
    const poll = async () => {
      try {
        const result = await dynamicStatus(auth, saved.id!);
        if (!active || generation.current !== pollGeneration || savedRef.current?.id !== saved.id) return;
        if (result?.id !== saved.id || !matchesTransfer(result, recoveryBeneficiaryId!, null)) throw new Error("Payment status binding changed or is incomplete. Contact support.");
        setTransfer(result); rememberActivity(result); setError(""); setRefusalCodes([]);
        if (!(result.execution_contract_version === 2 ? financialTerminal : historicalTerminal).has(result.status)) timer = setTimeout(poll, 10000);
      } catch (failure) { if (active && generation.current === pollGeneration && savedRef.current?.id === saved.id) { reportError(failure, true); timer = setTimeout(poll, 15000); } }
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [saved?.id, identity, statusRefresh]); // eslint-disable-line react-hooks/exhaustive-deps

  const rememberActivity = (result: DynamicTransfer) => setActivity((items) =>
    [result, ...items.filter((item) => item.id !== result.id)].slice(0, 5));
  const clearReview = () => {
    setAcceptedScope("");
    quoteAbort.current?.abort(); reviewFlight.current = false;
    pendingQuote.current = null;
    ++generation.current; setBusy(false); setQuoting(false);
    setReview(null); setError(""); setRefusalCodes([]);
  };
  const invalidate = () => {
    setAcceptedScope("");
    cancelQuoteWork(); rateFlight.current = false; setQuoteFailure("idle");
    ++generation.current; pendingQuote.current = null;
    reviewFlight.current = false;
    setQuoting(false); setBusy(false); setRate(null); setQuote(null); setReview(null); setReference(null); setError("");
    setRefusalCodes([]);
  };

  useEffect(() => {
    invalidate();
    requestIdentity.current = null;
    // Balance amounts do not alter the request identity; exact fund guards recheck them.
  }, [fundingBinding]); // eslint-disable-line react-hooks/exhaustive-deps

  const releaseDefinitiveRejection = async (raw: unknown, retained: Saved, startedIdentity: string, startedGeneration: number) => {
    if (!retained.request || !("authority_id" in retained.request) || retained.id) return false;
    const receipt = await matchDefinitiveRejection(raw, auth.userId, retained.request);
    if (!receipt || currentIdentity.current !== startedIdentity || generation.current !== startedGeneration
      || savedRef.current !== retained) return false;
    // A different/new saved browser record must never be cleared by an old asynchronous response.
    const rawSaved = sessionStorage.getItem(storageKey);
    if (!rawSaved) throw new Error("Saved recovery data is unavailable. Keep checking the original reference.");
    const disk = JSON.parse(rawSaved) as Saved;
    if (!disk.request || !("authority_id" in disk.request) || disk.id
      || canonicalConfirmationRequest(auth.userId, disk.request) !== canonicalConfirmationRequest(auth.userId, retained.request)) return false;
    if (sessionStorage.getItem(storageKey) !== rawSaved) return false;
    // Storage removal must succeed before releasing the in-memory lock.
    sessionStorage.removeItem(storageKey);
    if (sessionStorage.getItem(storageKey) !== null) throw new Error("Browser recovery storage could not be cleared. Keep checking the original reference.");
    setRejectedBeneficiaryId(retained.request.beneficiary_id);
    invalidate(); requestIdentity.current = null; setAcceptedScope(""); setSaved(null); setTransfer(null);
    setAmount(""); setInstruction({ purpose_code: "", source_of_funds: "", comment: "" });
    setDefinitiveRejection((receipt.reason_code === "dynamic_insufficient_available_funds" ? "Your available balance changed. "
      : receipt.reason_code === "dynamic_confirmation_evidence_expired" || receipt.reason_code === "dynamic_quote_expired" ? "The reviewed terms expired. " : "") + "This transfer was not submitted and cannot be sent using its previous confirmation. Prepare a new quote, review the terms and accept them before confirming.");
    setRecoveryError(""); setReady(true); setPreparationRevision((value) => value + 1);
    return true;
  };

  // Recovery is GET-only. A failed or empty lookup never authorizes another POST.
  const lookup = async (kind: "recent" | "reference" | "id", value = "", page = 1) => {
    if (!auth.userId || !auth.token || lookupActive.current || !sameIdentity || currentIdentity.current !== identity) return;
    if (kind === "reference" && (value.trim() !== value || !clientReference.test(value))) { setRecoveryError("Enter your transfer reference exactly as shown."); return; }
    if (kind === "id" && (value.trim() !== value || !uuid.test(value))) { setRecoveryError("Enter a valid transfer ID."); return; }
    if (kind !== "recent" && saved && (saved.id ? kind !== "id" || value !== saved.id
      : kind !== "reference" || value !== saved.request?.client_reference)) {
      setRecoveryError("Please check your saved transfer before opening another."); return;
    }
    const startedIdentity = identity;
    const startedGeneration = generation.current;
    const retained = saved;
    const version = ++lookupSequence.current;
    lookupActive.current = true; setRecovering(true); setRecoveryError("");
    try {
      if (kind === "reference" && retained?.request && "authority_id" in retained.request && !retained.id) {
        // Old saved formats contain the full request; no storage schema upgrade is needed.
        // Outcome failures do not prevent the original committed-transfer status lookup.
        let outcome: unknown;
        try { outcome = await dynamicConfirmationOutcome(auth, value); } catch { outcome = null; }
        if (currentIdentity.current !== startedIdentity || lookupSequence.current !== version) return;
        if (await releaseDefinitiveRejection(outcome, retained, startedIdentity, startedGeneration)) return;
        if (currentIdentity.current !== startedIdentity || lookupSequence.current !== version
          || generation.current !== startedGeneration || savedRef.current !== retained) return;
      }
      let result: DynamicTransfer;
      if (kind === "id") {
        result = await dynamicStatus(auth, value);
        if (result?.id !== value) throw new Error("Recovered payment identity changed. Contact support.");
      } else {
        const found = await dynamicTransfers(auth, kind === "reference" ? { client_reference: value } : { page });
        if (currentIdentity.current !== startedIdentity || lookupSequence.current !== version) return;
        if (!matchesTransferPage(found, kind === "reference" ? 1 : page)) throw new Error("The payment lookup response is incomplete. Contact support before submitting again.");
        if (kind === "recent") { setRecoveryPage(found); return; }
        if (found.data.length === 0) throw new Error("No matching transfer was found yet. The outcome may be unknown. Keep this reference and check again; do not submit another payment.");
        if (found.data.length !== 1 || found.has_more) throw new Error("The payment reference is ambiguous. Contact support before submitting again.");
        result = found.data[0];
      }
      if (currentIdentity.current !== startedIdentity || lookupSequence.current !== version) return;
      const expectedBeneficiary = recoveryBeneficiaryId ?? result?.beneficiary?.id;
      if (!Number.isInteger(expectedBeneficiary) || expectedBeneficiary <= 0 || !matchesTransfer(result, expectedBeneficiary, null)) {
        throw new Error("Recovered payment terms or beneficiary changed. Contact support before submitting again.");
      }
      const recovered: Saved = saved?.request ? { request: saved.request, id: result.id }
        : { id: result.id, beneficiaryId: result.beneficiary.id };
      invalidate(); setSaved(recovered); setTransfer(result); rememberActivity(result); setReady(true);
      try { sessionStorage.setItem(storageKey, JSON.stringify(recovered)); }
      catch { setRecoveryError("Payment recovered, but browser storage is unavailable. Retain the payment ID for future status checks."); }
    } catch (failure) {
      if (currentIdentity.current === startedIdentity && lookupSequence.current === version) setRecoveryError(dynamicErrorMessage(failure, true));
    } finally {
      if (currentIdentity.current === startedIdentity && lookupSequence.current === version) {
        lookupActive.current = false; setRecovering(false);
      }
    }
  };
  const prepareTerms = async () => {
    if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
    debounceTimer.current = null;
    if (!sameIdentity || currentIdentity.current !== identity || currentScope.current !== scope || lookupActive.current || busy || pendingQuote.current !== null || saved || !ready || !canWrite || !currency
      || !available || !currencies.includes(currency)) return;
    if (!wallet || !exactWalletBalance) { setError("Your USD balance is currently unavailable. Please refresh your balances."); setQuoteFailure("unavailable"); return; }
    const modes = amountModes;
    if (!modes?.includes(mode)) { setError("This amount field is unavailable for the selected receiving account."); setQuoteFailure("unavailable"); return; }
    const validation = preparationAmountError(amount, mode === "SOURCE_AMOUNT" ? sourceScale : destinationScale);
    if (validation) { setError(validation); setQuoteFailure("invalid_amount"); return; }
    const invalidInstruction = instructionError(instruction) || invalidPurpose;
    if (invalidInstruction || purposeStatus !== "ready" || !input) { setError(invalidInstruction || "Payment instructions are unavailable."); return; }
    if (mode === "SOURCE_AMOUNT") {
      const funds = walletDebitError(amount, wallet?.available_balance);
      if (funds) { setError(funds); setQuoteFailure(exactWalletBalance ? "insufficient_funds" : "unavailable"); return; }
    }
    const version = ++generation.current;
    const requestedScope = scope;
    pendingQuote.current = version;
    const controller = new AbortController(); quoteAbort.current = controller;
    setQuoteFailure("loading");
    setAcceptedScope(""); setBusy(true); setQuoting(true); setError(""); setRefusalCodes([]); if (!verifiedOptions) setRate(null); setQuote(null); setReview(null);
    setReference(null);
    try {
      if (requestIdentity.current?.scope !== requestedScope) requestIdentity.current = { scope: requestedScope,
        reference: `DYN-${Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")}` };
      const result = await (verifiedOptions ? verifiedQuote : dynamicFinancialQuote)(auth, { ...input, client_reference: requestIdentity.current.reference }, controller.signal);
      if (generation.current !== version || currentScope.current !== requestedScope) return;
      if (result.status === "QUOTE_REFERENCE_ONLY") {
        const reference = parseReferencePayment(result);
        if (!reference || !samePreparationInput(reference, input) || !selected || !matchesPreparationCountries(reference, selected)
          || !Object.entries(input.instruction).every(([key, value]) => reference.instruction[key as keyof DynamicInstruction] === value)) {
          throw new Error("The provider quote does not match this payment.");
        }
        setReference({ scope: requestedScope, value: reference }); setRefusalCodes(reference.reason_codes);
        setQuoteFailure(Date.parse(reference.quote.expires_at) <= Date.now() ? "expired" : "unavailable");
        return; // Reference data never populates quote/review/acceptance state.
      }
      if ((!parsePreparationCandidate(result) && !parseVerifiedPayment(result)) || (!samePreparationInput(result, input) || !selected || !matchesPreparationCountries(result, selected))
        || (isVerifiedPayment(result) && !sameVerifiedInstruction(result, input))) throw new Error("The financial preparation does not match this payment.");
      if (result.financial_valid_until && Date.parse(result.financial_valid_until) <= Date.now()) {
        requestIdentity.current = null;
        setQuoteFailure("expired"); setError(dynamicCustomerMessages.expired); return;
      }
      quoteScope.current = requestedScope;
      setQuote(result); setQuoteFailure("idle");
      return result;
    } catch (failure) {
      if (generation.current === version && currentScope.current === requestedScope && !controller.signal.aborted) {
        reportError(failure);
        if (failure instanceof ApiRequestError && [409, 422].includes(failure.status)) requestIdentity.current = null;
        const reasons = failure instanceof ApiRequestError ? reasonCodes(failure.payload?.reason_codes) : [];
        setQuoteFailure(reasons.includes("dynamic_insufficient_available_funds") ? "insufficient_funds"
          : reasons.includes("dynamic_quote_expired") ? "expired"
          : (failure instanceof ApiRequestError && failure.status === 0) || failure instanceof TypeError ? "connection_error" : "unavailable");
      }
    }
    finally {
      if (generation.current === version && currentScope.current === requestedScope) {
        pendingQuote.current = null; quoteAbort.current = null; setBusy(false); setQuoting(false);
      }
    }
  };
  const getQuote = async () => {
    if (!verifiedOptions) { await prepareTerms(); return; }
    if (debounceTimer.current !== null) clearTimeout(debounceTimer.current);
    debounceTimer.current = null;
    if (!sameIdentity || currentIdentity.current !== identity || currentRateScope.current !== rateScope || lookupActive.current
      || busy || pendingQuote.current !== null || saved || !ready || !canWrite || !available || !input || !currency) return;
    const validation = preparationAmountError(amount, mode === "SOURCE_AMOUNT" ? sourceScale : destinationScale);
    if (validation || !amountModes.includes(mode)) { setQuoteFailure("invalid_amount"); setError(validation || "This amount field is unavailable."); return; }
    const version = ++generation.current;
    const requestedScope = rateScope;
    const controller = new AbortController(); quoteAbort.current = controller;
    pendingQuote.current = version; rateFlight.current = true;
    setAcceptedScope(""); setRate(null); setQuote(null); setReview(null); setReference(null);
    setBusy(true); setQuoting(true); setQuoteFailure("loading"); setError(""); setRefusalCodes([]);
    const { instruction: _instruction, ...selectors } = input;
    try {
      const response = await dynamicQuoteOnly(auth, selectors, controller.signal);
      if (version !== generation.current || currentRateScope.current !== requestedScope) return;
      const result = parseQuoteOnly(response);
      if (!result || !sameQuoteOnlyInput(result, selectors) || !selected || !matchesPreparationCountries(result, selected)) throw new Error("The quote does not match this payment.");
      if (Date.parse(result.quote.expires_at) <= Date.now()) { setQuoteFailure("expired"); return; }
      setRate({ scope: requestedScope, value: result }); setQuoteFailure("idle");
    } catch (failure) {
      if (version === generation.current && currentRateScope.current === requestedScope && !controller.signal.aborted) {
        reportError(failure);
        const reasons = failure instanceof ApiRequestError ? reasonCodes(failure.payload?.reason_codes) : [];
        setQuoteFailure(reasons.includes("dynamic_insufficient_available_funds") ? "insufficient_funds"
          : reasons.includes("dynamic_quote_expired") ? "expired"
          : failure instanceof TypeError || (failure instanceof ApiRequestError && failure.status === 0) ? "connection_error" : "unavailable");
      }
    } finally {
      if (version === generation.current && currentRateScope.current === requestedScope) {
        pendingQuote.current = null; quoteAbort.current = null; rateFlight.current = false; setBusy(false); setQuoting(false);
      }
    }
  };
  const autoQuote = useRef(getQuote);
  autoQuote.current = getQuote;
  useEffect(() => {
    if (editRevision === 0 || !amount || saved || !canWrite || !available || !currency) return;
    if (!verifiedOptions && (purposeStatus !== "ready" || instructionError(instruction) || invalidPurpose)) return;
    const validation = preparationAmountError(amount, mode === "SOURCE_AMOUNT" ? sourceScale : destinationScale);
    if (validation) { setError(validation); setQuoteFailure("invalid_amount"); return; }
    const version = generation.current;
    const requestedScope = verifiedOptions ? rateScope : scope;
    setQuoteFailure("debouncing");
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      if ((verifiedOptions || version === generation.current) && requestedScope === (verifiedOptions ? currentRateScope.current : currentScope.current)) void autoQuote.current();
    }, 500);
    return () => { if (debounceTimer.current !== null) clearTimeout(debounceTimer.current); debounceTimer.current = null; };
    // User edits schedule quote-only reads. Provider projection and clock ticks never do.
  }, [editRevision, verifiedOptions ? null : purposeStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  const getReview = async () => {
    if (!sameIdentity || currentIdentity.current !== identity || currentScope.current !== scope || lookupActive.current || reviewFlight.current || busy || saved || !ready || !canWrite || !available || (!quote && !rateQuote) || expired || !input
      || (quote?.financial_valid_until != null && Date.parse(quote.financial_valid_until) <= Date.now())) return;
    if (quote && !samePreparationInput(quote, input)) return;
    if (invalidPurpose) { setError(invalidPurpose); return; }
    const invalidInstruction = instructionError(instruction);
    if (invalidInstruction) { setError(invalidInstruction); return; }
    if (balanceError) { setError(balanceError); return; }
    if (purposeStatus !== "ready") return;
    const prepared = quote ?? await prepareTerms();
    if (!prepared || !samePreparationInput(prepared, input) || currentScope.current !== scope) return;
    const funds = prepared.financial_values.total_usd_debit === null ? "" : walletDebitError(prepared.financial_values.total_usd_debit, wallet?.available_balance);
    if (funds) { setError(funds); return; }
    const version = ++generation.current;
    const requestedScope = scope;
    reviewFlight.current = true;
    const controller = new AbortController(); quoteAbort.current = controller;
    setAcceptedScope(""); setBusy(true); setReview(null); setError(""); setRefusalCodes([]);
    try {
      const result = isVerifiedPayment(prepared)
        ? await verifiedReview(auth, { ...input, authority_id: prepared.authority_id, authority_fingerprint: prepared.authority_fingerprint }, controller.signal)
        : await dynamicFinancialReview(auth, { ...input, financial_snapshot_id: prepared.financial_snapshot_id,
          snapshot_version: prepared.snapshot_version, financial_fingerprint: prepared.financial_fingerprint, instruction_fingerprint: prepared.instruction_fingerprint }, controller.signal);
      if (generation.current !== version || currentScope.current !== requestedScope) return;
      const sameIdentity = isVerifiedPayment(prepared) ? isVerifiedPayment(result) && result.status === "REVIEWED"
        && result.authority_id === prepared.authority_id && result.authority_fingerprint === prepared.authority_fingerprint && sameVerifiedInstruction(result,input)
        : !isVerifiedPayment(result) && !!parsePreparationCandidate(result) && result.financial_snapshot_id === prepared.financial_snapshot_id
          && result.snapshot_version === prepared.snapshot_version && result.financial_fingerprint === prepared.financial_fingerprint;
      if (!sameIdentity || !(samePreparationInput(result,input) && !!selected && matchesPreparationCountries(result, selected)) || result.instruction_fingerprint !== prepared.instruction_fingerprint
        || !sameFinancialValues(result.financial_values, prepared.financial_values) || result.financial_valid_until !== prepared.financial_valid_until)
        throw new Error("Reviewed financial terms changed. Prepare the payment again.");
      setReview(result);
      return true;
    } catch (failure) {
      if (generation.current === version && currentScope.current === requestedScope) {
        reportError(failure);
        if (!(failure instanceof ApiRequestError) || [409, 422].includes(failure.status)) {
          requestIdentity.current = null; setQuote(null);
        }
      }
    }
    finally { if (generation.current === version && currentScope.current === requestedScope) { reviewFlight.current = false; quoteAbort.current = null; setBusy(false); } }
  };
  const submit = async () => {
    if (!sameIdentity || currentIdentity.current !== identity || lookupActive.current || submitFlight.current || !ready || saved?.id) return;
    if (saved?.request) { await lookup("reference", saved.request.client_reference); return; }
    if (!canWrite || !isVerifiedPayment(review) || !review.confirmable || !review.review_fingerprint || !accepted || !input || !requestIdentity.current
      || expired || reviewExpired || balanceError || !samePreparationInput(review,input) || !sameVerifiedInstruction(review,input)) {
      setError(confirmationUnavailableReason || "Please review and accept the current transfer details before confirming."); return;
    }
    // Recheck at the action boundary: the clock can advance between renders.
    const confirmationTime = Math.max(now, Date.now());
    const deadlines = [quote?.financial_valid_until, review.financial_valid_until];
    if (deadlines.some((deadline) => !deadline || !Number.isFinite(Date.parse(deadline)) || Date.parse(deadline) <= confirmationTime)) {
      setAcceptedScope("");
      setError(dynamicCustomerMessages.authorityExpired);
      return;
    }
    const body: VerifiedConfirmation = { ...input, authority_id: review.authority_id, authority_fingerprint: review.authority_fingerprint,
      review_fingerprint: review.review_fingerprint, client_reference: requestIdentity.current.reference, accepted: true };
    const retained: Saved = { request: body };
    const startedIdentity = identity;
    const startedGeneration = generation.current;
    setDefinitiveRejection("");
    submitFlight.current = true;
    // Persist before POST. An ambiguous response always retains this identity and uses GET recovery.
    try { sessionStorage.setItem(storageKey,JSON.stringify(retained)); }
    catch { submitFlight.current = false; setError("Your browser could not save this transfer. Confirmation was not sent. Please enable browser storage."); return; }
    setSaved(retained); setBusy(true); setError("");
    try {
      const result = await verifiedConfirm(auth,body);
      if (currentIdentity.current !== startedIdentity) return;
      if (result.execution_contract_version !== 2 || !matchesTransfer(result,body.beneficiary_id)
        || result.client_reference !== body.client_reference || result.total_usd_debit !== review.financial_values.total_usd_debit
        || result.destination_amount.amount !== verifiedDestination(review) || (review.payout_rail === "SWIFT" ? result.status_contract_version !== "nium-dynamic-customer-status-v3" : result.status_contract_version === "nium-dynamic-customer-status-v3") || result.destination_currency !== review.destination_currency)
        throw new Error("Payment response binding changed. Recover using the saved reference.");
      const completed: Saved = { request: body,id: result.id };
      setSaved(completed); setTransfer(result); rememberActivity(result);
      sessionStorage.setItem(storageKey,JSON.stringify(completed));
    } catch (failure) {
      if (currentIdentity.current === startedIdentity) {
        try {
          if (failure instanceof ApiRequestError && await releaseDefinitiveRejection(failure.payload, retained, startedIdentity, startedGeneration)) return;
        } catch (cleanupFailure) {
          if (currentIdentity.current === startedIdentity && generation.current === startedGeneration && savedRef.current?.request === body)
            reportError(cleanupFailure, true);
          return;
        }
        if (currentIdentity.current === startedIdentity && generation.current === startedGeneration && savedRef.current?.request === body)
          reportError(failure, true);
      }
    }
    finally { submitFlight.current = false; if (currentIdentity.current === startedIdentity) setBusy(false); }
  };
  const startAnother = () => {
    if (!sameIdentity || currentIdentity.current !== identity || busy || recovering || submitFlight.current
      || !saved?.id || !transfer || saved.id !== transfer.id || savedRef.current !== saved) return;
    // A committed identity can leave the form while the backend keeps its reservation and risk fence.
    // An uncertain request without an ID never enters this path.
    try {
      const raw = sessionStorage.getItem(storageKey);
      const disk = raw ? JSON.parse(raw) as Saved : null;
      if (!disk || disk.id !== saved.id || (saved.request && disk.request?.client_reference !== saved.request.client_reference))
        throw new Error("Payment recovery identity changed.");
      const historyKey = `origin-dynamic-payment-history:${auth.userId}`;
      const history: { id: string; reference: string }[] = JSON.parse(sessionStorage.getItem(historyKey) ?? "[]");
      sessionStorage.setItem(historyKey, JSON.stringify([{ id: transfer.id, reference: transfer.client_reference },
        ...history.filter((item) => item.id !== transfer.id)].slice(0, 100)));
      sessionStorage.removeItem(storageKey);
      if (sessionStorage.getItem(storageKey) !== null) throw new Error("Payment recovery storage is unavailable.");
      rememberActivity(transfer); savedRef.current = null;
      invalidate(); requestIdentity.current = null; setAcceptedScope("");
      setSaved(null); setTransfer(null); setOptions(null); setCurrency(""); setAmount("");
      setMode("SOURCE_AMOUNT"); setReady(true); setRecoveryError(""); setRecoveryPage(null);
      setInstruction({ purpose_code: "", source_of_funds: "", comment: "" });
      return true;
    } catch (failure) { setError(dynamicErrorMessage(failure, true)); }
  };

  useEffect(() => () => {
    ++lookupSequence.current; lookupActive.current = false;
    cancelQuoteWork(); ++generation.current;
  }, []);

  let quoteState: QuoteState = quote || rateQuote ? "valid" : quoteFailure;
  if (!sameIdentity || !available || !wallet) quoteState = "unavailable";
  else if (expired) quoteState = "expired";
  else if (balanceError && (!rateQuote || quote)) quoteState = exactWalletBalance ? "insufficient_funds" : "unavailable";
  return { selected, currency: sameIdentity ? currency : "", mode, amount: sameIdentity ? amount : "",
    purposeStatus, purposeOptions, invalidPurpose,
    sendAmount: sameIdentity ? sendAmount : "", receiveAmount: sameIdentity ? receiveAmount : "", instruction,
    options: sameIdentity ? options : null, quote: sameIdentity ? quote : null, review: sameIdentity ? review : null,
    ...({ referenceQuote: sameIdentity ? referenceQuote : null } as { referenceQuote?: ReferencePayment | null }),
    accepted: sameIdentity && accepted, saved: sameIdentity ? saved : null, transfer: sameIdentity ? transfer : null,
    definitiveRejection: sameIdentity ? definitiveRejection : "",
    rejectedBeneficiaryId: sameIdentity ? rejectedBeneficiaryId : null,
    recoveryBeneficiaryId: sameIdentity ? recoveryBeneficiaryId : undefined,
    recoveryPage: sameIdentity ? recoveryPage : null, recoveryError: sameIdentity ? recoveryError : "", recovering,
    lookupRecent: (page = 1) => lookup("recent", "", page), lookupReference: (value: string) => lookup("reference", value),
    lookupId: (value: string) => lookup("id", value),
    sourceCurrency,
    quoteState, rateQuote: sameIdentity ? rateQuote : null,
    availableBalance: typeof wallet?.available_balance === "string" ? wallet.available_balance : null, balanceError,
    available: sameIdentity && available, currencies: sameIdentity ? currencies : [], rails, payoutRail, availabilityReason,
    amountModes: sameIdentity ? amountModes : [], sourceScale, destinationScale, inputPrecisionOnly: !!verifiedOptions,
    executableAmountModes: isVerifiedPayment(review) ? [review.amount_mode] : [] as DynamicMode[],
    activity: sameIdentity ? activity : [], busy: busy || recovering, error: sameIdentity ? error : "", refusalCodes: sameIdentity ? refusalCodes : [],
    ready: sameIdentity && ready, expired, reviewExpired,
    confirmationUnavailableReason: sameIdentity ? confirmationUnavailableReason : "",
    receivingAccountLocked: !sameIdentity || locked || !ready || !canWrite,
    locked: !sameIdentity || locked || !ready || !canWrite || !available,
    getQuote, getReview, submit, startAnother, invalidate, clearReview,
    setAccepted: (value: boolean) => setAcceptedScope(value ? acceptanceBinding : ""),
    refreshStatus: () => setStatusRefresh((value) => value + 1),
    changeCurrency: (value: string) => {
      if (value !== "" && !currencies.includes(value)) return;
      if (value !== currency) requestIdentity.current = null;
      if (value !== currency) setInstruction({ purpose_code: "", source_of_funds: "", comment: "" });
      invalidate(); setCurrency(value); if (mode === "DESTINATION_AMOUNT") setAmount("");
    },
    changeSendAmount: (value: string) => { if (value !== amount || mode !== "SOURCE_AMOUNT") requestIdentity.current = null; invalidate(); setMode("SOURCE_AMOUNT"); setAmount(value); setEditRevision((revision) => revision + 1); },
    changeReceiveAmount: (value: string) => { if (value !== amount || mode !== "DESTINATION_AMOUNT") requestIdentity.current = null; invalidate(); setMode("DESTINATION_AMOUNT"); setAmount(value); setEditRevision((revision) => revision + 1); },
    changeInstruction: (key: keyof DynamicInstruction, value: string) => {
      if (value === instruction[key]) return;
      requestIdentity.current = null;
      if (!verifiedOptions) {
        invalidate(); setEditRevision((revision) => revision + 1);
      } else {
        // Instructions revoke all financial authority, but are absent from quote-only requests.
        // Keep an amount-only flight/debounce; cancel instruction-bound preparation/review.
        if (!rateFlight.current) {
          ++generation.current; quoteAbort.current?.abort(); quoteAbort.current = null;
          pendingQuote.current = null; reviewFlight.current = false; setBusy(false); setQuoting(false);
        }
        setAcceptedScope(""); setQuote(null); setReview(null); setReference(null); setError(""); setRefusalCodes([]);
      }
      setInstruction((current) => ({ ...current, [key]: value }));
    },
  };
}

export type DynamicPayment = ReturnType<typeof useDynamicPayment>;
