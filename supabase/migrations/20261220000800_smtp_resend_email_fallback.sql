-- Support zero-Azure SMTP (Gmail / Hostinger / Outlook) & Resend alongside Outlook OAuth
ALTER TABLE public.integration_settings
  ADD COLUMN IF NOT EXISTS email_mode text NOT NULL DEFAULT 'outlook_oauth',
  ADD COLUMN IF NOT EXISTS smtp_host text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_port integer NOT NULL DEFAULT 587,
  ADD COLUMN IF NOT EXISTS smtp_user text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_pass text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS smtp_from_name text NOT NULL DEFAULT 'Ulpala / ABC Accounts',
  ADD COLUMN IF NOT EXISTS email_reply_to text NOT NULL DEFAULT 'ulpala1@outlook.com',
  ADD COLUMN IF NOT EXISTS resend_api_key text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS resend_from_email text NOT NULL DEFAULT 'accounts@abcofncc.in';
