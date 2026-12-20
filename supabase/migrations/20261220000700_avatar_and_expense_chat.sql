-- Employee profile photo URL + In-App Expense Chat & Unified Proof Messages
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text DEFAULT '';

CREATE TABLE IF NOT EXISTS public.expense_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  sender_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  sender_name text NOT NULL,
  sender_role text NOT NULL DEFAULT 'member',
  message text NOT NULL DEFAULT '',
  attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_expense_messages_expense_created
  ON public.expense_messages (expense_id, created_at ASC);

ALTER TABLE public.expense_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Approved users can view expense messages" ON public.expense_messages;
CREATE POLICY "Approved users can view expense messages"
  ON public.expense_messages FOR SELECT TO authenticated
  USING (public.is_approved());

DROP POLICY IF EXISTS "Approved users can send expense messages" ON public.expense_messages;
CREATE POLICY "Approved users can send expense messages"
  ON public.expense_messages FOR INSERT TO authenticated
  WITH CHECK (public.is_approved() AND auth.uid() = sender_user_id);

-- Allow approved users to send expense_chat notifications
DROP POLICY IF EXISTS "Approved users can notify on expense chat" ON public.notifications;
CREATE POLICY "Approved users can notify on expense chat"
  ON public.notifications FOR INSERT TO authenticated
  WITH CHECK (public.is_approved() AND type IN ('expense_resubmitted', 'expense_chat'));
