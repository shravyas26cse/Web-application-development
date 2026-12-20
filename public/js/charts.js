import { escapeHtml } from "./ui.js";

function showTooltip(event, html) {
  const tip = document.getElementById("chartTooltip");
  if (!tip) return;
  tip.innerHTML = html;
  tip.hidden = false;
  const x = Math.min(window.innerWidth - 220, event.clientX + 14);
  const y = Math.max(12, event.clientY - 12);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function hideTooltip() {
  const tip = document.getElementById("chartTooltip");
  if (tip) tip.hidden = true;
}

/**
 * Dual-series line/area chart plotting Mood (1-5 scaled onto 0-100%) and Stress (1-10).
 */
export function renderTrendChart(container, trend) {
  const points = (trend || []).filter((p) => p.count > 0);
  if (points.length === 0) {
    container.innerHTML = `<div class="empty-state" style="padding:28px 12px;"><p>Add an entry to see your mood and stress curve evolve over time.</p></div>`;
    return;
  }

  const width = 640;
  const height = 240;
  const pad = { top: 20, right: 24, bottom: 34, left: 34 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const total = trend.length;
  const xFor = (idx) => (total <= 1 ? pad.left + innerW / 2 : pad.left + (idx / (total - 1)) * innerW);
  const yMood = (val) => pad.top + innerH - ((val - 1) / 4) * innerH; // 1..5 -> 0..1
  const yStress = (val) => pad.top + innerH - ((val - 1) / 9) * innerH; // 1..10 -> 0..1

  const moodCoords = [];
  const stressCoords = [];
  trend.forEach((d, idx) => {
    if (d.mood !== null) moodCoords.push({ x: xFor(idx), y: yMood(d.mood), d });
    if (d.stress !== null) stressCoords.push({ x: xFor(idx), y: yStress(d.stress), d });
  });

  const makePath = (coords) =>
    coords.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(" ");

  const makeArea = (coords) => {
    if (coords.length < 2) return "";
    const baseY = pad.top + innerH;
    return `${makePath(coords)} L${coords[coords.length - 1].x.toFixed(1)},${baseY} L${coords[0].x.toFixed(1)},${baseY} Z`;
  };

  // Horizontal grid lines (0%, 25%, 50%, 75%, 100%)
  const gridLines = [0, 0.25, 0.5, 0.75, 1]
    .map((ratio) => {
      const y = pad.top + innerH - ratio * innerH;
      const moodTick = Math.round(1 + ratio * 4);
      return `
        <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="${ratio === 0 ? "" : "3,4"}" />
        <text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--text-muted)" font-size="10">${moodTick}</text>
      `;
    })
    .join("");

  const labelStep = Math.max(1, Math.floor(total / 6));
  const xLabels = trend
    .map((d, idx) => {
      if (idx % labelStep !== 0 && idx !== total - 1) return "";
      return `<text x="${xFor(idx).toFixed(1)}" y="${height - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="10">${escapeHtml(d.label)}</text>`;
    })
    .join("");

  const moodCircles = moodCoords
    .map(
      (pt) =>
        `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="4.2" fill="var(--accent)" stroke="var(--bg-surface)" stroke-width="1.8" class="chart-dot" data-date="${escapeHtml(pt.d.label)}" data-mood="${pt.d.mood}" data-stress="${pt.d.stress}" data-count="${pt.d.count}" />`
    )
    .join("");

  const stressCircles = stressCoords
    .map(
      (pt) =>
        `<circle cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="3.8" fill="var(--stress)" stroke="var(--bg-surface)" stroke-width="1.8" class="chart-dot" data-date="${escapeHtml(pt.d.label)}" data-mood="${pt.d.mood}" data-stress="${pt.d.stress}" data-count="${pt.d.count}" />`
    )
    .join("");

  container.innerHTML = `
    <div class="chart-legend">
      <span><span class="legend-dot" style="background:var(--accent)"></span>Mood (1–5)</span>
      <span><span class="legend-dot" style="background:var(--stress)"></span>Stress (1–10 scaled)</span>
    </div>
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Mood and stress trend chart">
      <defs>
        <linearGradient id="moodAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.22" />
          <stop offset="100%" stop-color="var(--accent)" stop-opacity="0" />
        </linearGradient>
      </defs>
      ${gridLines}
      ${xLabels}
      ${moodCoords.length >= 2 ? `<path d="${makeArea(moodCoords)}" fill="url(#moodAreaGrad)" />` : ""}
      ${stressCoords.length >= 2 ? `<path d="${makePath(stressCoords)}" fill="none" stroke="var(--stress)" stroke-width="2.2" stroke-dasharray="5,4" stroke-linejoin="round" stroke-linecap="round" />` : ""}
      ${moodCoords.length >= 2 ? `<path d="${makePath(moodCoords)}" fill="none" stroke="var(--accent)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />` : ""}
      ${moodCircles}
      ${stressCircles}
    </svg>
  `;

  container.querySelectorAll(".chart-dot").forEach((dot) => {
    dot.addEventListener("mouseenter", (e) => {
      const { date, mood, stress, count } = dot.dataset;
      showTooltip(
        e,
        `<strong>${escapeHtml(date)}</strong><br/>Mood: ${escapeHtml(mood)} / 5<br/>Stress: ${escapeHtml(stress)} / 10<br/>Entries: ${escapeHtml(count)}`
      );
    });
    dot.addEventListener("mousemove", (e) => {
      const { date, mood, stress, count } = dot.dataset;
      showTooltip(
        e,
        `<strong>${escapeHtml(date)}</strong><br/>Mood: ${escapeHtml(mood)} / 5<br/>Stress: ${escapeHtml(stress)} / 10<br/>Entries: ${escapeHtml(count)}`
      );
    });
    dot.addEventListener("mouseleave", hideTooltip);
  });
}

/**
 * Day-of-week bar chart showing average mood vs average stress.
 */
export function renderWeekdayChart(container, weekdayData) {
  const hasAny = (weekdayData || []).some((d) => d.count > 0);
  if (!hasAny) {
    container.innerHTML = `<div class="empty-state" style="padding:24px 8px;"><p>Not enough entries yet to detect weekly rhythms.</p></div>`;
    return;
  }

  const width = 460;
  const height = 200;
  const pad = { top: 18, right: 16, bottom: 28, left: 26 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const slotW = innerW / 7;
  const barW = Math.min(18, slotW * 0.3);

  const bars = weekdayData
    .map((d, idx) => {
      const cx = pad.left + idx * slotW + slotW / 2;
      const moodH = d.avg_mood ? (d.avg_mood / 5) * innerH : 0;
      const stressH = d.avg_stress ? (d.avg_stress / 10) * innerH : 0;
      return `
        <g class="weekday-group" data-day="${escapeHtml(d.day)}" data-mood="${d.avg_mood ?? "—"}" data-stress="${d.avg_stress ?? "—"}" data-count="${d.count}">
          <rect x="${(cx - barW - 2).toFixed(1)}" y="${(pad.top + innerH - moodH).toFixed(1)}" width="${barW}" height="${moodH.toFixed(1)}" rx="4" fill="var(--accent)" opacity="${d.count ? 0.92 : 0.15}" />
          <rect x="${(cx + 2).toFixed(1)}" y="${(pad.top + innerH - stressH).toFixed(1)}" width="${barW}" height="${stressH.toFixed(1)}" rx="4" fill="var(--stress)" opacity="${d.count ? 0.9 : 0.15}" />
          <text x="${cx.toFixed(1)}" y="${height - 8}" text-anchor="middle" fill="var(--text-muted)" font-size="11">${escapeHtml(d.day)}</text>
        </g>
      `;
    })
    .join("");

  container.innerHTML = `
    <div class="chart-legend">
      <span><span class="legend-dot" style="background:var(--accent)"></span>Avg Mood</span>
      <span><span class="legend-dot" style="background:var(--stress)"></span>Avg Stress</span>
    </div>
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Day of week mood and stress chart">
      <line x1="${pad.left}" y1="${pad.top + innerH}" x2="${width - pad.right}" y2="${pad.top + innerH}" stroke="var(--border)" />
      ${bars}
    </svg>
  `;

  container.querySelectorAll(".weekday-group").forEach((g) => {
    g.addEventListener("mousemove", (e) => {
      const { day, mood, stress, count } = g.dataset;
      showTooltip(
        e,
        `<strong>${escapeHtml(day)}</strong> (${escapeHtml(count)} entries)<br/>Avg Mood: ${escapeHtml(mood)} / 5<br/>Avg Stress: ${escapeHtml(stress)} / 10`
      );
    });
    g.addEventListener("mouseleave", hideTooltip);
  });
}

/**
 * Scatter plot for Sleep Hours vs Stress Level.
 */
export function renderSleepScatter(container, sleepAnalysis) {
  const points = (sleepAnalysis && sleepAnalysis.points) || [];
  if (points.length < 2) {
    container.innerHTML = `<div class="empty-state" style="padding:24px 8px;"><p>Log sleep hours on at least 2 entries to visualize the sleep-stress relationship.</p></div>`;
    return;
  }

  const width = 460;
  const height = 200;
  const pad = { top: 18, right: 20, bottom: 32, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const minS = Math.max(2, Math.floor(Math.min(...points.map((p) => p.sleep)) - 0.5));
  const maxS = Math.min(12, Math.ceil(Math.max(...points.map((p) => p.sleep)) + 0.5));
  const span = Math.max(2, maxS - minS);

  const xFor = (s) => pad.left + ((s - minS) / span) * innerW;
  const yFor = (st) => pad.top + innerH - ((st - 1) / 9) * innerH;

  const dots = points
    .map(
      (p) =>
        `<circle cx="${xFor(p.sleep).toFixed(1)}" cy="${yFor(p.stress).toFixed(1)}" r="5.5" fill="var(--mood-${p.mood})" fill-opacity="0.88" stroke="var(--bg-surface)" stroke-width="1.5" class="sleep-dot" data-date="${escapeHtml(p.date)}" data-sleep="${p.sleep}" data-stress="${p.stress}" data-mood="${p.mood}" />`
    )
    .join("");

  const corr = sleepAnalysis.stress_correlation;
  const corrText =
    corr === null || corr === undefined
      ? "Need more varied entries to calculate correlation."
      : `Sleep vs. stress correlation: r = ${corr > 0 ? "+" : ""}${corr.toFixed(2)}`;

  container.innerHTML = `
    <p class="card-sub" style="margin-bottom:8px;">${escapeHtml(corrText)}</p>
    <svg viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Sleep hours versus stress scatter plot">
      <line x1="${pad.left}" y1="${pad.top + innerH}" x2="${width - pad.right}" y2="${pad.top + innerH}" stroke="var(--border)" />
      <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + innerH}" stroke="var(--border)" />
      <text x="${pad.left}" y="${height - 8}" fill="var(--text-muted)" font-size="10">${minS}h sleep</text>
      <text x="${width - pad.right}" y="${height - 8}" text-anchor="end" fill="var(--text-muted)" font-size="10">${maxS}h sleep</text>
      <text x="${pad.left - 8}" y="${pad.top + 8}" text-anchor="end" fill="var(--text-muted)" font-size="10">10</text>
      <text x="${pad.left - 8}" y="${pad.top + innerH + 4}" text-anchor="end" fill="var(--text-muted)" font-size="10">1</text>
      ${dots}
    </svg>
  `;

  container.querySelectorAll(".sleep-dot").forEach((dot) => {
    dot.addEventListener("mousemove", (e) => {
      const { date, sleep, stress, mood } = dot.dataset;
      showTooltip(
        e,
        `<strong>${escapeHtml(date)}</strong><br/>Sleep: ${escapeHtml(sleep)} hrs<br/>Stress: ${escapeHtml(stress)} / 10<br/>Mood: ${escapeHtml(mood)} / 5`
      );
    });
    dot.addEventListener("mouseleave", hideTooltip);
  });
}
