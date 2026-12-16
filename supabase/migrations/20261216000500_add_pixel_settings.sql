-- Marketing pixel settings on courier_settings (id = 1):
-- Meta Pixel ID, TikTok Pixel ID and the master enable toggle.
-- Additive only — no existing columns, constraints or policies are touched.
ALTER TABLE public.courier_settings ADD COLUMN IF NOT EXISTS meta_pixel_id text NOT NULL DEFAULT '';
ALTER TABLE public.courier_settings ADD COLUMN IF NOT EXISTS tiktok_pixel_id text NOT NULL DEFAULT '';
ALTER TABLE public.courier_settings ADD COLUMN IF NOT EXISTS pixel_enabled boolean NOT NULL DEFAULT true;
