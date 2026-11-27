-- 0186 — four more kinds of government source the licence review has to be able to name.
--
-- Reserved for this branch in docs/architecture/MIGRATION_COLLISION_REGISTER.md.
--
-- The federal and provincial candidates added to the registry on 2026-09-24 include a vehicle recall
-- database, a recalls-and-safety-alerts feed, two statistics services and two open-data catalogues. None
-- is a road network or a weather layer, and filing them as `other` would hide what a licence review is
-- actually reviewing — the same reason 0074 added `spectrum` and `coverage`. Additive: every existing
-- value keeps its meaning and no row changes.
--
-- Rollback: MODIFY the column back to the 0074 list once no row carries one of the four new values.

ALTER TABLE `externalDataSources`
  MODIFY COLUMN `category` enum('base_map','road_network','land_grid','oilfield_assets','road_conditions','weather','wildfire','routing_engine','geocoder','tiles','spectrum','coverage','other','vehicle_recalls','safety_alerts','statistics','dataset_catalog') NOT NULL;
