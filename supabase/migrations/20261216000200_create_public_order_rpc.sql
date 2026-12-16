-- Atomic COD checkout RPC for the Aline Abaya Couture schema.
-- The function signature is exactly the template's create_public_order signature
-- (p_customer_name, p_phone, p_wilaya_code, p_commune, p_delivery_type, p_items,
--  p_subtotal_dzd, p_shipping_dzd, p_total_dzd) -> integer.
-- Internals map onto the existing orders columns (customer_phone, wilaya_name,
-- address, status); no existing table, column, or RPC is altered — the pre-existing
-- create_cod_order function remains untouched. Prices and active shipping rates are
-- revalidated server-side before insert.

CREATE OR REPLACE FUNCTION public.create_public_order(
  p_customer_name text,
  p_phone text,
  p_wilaya_code integer,
  p_commune text,
  p_delivery_type text,
  p_items jsonb,
  p_subtotal_dzd numeric,
  p_shipping_dzd numeric,
  p_total_dzd numeric
) RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  created_order_number integer;
  matched_item_count integer;
  trusted_items jsonb;
  trusted_subtotal numeric;
  trusted_shipping numeric;
  trusted_wilaya_name text;
BEGIN
  IF coalesce(trim(p_customer_name), '') = '' OR coalesce(trim(p_phone), '') = '' OR coalesce(trim(p_commune), '') = '' THEN
    RAISE EXCEPTION 'Name, phone, and commune are required';
  END IF;
  IF p_delivery_type NOT IN ('home', 'desk') THEN
    RAISE EXCEPTION 'Invalid delivery type';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order items must be a non-empty JSON array';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_items) AS e(item)
    WHERE coalesce((e.item->>'quantity')::integer, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Each order item must have a positive quantity';
  END IF;

  SELECT
    count(*)::integer,
    coalesce(sum(p.price_dzd * (e.item->>'quantity')::integer), 0),
    coalesce(jsonb_agg(jsonb_build_object(
      'product_id', p.id,
      'title_fr', p.title_fr,
      'title_ar', p.title_ar,
      'quantity', (e.item->>'quantity')::integer,
      'unit_price_dzd', p.price_dzd,
      'size', coalesce(e.item->>'size', ''),
      'color_fr', coalesce(e.item->>'color_fr', ''),
      'color_ar', coalesce(e.item->>'color_ar', '')
    )), '[]'::jsonb)
  INTO matched_item_count, trusted_subtotal, trusted_items
  FROM jsonb_array_elements(p_items) AS e(item)
  JOIN public.products p ON p.id = (e.item->>'product_id')::uuid AND p.in_stock = true;

  IF matched_item_count <> jsonb_array_length(p_items) THEN
    RAISE EXCEPTION 'One or more products are invalid or unavailable';
  END IF;

  SELECT
    CASE WHEN p_delivery_type = 'home' THEN home_price_dzd ELSE desk_price_dzd END,
    wilaya_name_fr
  INTO trusted_shipping, trusted_wilaya_name
  FROM public.shipping_rates
  WHERE wilaya_code = p_wilaya_code AND is_active = true;

  IF trusted_shipping IS NULL THEN
    RAISE EXCEPTION 'No active delivery rate for this wilaya';
  END IF;

  INSERT INTO public.orders (
    customer_name, customer_phone, wilaya_code, wilaya_name, commune,
    delivery_type, address, items, subtotal_dzd, shipping_dzd, total_dzd, status
  ) VALUES (
    trim(p_customer_name), trim(p_phone), p_wilaya_code, trusted_wilaya_name, trim(p_commune),
    p_delivery_type, '', trusted_items, trusted_subtotal, trusted_shipping,
    trusted_subtotal + trusted_shipping, 'Pending'
  ) RETURNING order_number INTO created_order_number;

  RETURN created_order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_order(text, text, integer, text, text, jsonb, numeric, numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(text, text, integer, text, text, jsonb, numeric, numeric, numeric) TO anon, authenticated;
