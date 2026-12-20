-- Revoke / reversal audit columns on reimbursements
ALTER TABLE public.reimbursements
  ADD COLUMN IF NOT EXISTS revoked_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS revoked_by_name text DEFAULT '',
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoke_reason text DEFAULT '';
