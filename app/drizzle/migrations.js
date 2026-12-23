// This file is required for Expo/React Native SQLite migrations - https://orm.drizzle.team/quick-sqlite/expo

import journal from './meta/_journal.json';
import m0000 from './0000_sour_terrax.sql';
import m0001 from './0001_workout_sessions.sql';
import m0002 from './0002_gyms.sql';
import m0003 from './0003_session_gym_client_id.sql';
import m0004 from './0004_rekey_map.sql';
import m0005 from './0005_incline_feedback.sql';
import m0006 from './0006_check_ins.sql';
import m0007 from './0007_daily_steps.sql';
import m0008 from './0008_daily_steps_time_zone.sql';
import m0009 from './0009_meal_estimate_exact.sql';
import m0010 from './0010_meal_correction.sql';
import m0011 from './0011_water_entries.sql';
import m0012 from './0012_saved_meal_use.sql';
import m0013 from './0013_saved_meal_leftovers.sql';
import m0014 from './0014_my_foods.sql';
import m0015 from './0015_meal_photo_fields.sql';
import m0016 from './0016_activity_sessions.sql';
import m0017 from './0017_session_enrichment.sql';
import m0018 from './0018_gym_plates.sql';
import m0019 from './0019_user_recipes.sql';
import m0020 from './0020_receipt_photo_kind.sql';
import m0021 from './0021_activity_distance_source.sql';
import m0022 from './0022_session_effort.sql';
import m0023 from './0023_sleep_nights.sql';
import m0024 from './0024_recipe_source.sql';
import m0025 from './0025_body_measurements.sql';
import m0026 from './0026_body_photos.sql';
import m0027 from './0027_gym_repeats.sql';
import m0028 from './0028_recipe_added_by.sql';
import m0029 from './0029_kept_lifts.sql';
import m0030 from './0030_sets_rev.sql';
import m0031 from './0031_training_plans.sql';
import m0032 from './0032_pauses.sql';
import m0033 from './0033_day_tags.sql';
import m0034 from './0034_gym_setup_notes.sql';
import m0035 from './0035_session_supersets.sql';
import m0036 from './0036_imported_from.sql';
import m0037 from './0037_plan_lighter_load.sql';
import m0038 from './0038_something_hurt.sql';
import m0039 from './0039_warmup_templates.sql';

  export default {
    journal,
    migrations: {
      m0000,
m0001,
m0002,
m0003,
m0004,
m0005,
m0006,
m0007,
m0008,
m0009,
m0010,
m0011,
m0012,
m0013,
m0014,
m0015,
m0016,
m0017,
m0018,
m0019,
m0020,
m0021,
m0022,
m0023,
m0024,
m0025,
m0026,
m0027,
m0028,
m0029,
m0030,
m0031,
m0032,
m0033,
m0034,
m0035,
m0036,
m0037,
m0038,
m0039
    }
  }
  