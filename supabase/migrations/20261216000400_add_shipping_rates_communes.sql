-- Yalidine sync stores the official commune list per wilaya, used by the
-- storefront checkout dropdown (home delivery) and counted in /admin
-- "Livraison & Tarifs". The Aline database already carries this column;
-- IF NOT EXISTS keeps the migration idempotent for fresh clones.
ALTER TABLE public.shipping_rates ADD COLUMN IF NOT EXISTS communes jsonb NOT NULL DEFAULT '[]';
