import { api, ApiError } from "./api.js";
import { renderSleepScatter, renderTrendChart, renderWeekdayChart } from "./charts.js";
import {
  BREATHING_TECHNIQUES,
  COPING_ACTIONS,
  GROUNDING_STEPS,
  MOODS,
  stressDescriptor,
  TRIGGERS,
} from "./constants.js";
import {
  confirmDialog,
  currentTimeHHMM,
  escapeHtml,
  formatReadableDate,
  renderEntryCard,
  showToast,
  todayIso,
} from "./ui.js";

const state = {
  view: "overview",
  windowDays: 30,
  summary: null,
  entries: [],
  prompts: [],
  promptIndex: 0,
  settings: { display_name: "", daily_goal: "1", theme: "system", default_breathing: "box" },
  filters: {
    search: "",
    mood: "",
    stress_band: "",
    trigger: "",
    favorite: false,
    sort: "newest",
  },
  calendar: {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    metric: "mood",
    selectedDate: todayIso(),
    data: null,
  },
  editor: {
    moodScore: 4,
    triggers: new Set(),
    coping: new Set(),
  },
  breathing: {
    technique: "box",
    rounds: 4,
    running: false,
    phaseIdx: 0,
    round: 1,
    secondsLeft: 4,
    elapsed: 0,
    timerId: null,
    history: [],
  },
};

const viewRoot = document.getElementById("viewRoot");

// ---------- Theme Management ----------
function resolveTheme(pref) {
  if (pref === "light" || pref === "dark") return pref;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(pref) {
  const effective = resolveTheme(pref);
  document.documentElement.setAttribute("data-theme", effective);
  const icon = effective === "dark" ? "☀" : "☾";
  const label = effective === "dark" ? "Light mode" : "Dark mode";
  const desktopIcon = document.getElementById("themeToggleIcon");
  const desktopLabel = document.getElementById("themeToggleLabel");
  const mobileIcon = document.getElementById("mobileThemeBtn");
  if (desktopIcon) desktopIcon.textContent = icon;
  if (desktopLabel) desktopLabel.textContent = label;
  if (mobileIcon) mobileIcon.textContent = icon;
}

async function toggleTheme() {
  const current = document.documentElement.getAttribute("data-theme") || "light";
  const next = current === "dark" ? "light" : "dark";
  state.settings.theme = next;
  applyTheme(next);
  try {
    await api.updateSettings({ theme: next });
  } catch {
    // Theme still applied client-side
  }
}

// ---------- Navigation ----------
function setActiveNav(view) {
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });
}

async function navigate(view) {
  if (state.view === "calm" && view !== "calm") {
    stopBreathingTimer(false);
  }
  state.view = view;
  setActiveNav(view);
  window.scrollTo({ top: 0, behavior: "instant" });
  await renderCurrentView();
}

async function renderCurrentView() {
  try {
    if (state.view === "overview") {
      await renderOverview();
    } else if (state.view === "journal") {
      await renderJournal();
    } else if (state.view === "calendar") {
      await renderCalendar();
    } else if (state.view === "insights") {
      await renderInsights();
    } else if (state.view === "calm") {
      await renderCalm();
    } else if (state.view === "settings") {
      renderSettings();
    }
  } catch (err) {
    viewRoot.innerHTML = `
      <div class="card empty-state">
        <h3>Something went wrong</h3>
        <p>${escapeHtml(err.message || "Unable to load this view.")}</p>
        <button class="btn btn-primary" id="retryViewBtn">Try again</button>
      </div>
    `;
    document.getElementById("retryViewBtn")?.addEventListener("click", renderCurrentView);
  }
}

function greetingText() {
  const hr = new Date().getHours();
  const base = hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
  const name = (state.settings.display_name || "").trim();
  return name ? `${base}, ${name}` : base;
}

function formatDelta(val, lowerIsBetter = false) {
  if (val === null || val === undefined || val === 0) return "Steady vs prior period";
  const good = lowerIsBetter ? val < 0 : val > 0;
  const cls = good ? "delta-good" : "delta-warn";
  const sign = val > 0 ? "+" : "";
  return `<span class="${cls}">${sign}${val}</span> vs prior period`;
}

