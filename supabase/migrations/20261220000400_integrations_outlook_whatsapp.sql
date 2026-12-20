-- Add phone / WhatsApp numbers to profiles and reimbursements, plus server-only integration_settings
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone text DEFAULT '';

ALTER TABLE public.reimbursements
  ADD COLUMN IF NOT EXISTS recipient_phone text DEFAULT '';

CREATE TABLE IF NOT EXISTS public.integration_settings (
  id text PRIMARY KEY DEFAULT 'default',
  outlook_client_id text NOT NULL DEFAULT '',
  outlook_client_secret text NOT NULL DEFAULT '',
  outlook_tenant_id text NOT NULL DEFAULT 'common',
  outlook_connected_email text NOT NULL DEFAULT '',
  outlook_connected_name text NOT NULL DEFAULT '',
  outlook_refresh_token text NOT NULL DEFAULT '',
  outlook_access_token text NOT NULL DEFAULT '',
  outlook_token_expires_at timestamptz,
  whatsapp_phone_number_id text NOT NULL DEFAULT '',
  whatsapp_business_account_id text NOT NULL DEFAULT '',
  whatsapp_access_token text NOT NULL DEFAULT '',
  whatsapp_display_number text NOT NULL DEFAULT '',
  whatsapp_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.integration_settings (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.integration_settings ENABLE ROW LEVEL SECURITY;
