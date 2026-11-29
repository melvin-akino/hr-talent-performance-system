-- 036_package_builder_menu_controls.sql
-- Add internal package preset and per-menu-item visibility controls per tenant

ALTER TABLE app.tenant_features
  ADD COLUMN IF NOT EXISTS package_preset varchar(64) NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS hidden_menu_items jsonb NOT NULL DEFAULT '[]'::jsonb;