// ---------- Overview View ----------
async function renderOverview() {
  const [summary, recentRes] = await Promise.all([
    api.getSummary(state.windowDays),
    api.listEntries({ limit: 4, sort: "newest" }),
  ]);
  state.summary = summary;
  const k = summary.kpis;
  const recent = recentRes.entries || [];
  const prompt = state.prompts[state.promptIndex % Math.max(1, state.prompts.length)] || {
    category: "Reflection",
    text: "What feels lightest and what feels heaviest in your mind right now?",
  };

  viewRoot.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-eyebrow">${escapeHtml(new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }))}</div>
        <h1 class="page-title">${escapeHtml(greetingText())}</h1>
        <p class="page-subtitle">A gentle snapshot of your emotional balance over the past ${state.windowDays} days.</p>
      </div>
      <div class="header-actions">
        <button class="btn btn-secondary" id="overviewBreatheBtn">Guided Breathe</button>
        <button class="btn btn-primary" id="overviewNewBtn">+ New Check-In</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Current Streak</div>
        <div class="kpi-value">${k.current_streak} <span style="font-size:1rem;font-weight:500;color:var(--text-muted)">days</span></div>
        <div class="kpi-meta">Best streak: ${k.longest_streak} days</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Average Mood</div>
        <div class="kpi-value">${k.avg_mood !== null ? k.avg_mood.toFixed(1) : "—"}<span style="font-size:1rem;font-weight:500;color:var(--text-muted)"> / 5</span></div>
        <div class="kpi-meta">${formatDelta(k.mood_delta, false)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Average Stress</div>
        <div class="kpi-value">${k.avg_stress !== null ? k.avg_stress.toFixed(1) : "—"}<span style="font-size:1rem;font-weight:500;color:var(--text-muted)"> / 10</span></div>
        <div class="kpi-meta">${formatDelta(k.stress_delta, true)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Calm Practice</div>
        <div class="kpi-value">${k.breathing_minutes.toFixed(1)}<span style="font-size:1rem;font-weight:500;color:var(--text-muted)"> min</span></div>
        <div class="kpi-meta">${k.entries_this_month} journal entries this month</div>
      </div>
    </div>

    <div class="dashboard-grid">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Mood &amp; Stress Trend</h2>
            <p class="card-sub">Daily average check-ins across your selected window</p>
          </div>
          <div class="segmented" role="tablist" aria-label="Trend timeframe">
            ${[7, 14, 30, 90]
              .map(
                (d) =>
                  `<button type="button" class="seg-btn ${state.windowDays === d ? "active" : ""}" data-days="${d}">${d}D</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="chart-wrap" id="overviewTrendChart"></div>
      </section>

      <section class="card prompt-card">
        <div>
          <span class="prompt-category">${escapeHtml(prompt.category)}</span>
          <p class="prompt-text">“${escapeHtml(prompt.text)}”</p>
        </div>
        <div class="prompt-actions">
          <button type="button" class="btn btn-primary btn-sm" id="writeFromPromptBtn">Write about this</button>
          <button type="button" class="btn btn-secondary btn-sm" id="shufflePromptBtn">Another prompt</button>
        </div>
      </section>
    </div>

    ${
      summary.insights.length
        ? `<div class="insights-grid">${summary.insights
            .slice(0, 3)
            .map(
              (ins) => `
              <div class="insight-card kind-${escapeHtml(ins.kind)}">
                <h4>${escapeHtml(ins.title)}</h4>
                <p>${escapeHtml(ins.body)}</p>
              </div>`
            )
            .join("")}</div>`
        : ""
    }

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Recent Entries</h2>
          <p class="card-sub">Your latest reflections and check-ins</p>
        </div>
        <button type="button" class="link-btn" id="viewAllEntriesBtn">View all (${k.total_entries}) →</button>
      </div>
      <div class="entries-list" id="recentEntriesList">
        ${
          recent.length
            ? recent.map(renderEntryCard).join("")
            : `<div class="empty-state">
                <h3>No entries yet</h3>
                <p>Take one quiet minute to log how you feel today.</p>
                <button class="btn btn-primary" id="emptyNewEntryBtn">Create your first entry</button>
               </div>`
        }
      </div>
    </section>
  `;

  renderTrendChart(document.getElementById("overviewTrendChart"), summary.trend);

  document.getElementById("overviewNewBtn")?.addEventListener("click", () => openEntryModal());
  document.getElementById("emptyNewEntryBtn")?.addEventListener("click", () => openEntryModal());
  document.getElementById("overviewBreatheBtn")?.addEventListener("click", () => navigate("calm"));
  document.getElementById("viewAllEntriesBtn")?.addEventListener("click", () => navigate("journal"));
  document.getElementById("shufflePromptBtn")?.addEventListener("click", () => {
    state.promptIndex = (state.promptIndex + 1) % Math.max(1, state.prompts.length);
    renderOverview();
  });
  document.getElementById("writeFromPromptBtn")?.addEventListener("click", () => {
    openEntryModal(null, { reflection: `Prompt: ${prompt.text}\n\n` });
  });

  viewRoot.querySelectorAll("[data-days]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.windowDays = Number(btn.dataset.days);
      renderOverview();
    });
  });

  bindEntryListActions(document.getElementById("recentEntriesList"));
}

// ---------- Journal View ----------
async function fetchFilteredEntries() {
  const res = await api.listEntries({
    search: state.filters.search,
    mood: state.filters.mood,
    stress_band: state.filters.stress_band,
    trigger: state.filters.trigger,
    favorite: state.filters.favorite,
    sort: state.filters.sort,
  });
  state.entries = res.entries || [];
  return state.entries;
}

async function renderJournal() {
  const entries = await fetchFilteredEntries();
  const hasFilters =
    state.filters.search ||
    state.filters.mood ||
    state.filters.stress_band ||
    state.filters.trigger ||
    state.filters.favorite;

  viewRoot.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-eyebrow">Your Archive</div>
        <h1 class="page-title">Journal Entries</h1>
        <p class="page-subtitle">Search, revisit, and reflect on your emotional patterns.</p>
      </div>
      <div class="header-actions">
        <a class="btn btn-secondary" href="/api/export?format=csv">Export CSV</a>
        <button class="btn btn-primary" id="journalNewBtn">+ New Entry</button>
      </div>
    </div>

    <div class="filter-bar">
      <input type="search" id="filterSearch" placeholder="Search titles, reflections, tags…" value="${escapeHtml(state.filters.search)}" />
      <select id="filterMood" aria-label="Filter by mood">
        <option value="">All moods</option>
        ${MOODS.map((m) => `<option value="${m.score}" ${String(state.filters.mood) === String(m.score) ? "selected" : ""}>${m.icon} ${m.label}</option>`).join("")}
      </select>
      <select id="filterStress" aria-label="Filter by stress level">
        <option value="">All stress</option>
        <option value="low" ${state.filters.stress_band === "low" ? "selected" : ""}>Calm (1–3)</option>
        <option value="moderate" ${state.filters.stress_band === "moderate" ? "selected" : ""}>Moderate (4–6)</option>
        <option value="high" ${state.filters.stress_band === "high" ? "selected" : ""}>High (7–10)</option>
      </select>
      <select id="filterTrigger" aria-label="Filter by trigger">
        <option value="">All triggers</option>
        ${TRIGGERS.map((t) => `<option value="${escapeHtml(t)}" ${state.filters.trigger === t ? "selected" : ""}>${escapeHtml(t)}</option>`).join("")}
      </select>
      <select id="filterSort" aria-label="Sort entries">
        <option value="newest" ${state.filters.sort === "newest" ? "selected" : ""}>Newest first</option>
        <option value="oldest" ${state.filters.sort === "oldest" ? "selected" : ""}>Oldest first</option>
        <option value="highest_stress" ${state.filters.sort === "highest_stress" ? "selected" : ""}>Highest stress</option>
        <option value="lowest_stress" ${state.filters.sort === "lowest_stress" ? "selected" : ""}>Lowest stress</option>
        <option value="best_mood" ${state.filters.sort === "best_mood" ? "selected" : ""}>Best mood</option>
        <option value="lowest_mood" ${state.filters.sort === "lowest_mood" ? "selected" : ""}>Lowest mood</option>
      </select>
      <button type="button" class="btn btn-secondary btn-sm" id="filterFavBtn" aria-pressed="${state.filters.favorite}">
        ${state.filters.favorite ? "★ Favorites" : "☆ Favorites"}
      </button>
    </div>

    <div class="entries-list" id="journalEntriesList">
      ${
        entries.length
          ? entries.map(renderEntryCard).join("")
          : `<div class="card empty-state">
              <h3>${hasFilters ? "No matching entries" : "Your journal is waiting"}</h3>
              <p>${hasFilters ? "Try broadening your search or clearing filters." : "Start logging your mood and stress to build a meaningful personal archive."}</p>
              ${hasFilters ? `<button class="btn btn-secondary" id="clearFiltersBtn">Clear filters</button>` : `<button class="btn btn-primary" id="emptyJournalNewBtn">+ New Entry</button>`}
             </div>`
      }
    </div>
  `;

  document.getElementById("journalNewBtn")?.addEventListener("click", () => openEntryModal());
  document.getElementById("emptyJournalNewBtn")?.addEventListener("click", () => openEntryModal());
  document.getElementById("clearFiltersBtn")?.addEventListener("click", () => {
    state.filters = { search: "", mood: "", stress_band: "", trigger: "", favorite: false, sort: "newest" };
    renderJournal();
  });

  const refreshListOnly = async () => {
    const updated = await fetchFilteredEntries();
    const listEl = document.getElementById("journalEntriesList");
    if (!listEl) return;
    listEl.innerHTML = updated.length
      ? updated.map(renderEntryCard).join("")
      : `<div class="card empty-state"><h3>No matching entries</h3><p>Try adjusting your filters or search query.</p></div>`;
    bindEntryListActions(listEl);
  };

  let searchTimer;
  document.getElementById("filterSearch")?.addEventListener("input", (e) => {
    state.filters.search = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(refreshListOnly, 220);
  });
  document.getElementById("filterMood")?.addEventListener("change", (e) => {
    state.filters.mood = e.target.value;
    refreshListOnly();
  });
  document.getElementById("filterStress")?.addEventListener("change", (e) => {
    state.filters.stress_band = e.target.value;
    refreshListOnly();
  });
  document.getElementById("filterTrigger")?.addEventListener("change", (e) => {
    state.filters.trigger = e.target.value;
    refreshListOnly();
  });
  document.getElementById("filterSort")?.addEventListener("change", (e) => {
    state.filters.sort = e.target.value;
    refreshListOnly();
  });
  document.getElementById("filterFavBtn")?.addEventListener("click", (e) => {
    state.filters.favorite = !state.filters.favorite;
    e.currentTarget.setAttribute("aria-pressed", String(state.filters.favorite));
    e.currentTarget.textContent = state.filters.favorite ? "★ Favorites" : "☆ Favorites";
    refreshListOnly();
  });

  bindEntryListActions(document.getElementById("journalEntriesList"));
}

// ---------- Calendar View ----------
async function renderCalendar() {
  const { year, month, metric, selectedDate } = state.calendar;
  const calData = await api.getCalendar(year, month);
  state.calendar.data = calData;

  const monthTitle = new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const firstDay = new Date(year, month - 1, 1);
  const offset = (firstDay.getDay() + 6) % 7; // Monday start
  const daysInMonth = new Date(year, month, 0).getDate();
  const today = todayIso();

  const cells = [];
  for (let i = 0; i < offset; i++) cells.push(`<div class="cal-day empty" aria-hidden="true"></div>`);

  for (let d = 1; d <= daysInMonth; d++) {
    const ds = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const info = calData.days[ds];
    let bgStyle = "";
    let meta = "";
    if (info) {
      if (metric === "mood") {
        const rounded = Math.max(1, Math.min(5, Math.round(info.avg_mood)));
        bgStyle = `background: color-mix(in srgb, var(--mood-${rounded}) 20%, var(--bg-surface));`;
        meta = `Mood ${info.avg_mood.toFixed(1)}`;
      } else {
        const stressColor = info.avg_stress >= 7 ? "var(--danger)" : info.avg_stress >= 4 ? "var(--stress)" : "var(--accent)";
        bgStyle = `background: color-mix(in srgb, ${stressColor} 18%, var(--bg-surface));`;
        meta = `Stress ${info.avg_stress.toFixed(1)}`;
      }
    }
    const classes = ["cal-day", ds === today ? "today" : "", ds === selectedDate ? "selected" : ""].filter(Boolean).join(" ");
    cells.push(`
      <button type="button" class="${classes}" data-cal-date="${ds}" style="${bgStyle}">
        <span class="cal-day-num">${d}</span>
        ${info ? `<span class="cal-day-meta">${escapeHtml(meta)}</span>` : `<span class="cal-day-meta muted">·</span>`}
      </button>
    `);
  }

  const selectedInfo = calData.days[selectedDate];

  viewRoot.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-eyebrow">Monthly Rhythm</div>
        <h1 class="page-title">Calendar Heatmap</h1>
        <p class="page-subtitle">Click any day to read reflections or log a check-in.</p>
      </div>
      <div class="segmented">
        <button type="button" class="seg-btn ${metric === "mood" ? "active" : ""}" data-metric="mood">Mood View</button>
        <button type="button" class="seg-btn ${metric === "stress" ? "active" : ""}" data-metric="stress">Stress View</button>
      </div>
    </div>

    <section class="card">
      <div class="calendar-header">
        <div class="calendar-nav">
          <button type="button" class="icon-btn" id="calPrevBtn" aria-label="Previous month">‹</button>
          <div class="calendar-month-label">${escapeHtml(monthTitle)}</div>
          <button type="button" class="icon-btn" id="calNextBtn" aria-label="Next month">›</button>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="calTodayBtn">Today</button>
      </div>

      <div class="calendar-weekdays">
        <div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div><div>Sun</div>
      </div>
      <div class="calendar-grid">
        ${cells.join("")}
      </div>
    </section>

    <section class="card cal-detail-panel">
      <div class="card-header">
        <div>
          <h2 class="card-title">${escapeHtml(formatReadableDate(selectedDate))}</h2>
          <p class="card-sub">${selectedInfo ? `${selectedInfo.count} entr${selectedInfo.count === 1 ? "y" : "ies"} logged` : "No entries logged on this day"}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="calAddForDateBtn">+ Add entry for this day</button>
      </div>
      <div class="entries-list" id="calDayEntries">
        ${
          selectedInfo
            ? selectedInfo.entries.map(renderEntryCard).join("")
            : `<div class="empty-state" style="padding:20px 10px;"><p>Nothing captured yet for ${escapeHtml(formatReadableDate(selectedDate))}.</p></div>`
        }
      </div>
    </section>
  `;

  document.getElementById("calPrevBtn")?.addEventListener("click", () => {
    state.calendar.month -= 1;
    if (state.calendar.month < 1) {
      state.calendar.month = 12;
      state.calendar.year -= 1;
    }
    renderCalendar();
  });
  document.getElementById("calNextBtn")?.addEventListener("click", () => {
    state.calendar.month += 1;
    if (state.calendar.month > 12) {
      state.calendar.month = 1;
      state.calendar.year += 1;
    }
    renderCalendar();
  });
  document.getElementById("calTodayBtn")?.addEventListener("click", () => {
    const now = new Date();
    state.calendar.year = now.getFullYear();
    state.calendar.month = now.getMonth() + 1;
    state.calendar.selectedDate = todayIso();
    renderCalendar();
  });
  document.getElementById("calAddForDateBtn")?.addEventListener("click", () => {
    openEntryModal(null, { entry_date: selectedDate });
  });

  viewRoot.querySelectorAll("[data-metric]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calendar.metric = btn.dataset.metric;
      renderCalendar();
    });
  });
  viewRoot.querySelectorAll("[data-cal-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.calendar.selectedDate = btn.dataset.calDate;
      renderCalendar();
    });
  });

  bindEntryListActions(document.getElementById("calDayEntries"));
}

