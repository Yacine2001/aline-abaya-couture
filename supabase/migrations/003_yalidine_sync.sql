ALTER TABLE public.shipping_rates
  ADD COLUMN IF NOT EXISTS communes JSONB NOT NULL DEFAULT '[]'::jsonb;
