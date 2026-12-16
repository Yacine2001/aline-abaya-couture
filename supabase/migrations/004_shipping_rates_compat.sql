-- 1. Allow upsert payloads without wilaya_name_fr and auto-fill missing name/code columns
ALTER TABLE public.shipping_rates
  ALTER COLUMN wilaya_name_fr DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'shipping_rates' AND column_name = 'wilaya_name_ar'
  ) THEN
    EXECUTE 'ALTER TABLE public.shipping_rates ALTER COLUMN wilaya_name_ar DROP NOT NULL';
  END IF;
END $$;

-- Keep wilaya_id <-> wilaya_code and wilaya_name_fr synced automatically on insert/update
CREATE OR REPLACE FUNCTION public.sync_shipping_rates_compat()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_row JSONB := to_jsonb(NEW);
BEGIN
  IF NEW.wilaya_id IS NULL AND NEW.wilaya_code IS NOT NULL THEN
    NEW.wilaya_id := NEW.wilaya_code;
  ELSIF NEW.wilaya_code IS NULL AND NEW.wilaya_id IS NOT NULL THEN
    NEW.wilaya_code := NEW.wilaya_id;
  END IF;

  IF NEW.wilaya_name_fr IS NULL THEN
    NEW.wilaya_name_fr := coalesce(
      v_row->>'name_fr',
      v_row->>'wilaya_name',
      'Wilaya ' || coalesce(NEW.wilaya_id, NEW.wilaya_code)::text
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_shipping_rates_compat ON public.shipping_rates;
CREATE TRIGGER trg_sync_shipping_rates_compat
  BEFORE INSERT OR UPDATE ON public.shipping_rates
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_shipping_rates_compat();

-- 2. Update create_public_order so it reads wilaya_name_fr cleanly without failing on name_fr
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
  v_wilaya_json JSONB;
  v_settings RECORD;
  v_item JSONB;
  v_product RECORD;
  v_subtotal INTEGER := 0;
  v_shipping_fee INTEGER := 0;
  v_total INTEGER := 0;
  v_order_id UUID;
  v_order_number TEXT;
  v_clean_delivery TEXT;
  v_wilaya_name TEXT;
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

  v_wilaya_json := to_jsonb(v_wilaya);
  v_wilaya_name := coalesce(
    v_wilaya_json->>'wilaya_name_fr',
    v_wilaya_json->>'name_fr',
    'Wilaya ' || p_wilaya_id::text
  );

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
    v_wilaya_name,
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