// ---------- Insights View ----------
async function renderInsights() {
  const summary = await api.getSummary(state.windowDays);
  state.summary = summary;
  const maxDist = Math.max(1, ...summary.mood_distribution.map((m) => m.count));
  const maxTrig = Math.max(1, ...summary.top_triggers.map((t) => t.count));
  const maxCoping = Math.max(1, ...summary.top_coping.map((c) => c.count));

  viewRoot.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-eyebrow">Patterns &amp; Clarity</div>
        <h1 class="page-title">Mood &amp; Stress Insights</h1>
        <p class="page-subtitle">Discover which triggers raise tension and which habits genuinely restore calm.</p>
      </div>
      <div class="segmented">
        ${[7, 14, 30, 90]
          .map(
            (d) =>
              `<button type="button" class="seg-btn ${state.windowDays === d ? "active" : ""}" data-days="${d}">${d}D</button>`
          )
          .join("")}
      </div>
    </div>

    <div class="insights-grid">
      ${summary.insights
        .map(
          (ins) => `
          <div class="insight-card kind-${escapeHtml(ins.kind)}">
            <h4>${escapeHtml(ins.title)}</h4>
            <p>${escapeHtml(ins.body)}</p>
          </div>`
        )
        .join("")}
    </div>

    <div class="two-col-grid">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Top Stress Triggers</h2>
            <p class="card-sub">Ranked by frequency and average stress score</p>
          </div>
        </div>
        <div class="stat-list">
          ${
            summary.top_triggers.length
              ? summary.top_triggers
                  .map(
                    (t) => `
                    <div>
                      <div class="stat-row-top">
                        <span class="stat-row-name">${escapeHtml(t.name)}</span>
                        <span class="stat-row-meta">${t.count}× · avg stress ${t.avg_stress}/10</span>
                      </div>
                      <div class="bar-track"><div class="bar-fill" style="width:${(t.count / maxTrig) * 100}%;background:var(--stress);"></div></div>
                    </div>`
                  )
                  .join("")
              : `<p class="card-sub">Tag stress triggers in your entries to see them ranked here.</p>`
          }
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Helpful Coping Strategies</h2>
            <p class="card-sub">Compared against your overall stress baseline</p>
          </div>
        </div>
        <div class="stat-list">
          ${
            summary.top_coping.length
              ? summary.top_coping
                  .map(
                    (c) => `
                    <div>
                      <div class="stat-row-top">
                        <span class="stat-row-name">${escapeHtml(c.name)}</span>
                        <span class="stat-row-meta">${c.count}× · ${c.stress_diff <= 0 ? `${c.stress_diff.toFixed(1)}` : `+${c.stress_diff.toFixed(1)}`} stress vs avg</span>
                      </div>
                      <div class="bar-track"><div class="bar-fill" style="width:${(c.count / maxCoping) * 100}%;background:var(--accent);"></div></div>
                    </div>`
                  )
                  .join("")
              : `<p class="card-sub">Log coping actions that helped you reset to see what works best.</p>`
          }
        </div>
      </section>
    </div>

    <div class="two-col-grid">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Day-of-Week Rhythm</h2>
        </div>
        <div id="weekdayChart"></div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Sleep &amp; Stress</h2>
        </div>
        <div id="sleepScatterChart"></div>
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Mood Distribution</h2>
          <p class="card-sub">How frequently each emotional state appeared</p>
        </div>
      </div>
      <div class="stat-list">
        ${summary.mood_distribution
          .map(
            (m) => `
            <div>
              <div class="stat-row-top">
                <span class="stat-row-name">${escapeHtml(m.label)}</span>
                <span class="stat-row-meta">${m.count} entr${m.count === 1 ? "y" : "ies"}</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${(m.count / maxDist) * 100}%;background:var(--mood-${m.score});"></div></div>
            </div>`
          )
          .join("")}
      </div>
    </section>
  `;

  renderWeekdayChart(document.getElementById("weekdayChart"), summary.weekday_pattern);
  renderSleepScatter(document.getElementById("sleepScatterChart"), summary.sleep_analysis);

  viewRoot.querySelectorAll("[data-days]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.windowDays = Number(btn.dataset.days);
      renderInsights();
    });
  });
}

// ---------- Calm & Breathe View ----------
async function renderCalm() {
  try {
    const res = await api.listBreathing(6);
    state.breathing.history = res.sessions || [];
  } catch {
    state.breathing.history = [];
  }
  const tech = BREATHING_TECHNIQUES[state.breathing.technique] || BREATHING_TECHNIQUES.box;

  viewRoot.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-eyebrow">Reset &amp; Regulate</div>
        <h1 class="page-title">Calm &amp; Breathe</h1>
        <p class="page-subtitle">A quiet pause for your nervous system before or after journaling.</p>
      </div>
    </div>

    <div class="breathing-layout">
      <section class="card breathing-stage">
        <div class="technique-tabs" role="tablist" aria-label="Breathing techniques">
          ${Object.values(BREATHING_TECHNIQUES)
            .map(
              (t) =>
                `<button type="button" class="tech-btn ${t.id === state.breathing.technique ? "active" : ""}" data-tech="${t.id}">${escapeHtml(t.name)}</button>`
            )
            .join("")}
        </div>

        <p class="card-sub" style="max-width:420px;margin-bottom:8px;"><strong>${escapeHtml(tech.subtitle)}</strong> — ${escapeHtml(tech.description)}</p>

        <div class="breath-visual" aria-live="polite">
          <div class="breath-outer" id="breathOuter"></div>
          <div class="breath-ring" id="breathRing">
            <span class="breath-phase" id="breathPhase">Ready</span>
            <span class="breath-count" id="breathCount">${tech.phases[0].seconds}</span>
          </div>
        </div>

        <div class="breath-meta" id="breathMeta">Round 1 of ${state.breathing.rounds}</div>

        <div class="breath-controls">
          <select id="breathRoundsSelect" aria-label="Number of rounds" style="padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--bg-page);">
            ${[3, 4, 6, 8].map((r) => `<option value="${r}" ${r === state.breathing.rounds ? "selected" : ""}>${r} rounds</option>`).join("")}
          </select>
          <button type="button" class="btn btn-primary" id="breathStartBtn">${state.breathing.running ? "Pause" : "Begin session"}</button>
          <button type="button" class="btn btn-secondary" id="breathResetBtn">Reset</button>
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:20px;">
        <section class="card">
          <h2 class="card-title">5-4-3-2-1 Grounding</h2>
          <p class="card-sub">When stress spikes, gently come back to the room around you.</p>
          <div class="grounding-list">
            ${GROUNDING_STEPS.map(
              (step) => `
              <label class="grounding-item">
                <input type="checkbox" />
                <span><span class="grounding-num">${step.count} · ${escapeHtml(step.sense)}:</span> ${escapeHtml(step.text)}</span>
              </label>`
            ).join("")}
          </div>
        </section>

        <section class="card">
          <h2 class="card-title">Recent Breathing Sessions</h2>
          <div class="stat-list" style="margin-top:12px;">
            ${
              state.breathing.history.length
                ? state.breathing.history
                    .map(
                      (s) => `
                      <div class="stat-row-top" style="margin-bottom:0;padding:8px 0;border-bottom:1px solid var(--border);">
                        <span class="stat-row-name">${escapeHtml(BREATHING_TECHNIQUES[s.technique]?.name || s.technique)}</span>
                        <span class="stat-row-meta">${Math.round(s.duration_seconds)}s · ${escapeHtml(s.completed_at.slice(0, 10))}</span>
                      </div>`
                    )
                    .join("")
                : `<p class="card-sub">Complete a guided session to see your calm log here.</p>`
            }
          </div>
        </section>
      </div>
    </div>
  `;

  viewRoot.querySelectorAll("[data-tech]").forEach((btn) => {
    btn.addEventListener("click", () => {
      stopBreathingTimer(false);
      state.breathing.technique = btn.dataset.tech;
      renderCalm();
    });
  });

  document.getElementById("breathRoundsSelect")?.addEventListener("change", (e) => {
    state.breathing.rounds = Number(e.target.value);
    document.getElementById("breathMeta").textContent = `Round ${state.breathing.round} of ${state.breathing.rounds}`;
  });

  document.getElementById("breathStartBtn")?.addEventListener("click", () => {
    if (state.breathing.running) {
      stopBreathingTimer(false);
      document.getElementById("breathStartBtn").textContent = "Resume";
    } else {
      startBreathingTimer();
    }
  });

  document.getElementById("breathResetBtn")?.addEventListener("click", () => {
    stopBreathingTimer(true);
    const t = BREATHING_TECHNIQUES[state.breathing.technique];
    document.getElementById("breathPhase").textContent = "Ready";
    document.getElementById("breathCount").textContent = String(t.phases[0].seconds);
    document.getElementById("breathMeta").textContent = `Round 1 of ${state.breathing.rounds}`;
    document.getElementById("breathStartBtn").textContent = "Begin session";
    const ring = document.getElementById("breathRing");
    const outer = document.getElementById("breathOuter");
    if (ring) ring.style.transform = "scale(0.78)";
    if (outer) outer.style.transform = "scale(0.72)";
  });
}

