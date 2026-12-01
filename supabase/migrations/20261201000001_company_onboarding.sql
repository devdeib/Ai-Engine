-- =============================================================================
-- Migration: Company onboarding (organizations + signup trigger)
-- Created:   2026-12-01
-- Depends-on: 20260831000001_organization_sales_profiles.sql
--             20261129000001_organization_members_profile_fkey.sql
--
-- PURPOSE
-- -------
-- Separate personal identity (profiles.display_name) from company/workspace
-- identity (organizations.name + company metadata). Update handle_new_user so
-- signup can pass company_name and related metadata without a second org
-- creation path. Existing rows remain valid: new columns are nullable.
--
-- Sales-context fields (offering / target customers) stay on
-- organization_sales_profiles — not duplicated onto organizations.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Organization company metadata (nullable for existing tenants)
-- ---------------------------------------------------------------------------

ALTER TABLE public.organizations
  ADD COLUMN IF NOT EXISTS industry TEXT
    CHECK (
      industry IS NULL
      OR char_length(industry) BETWEEN 2 AND 100
    ),
  ADD COLUMN IF NOT EXISTS country TEXT
    CHECK (
      country IS NULL
      OR char_length(country) BETWEEN 2 AND 100
    ),
  ADD COLUMN IF NOT EXISTS city TEXT
    CHECK (
      city IS NULL
      OR char_length(city) BETWEEN 1 AND 100
    ),
  ADD COLUMN IF NOT EXISTS website TEXT
    CHECK (
      website IS NULL
      OR char_length(website) BETWEEN 1 AND 2048
    ),
  ADD COLUMN IF NOT EXISTS description TEXT
    CHECK (
      description IS NULL
      OR char_length(description) <= 2000
    );

-- ---------------------------------------------------------------------------
-- 2. Sales profile: target customer segment (onboarding sales context)
-- ---------------------------------------------------------------------------

ALTER TABLE public.organization_sales_profiles
  ADD COLUMN IF NOT EXISTS target_customers TEXT
    CHECK (
      target_customers IS NULL
      OR char_length(target_customers) <= 1000
    );

-- ---------------------------------------------------------------------------
-- 3. handle_new_user — personal profile vs company organization
--    Still AFTER INSERT ON auth.users only (email confirmation is UPDATE).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  org_id              UUID;
  base_slug           TEXT;
  final_slug          TEXT;
  counter             INT := 0;
  display             TEXT;
  company             TEXT;
  meta_industry       TEXT;
  meta_country        TEXT;
  meta_city           TEXT;
  meta_website        TEXT;
  meta_description    TEXT;
  meta_offering       TEXT;
  meta_target         TEXT;
  has_sales_seed      BOOLEAN;
BEGIN
  -- Personal identity (never the company name).
  display := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
    split_part(NEW.email, '@', 1)
  );
  IF char_length(display) < 1 THEN
    display := 'User';
  END IF;
  IF char_length(display) > 255 THEN
    display := left(display, 255);
  END IF;

  INSERT INTO public.profiles (id, display_name)
  VALUES (NEW.id, display);

  -- Company / workspace identity. Invite-only users without company_name
  -- keep the legacy personal-suffix workspace name.
  company := NULLIF(trim(NEW.raw_user_meta_data->>'company_name'), '');
  IF company IS NULL THEN
    company := display || '''s Organization';
  END IF;
  IF char_length(company) > 255 THEN
    company := left(company, 255);
  END IF;

  meta_industry := NULLIF(trim(NEW.raw_user_meta_data->>'industry'), '');
  meta_country := NULLIF(trim(NEW.raw_user_meta_data->>'country'), '');
  meta_city := NULLIF(trim(NEW.raw_user_meta_data->>'city'), '');
  meta_website := NULLIF(trim(NEW.raw_user_meta_data->>'website'), '');
  meta_description := NULLIF(trim(NEW.raw_user_meta_data->>'business_description'), '');
  meta_offering := NULLIF(trim(NEW.raw_user_meta_data->>'offering_summary'), '');
  meta_target := NULLIF(trim(NEW.raw_user_meta_data->>'target_customers'), '');

  IF meta_industry IS NOT NULL AND char_length(meta_industry) > 100 THEN
    meta_industry := left(meta_industry, 100);
  END IF;
  IF meta_country IS NOT NULL AND char_length(meta_country) > 100 THEN
    meta_country := left(meta_country, 100);
  END IF;
  IF meta_city IS NOT NULL AND char_length(meta_city) > 100 THEN
    meta_city := left(meta_city, 100);
  END IF;
  IF meta_website IS NOT NULL AND char_length(meta_website) > 2048 THEN
    meta_website := left(meta_website, 2048);
  END IF;
  IF meta_description IS NOT NULL AND char_length(meta_description) > 2000 THEN
    meta_description := left(meta_description, 2000);
  END IF;
  IF meta_offering IS NOT NULL AND char_length(meta_offering) > 2000 THEN
    meta_offering := left(meta_offering, 2000);
  END IF;
  IF meta_target IS NOT NULL AND char_length(meta_target) > 1000 THEN
    meta_target := left(meta_target, 1000);
  END IF;

  -- Slug from company name (not personal display name when company is set).
  base_slug := lower(regexp_replace(company, '[^a-zA-Z0-9]', '-', 'g'));
  base_slug := regexp_replace(base_slug, '-+', '-', 'g');
  base_slug := trim(BOTH '-' FROM base_slug);
  IF char_length(base_slug) < 2 THEN
    base_slug := 'org-' || substr(gen_random_uuid()::text, 1, 8);
  END IF;
  base_slug := substr(base_slug, 1, 55);

  final_slug := base_slug;
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.organizations WHERE slug = final_slug AND deleted_at IS NULL
    ) THEN
      EXIT;
    END IF;
    counter := counter + 1;
    final_slug := base_slug || '-' || counter;
  END LOOP;

  INSERT INTO public.organizations (
    name,
    slug,
    industry,
    country,
    city,
    website,
    description
  )
  VALUES (
    company,
    final_slug,
    meta_industry,
    meta_country,
    meta_city,
    meta_website,
    meta_description
  )
  RETURNING id INTO org_id;

  INSERT INTO public.organization_members (organization_id, user_id, role)
  VALUES (org_id, NEW.id, 'owner');

  has_sales_seed := meta_offering IS NOT NULL OR meta_target IS NOT NULL;
  IF has_sales_seed THEN
    INSERT INTO public.organization_sales_profiles (
      organization_id,
      offering_summary,
      target_customers
    )
    VALUES (
      org_id,
      meta_offering,
      meta_target
    );
  END IF;

  RETURN NEW;
END;
$$;
