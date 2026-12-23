-- AION — Supabase PostgreSQL Schema & Seed
-- Strictly idempotent (IF NOT EXISTS / ON CONFLICT DO NOTHING) — safe to re-run anytime.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Key-value settings (budget, savings goal, nutrition targets, daily_brief, Google OAuth refresh client config)
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- 2. Tasks & synced Google Calendar events / Google Tasks
CREATE TABLE IF NOT EXISTS public.tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'medium',
  due_date TEXT,
  start_time TEXT,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  google_event_id TEXT,
  google_task_id TEXT,
  google_list_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_google_event
  ON public.tasks (google_event_id)
  WHERE google_event_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_google_task
  ON public.tasks (google_task_id)
  WHERE google_task_id IS NOT NULL;

-- 3. Personal finance transactions (EGP)
CREATE TABLE IF NOT EXISTS public.transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
  amount NUMERIC NOT NULL,
  category TEXT NOT NULL DEFAULT 'Other',
  note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Habits & daily check-in logs
CREATE TABLE IF NOT EXISTS public.habits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  icon TEXT DEFAULT '✅',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS public.habit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  habit_id UUID NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
  log_date DATE NOT NULL,
  UNIQUE (habit_id, log_date)
);

-- 5. Calorie & macro meal logs
CREATE TABLE IF NOT EXISTS public.calorie_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_date DATE NOT NULL DEFAULT CURRENT_DATE,
  meal_name TEXT NOT NULL,
  calories NUMERIC NOT NULL DEFAULT 0,
  protein_g NUMERIC NOT NULL DEFAULT 0,
  carbs_g NUMERIC NOT NULL DEFAULT 0,
  fat_g NUMERIC NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_calorie_logs_date ON public.calorie_logs (log_date DESC);

-- 6. Gym workout logs
CREATE TABLE IF NOT EXISTS public.workout_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_date DATE NOT NULL DEFAULT CURRENT_DATE,
  exercise TEXT NOT NULL,
  sets INTEGER NOT NULL DEFAULT 3,
  reps INTEGER NOT NULL DEFAULT 10,
  weight_kg NUMERIC NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workout_logs_date ON public.workout_logs (log_date DESC);

-- 7. Saved meal presets (one-tap logging in Fitness)
CREATE TABLE IF NOT EXISTS public.meal_presets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  calories NUMERIC NOT NULL DEFAULT 0,
  protein_g NUMERIC NOT NULL DEFAULT 0,
  carbs_g NUMERIC NOT NULL DEFAULT 0,
  fat_g NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Reusable workout templates (Push, Pull, Legs, etc.)
CREATE TABLE IF NOT EXISTS public.workout_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  exercises JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Bodyweight logs (for trend sparkline)
CREATE TABLE IF NOT EXISTS public.bodyweight_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_date DATE NOT NULL DEFAULT CURRENT_DATE,
  weight_kg NUMERIC NOT NULL,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bodyweight_logs_date ON public.bodyweight_logs (log_date DESC);

-- 10. Exam / deadline countdowns
CREATE TABLE IF NOT EXISTS public.countdowns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  target_date DATE NOT NULL,
  category TEXT NOT NULL DEFAULT 'Exam',
  color TEXT NOT NULL DEFAULT '#FB923C',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_countdowns_target ON public.countdowns (target_date ASC);

-- 11. Logged Pomodoro / study focus sessions
CREATE TABLE IF NOT EXISTS public.focus_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  log_date DATE NOT NULL DEFAULT CURRENT_DATE,
  duration_min INTEGER NOT NULL DEFAULT 25,
  label TEXT DEFAULT 'Study Block',
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_focus_sessions_date ON public.focus_sessions (log_date DESC);

-- 11b. Custom foods (calorie logger food database)
CREATE TABLE IF NOT EXISTS public.food_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL DEFAULT 'General',
  serving_label TEXT NOT NULL DEFAULT '100g',
  serving_grams NUMERIC NOT NULL DEFAULT 100,
  calories NUMERIC NOT NULL DEFAULT 0,
  protein_g NUMERIC NOT NULL DEFAULT 0,
  carbs_g NUMERIC NOT NULL DEFAULT 0,
  fat_g NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11c. User Google OAuth tokens (linked to auth.uid() with Row Level Security for silent background refresh)
CREATE TABLE IF NOT EXISTS public.user_google_tokens (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  access_token TEXT,
  refresh_token TEXT,
  expires_at TIMESTAMPTZ,
  scopes TEXT DEFAULT 'https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/tasks',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_google_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can view own google tokens"
  ON public.user_google_tokens FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can insert own google tokens"
  ON public.user_google_tokens FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can update own google tokens"
  ON public.user_google_tokens FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own google tokens" ON public.user_google_tokens;
CREATE POLICY "Users can delete own google tokens"
  ON public.user_google_tokens FOR DELETE
  USING (auth.uid() = user_id);

-- 12. Default seed settings
INSERT INTO public.settings (key, value) VALUES
  ('currency', 'EGP'),
  ('monthly_budget', '15000'),
  ('savings_goal_name', 'Savings Goal'),
  ('savings_goal', '50000'),
  ('savings_starting', '0'),
  ('daily_calorie_target', '2400'),
  ('daily_protein_target', '160')
ON CONFLICT (key) DO NOTHING;

-- 13. Default seed habits
INSERT INTO public.habits (name, icon, sort_order) VALUES
  ('Study Block', '📚', 1),
  ('Gym', '💪', 2),
  ('Hydration', '💧', 3),
  ('Reading', '📖', 4)
ON CONFLICT (name) DO NOTHING;

-- 14. Starter workout templates (Push, Pull, Legs)
INSERT INTO public.workout_templates (name, exercises) VALUES
  ('Push', '[
    {"exercise":"Incline Dumbbell Press","sets":4,"reps":10,"weight_kg":25,"notes":"Controlled eccentric"},
    {"exercise":"Overhead Shoulder Press","sets":3,"reps":10,"weight_kg":18,"notes":""},
    {"exercise":"Lateral Raises","sets":4,"reps":15,"weight_kg":10,"notes":""},
    {"exercise":"Triceps Rope Pushdown","sets":3,"reps":12,"weight_kg":25,"notes":""}
  ]'::jsonb),
  ('Pull', '[
    {"exercise":"Lat Pulldown","sets":4,"reps":10,"weight_kg":55,"notes":""},
    {"exercise":"Seated Cable Row","sets":4,"reps":10,"weight_kg":50,"notes":""},
    {"exercise":"Face Pulls","sets":3,"reps":15,"weight_kg":20,"notes":""},
    {"exercise":"Incline Dumbbell Curl","sets":3,"reps":12,"weight_kg":12,"notes":""}
  ]'::jsonb),
  ('Legs', '[
    {"exercise":"Barbell Back Squat","sets":4,"reps":8,"weight_kg":80,"notes":""},
    {"exercise":"Romanian Deadlift","sets":3,"reps":10,"weight_kg":60,"notes":""},
    {"exercise":"Leg Press","sets":3,"reps":12,"weight_kg":120,"notes":""},
    {"exercise":"Standing Calf Raises","sets":4,"reps":15,"weight_kg":40,"notes":""}
  ]'::jsonb)
ON CONFLICT (name) DO NOTHING;