function updateBreathVisual(phase, secondsLeft) {
  const phaseEl = document.getElementById("breathPhase");
  const countEl = document.getElementById("breathCount");
  const metaEl = document.getElementById("breathMeta");
  const ring = document.getElementById("breathRing");
  const outer = document.getElementById("breathOuter");
  if (!phaseEl || !countEl) return;
  phaseEl.textContent = phase.label;
  countEl.textContent = String(secondsLeft);
  if (metaEl) metaEl.textContent = `Round ${state.breathing.round} of ${state.breathing.rounds}`;
  if (ring) ring.style.transform = `scale(${phase.scale})`;
  if (outer) outer.style.transform = `scale(${phase.scale + 0.08})`;
}

function startBreathingTimer() {
  const tech = BREATHING_TECHNIQUES[state.breathing.technique];
  state.breathing.running = true;
  if (state.breathing.elapsed === 0) {
    state.breathing.phaseIdx = 0;
    state.breathing.round = 1;
    state.breathing.secondsLeft = tech.phases[0].seconds;
  }
  const btn = document.getElementById("breathStartBtn");
  if (btn) btn.textContent = "Pause";
  updateBreathVisual(tech.phases[state.breathing.phaseIdx], state.breathing.secondsLeft);

  state.breathing.timerId = window.setInterval(async () => {
    state.breathing.elapsed += 1;
    state.breathing.secondsLeft -= 1;

    if (state.breathing.secondsLeft <= 0) {
      state.breathing.phaseIdx += 1;
      if (state.breathing.phaseIdx >= tech.phases.length) {
        state.breathing.phaseIdx = 0;
        state.breathing.round += 1;
      }
      if (state.breathing.round > state.breathing.rounds) {
        const completedSeconds = state.breathing.elapsed;
        const completedTech = state.breathing.technique;
        stopBreathingTimer(true);
        try {
          await api.logBreathing(completedTech, Math.max(10, completedSeconds));
          showToast("Session complete — nicely done.");
        } catch {
          showToast("Session complete (could not save log).", "error");
        }
        if (state.view === "calm") renderCalm();
        return;
      }
      state.breathing.secondsLeft = tech.phases[state.breathing.phaseIdx].seconds;
    }
    updateBreathVisual(tech.phases[state.breathing.phaseIdx], state.breathing.secondsLeft);
  }, 1000);
}

