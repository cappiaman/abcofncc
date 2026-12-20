-- Granular per-user permissions, CA role, signup defaults, sequential year-based document numbering, and salary slips

-- 1. Expand profiles role check to include 'ca' and add explicit permissions JSONB
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role = ANY (ARRAY['admin'::text, 'secondary_admin'::text, 'ca'::text, 'member'::text]));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Harden trigger so non-admins cannot modify role, status, or permissions
CREATE OR REPLACE FUNCTION public.protect_profile_admin_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NOT public.is_admin() AND auth.uid() IS NOT NULL THEN
    NEW.role := OLD.role;
    NEW.status := OLD.status;
    NEW.permissions := OLD.permissions;
  END IF;
  RETURN NEW;
END;
$$;

-- 2. App-wide defaults for new signups
CREATE TABLE IF NOT EXISTS public.app_settings (
  id text PRIMARY KEY DEFAULT 'default',
  signup_default_role text NOT NULL DEFAULT 'member'
    CHECK (signup_default_role = ANY (ARRAY['member'::text, 'ca'::text, 'secondary_admin'::text])),
  signup_default_permissions jsonb NOT NULL DEFAULT '{
    "log_expense": true,
    "view_own_history": true,
    "view_all_expenses": false,
    "reimbursements_manage": false,
    "reimbursement_history_all": false,
    "ca_reports": false,
    "projects_view": false,
    "projects_edit": false,
    "summary_reports": false,
    "hr_manage": false,
    "my_account": true,
    "edit_doc_refs": false
  }'::jsonb,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.app_settings (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Approved users can view app settings" ON public.app_settings;
CREATE POLICY "Approved users can view app settings"
  ON public.app_settings FOR SELECT TO authenticated
  USING (public.is_approved());

DROP POLICY IF EXISTS "Admins can update app settings" ON public.app_settings;
CREATE POLICY "Admins can update app settings"
  ON public.app_settings FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 3. Sequential Year-Based Document Numbering with Custom Prefix + Remembered Last Number
