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
  IF p_subtotal_dzd < 0 OR p_shipping_dzd < 0 OR p_total_dzd < 0 THEN
    RAISE EXCEPTION 'Order amounts must be non-negative';
  END IF;

  INSERT INTO public.orders (
    customer_name, phone, wilaya_code, commune, delivery_type, items,
    subtotal_dzd, shipping_dzd, total_dzd, status
  ) VALUES (
    trim(p_customer_name), trim(p_phone), p_wilaya_code, trim(p_commune), p_delivery_type, p_items,
    p_subtotal_dzd, p_shipping_dzd, p_total_dzd, 'pending'
  ) RETURNING order_number INTO created_order_number;

  RETURN created_order_number;
END;
$$;

REVOKE ALL ON FUNCTION public.create_public_order(text, text, integer, text, text, jsonb, numeric, numeric, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_public_order(text, text, integer, text, text, jsonb, numeric, numeric, numeric) TO anon, authenticated;