function stopBreathingTimer(resetProgress) {
  if (state.breathing.timerId) {
    clearInterval(state.breathing.timerId);
    state.breathing.timerId = null;
  }
  state.breathing.running = false;
  if (resetProgress) {
    state.breathing.phaseIdx = 0;
    state.breathing.round = 1;
    state.breathing.elapsed = 0;
  }
}

// ---------- Settings View ----------
function renderSettings() {
  viewRoot.innerHTML = `
    <div class="page-header">
      <div>
        <div class="page-eyebrow">Preferences &amp; Privacy</div>
        <h1 class="page-title">Settings &amp; Data</h1>
        <p class="page-subtitle">Personalize your journal and keep full ownership of your data.</p>
      </div>
    </div>

    <div class="settings-grid">
      <section class="card">
        <h2 class="card-title">Preferences</h2>
        <form id="settingsForm" style="margin-top:14px;">
          <div class="form-group">
            <label for="settingName">Display name</label>
            <input type="text" id="settingName" maxlength="60" placeholder="Optional greeting name" value="${escapeHtml(state.settings.display_name)}" />
          </div>
          <div class="form-row two-col">
            <div class="form-group">
              <label for="settingTheme">Appearance</label>
              <select id="settingTheme">
                <option value="system" ${state.settings.theme === "system" ? "selected" : ""}>System default</option>
                <option value="light" ${state.settings.theme === "light" ? "selected" : ""}>Light</option>
                <option value="dark" ${state.settings.theme === "dark" ? "selected" : ""}>Dark</option>
              </select>
            </div>
            <div class="form-group">
              <label for="settingGoal">Daily check-in goal</label>
              <input type="number" id="settingGoal" min="1" max="10" value="${escapeHtml(state.settings.daily_goal || "1")}" />
            </div>
          </div>
          <button type="submit" class="btn btn-primary">Save preferences</button>
        </form>
      </section>

      <section class="card">
        <h2 class="card-title">Backup &amp; Data Tools</h2>
        <p class="card-sub" style="margin-top:4px;">Download a portable copy of your journal, restore from a JSON backup, or manage demo entries.</p>

        <div class="settings-actions">
          <a class="btn btn-secondary" href="/api/export?format=json">Export JSON</a>
          <a class="btn btn-secondary" href="/api/export?format=csv">Export CSV</a>
          <label class="btn btn-secondary" style="cursor:pointer;">
            Import JSON
            <input type="file" id="importJsonInput" accept="application/json,.json" hidden />
          </label>
        </div>

        <hr style="border:none;border-top:1px solid var(--border);margin:20px 0;" />

        <h3 style="margin:0 0 6px;font-size:0.95rem;">Workspace Data</h3>
        <div class="settings-actions">
          <button type="button" class="btn btn-secondary" id="loadDemoBtn">Add sample entries</button>
          <button type="button" class="btn btn-danger" id="clearAllBtn">Clear all entries</button>
        </div>
      </section>
    </div>

    <div class="privacy-callout">
      <strong>Privacy &amp; wellbeing note:</strong> Everything you write is stored locally in your own SQLite database file and is never sent to external servers or analytics services. Stillness is a self-reflection tool, not a substitute for professional mental health care. If you are experiencing persistent distress or crisis, please reach out to a trusted person or local support helpline.
    </div>
  `;

  document.getElementById("settingsForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payload = {
      display_name: document.getElementById("settingName").value.trim(),
      theme: document.getElementById("settingTheme").value,
      daily_goal: Number(document.getElementById("settingGoal").value) || 1,
    };
    try {
      const updated = await api.updateSettings(payload);
      state.settings = updated;
      applyTheme(updated.theme);
      showToast("Preferences saved.");
    } catch (err) {
      showToast(err.message || "Could not save preferences.", "error");
    }
  });

  document.getElementById("importJsonInput")?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await api.importBackup(parsed);
      showToast(`Imported ${res.imported} entries (${res.skipped} skipped).`);
    } catch (err) {
      showToast(err.message || "Invalid JSON backup file.", "error");
    } finally {
      e.target.value = "";
    }
  });

  document.getElementById("loadDemoBtn")?.addEventListener("click", async () => {
    try {
      const res = await api.seedDemo();
      showToast(`Added ${res.added} sample entries.`);
    } catch (err) {
      showToast(err.message || "Could not load sample entries.", "error");
    }
  });

  document.getElementById("clearAllBtn")?.addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Clear all journal entries?",
      message: "This will permanently delete every saved entry from your local database. Export a backup first if you'd like to keep a copy.",
      confirmLabel: "Clear all",
    });
    if (!ok) return;
    try {
      const res = await api.clearAllEntries();
      showToast(`Deleted ${res.deleted} entries.`);
    } catch (err) {
      showToast(err.message || "Failed to clear entries.", "error");
    }
  });
}

