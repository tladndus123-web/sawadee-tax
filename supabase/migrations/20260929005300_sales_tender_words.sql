-- Which "non-revenue" payment lines of a closing report are sales (customer feedback 2026-11-25 / 29, YUNA at Homa
-- Sriracha): lines named after the hotel ("Yuna Breakfast Homa", "FB Credit Homa") are billed to the hotel, so they are
-- sales; "Welfare" and "Marketing" are not. The words live in company_settings.extras (salesCount / salesSkip,
-- lib/sales-tenders); admins change them in settings or by switching a line on the sales review screen. This only
-- starts the list with the hotel's name where no list exists yet. No figure in the books changes.
update public.company_settings
set extras = jsonb_set(coalesce(extras, '{}'::jsonb), '{salesCount}', '["Homa"]'::jsonb)
where id = 1 and not (coalesce(extras, '{}'::jsonb) ? 'salesCount');
