-- 1. Backfill home_fee_dzd & stopdesk_fee_dzd from the synced home_price_dzd & desk_price_dzd
UPDATE public.shipping_rates
SET
  home_fee_dzd = COALESCE(ROUND(home_price_dzd)::INTEGER, home_fee_dzd),
  stopdesk_fee_dzd = COALESCE(ROUND(desk_price_dzd)::INTEGER, stopdesk_fee_dzd);

-- 2. Keep both column pairs mirrored automatically on every INSERT or UPDATE
CREATE OR REPLACE FUNCTION public.sync_shipping_rates_compat()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_row JSONB := to_jsonb(NEW);
BEGIN
  -- Keep wilaya_id and wilaya_code synced
  IF NEW.wilaya_id IS NULL AND NEW.wilaya_code IS NOT NULL THEN
    NEW.wilaya_id := NEW.wilaya_code;
  ELSIF NEW.wilaya_code IS NULL AND NEW.wilaya_id IS NOT NULL THEN
    NEW.wilaya_code := NEW.wilaya_id;
  END IF;

  -- Keep wilaya_name_fr populated
  IF NEW.wilaya_name_fr IS NULL THEN
    NEW.wilaya_name_fr := coalesce(
      v_row->>'name_fr',
      v_row->>'wilaya_name',
      'Wilaya ' || coalesce(NEW.wilaya_id, NEW.wilaya_code)::text
    );
  END IF;

  -- Two-way sync between (home_price_dzd / desk_price_dzd) and (home_fee_dzd / stopdesk_fee_dzd)
  IF TG_OP = 'INSERT' THEN
    IF NEW.home_price_dzd IS NOT NULL THEN
      NEW.home_fee_dzd := ROUND(NEW.home_price_dzd)::INTEGER;
    ELSIF NEW.home_fee_dzd IS NOT NULL THEN
      NEW.home_price_dzd := NEW.home_fee_dzd;
    END IF;

    IF NEW.desk_price_dzd IS NOT NULL THEN
      NEW.stopdesk_fee_dzd := ROUND(NEW.desk_price_dzd)::INTEGER;
    ELSIF NEW.stopdesk_fee_dzd IS NOT NULL THEN
      NEW.desk_price_dzd := NEW.stopdesk_fee_dzd;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.home_price_dzd IS DISTINCT FROM OLD.home_price_dzd AND NEW.home_price_dzd IS NOT NULL THEN
      NEW.home_fee_dzd := ROUND(NEW.home_price_dzd)::INTEGER;
    ELSIF NEW.home_fee_dzd IS DISTINCT FROM OLD.home_fee_dzd AND NEW.home_fee_dzd IS NOT NULL THEN
      NEW.home_price_dzd := NEW.home_fee_dzd;
    END IF;

    IF NEW.desk_price_dzd IS DISTINCT FROM OLD.desk_price_dzd AND NEW.desk_price_dzd IS NOT NULL THEN
      NEW.stopdesk_fee_dzd := ROUND(NEW.desk_price_dzd)::INTEGER;
    ELSIF NEW.stopdesk_fee_dzd IS DISTINCT FROM OLD.stopdesk_fee_dzd AND NEW.stopdesk_fee_dzd IS NOT NULL THEN
      NEW.desk_price_dzd := NEW.stopdesk_fee_dzd;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_shipping_rates_compat ON public.shipping_rates;
CREATE TRIGGER trg_sync_shipping_rates_compat
  BEFORE INSERT OR UPDATE ON public.shipping_rates
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_shipping_rates_compat();