// ---------- Entry List Action Delegation ----------
function bindEntryListActions(container) {
  if (!container) return;
  container.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    const id = Number(btn.dataset.id);

    if (action === "favorite") {
      try {
        await api.toggleFavorite(id);
        await renderCurrentView();
      } catch (err) {
        showToast(err.message || "Could not update favorite.", "error");
      }
    } else if (action === "edit") {
      try {
        const entry = await api.getEntry(id);
        if (entry) openEntryModal(entry);
      } catch (err) {
        showToast(err.message || "Could not load entry.", "error");
      }
    } else if (action === "delete") {
      const ok = await confirmDialog({
        title: "Delete this entry?",
        message: "This reflection will be permanently removed from your journal.",
        confirmLabel: "Delete",
      });
      if (!ok) return;
      try {
        await api.deleteEntry(id);
        showToast("Entry deleted.");
        await renderCurrentView();
      } catch (err) {
        showToast(err.message || "Could not delete entry.", "error");
      }
    }
  });
}

// ---------- Entry Modal ----------
function buildEditorChips() {
  const moodBox = document.getElementById("moodSelector");
  moodBox.innerHTML = MOODS.map(
    (m) => `
      <button type="button" class="mood-option ${state.editor.moodScore === m.score ? "selected" : ""}" data-mood="${m.score}" role="radio" aria-checked="${state.editor.moodScore === m.score}">
        <span class="mood-face">${m.icon}</span>
        <span class="mood-text">${escapeHtml(m.label)}</span>
      </button>`
  ).join("");
  moodBox.querySelectorAll("[data-mood]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.editor.moodScore = Number(btn.dataset.mood);
      moodBox.querySelectorAll("[data-mood]").forEach((b) => {
        const selected = Number(b.dataset.mood) === state.editor.moodScore;
        b.classList.toggle("selected", selected);
        b.setAttribute("aria-checked", String(selected));
      });
    });
  });

  const trigBox = document.getElementById("triggerChips");
  trigBox.innerHTML = TRIGGERS.map(
    (t) => `<button type="button" class="chip ${state.editor.triggers.has(t) ? "selected-trigger" : ""}" data-trig="${escapeHtml(t)}">${escapeHtml(t)}</button>`
  ).join("");
  trigBox.querySelectorAll("[data-trig]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.trig;
      if (state.editor.triggers.has(val)) state.editor.triggers.delete(val);
      else state.editor.triggers.add(val);
      btn.classList.toggle("selected-trigger", state.editor.triggers.has(val));
    });
  });

  const copingBox = document.getElementById("copingChips");
  copingBox.innerHTML = COPING_ACTIONS.map(
    (c) => `<button type="button" class="chip ${state.editor.coping.has(c) ? "selected-coping" : ""}" data-cop="${escapeHtml(c)}">${escapeHtml(c)}</button>`
  ).join("");
  copingBox.querySelectorAll("[data-cop]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.dataset.cop;
      if (state.editor.coping.has(val)) state.editor.coping.delete(val);
      else state.editor.coping.add(val);
      btn.classList.toggle("selected-coping", state.editor.coping.has(val));
    });
  });
}

