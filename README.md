# Stillness — Mood & Stress Journal

A calm, privacy-first full-stack web application for tracking daily moods, stress levels, energy, sleep, triggers, coping strategies, and guided breathing practices.

Built with a **zero-dependency Python 3 + SQLite REST API** backend and a **modern responsive Single-Page Application (SPA)** frontend featuring custom interactive SVG charts, light/dark themes, and local data ownership.

---

## Features

- **Dashboard Overview** — Current journaling streak, average mood & stress KPIs with period-over-period deltas, calm practice minutes, interactive 7D/14D/30D/90D mood & stress trend chart, rotating reflection prompts, and recent check-ins.
- **Full Journal Archive** — Create, edit, favorite, and delete entries with structured mood (1–5), stress (1–10), energy (1–5), sleep hours, reflection, gratitude, triggers, coping actions, and custom tags. Search and multi-filter by mood, stress band, trigger, favorites, and sort order.
- **Calendar Heatmap** — Monthly view color-coded by average **mood** or **stress**. Click any date to inspect past entries or add a new check-in directly for that day.
- **Insights & Analytics** — Top stress triggers, most effective coping strategies compared against your baseline stress, day-of-week rhythm chart, mood distribution, sleep vs. stress scatter plot with Pearson correlation, and plain-language gentle insights.
- **Calm & Breathe Toolkit** — Animated guided breathing timer (**Box Breathing 4-4-4-4**, **4-7-8 Calm**, **Coherent Breath 5-5**) that logs completed sessions to SQLite, plus an interactive **5-4-3-2-1 grounding** checklist.
- **Settings & Data Ownership** — Personal greeting name, daily goal, light/dark/system theme switcher, one-click **CSV / JSON export**, **JSON backup import**, sample data loader, and safe clear-all confirmation modal.
- **Security & Privacy** — Parameterized SQLite queries, strict server & client input validation, HTML escaping against XSS, path-traversal protection on static serving, security HTTP headers (`CSP`, `X-Content-Type-Options`, `X-Frame-Options`), and 100% local data storage.

---

## Tech Stack

- **Backend:** Python 3.10+ standard library (`http.server`, `sqlite3`, `json`, `csv`) — no external runtime packages required
- **Database:** SQLite (`data/journal.db`, created automatically on startup)
- **Frontend:** Semantic HTML5, CSS custom properties (responsive desktop sidebar + mobile bottom navigation, dark mode), vanilla ES Modules, custom interactive SVG charts
- **Testing:** Python `unittest` end-to-end API, validation, analytics, and security suite

---

## Project Structure

```text
mood-and-stress-journal/
├── app.py                  # Convenience root entrypoint
├── server/
│   ├── config.py           # Safe .env loader & runtime configuration
│   ├── db.py               # SQLite schema, CRUD, settings & sample seed data
│   ├── validation.py       # Strict input validation & sanitization
│   ├── analytics.py        # Streaks, trends, triggers, coping & sleep correlation
│   ├── handlers.py         # REST API router, CSV/JSON export, static file serving
│   └── app.py              # HTTP server startup
├── public/
│   ├── index.html          # Accessible SPA shell & modals
│   ├── styles.css          # Calm wellness theme, dark mode & responsive grid
│   └── js/
│       ├── api.js          # Fetch client & structured error handling
│       ├── constants.js    # Moods, triggers, coping actions & breathing patterns
│       ├── charts.js       # Custom SVG trend, weekday & sleep scatter charts
│       ├── ui.js           # Escaping, formatting, toasts, confirm dialog & cards
│       └── app.js          # State management, views, breathing timer & events
├── tests/
│   └── test_api.py         # End-to-end API & analytics tests
├── .env.example            # Environment variable template
├── .gitignore
├── pyproject.toml
└── requirements.txt
```

---

## Setup & Running Locally

### 1. Clone the repository

```bash
git clone https://github.com/shravyas26cse/Web-application-development.git
cd Web-application-development
```

### 2. Configure environment variables (optional)

Copy `.env.example` to `.env` and adjust any values you need:

```bash
cp .env.example .env
```

| Variable | Default | Description |
| --- | --- | --- |
| `APP_NAME` | `Stillness - Mood & Stress Journal` | Display name returned by the API |
| `HOST` | `127.0.0.1` | Host interface to bind |
| `PORT` | `8000` | HTTP server port |
| `DEBUG` | `false` | Enable request logging and detailed error text |
| `DATABASE_PATH` | `data/journal.db` | SQLite database file path |
| `SEED_SAMPLE_DATA` | `true` | Auto-seed realistic sample entries when DB is empty |
| `ALLOWED_ORIGINS` | *(blank)* | Comma-separated CORS origins (same-origin by default) |
| `APP_SECRET_KEY` | placeholder | Optional secret placeholder for future auth extensions |

### 3. Start the application

No `pip install` or `npm install` step is needed—just Python 3.10+:

```bash
python app.py
```

Then open **http://127.0.0.1:8000** in your browser.

---

## Running Tests

```bash
python -m unittest discover -s tests -v
```

---

## REST API Overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/health` | Health check and entry count |
| `GET` | `/api/summary?days=30` | Dashboard KPIs, trends, triggers, coping, sleep stats & insights |
| `GET` | `/api/entries` | List entries (`search`, `mood`, `stress_band`, `trigger`, `favorite`, `sort`, `start_date`, `end_date`) |
| `GET` | `/api/entries/:id` | Fetch a single entry |
| `POST` | `/api/entries` | Create a journal entry |
| `PATCH` / `PUT` | `/api/entries/:id` | Update an existing entry |
| `PATCH` | `/api/entries/:id/favorite` | Toggle favorite status |
| `DELETE` | `/api/entries/:id` | Delete a single entry |
| `DELETE` | `/api/entries` | Clear all entries |
| `GET` | `/api/calendar?year=YYYY&month=MM` | Daily mood & stress aggregates for a calendar month |
| `GET` | `/api/prompts` | Guided reflection prompts |
| `GET` / `POST` | `/api/breathing` | List or log completed guided breathing sessions |
| `GET` / `PATCH` | `/api/settings` | Retrieve or update user preferences |
| `GET` | `/api/export?format=json\|csv` | Download journal backup |
| `POST` | `/api/import` | Import entries from a JSON backup |
| `POST` | `/api/seed-demo` | Add sample journal entries |

---

## Wellbeing Note

Stillness is a personal self-reflection tool designed to help notice emotional patterns over time. It is **not** a substitute for professional mental health diagnosis or treatment. If you are experiencing persistent distress or a crisis, please reach out to a qualified professional or local support helpline.

## License

MIT