CREATE TABLE IF NOT EXISTS public.document_sequences (
  id text PRIMARY KEY,
  label text NOT NULL,
  prefix text NOT NULL,
  year_mode text NOT NULL DEFAULT 'fin_year' CHECK (year_mode IN ('cal_year', 'fin_year')),
  include_company_code boolean NOT NULL DEFAULT true,
  separator text NOT NULL DEFAULT '/',
  padding integer NOT NULL DEFAULT 4 CHECK (padding BETWEEN 2 AND 8),
  last_year_key text NOT NULL DEFAULT '',
  last_number integer NOT NULL DEFAULT 0,
  year_counters jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.document_sequences (id, label, prefix, year_mode, include_company_code, separator, padding, last_number)
VALUES
  ('expense_slip', 'Expense Slips', 'EXP', 'fin_year', true, '/', 4, 0),
  ('payment_slip', 'Payment / Reimbursement Slips', 'PAY', 'fin_year', true, '/', 4, 0),
  ('salary_slip', 'Salary Slips', 'SAL', 'fin_year', true, '/', 4, 0),
  ('ca_report', 'CA Statutory Reports', 'CAR', 'fin_year', true, '/', 4, 0)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.document_sequences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Approved users can read document sequences" ON public.document_sequences;
CREATE POLICY "Approved users can read document sequences"
  ON public.document_sequences FOR SELECT TO authenticated
  USING (public.is_approved());

DROP POLICY IF EXISTS "Admins can manage document sequences" ON public.document_sequences;
CREATE POLICY "Admins can manage document sequences"
  ON public.document_sequences FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Atomic RPC to increment & remember the last document sequence per doc_type + year (+ optional company code)
CREATE OR REPLACE FUNCTION public.next_document_number(
  p_doc_type text,
  p_company_code text DEFAULT '',
  p_date date DEFAULT current_date
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_row public.document_sequences%ROWTYPE;
  v_year integer;
  v_month integer;
  v_year_key text;
  v_counter_key text;
  v_next_num integer;
  v_co text;
  v_parts text[];
BEGIN
  SELECT * INTO v_row
  FROM public.document_sequences
  WHERE id = p_doc_type
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown document sequence type: %', p_doc_type;
  END IF;

  v_year := EXTRACT(YEAR FROM COALESCE(p_date, current_date))::integer;
  v_month := EXTRACT(MONTH FROM COALESCE(p_date, current_date))::integer;

  IF v_row.year_mode = 'fin_year' THEN
    IF v_month >= 4 THEN
      v_year_key := v_year::text || '-' || RIGHT((v_year + 1)::text, 2);
    ELSE
      v_year_key := (v_year - 1)::text || '-' || RIGHT(v_year::text, 2);
    END IF;
  ELSE
    v_year_key := v_year::text;
  END IF;

  v_co := UPPER(TRIM(COALESCE(p_company_code, '')));
  IF v_row.include_company_code AND v_co <> '' THEN
    v_counter_key := v_co || ':' || v_year_key;
  ELSE
    v_counter_key := 'ALL:' || v_year_key;
  END IF;

  IF (v_row.year_counters ? v_counter_key) THEN
    v_next_num := COALESCE((v_row.year_counters ->> v_counter_key)::integer, 0) + 1;
  ELSIF v_row.last_year_key = v_year_key THEN
    v_next_num := COALESCE(v_row.last_number, 0) + 1;
  ELSE
    v_next_num := 1;
  END IF;

  UPDATE public.document_sequences
  SET
    last_year_key = v_year_key,
    last_number = v_next_num,
    year_counters = jsonb_set(COALESCE(year_counters, '{}'::jsonb), ARRAY[v_counter_key], to_jsonb(v_next_num), true),
    updated_at = now()
  WHERE id = p_doc_type;

  v_parts := ARRAY[UPPER(TRIM(v_row.prefix))];
  IF v_row.include_company_code AND v_co <> '' THEN
    v_parts := array_append(v_parts, v_co);
  END IF;
  v_parts := array_append(v_parts, v_year_key);
  v_parts := array_append(v_parts, LPAD(v_next_num::text, v_row.padding, '0'));

  RETURN array_to_string(v_parts, v_row.separator);
END;
$$;

GRANT EXECUTE ON FUNCTION public.next_document_number(text, text, date) TO authenticated;

-- 4. Store generated doc_number on expenses & reimbursements
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS doc_number text DEFAULT '';

ALTER TABLE public.reimbursements
  ADD COLUMN IF NOT EXISTS doc_number text DEFAULT '';

-- 5. Salary Slips register for HR & CA PDF filing
CREATE TABLE IF NOT EXISTS public.salary_slips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slip_number text NOT NULL UNIQUE,
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  employee_name text NOT NULL,
  employee_code text DEFAULT '',
  designation text DEFAULT '',
  pay_period text NOT NULL,
  pay_date date NOT NULL DEFAULT current_date,
  working_days integer DEFAULT 26,
  basic_pay numeric(12,2) NOT NULL DEFAULT 0,
  allowances numeric(12,2) NOT NULL DEFAULT 0,
  deductions numeric(12,2) NOT NULL DEFAULT 0,
  net_pay numeric(12,2) NOT NULL DEFAULT 0,
  payment_method text DEFAULT 'Bank Transfer',
  payment_reference text DEFAULT '',
  notes text DEFAULT '',
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by_name text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.salary_slips ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users view own salary slips and admins/ca view all" ON public.salary_slips;
CREATE POLICY "Users view own salary slips and admins/ca view all"
  ON public.salary_slips FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.status = 'approved'
        AND (p.role IN ('secondary_admin', 'ca') OR COALESCE((p.permissions->>'hr_manage')::boolean, false) OR COALESCE((p.permissions->>'ca_reports')::boolean, false))
    )
  );

DROP POLICY IF EXISTS "Admins manage salary slips" ON public.salary_slips;
CREATE POLICY "Admins manage salary slips"
  ON public.salary_slips FOR ALL TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.status = 'approved'
        AND COALESCE((p.permissions->>'hr_manage')::boolean, false)
    )
  )
  WITH CHECK (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.status = 'approved'
        AND COALESCE((p.permissions->>'hr_manage')::boolean, false)
    )
  );

-- Apply signup_default_role & signup_default_permissions when new user profile is created
CREATE OR REPLACE FUNCTION public.apply_signup_defaults_to_profile()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  v_cfg public.app_settings%ROWTYPE;
BEGIN
  IF NEW.role = 'admin' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_cfg FROM public.app_settings WHERE id = 'default';
  IF FOUND THEN
    IF NEW.permissions IS NULL OR NEW.permissions = '{}'::jsonb THEN
      NEW.permissions := v_cfg.signup_default_permissions;
    END IF;
    IF NEW.status = 'pending' AND v_cfg.signup_default_role IS NOT NULL THEN
      NEW.role := v_cfg.signup_default_role;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_apply_signup_defaults ON public.profiles;
CREATE TRIGGER trg_apply_signup_defaults
  BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.apply_signup_defaults_to_profile();