function clearFormErrors() {
  document.querySelectorAll("[data-error-for]").forEach((el) => {
    el.textContent = "";
  });
  const banner = document.getElementById("entryFormError");
  if (banner) {
    banner.hidden = true;
    banner.textContent = "";
  }
}

function updateStressBadge() {
  const val = Number(document.getElementById("stressLevel").value);
  document.getElementById("stressValueBadge").textContent = `${val} / 10 · ${stressDescriptor(val)}`;
}

function openEntryModal(entry = null, defaults = {}) {
  clearFormErrors();
  document.getElementById("entryModalTitle").textContent = entry ? "Edit Entry" : "New Journal Entry";
  document.getElementById("saveEntryBtn").textContent = entry ? "Save Changes" : "Save Entry";
  document.getElementById("entryId").value = entry ? String(entry.id) : "";
  document.getElementById("entryDate").value = entry?.entry_date || defaults.entry_date || todayIso();
  document.getElementById("entryTime").value = entry?.entry_time || currentTimeHHMM();
  document.getElementById("stressLevel").value = String(entry?.stress_level ?? 5);
  document.getElementById("energyLevel").value = String(entry?.energy_level ?? 3);
  document.getElementById("sleepHours").value = entry?.sleep_hours ?? "";
  document.getElementById("entryTitle").value = entry?.title || "";
  document.getElementById("entryReflection").value = entry?.reflection || defaults.reflection || "";
  document.getElementById("entryGratitude").value = entry?.gratitude || "";
  document.getElementById("entryTags").value = (entry?.tags || []).join(", ");
  document.getElementById("entryFavorite").checked = Boolean(entry?.is_favorite);

  state.editor.moodScore = entry?.mood_score || 4;
  state.editor.triggers = new Set(entry?.triggers || []);
  state.editor.coping = new Set(entry?.coping_actions || []);

  updateStressBadge();
  buildEditorChips();
  document.getElementById("entryModalBackdrop").hidden = false;
  document.getElementById("entryTitle").focus();
}

