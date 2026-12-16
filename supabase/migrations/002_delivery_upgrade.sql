-- ==============================================================================
-- Migration: 002_delivery_upgrade.sql
-- Purpose:   58-Wilaya Home + Stop Desk tariffs, courier settings, order tracking
--            columns, and unified 10-parameter create_public_order RPC.
-- ==============================================================================

-- 1. Upgrade shipping_rates (supports both wilaya_id and legacy wilaya_code)
ALTER TABLE public.shipping_rates
  ADD COLUMN IF NOT EXISTS wilaya_id INTEGER,
  ADD COLUMN IF NOT EXISTS wilaya_code INTEGER,
  ADD COLUMN IF NOT EXISTS home_fee_dzd INTEGER NOT NULL DEFAULT 600,
  ADD COLUMN IF NOT EXISTS stopdesk_fee_dzd INTEGER NOT NULL DEFAULT 400,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS stopdesks JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shipping_rates' AND column_name = 'wilaya_code'
  ) THEN
    EXECUTE 'UPDATE public.shipping_rates SET wilaya_id = wilaya_code WHERE wilaya_id IS NULL AND wilaya_code IS NOT NULL';
    EXECUTE 'UPDATE public.shipping_rates SET wilaya_code = wilaya_id WHERE wilaya_code IS NULL AND wilaya_id IS NOT NULL';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shipping_rates' AND column_name = 'home_fee'
  ) THEN
    EXECUTE 'UPDATE public.shipping_rates SET home_fee_dzd = home_fee WHERE home_fee IS NOT NULL';
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shipping_rates' AND column_name = 'fee_dzd'
  ) THEN
    EXECUTE 'UPDATE public.shipping_rates SET home_fee_dzd = fee_dzd WHERE fee_dzd IS NOT NULL';
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shipping_rates' AND column_name = 'price_dzd'
  ) THEN
    EXECUTE 'UPDATE public.shipping_rates SET home_fee_dzd = price_dzd WHERE price_dzd IS NOT NULL';
  ELSIF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shipping_rates' AND column_name = 'shipping_fee'
  ) THEN
    EXECUTE 'UPDATE public.shipping_rates SET home_fee_dzd = shipping_fee WHERE shipping_fee IS NOT NULL';
  END IF;
END $$;

UPDATE public.shipping_rates
SET stopdesk_fee_dzd = GREATEST(300, home_fee_dzd - 200)
WHERE stopdesk_fee_dzd = 400 AND home_fee_dzd > 600;

-- 2. Courier & Delivery Settings (API secrets stay in Cloudflare Workers Secrets)
CREATE TABLE IF NOT EXISTS public.courier_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_courier TEXT NOT NULL DEFAULT 'manual'
    CHECK (active_courier IN ('manual', 'yalidine', 'maystro', 'dhd')),
  sender_wilaya_id INTEGER NOT NULL DEFAULT 16,
  free_shipping_threshold_dzd INTEGER DEFAULT NULL,
  last_synced_at TIMESTAMPTZ DEFAULT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.courier_settings (id, active_courier, sender_wilaya_id)
VALUES (1, 'manual', 16)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.courier_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read courier_settings" ON public.courier_settings;
CREATE POLICY "Public read courier_settings"
  ON public.courier_settings FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Admin manage courier_settings" ON public.courier_settings;
CREATE POLICY "Admin manage courier_settings"
  ON public.courier_settings FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 3. Upgrade orders table (compatible with both template & upgraded column names)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS wilaya_code INTEGER,
  ADD COLUMN IF NOT EXISTS wilaya_id INTEGER,
  ADD COLUMN IF NOT EXISTS delivery_type TEXT NOT NULL DEFAULT 'home'
    CHECK (delivery_type IN ('home', 'stopdesk')),
  ADD COLUMN IF NOT EXISTS commune TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS stopdesk_id TEXT,
  ADD COLUMN IF NOT EXISTS stopdesk_name TEXT,
  ADD COLUMN IF NOT EXISTS shipping_dzd NUMERIC,
  ADD COLUMN IF NOT EXISTS shipping_fee_dzd INTEGER,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS courier_provider TEXT,
  ADD COLUMN IF NOT EXISTS tracking_code TEXT,
  ADD COLUMN IF NOT EXISTS bordereau_url TEXT,
  ADD COLUMN IF NOT EXISTS courier_status TEXT NOT NULL DEFAULT 'pending_dispatch';

-- 4. Drop legacy 9-argument RPC overload if present
DROP FUNCTION IF EXISTS public.create_public_order(
  text, text, integer, text, text, jsonb, numeric, numeric, numeric
);

