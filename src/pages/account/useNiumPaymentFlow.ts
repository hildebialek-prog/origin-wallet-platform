import { useCallback, useEffect, useRef, useState } from "react";
import { resolveNiumPaymentFlow, type PaymentFlowResolution, type PaymentPipeline } from "@/services/niumCustomerFlow";

export function useNiumPaymentFlow(userId: string, token: string) {
  const identity = `${userId}:${token}`;
  const currentIdentity = useRef(identity); currentIdentity.current = identity;
  const sequence = useRef(0);
  const abort = useRef<AbortController | null>(null);
  const currentResult = useRef<PaymentFlowResolution | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<PaymentFlowResolution | null>(null);
  // Stable across renders: consumers can depend on clear without resetting an active resolution.
  const clear = useCallback(() => { ++sequence.current; abort.current?.abort(); currentResult.current = null; setResult(null); setLoading(false); }, []);
  useEffect(() => {
    const sequenceRef = sequence;
    const abortRef = abort;
    clear();
    return () => { ++sequenceRef.current; abortRef.current?.abort(); };
  }, [identity, clear]);
  const resolve = async (beneficiaryId: number, pipeline: PaymentPipeline = "AUTO", recovery?: { transfer_id?: number; client_reference?: string }) => {
    const version = ++sequence.current;
    abort.current?.abort(); const controller = new AbortController(); abort.current = controller;
    setLoading(true); currentResult.current = null; setResult(null);
    try {
      const response = await resolveNiumPaymentFlow({ userId, token }, { beneficiary_id: beneficiaryId, pipeline, ...recovery }, controller.signal);
      if (sequence.current !== version || currentIdentity.current !== identity) return null;
      currentResult.current = response; setResult(response); return response;
    } catch {
      if (sequence.current !== version || currentIdentity.current !== identity) return null;
      throw new Error("Payment availability could not be verified. Please retry before continuing.");
    } finally { if (sequence.current === version && currentIdentity.current === identity) setLoading(false); }
  };
  return { resolve, clear, loading, result, isCurrent: (value: PaymentFlowResolution) => currentIdentity.current === identity && currentResult.current === value };
}
