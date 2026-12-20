"""Analytics engine for streaks, trends, triggers, coping effectiveness, and insights."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from datetime import date, timedelta
from typing import Any

from .db import Database
from .validation import MOOD_LABELS

WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def _avg(values: list[float]) -> float | None:
    if not values:
        return None
    return round(sum(values) / len(values), 2)


def _pearson(xs: list[float], ys: list[float]) -> float | None:
    if len(xs) < 3 or len(xs) != len(ys):
        return None
    mean_x = sum(xs) / len(xs)
    mean_y = sum(ys) / len(ys)
    num = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys))
    den_x = math.sqrt(sum((x - mean_x) ** 2 for x in xs))
    den_y = math.sqrt(sum((y - mean_y) ** 2 for y in ys))
    if den_x == 0 or den_y == 0:
        return None
    return round(num / (den_x * den_y), 2)


def compute_streaks(entry_dates: set[str], today: date | None = None) -> tuple[int, int]:
    """Return (current_streak, longest_streak) based on unique YYYY-MM-DD entry dates."""
    if not entry_dates:
        return 0, 0

    parsed = sorted(date.fromisoformat(d) for d in entry_dates)
    longest = 1
    run = 1
    for i in range(1, len(parsed)):
        if (parsed[i] - parsed[i - 1]).days == 1:
            run += 1
            longest = max(longest, run)
        else:
            run = 1

    ref = today or date.today()
    current = 0
    cursor = ref if ref.isoformat() in entry_dates else ref - timedelta(days=1)
    while cursor.isoformat() in entry_dates:
        current += 1
        cursor -= timedelta(days=1)

    return current, longest


def compute_summary(db: Database, days: int = 30) -> dict[str, Any]:
    """Compute dashboard KPIs, time-series trends, distributions, and gentle insights."""
    days = max(7, min(int(days), 365))
    today = date.today()
    cutoff = today - timedelta(days=days - 1)
    prev_cutoff = cutoff - timedelta(days=days)
    month_start = today.replace(day=1).isoformat()

    all_entries = db.list_entries(limit=1000, sort="oldest")
    breathing_sessions = db.list_breathing_sessions(limit=500)

    entry_dates = {e["entry_date"] for e in all_entries}
    current_streak, longest_streak = compute_streaks(entry_dates, today)

    window_entries = [e for e in all_entries if e["entry_date"] >= cutoff.isoformat()]
    prev_entries = [
        e
        for e in all_entries
        if prev_cutoff.isoformat() <= e["entry_date"] < cutoff.isoformat()
    ]
    month_entries = [e for e in all_entries if e["entry_date"] >= month_start]

    avg_mood = _avg([float(e["mood_score"]) for e in window_entries])
    avg_stress = _avg([float(e["stress_level"]) for e in window_entries])
    avg_energy = _avg([float(e["energy_level"]) for e in window_entries])
    sleep_vals = [float(e["sleep_hours"]) for e in window_entries if e["sleep_hours"] is not None]
    avg_sleep = _avg(sleep_vals)

    prev_mood = _avg([float(e["mood_score"]) for e in prev_entries])
    prev_stress = _avg([float(e["stress_level"]) for e in prev_entries])

    mood_delta = round(avg_mood - prev_mood, 2) if (avg_mood is not None and prev_mood is not None) else None
    stress_delta = round(avg_stress - prev_stress, 2) if (avg_stress is not None and prev_stress is not None) else None

    total_breathing_minutes = round(sum(s["duration_seconds"] for s in breathing_sessions) / 60, 1)

    # Daily trend series across the requested window
    by_day: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for entry in window_entries:
        by_day[entry["entry_date"]].append(entry)

    trend: list[dict[str, Any]] = []
    for offset in range(days):
        day = cutoff + timedelta(days=offset)
        ds = day.isoformat()
        day_items = by_day.get(ds, [])
        if day_items:
            trend.append(
                {
                    "date": ds,
                    "label": day.strftime("%b %d"),
                    "mood": _avg([float(i["mood_score"]) for i in day_items]),
                    "stress": _avg([float(i["stress_level"]) for i in day_items]),
                    "energy": _avg([float(i["energy_level"]) for i in day_items]),
                    "count": len(day_items),
                }
            )
        else:
            trend.append(
                {
                    "date": ds,
                    "label": day.strftime("%b %d"),
                    "mood": None,
                    "stress": None,
                    "energy": None,
                    "count": 0,
                }
            )

    # Mood distribution (across all entries or window — use window if >=3 else all)
    dist_source = window_entries if len(window_entries) >= 3 else all_entries
    mood_counter = Counter(e["mood_score"] for e in dist_source)
    mood_distribution = [
        {
            "score": score,
            "label": MOOD_LABELS[score],
            "count": mood_counter.get(score, 0),
        }
        for score in range(5, 0, -1)
    ]

    # Trigger analytics (all-time gives fuller insight when filtered period is small)
    trigger_stats: dict[str, list[dict[str, Any]]] = defaultdict(list)
    coping_stats: dict[str, list[dict[str, Any]]] = defaultdict(list)
    weekday_stats: dict[int, list[dict[str, Any]]] = defaultdict(list)

    for entry in all_entries:
        for trig in entry["triggers"]:
            trigger_stats[trig].append(entry)
        for act in entry["coping_actions"]:
            coping_stats[act].append(entry)
        try:
            wd = date.fromisoformat(entry["entry_date"]).weekday()
            weekday_stats[wd].append(entry)
        except ValueError:
            pass

    overall_avg_stress = _avg([float(e["stress_level"]) for e in all_entries]) or 0.0
    overall_avg_mood = _avg([float(e["mood_score"]) for e in all_entries]) or 0.0

    top_triggers = sorted(
        [
            {
                "name": name,
                "count": len(items),
                "avg_stress": _avg([float(i["stress_level"]) for i in items]),
                "avg_mood": _avg([float(i["mood_score"]) for i in items]),
            }
            for name, items in trigger_stats.items()
        ],
        key=lambda x: (x["count"], x["avg_stress"] or 0),
        reverse=True,
    )[:8]

    top_coping = sorted(
        [
            {
                "name": name,
                "count": len(items),
                "avg_stress": _avg([float(i["stress_level"]) for i in items]),
                "avg_mood": _avg([float(i["mood_score"]) for i in items]),
                "stress_diff": round(
                    (_avg([float(i["stress_level"]) for i in items]) or 0) - overall_avg_stress,
                    2,
                ),
            }
            for name, items in coping_stats.items()
        ],
        key=lambda x: (-(x["stress_diff"]), x["count"]),
    )[:8]

    weekday_pattern = [
        {
            "day": WEEKDAYS[i],
            "count": len(weekday_stats[i]),
            "avg_mood": _avg([float(e["mood_score"]) for e in weekday_stats[i]]),
            "avg_stress": _avg([float(e["stress_level"]) for e in weekday_stats[i]]),
        }
        for i in range(7)
    ]

    # Sleep correlations (all entries that include sleep_hours)
    sleep_entries = [e for e in all_entries if e["sleep_hours"] is not None]
    sleep_hours_list = [float(e["sleep_hours"]) for e in sleep_entries]
    sleep_stress_corr = _pearson(sleep_hours_list, [float(e["stress_level"]) for e in sleep_entries])
    sleep_mood_corr = _pearson(sleep_hours_list, [float(e["mood_score"]) for e in sleep_entries])
    sleep_points = [
        {
            "date": e["entry_date"],
            "sleep": e["sleep_hours"],
            "stress": e["stress_level"],
            "mood": e["mood_score"],
            "title": e["title"],
        }
        for e in sleep_entries[-40:]
    ]

    # Gentle natural-language insights
    insights: list[dict[str, str]] = []
    if all_entries:
        if top_triggers:
            lead = top_triggers[0]
            insights.append(
                {
                    "kind": "trigger",
                    "title": f"Frequent trigger: {lead['name']}",
                    "body": f"Appeared in {lead['count']} entr{'y' if lead['count'] == 1 else 'ies'} with an average stress level of {lead['avg_stress']}/10.",
                }
            )
        effective = [c for c in top_coping if c["count"] >= 2 and c["stress_diff"] <= -0.3]
        if effective:
            best = effective[0]
            drop = abs(best["stress_diff"])
            insights.append(
                {
                    "kind": "coping",
                    "title": f"{best['name']} works well for you",
                    "body": f"On days you logged {best['name']}, your stress averaged {drop:.1f} points lower than your overall baseline.",
                }
            )
        populated_days = [d for d in weekday_pattern if d["count"] >= 1 and d["avg_stress"] is not None]
        if len(populated_days) >= 3:
            calmest = min(populated_days, key=lambda d: d["avg_stress"] or 10)
            heaviest = max(populated_days, key=lambda d: d["avg_stress"] or 0)
            insights.append(
                {
                    "kind": "rhythm",
                    "title": f"{calmest['day']} is your calmest rhythm",
                    "body": f"Average stress is {calmest['avg_stress']}/10 on {calmest['day']} compared to {heaviest['avg_stress']}/10 on {heaviest['day']}.",
                }
            )
        if sleep_stress_corr is not None and abs(sleep_stress_corr) >= 0.35:
            direction = "lower" if sleep_stress_corr < 0 else "higher"
            insights.append(
                {
                    "kind": "sleep",
                    "title": "Sleep & stress are linked",
                    "body": f"More sleep correlates with {direction} stress in your journal (r = {sleep_stress_corr:+.2f} across {len(sleep_entries)} entries).",
                }
            )
    else:
        insights.append(
            {
                "kind": "welcome",
                "title": "Start with a one-minute check-in",
                "body": "Log a few days of mood, stress, and sleep to unlock personalized patterns and gentle insights.",
            }
        )

    return {
        "window_days": days,
        "kpis": {
            "total_entries": len(all_entries),
            "entries_this_month": len(month_entries),
            "entries_in_window": len(window_entries),
            "current_streak": current_streak,
            "longest_streak": longest_streak,
            "avg_mood": avg_mood,
            "avg_stress": avg_stress,
            "avg_energy": avg_energy,
            "avg_sleep": avg_sleep,
            "mood_delta": mood_delta,
            "stress_delta": stress_delta,
            "overall_avg_mood": overall_avg_mood if all_entries else None,
            "overall_avg_stress": overall_avg_stress if all_entries else None,
            "breathing_sessions": len(breathing_sessions),
            "breathing_minutes": total_breathing_minutes,
        },
        "trend": trend,
        "mood_distribution": mood_distribution,
        "top_triggers": top_triggers,
        "top_coping": top_coping,
        "weekday_pattern": weekday_pattern,
        "sleep_analysis": {
            "count": len(sleep_entries),
            "stress_correlation": sleep_stress_corr,
            "mood_correlation": sleep_mood_corr,
            "points": sleep_points,
        },
        "insights": insights,
    }


def compute_calendar_month(db: Database, year: int, month: int) -> dict[str, Any]:
    """Return per-day aggregates for a given calendar month (YYYY-MM)."""
    start = date(year, month, 1)
    if month == 12:
        end = date(year + 1, 1, 1) - timedelta(days=1)
    else:
        end = date(year, month + 1, 1) - timedelta(days=1)

    entries = db.list_entries(start_date=start.isoformat(), end_date=end.isoformat(), limit=500)
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for entry in entries:
        grouped[entry["entry_date"]].append(entry)

    days_map: dict[str, dict[str, Any]] = {}
    for ds, items in grouped.items():
        days_map[ds] = {
            "date": ds,
            "count": len(items),
            "avg_mood": _avg([float(i["mood_score"]) for i in items]),
            "avg_stress": _avg([float(i["stress_level"]) for i in items]),
            "entries": items,
        }

    return {
        "year": year,
        "month": month,
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "days": days_map,
        "total_entries": len(entries),
    }
