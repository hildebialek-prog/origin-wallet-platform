-- Operator only. Use the owner/account/balance IDs from the full resolver response.
-- Inspect all commitments for that wallet, including other beneficiaries/currencies.
-- This is a snapshot, not an alternative to the authenticated graph/evidence verifier.
\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '15s';

SELECT p.id AS beneficiary_id, p.user_id AS owner_id, p.provider_id,
       p.country_code AS residence_country, p.bank_country_code, p.currency, p.payout_method,
       a.id AS provider_account_id, a.status AS account_status,
       a.reconciliation_status AS account_reconciliation_status,
       b.id AS balance_id, b.currency AS funding_currency,
       b.ledger_balance, b.available_balance, b.reserved_balance,
       (SELECT COALESCE(SUM(r.amount), 0) FROM nium_dynamic_reservations r
         WHERE r.balance_id = b.id AND r.state = 'held') AS dynamic_held_total
FROM beneficiaries p
JOIN balances b ON b.user_id = p.user_id AND b.provider_id = p.provider_id
JOIN user_provider_accounts a ON a.user_id = p.user_id AND a.provider_id = p.provider_id
  AND a.external_account_id = b.external_account_id
WHERE p.id = :'beneficiary_id'::bigint AND p.user_id = :'owner_id'::bigint
  AND b.id = :'balance_id'::bigint AND b.currency = 'USD'
  AND a.id = :'provider_account_id'::bigint;

WITH selected_wallet AS (
  SELECT b.id, b.user_id, b.provider_id, b.external_account_id
  FROM beneficiaries p
  JOIN balances b ON b.user_id = p.user_id AND b.provider_id = p.provider_id
  JOIN user_provider_accounts a ON a.user_id = p.user_id AND a.provider_id = p.provider_id
    AND a.external_account_id = b.external_account_id
  WHERE p.id = :'beneficiary_id'::bigint AND p.user_id = :'owner_id'::bigint
    AND b.id = :'balance_id'::bigint AND b.currency = 'USD'
    AND a.id = :'provider_account_id'::bigint
)
SELECT i.id AS intent_id, i.user_id AS intent_owner_id, i.client_reference, i.beneficiary_id,
       i.destination_currency, i.execution_contract_version, i.total_debit,
       o.id AS outbox_id, o.state AS outbox_state, o.attempts,
       o.provider_status, o.provider_reference, o.financial_state,
       o.financial_risk_state, o.exception_code, o.submission_started_at,
       r.state AS reservation_state, r.amount AS reservation_amount,
       r.hold_entry_id, r.debit_entry_id, r.released_at,
       (i.execution_contract_version = 2
         AND o.financial_risk_state = 'V2_AUTHENTICATED_ACCOUNTING'
         AND o.exception_code IS NULL
         AND (o.financial_state = 'refunded'
           OR (o.financial_state = 'settled' AND o.provider_status = 'PAID'))) IS TRUE
         AS terminal_exclusion_shape,
       (o.state = 'submitted' AND o.attempts = 1
         AND o.submission_started_at IS NOT NULL AND o.exception_code IS NULL
         AND o.financial_state = 'pending'
         AND o.financial_risk_state = 'PROVIDER_ACCOUNTING_UNVERIFIED'
         AND o.provider_status IN ('ACCEPTED', 'PENDING', 'PROCESSING', 'APPROVED')
         AND o.provider_reference ~ '^[A-Za-z0-9_-]{1,100}$') IS TRUE
         AS normal_submitted_basic_shape_only,
       (SELECT COUNT(*) FROM nium_dynamic_v2_financial_receipts f WHERE f.intent_id = i.id)
         AS financial_receipt_count,
       (SELECT COUNT(*) FROM nium_dynamic_v2_financial_observations v WHERE v.intent_id = i.id)
         AS retained_observation_count
FROM selected_wallet w
JOIN nium_dynamic_intents i ON i.provider_id = w.provider_id
  AND i.source_wallet = w.external_account_id
JOIN nium_dynamic_payout_outbox o ON o.intent_id = i.id
LEFT JOIN nium_dynamic_reservations r ON r.id = i.financial_reservation_id
WHERE o.state IN ('claimed', 'submitted', 'ambiguous')
   OR o.financial_state = 'discrepancy'
   OR (o.state = 'exception' AND o.attempts = 1)
ORDER BY i.created_at, i.id;

COMMIT;