function closeEntryModal() {
  document.getElementById("entryModalBackdrop").hidden = true;
}

async function handleEntrySubmit(e) {
  e.preventDefault();
  clearFormErrors();

  const id = document.getElementById("entryId").value.trim();
  const sleepRaw = document.getElementById("sleepHours").value.trim();
  const tagsRaw = document.getElementById("entryTags").value;
  const tags = tagsRaw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  const payload = {
    entry_date: document.getElementById("entryDate").value,
    entry_time: document.getElementById("entryTime").value,
    mood_score: state.editor.moodScore,
    stress_level: Number(document.getElementById("stressLevel").value),
    energy_level: Number(document.getElementById("energyLevel").value),
    sleep_hours: sleepRaw === "" ? null : Number(sleepRaw),
    title: document.getElementById("entryTitle").value.trim(),
    reflection: document.getElementById("entryReflection").value.trim(),
    gratitude: document.getElementById("entryGratitude").value.trim(),
    triggers: Array.from(state.editor.triggers),
    coping_actions: Array.from(state.editor.coping),
    tags,
    is_favorite: document.getElementById("entryFavorite").checked,
  };

  // Client-side quick validation
  if (payload.sleep_hours !== null && (Number.isNaN(payload.sleep_hours) || payload.sleep_hours < 0 || payload.sleep_hours > 24)) {
    document.querySelector('[data-error-for="sleep_hours"]').textContent = "Enter sleep hours between 0 and 24.";
    return;
  }

  const saveBtn = document.getElementById("saveEntryBtn");
  saveBtn.disabled = true;
  try {
    if (id) {
      await api.updateEntry(Number(id), payload);
      showToast("Entry updated.");
    } else {
      await api.createEntry(payload);
      showToast("Check-in saved.");
    }
    closeEntryModal();
    await renderCurrentView();
  } catch (err) {
    if (err instanceof ApiError && err.fields) {
      Object.entries(err.fields).forEach(([field, msg]) => {
        const slot = document.querySelector(`[data-error-for="${field}"]`);
        if (slot) slot.textContent = msg;
      });
    }
    const banner = document.getElementById("entryFormError");
    banner.textContent = err.message || "Could not save entry.";
    banner.hidden = false;
  } finally {
    saveBtn.disabled = false;
  }
}

// ---------- Initialization ----------
async function init() {
  document.querySelectorAll("[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => navigate(btn.dataset.view));
  });

  document.getElementById("sidebarNewEntry")?.addEventListener("click", () => openEntryModal());
  document.getElementById("mobileNewEntry")?.addEventListener("click", () => openEntryModal());
  document.getElementById("themeToggleBtn")?.addEventListener("click", toggleTheme);
  document.getElementById("mobileThemeBtn")?.addEventListener("click", toggleTheme);

  document.getElementById("closeEntryModal")?.addEventListener("click", closeEntryModal);
  document.getElementById("cancelEntryBtn")?.addEventListener("click", closeEntryModal);
  document.getElementById("entryModalBackdrop")?.addEventListener("click", (e) => {
    if (e.target.id === "entryModalBackdrop") closeEntryModal();
  });
  document.getElementById("stressLevel")?.addEventListener("input", updateStressBadge);
  document.getElementById("entryForm")?.addEventListener("submit", handleEntrySubmit);

  document.getElementById("insertPromptBtn")?.addEventListener("click", () => {
    if (!state.prompts.length) return;
    const prompt = state.prompts[state.promptIndex % state.prompts.length];
    state.promptIndex = (state.promptIndex + 1) % state.prompts.length;
    const area = document.getElementById("entryReflection");
    const prefix = area.value.trim() ? `${area.value.trim()}\n\n` : "";
    area.value = `${prefix}Prompt: ${prompt.text}\n`;
    area.focus();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !document.getElementById("entryModalBackdrop").hidden) {
      closeEntryModal();
    }
  });

  try {
    const [settings, promptsRes] = await Promise.all([api.getSettings(), api.getPrompts()]);
    state.settings = settings;
    state.prompts = promptsRes.prompts || [];
    state.breathing.technique = settings.default_breathing || "box";
  } catch {
    // Proceed with defaults
  }

  applyTheme(state.settings.theme);
  await renderCurrentView();
}

init();
