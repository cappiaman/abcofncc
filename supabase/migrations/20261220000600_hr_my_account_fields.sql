-- HR & My Account fields on profiles + attendance tracking table
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS employee_code text DEFAULT '',
  ADD COLUMN IF NOT EXISTS designation text DEFAULT '',
  ADD COLUMN IF NOT EXISTS department text DEFAULT '',
  ADD COLUMN IF NOT EXISTS joining_date date,
  ADD COLUMN IF NOT EXISTS employment_type text DEFAULT 'Full-Time',
  ADD COLUMN IF NOT EXISTS work_location text DEFAULT '',
  ADD COLUMN IF NOT EXISTS reporting_manager text DEFAULT '',
  ADD COLUMN IF NOT EXISTS emergency_contact_name text DEFAULT '',
  ADD COLUMN IF NOT EXISTS emergency_contact_phone text DEFAULT '',
  ADD COLUMN IF NOT EXISTS pan_number text DEFAULT '',
  ADD COLUMN IF NOT EXISTS aadhaar_last4 text DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_account_last4 text DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_ifsc text DEFAULT '',
  ADD COLUMN IF NOT EXISTS upi_id text DEFAULT '',
  ADD COLUMN IF NOT EXISTS blood_group text DEFAULT '',
  ADD COLUMN IF NOT EXISTS date_of_birth date,
  ADD COLUMN IF NOT EXISTS address text DEFAULT '',
  ADD COLUMN IF NOT EXISTS hr_notes text DEFAULT '',
  ADD COLUMN IF NOT EXISTS working_days_override integer;

-- Backfill joining_date from created_at where null
UPDATE public.profiles
SET joining_date = created_at::date
WHERE joining_date IS NULL;

-- Track employee worked / attendance days
CREATE TABLE IF NOT EXISTS public.attendance_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  work_date date NOT NULL DEFAULT current_date,
  status text NOT NULL DEFAULT 'present' CHECK (status IN ('present', 'half_day', 'wfh', 'leave')),
  note text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, work_date)
);

ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own attendance and admins view all" ON public.attendance_logs;
CREATE POLICY "Users can view own attendance and admins view all"
  ON public.attendance_logs FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('admin', 'secondary_admin') AND p.status = 'approved'
    )
  );

DROP POLICY IF EXISTS "Users can log own attendance and admins manage" ON public.attendance_logs;
CREATE POLICY "Users can log own attendance and admins manage"
  ON public.attendance_logs FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('admin', 'secondary_admin') AND p.status = 'approved'
    )
  );

DROP POLICY IF EXISTS "Users can update own attendance and admins manage" ON public.attendance_logs;
CREATE POLICY "Users can update own attendance and admins manage"
  ON public.attendance_logs FOR UPDATE TO authenticated
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role IN ('admin', 'secondary_admin') AND p.status = 'approved'
    )
  );
