# AION — Personal Command Center

Zero-dependency Node app backed by **Supabase PostgREST** and deployed on **Vercel** (or locally via `node server.js`).

## Environment Variables
| Variable | Purpose |
|---|---|
| `SUPABASE_URL` | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase secret key (`sb_secret_...` or service role key) |
| `APP_PASSWORD` | Private dashboard password / PIN (also accepted as `x-api-key`) |
| `API_KEY` | Optional dedicated key for `x-api-key` external assistant / Apple Shortcuts access |

## Run Locally & Database Setup
1. Run [schema.sql](schema.sql) in the Supabase SQL Editor (idempotent — safe to re-run).
2. Create `.env` (gitignored) with the variables above, then run `node server.js` (`http://localhost:3000`).

## External API Reference (Assistant & Apple Shortcuts)
All `/api/*` endpoints (except `GET /api/health` and `/api/auth/*`) accept either the signed `HttpOnly` session cookie OR header:
```http
x-api-key: <YOUR_API_KEY>
Content-Type: application/json
```

### Core & Backup
- `GET /api/health` → `{ ok, today, storage }`
- `GET /api/overview` → `{ today, focus, schedule, finance, habits, fitness, countdowns, focus_stats, brief, settings, categories, schemaPending }`
- `GET /api/export` → Full JSON backup of all tables (redacts bridge token)
- `PATCH` / `PUT /api/brief` → Body: `{"headline":"Deep Focus Day","note":"Finish physics chapter before Push."}` → `{ headline, note, updated_at }`

### Tasks
- `GET /api/tasks?date=YYYY-MM-DD&done=true|false&priority=high|medium|low`
- `POST /api/tasks` → `{"title":"Call bank","priority":"high","date":"today","start":"14:30"}`
- `POST /api/tasks/bulk` → `{"tasks":[{"title":"...","priority":"medium","date":"today"}]}`
- `PATCH` / `PUT /api/tasks/:id` → `{ title, priority, date, start, done }` (completing synced Google Tasks syncs two-way)
- `DELETE /api/tasks/:id`

### Finance (EGP)
- `GET /api/transactions?month=YYYY-MM&type=income|expense&limit=200`
- `GET /api/finance/summary?month=YYYY-MM`
- `POST /api/expenses` / `POST /api/income` / `POST /api/transactions` → `{"amount":85,"category":"Food","note":"Lunch","date":"YYYY-MM-DD"}`
- `PATCH` / `PUT /api/transactions/:id` → `{ type, amount, category, note, date }`
- `DELETE /api/transactions/:id`

### Habits
- `GET /api/habits`
- `POST /api/habits` → `{"name":"Meditate","icon":"🧘"}`
- `PATCH` / `PUT /api/habits/:id` → `{ name, icon, sort_order }`
- `POST /api/habits/checkin` → `{"habit":"Gym","date":"YYYY-MM-DD","done":true}`
- `DELETE /api/habits/:id`

### Fitness: Calories, Meal Presets, Workouts, Templates & Bodyweight
- `GET /api/fitness/summary?date=YYYY-MM-DD`
- `GET` / `POST /api/calories` → `{"meal_name":"Shake","calories":420,"protein_g":40,"carbs_g":32,"fat_g":10,"log_date":"YYYY-MM-DD","notes":""}`
- `PATCH` / `PUT` / `DELETE /api/calories/:id`
- `GET` / `POST /api/meal-presets` → `{"name":"Oats & Whey","calories":480,"protein_g":38,"carbs_g":58,"fat_g":10}`
- `PATCH` / `PUT` / `DELETE /api/meal-presets/:id`
- `GET` / `POST /api/workouts` → `{"exercise":"Bench Press","sets":4,"reps":8,"weight_kg":60,"log_date":"YYYY-MM-DD","notes":""}`
- `POST /api/workouts/bulk` → `{"workouts":[...]}`
- `PATCH` / `PUT` / `DELETE /api/workouts/:id`
- `GET` / `POST /api/workout-templates` → `{"name":"Push","exercises":[{"exercise":"Incline DB Press","sets":4,"reps":10,"weight_kg":25}]}`
- `PATCH` / `PUT` / `DELETE /api/workout-templates/:id`
- `GET` / `POST /api/bodyweight` → `{"weight_kg":78.4,"log_date":"YYYY-MM-DD","notes":"morning"}`
- `PATCH` / `PUT` / `DELETE /api/bodyweight/:id`

### Study: Countdowns & Focus Sessions
- `GET` / `POST /api/countdowns` → `{"title":"Physics Midterm","target_date":"2027-01-15","category":"Exam","color":"#FB923C"}`
- `PATCH` / `PUT` / `DELETE /api/countdowns/:id`
- `GET` / `POST /api/focus-sessions` → `{"duration_min":25,"label":"Study Block","log_date":"YYYY-MM-DD"}`
- `DELETE /api/focus-sessions/:id`

### Settings & Google Sync
- `GET` / `PUT` / `PATCH /api/settings`
- `POST /api/sync/google`
