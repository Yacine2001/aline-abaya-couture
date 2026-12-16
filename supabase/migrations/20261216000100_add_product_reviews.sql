-- Customer product reviews / feedback for the product detail view.
-- The Aline Abaya Couture project already contains this table with these columns;
-- this migration is written so a fresh database ends up with the identical schema.
-- Existing tables, columns, and RPC signatures remain untouched.

CREATE TABLE IF NOT EXISTS public.product_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES public.products (id) ON DELETE CASCADE,
  customer_name text NOT NULL CHECK (length(trim(customer_name)) > 0),
  wilaya_name text NOT NULL DEFAULT '',
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL CHECK (length(trim(comment)) > 0),
  is_approved boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.product_reviews ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'product_reviews'
      AND policyname = 'Public read approved reviews'
  ) THEN
    CREATE POLICY "Public read approved reviews"
      ON public.product_reviews FOR SELECT
      USING (is_approved = true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'product_reviews'
      AND policyname = 'Public insert reviews'
  ) THEN
    CREATE POLICY "Public insert reviews"
      ON public.product_reviews FOR INSERT
      WITH CHECK (true);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'product_reviews'
      AND policyname = 'Admin all reviews'
  ) THEN
    CREATE POLICY "Admin all reviews"
      ON public.product_reviews FOR ALL
      TO authenticated
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

GRANT SELECT, INSERT ON public.product_reviews TO anon, authenticated;
