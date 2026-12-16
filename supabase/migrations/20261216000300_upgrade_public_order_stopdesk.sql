-- Upgrade create_public_order to the 10-parameter Stop Desk signature.
--
-- The Aline database already carries the upgraded delivery system:
--   * shipping_rates: wilaya_id, home_fee_dzd, stopdesk_fee_dzd, stopdesks (jsonb)
--   * courier_settings (id = 1): active_courier, sender_wilaya_id, free_shipping_threshold_dzd
--   * orders: wilaya_id, shipping_fee_dzd, stopdesk_id, stopdesk_name, tracking_code,
--     bordereau_url, courier_provider, courier_status
--
-- This migration brings the function itself in line with that schema. The previous
-- 9-parameter template overload (p_wilaya_code + client-supplied totals) is dropped;
-- on a fresh database the earlier migrations create it first, and this file replaces it.
--
-- Contract (identical for every caller):
--   create_public_order(p_customer_name, p_phone, p_wilaya_id, p_delivery_type,
--                       p_commune, p_address, p_stopdesk_id, p_stopdesk_name,
--                       p_items, p_notes) -> jsonb
--     { order_id, order_number, subtotal_dzd, shipping_fee_dzd, total_dzd }
--
-- Server-side guarantees:
--   * subtotal is recomputed from products.price_dzd (client totals are ignored)
--   * shipping comes from shipping_rates.home_fee_dzd / stopdesk_fee_dzd for the
--     selected wilaya, or 0 when subtotal >= courier_settings.free_shipping_threshold_dzd
--   * p_delivery_type accepts 'home' | 'stopdesk' (legacy 'desk' is tolerated) and is
--     stored as the orders CHECK constraint allows: 'home' | 'desk'
--   * stopdesk delivery validates the bureau against the wilaya's stopdesks JSONB and
--     derives the commune from the selected bureau when p_commune is empty
--   * home delivery requires a street address; status is stored as 'Pending'

DROP FUNCTION IF EXISTS public.create_public_order(text, text, integer, text, text, jsonb, numeric, numeric, numeric);

CREATE OR REPLACE FUNCTION public.create_public_order(
  p_customer_name text,
  p_phone text,
  p_wilaya_id integer,
  p_delivery_type text DEFAULT 'home'::text,
  p_commune text DEFAULT NULL::text,
  p_address text DEFAULT NULL::text,
  p_stopdesk_id text DEFAULT NULL::text,
  p_stopdesk_name text DEFAULT NULL::text,
  p_items jsonb DEFAULT '[]'::jsonb,
  p_notes text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_wilaya RECORD;
  v_settings RECORD;
  v_item JSONB;
  v_product RECORD;
  v_subtotal INTEGER := 0;
  v_shipping_fee INTEGER := 0;
  v_total INTEGER := 0;
  v_order_id UUID;
  v_order_number INTEGER;
  v_delivery TEXT;
  v_commune TEXT;
  v_desk_commune TEXT;
  v_desk_fr TEXT;
BEGIN
  IF trim(coalesce(p_customer_name, '')) = '' THEN
    RAISE EXCEPTION 'Customer name is required';
  END IF;

  IF regexp_replace(coalesce(p_phone, ''), '\D', '', 'g') !~ '^0[567][0-9]{8}$' THEN
    RAISE EXCEPTION 'Valid Algerian phone number (05/06/07 + 8 digits) is required';
  END IF;

  IF lower(trim(coalesce(p_delivery_type, 'home'))) NOT IN ('home', 'stopdesk', 'desk') THEN
    RAISE EXCEPTION 'Invalid delivery_type: must be home or stopdesk';
  END IF;
  v_delivery := CASE WHEN lower(trim(coalesce(p_delivery_type, 'home'))) = 'home' THEN 'home' ELSE 'desk' END;

  IF v_delivery = 'home' AND trim(coalesce(p_address, '')) = '' THEN
    RAISE EXCEPTION 'Street address is required for home delivery';
  END IF;

  IF v_delivery = 'desk' AND trim(coalesce(p_stopdesk_id, '')) = '' THEN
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

  IF FOUND AND v_settings.free_shipping_threshold_dzd IS NOT NULL
     AND v_subtotal >= v_settings.free_shipping_threshold_dzd THEN
    v_shipping_fee := 0;
  ELSIF v_delivery = 'desk' THEN
    v_shipping_fee := v_wilaya.stopdesk_fee_dzd;
  ELSE
    v_shipping_fee := v_wilaya.home_fee_dzd;
  END IF;

  v_total := v_subtotal + v_shipping_fee;

  v_commune := nullif(trim(coalesce(p_commune, '')), '');
  IF v_delivery = 'desk' THEN
    IF jsonb_array_length(coalesce(v_wilaya.stopdesks, '[]'::jsonb)) = 0 THEN
      RAISE EXCEPTION 'Stop desk delivery is not available for this wilaya';
    END IF;
    SELECT d->>'commune_name', d->>'name_fr' INTO v_desk_commune, v_desk_fr
    FROM jsonb_array_elements(v_wilaya.stopdesks) AS d
    WHERE d->>'center_id' = trim(p_stopdesk_id)
    LIMIT 1;
    IF v_desk_fr IS NULL THEN
      RAISE EXCEPTION 'Selected stop desk was not found for this wilaya';
    END IF;
    v_commune := coalesce(v_commune, v_desk_commune);
  END IF;
  IF v_commune IS NULL THEN
    RAISE EXCEPTION 'Commune is required';
  END IF;

  INSERT INTO public.orders (
    customer_name,
    customer_phone,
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
  ) VALUES (
    trim(p_customer_name),
    regexp_replace(p_phone, '\D', '', 'g'),
    coalesce(v_wilaya.wilaya_id, v_wilaya.wilaya_code),
    coalesce(v_wilaya.wilaya_code, v_wilaya.wilaya_id),
    v_wilaya.wilaya_name_fr,
    v_delivery,
    v_commune,
    CASE WHEN v_delivery = 'home' THEN trim(p_address) ELSE NULL END,
    CASE WHEN v_delivery = 'desk' THEN trim(p_stopdesk_id) ELSE NULL END,
    CASE WHEN v_delivery = 'desk' THEN coalesce(nullif(trim(coalesce(p_stopdesk_name, '')), ''), v_desk_fr) ELSE NULL END,
    p_items,
    v_subtotal,
    v_shipping_fee,
    v_shipping_fee,
    v_total,
    nullif(trim(coalesce(p_notes, '')), ''),
    'Pending'
  )
  RETURNING id, order_number INTO v_order_id, v_order_number;

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'subtotal_dzd', v_subtotal,
    'shipping_fee_dzd', v_shipping_fee,
    'total_dzd', v_total
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.create_public_order(text, text, integer, text, text, text, text, text, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(text, text, integer, text, text, text, text, text, jsonb, text) TO anon, authenticated;