-- 5. Unified 10-argument Atomic Checkout RPC
CREATE OR REPLACE FUNCTION public.create_public_order(
  p_customer_name TEXT,
  p_phone TEXT,
  p_wilaya_id INTEGER,
  p_delivery_type TEXT DEFAULT 'home',
  p_commune TEXT DEFAULT NULL,
  p_address TEXT DEFAULT NULL,
  p_stopdesk_id TEXT DEFAULT NULL,
  p_stopdesk_name TEXT DEFAULT NULL,
  p_items JSONB DEFAULT '[]'::jsonb,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wilaya RECORD;
  v_settings RECORD;
  v_item JSONB;
  v_product RECORD;
  v_subtotal INTEGER := 0;
  v_shipping_fee INTEGER := 0;
  v_total INTEGER := 0;
  v_order_id UUID;
  v_order_number TEXT;
  v_clean_delivery TEXT;
BEGIN
  IF trim(coalesce(p_customer_name, '')) = '' THEN
    RAISE EXCEPTION 'Customer name is required';
  END IF;

  IF regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') !~ '^0[567][0-9]{8}$' THEN
    RAISE EXCEPTION 'Valid Algerian phone number (05/06/07 + 8 digits) is required';
  END IF;

  v_clean_delivery := lower(trim(coalesce(p_delivery_type, 'home')));
  IF v_clean_delivery NOT IN ('home', 'stopdesk') THEN
    RAISE EXCEPTION 'Invalid delivery_type: must be home or stopdesk';
  END IF;

  IF v_clean_delivery = 'home' AND trim(coalesce(p_address, '')) = '' THEN
    RAISE EXCEPTION 'Street address is required for home delivery';
  END IF;

  IF v_clean_delivery = 'stopdesk' AND trim(coalesce(p_stopdesk_id, '')) = '' THEN
    RAISE EXCEPTION 'Stop desk selection is required for stopdesk delivery';
  END IF;

  IF jsonb_array_length(coalesce(p_items, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;

  SELECT * INTO v_wilaya
  FROM public.shipping_rates
  WHERE coalesce(wilaya_id, wilaya_code) = p_wilaya_id
    AND is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected wilaya is unavailable for delivery';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    SELECT id, price_dzd, in_stock INTO v_product
    FROM public.products
    WHERE id = (v_item->>'product_id')::UUID;

    IF NOT FOUND OR v_product.in_stock = false THEN
      RAISE EXCEPTION 'One or more products are unavailable';
    END IF;

    v_subtotal := v_subtotal + (v_product.price_dzd * GREATEST(1, coalesce((v_item->>'quantity')::INTEGER, 1)));
  END LOOP;

  SELECT * INTO v_settings FROM public.courier_settings WHERE id = 1;

  IF v_settings.free_shipping_threshold_dzd IS NOT NULL
     AND v_subtotal >= v_settings.free_shipping_threshold_dzd THEN
    v_shipping_fee := 0;
  ELSIF v_clean_delivery = 'stopdesk' THEN
    v_shipping_fee := v_wilaya.stopdesk_fee_dzd;
  ELSE
    v_shipping_fee := v_wilaya.home_fee_dzd;
  END IF;

  v_total := v_subtotal + v_shipping_fee;
  v_order_number := 'ORD-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(random()::text), 1, 4));

  INSERT INTO public.orders (
    order_number,
    customer_name,
    phone,
    wilaya_id,
    wilaya_code,
    wilaya_name,
    delivery_type,
    commune,
    address,
    stopdesk_id,
    stopdesk_name,
    items,
    subtotal_dzd,
    shipping_fee_dzd,
    shipping_dzd,
    total_dzd,
    notes,
    status
  )
  VALUES (
    v_order_number,
    trim(p_customer_name),
    regexp_replace(p_phone, '\D', '', 'g'),
    coalesce(v_wilaya.wilaya_id, v_wilaya.wilaya_code),
    coalesce(v_wilaya.wilaya_code, v_wilaya.wilaya_id),
    v_wilaya.name_fr,
    v_clean_delivery,
    nullif(trim(coalesce(p_commune, '')), ''),
    CASE WHEN v_clean_delivery = 'home' THEN trim(p_address) ELSE NULL END,
    CASE WHEN v_clean_delivery = 'stopdesk' THEN trim(p_stopdesk_id) ELSE NULL END,
    CASE WHEN v_clean_delivery = 'stopdesk' THEN trim(coalesce(p_stopdesk_name, '')) ELSE NULL END,
    p_items,
    v_subtotal,
    v_shipping_fee,
    v_shipping_fee,
    v_total,
    nullif(trim(coalesce(p_notes, '')), ''),
    'pending'
  )
  RETURNING id INTO v_order_id;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'subtotal_dzd', v_subtotal,
    'shipping_fee_dzd', v_shipping_fee,
    'total_dzd', v_total
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_public_order(
  TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT
) TO anon, authenticated;
