// Pure analytics & time-series aggregation helpers (local timezone aware).

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const TRIGGERS = [
  'Coffee',
  'Stress',
  'After meal',
  'Work break',
  'Boredom',
  'Social',
  'Driving',
  'Waking up',
];

export function startOfLocalDay(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function toLocalDateKey(ts) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseLocalDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

export function toDateInputValue(ts) {
  return toLocalDateKey(ts);
}

export function toTimeInputValue(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function combineDateAndTime(dateStr, timeStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '00:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0).getTime();
}

export function formatTime(ts, use24h = false) {
  const d = new Date(ts);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  if (use24h) return `${String(h).padStart(2, '0')}:${m}`;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${m} ${period}`;
}

export function formatHourLabel(hour, use24h = false) {
  if (use24h) return `${String(hour).padStart(2, '0')}`;
  if (hour === 0) return '12a';
  if (hour === 12) return '12p';
  return hour < 12 ? `${hour}a` : `${hour - 12}p`;
}

export function formatHourRange(hour, use24h = false) {
  const next = (hour + 1) % 24;
  if (use24h) {
    return `${String(hour).padStart(2, '0')}:00–${String(next).padStart(2, '0')}:00`;
  }
  const f = (h) => (h === 0 ? '12 AM' : h === 12 ? '12 PM' : h < 12 ? `${h} AM` : `${h - 12} PM`);
  return `${f(hour)} – ${f(next)}`;
}

export function formatDayHeading(dateKey, now = Date.now()) {
  const todayKey = toLocalDateKey(now);
  const yestKey = toLocalDateKey(startOfLocalDay(now) - DAY_MS);
  if (dateKey === todayKey) return 'Today';
  if (dateKey === yestKey) return 'Yesterday';
  const d = parseLocalDateKey(dateKey);
  const weekday = d.toLocaleDateString(undefined, { weekday: 'short' });
  const month = MONTH_NAMES[d.getMonth()];
  return `${weekday}, ${month} ${d.getDate()}`;
}

export function formatShortDate(dateKey) {
  const d = parseLocalDateKey(dateKey);
  return `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined || ms < 0) return '—';
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return '< 1m';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  if (hrs < 48) return remM > 0 ? `${hrs}h ${remM}m` : `${hrs}h`;
  const days = Math.floor(hrs / 24);
  const remH = hrs % 24;
  return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
}

export function filterEventsByDays(events, days, now = Date.now()) {
  if (!days || days <= 0) return events.slice();
  const start = startOfLocalDay(now) - (days - 1) * DAY_MS;
  return events.filter((e) => e.timestamp >= start && e.timestamp <= now + 60 * 60 * 1000);
}

export function computeTodayStats(events, now = Date.now()) {
  const todayKey = toLocalDateKey(now);
  const yestKey = toLocalDateKey(startOfLocalDay(now) - DAY_MS);
  let cravingsToday = 0;
  let smokesToday = 0;
  let cravingsYesterday = 0;
  let smokesYesterday = 0;
  let lastCraving = null;
  let lastSmoke = null;
  let intensitySum = 0;
  let intensityCount = 0;

  for (const e of events) {
    if (e.timestamp <= now + 60000) {
      if (e.type === 'craving' && (!lastCraving || e.timestamp > lastCraving.timestamp)) {
        lastCraving = e;
      }
      if (e.type === 'smoke' && (!lastSmoke || e.timestamp > lastSmoke.timestamp)) {
        lastSmoke = e;
      }
    }
    const key = toLocalDateKey(e.timestamp);
    if (key === todayKey) {
      if (e.type === 'craving') {
        cravingsToday++;
        if (e.intensity) {
          intensitySum += e.intensity;
          intensityCount++;
        }
      } else {
        smokesToday++;
      }
    } else if (key === yestKey) {
      if (e.type === 'craving') cravingsYesterday++;
      else smokesYesterday++;
    }
  }

  return {
    cravingsToday,
    smokesToday,
    cravingsYesterday,
    smokesYesterday,
    lastCraving,
    lastSmoke,
    sinceLastSmokeMs: lastSmoke ? Math.max(0, now - lastSmoke.timestamp) : null,
    sinceLastCravingMs: lastCraving ? Math.max(0, now - lastCraving.timestamp) : null,
    avgCravingIntensityToday: intensityCount ? intensitySum / intensityCount : null,
    todayKey,
  };
}

export function getActiveDaySpan(events, days, now = Date.now()) {
  if (days && days > 0) {
    const filtered = filterEventsByDays(events, days, now);
    if (!filtered.length) return days;
    const uniqueDays = new Set(filtered.map((e) => toLocalDateKey(e.timestamp)));
    return Math.max(1, Math.min(days, uniqueDays.size));
  }
  if (!events.length) return 1;
  const earliest = Math.min(...events.map((e) => e.timestamp));
  const span = Math.floor((startOfLocalDay(now) - startOfLocalDay(earliest)) / DAY_MS) + 1;
  return Math.max(1, span);
}

export function computeHourlyDistribution(events, days, now = Date.now()) {
  const filtered = filterEventsByDays(events, days, now);
  const daySpan = getActiveDaySpan(events, days, now);
  const buckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    cravings: 0,
    smokes: 0,
    avgCravings: 0,
    avgSmokes: 0,
  }));

  for (const e of filtered) {
    const h = new Date(e.timestamp).getHours();
    if (e.type === 'craving') buckets[h].cravings++;
    else buckets[h].smokes++;
  }

  let peakCravingHour = null;
  let peakSmokeHour = null;
  for (const b of buckets) {
    b.avgCravings = b.cravings / daySpan;
    b.avgSmokes = b.smokes / daySpan;
    if (b.cravings > 0 && (peakCravingHour === null || b.cravings > buckets[peakCravingHour].cravings)) {
      peakCravingHour = b.hour;
    }
    if (b.smokes > 0 && (peakSmokeHour === null || b.smokes > buckets[peakSmokeHour].smokes)) {
      peakSmokeHour = b.hour;
    }
  }

  return {
    buckets,
    totalEvents: filtered.length,
    totalCravings: filtered.filter((e) => e.type === 'craving').length,
    totalSmokes: filtered.filter((e) => e.type === 'smoke').length,
    daySpan,
    peakCravingHour,
    peakSmokeHour,
  };
}

export function computeTimeBlockDistribution(events, days, now = Date.now()) {
  const filtered = filterEventsByDays(events, days, now);
  const blocks = [
    { key: 'morning', label: 'Morning', range: '5–11 AM', hours: [5, 6, 7, 8, 9, 10], cravings: 0, smokes: 0 },
    { key: 'midday', label: 'Midday', range: '11 AM–2 PM', hours: [11, 12, 13], cravings: 0, smokes: 0 },
    { key: 'afternoon', label: 'Afternoon', range: '2–6 PM', hours: [14, 15, 16, 17], cravings: 0, smokes: 0 },
    { key: 'evening', label: 'Evening', range: '6–10 PM', hours: [18, 19, 20, 21], cravings: 0, smokes: 0 },
    { key: 'night', label: 'Night', range: '10 PM–5 AM', hours: [22, 23, 0, 1, 2, 3, 4], cravings: 0, smokes: 0 },
  ];
  const hourToIdx = new Map();
  blocks.forEach((b, i) => b.hours.forEach((h) => hourToIdx.set(h, i)));

  for (const e of filtered) {
    const idx = hourToIdx.get(new Date(e.timestamp).getHours());
    if (e.type === 'craving') blocks[idx].cravings++;
    else blocks[idx].smokes++;
  }
  return { blocks, totalEvents: filtered.length };
}

export function computeDailyTrend(events, days = 30, now = Date.now()) {
  const todayStart = startOfLocalDay(now);
  let numDays = days;
  if (!numDays || numDays <= 0) {
    if (!events.length) {
      numDays = 14;
    } else {
      const earliest = Math.min(...events.map((e) => startOfLocalDay(e.timestamp)));
      numDays = Math.max(7, Math.floor((todayStart - earliest) / DAY_MS) + 1);
    }
  }

  const startTs = todayStart - (numDays - 1) * DAY_MS;
  const counts = new Map();
  for (const e of events) {
    const key = toLocalDateKey(e.timestamp);
    let rec = counts.get(key);
    if (!rec) {
      rec = { cravings: 0, smokes: 0 };
      counts.set(key, rec);
    }
    if (e.type === 'craving') rec.cravings++;
    else rec.smokes++;
  }

  const points = [];
  for (let i = 0; i < numDays; i++) {
    const ts = startTs + i * DAY_MS;
    const key = toLocalDateKey(ts);
    const rec = counts.get(key) || { cravings: 0, smokes: 0 };
    const d = new Date(ts);
    points.push({
      dateKey: key,
      ts,
      shortLabel: numDays <= 14 ? `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${d.getDate()}` : `${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`,
      axisLabel: numDays <= 7 ? d.toLocaleDateString(undefined, { weekday: 'short' }) : `${d.getMonth() + 1}/${d.getDate()}`,
      cravings: rec.cravings,
      smokes: rec.smokes,
      cravingMA: 0,
      smokeMA: 0,
    });
  }

  // Trailing moving average window (3d for 7d range, 7d otherwise)
  const windowSize = numDays <= 10 ? 3 : 7;
  for (let i = 0; i < points.length; i++) {
    const from = Math.max(0, i - windowSize + 1);
    const slice = points.slice(from, i + 1);
    points[i].cravingMA = slice.reduce((s, p) => s + p.cravings, 0) / slice.length;
    points[i].smokeMA = slice.reduce((s, p) => s + p.smokes, 0) / slice.length;
  }

  // Compare current window vs immediately preceding equal window
  const currCravings = points.reduce((s, p) => s + p.cravings, 0);
  const currSmokes = points.reduce((s, p) => s + p.smokes, 0);
  const prevStart = startTs - numDays * DAY_MS;
  let prevCravings = 0;
  let prevSmokes = 0;
  for (const e of events) {
    if (e.timestamp >= prevStart && e.timestamp < startTs) {
      if (e.type === 'craving') prevCravings++;
      else prevSmokes++;
    }
  }

  const pct = (curr, prev) => {
    if (prev === 0) return curr === 0 ? 0 : null;
    return Math.round(((curr - prev) / prev) * 100);
  };

  return {
    points,
    numDays,
    windowSize,
    currCravings,
    currSmokes,
    prevCravings,
    prevSmokes,
    cravingAvgPerDay: currCravings / numDays,
    smokeAvgPerDay: currSmokes / numDays,
    cravingDeltaPct: pct(currCravings, prevCravings),
    smokeDeltaPct: pct(currSmokes, prevSmokes),
    hasPrevData: prevCravings + prevSmokes > 0,
  };
}

export function computeWeekdayDistribution(events, days, now = Date.now()) {
  const filtered = filterEventsByDays(events, days, now);
  const buckets = WEEKDAY_NAMES.map((label, idx) => ({ idx, label, cravings: 0, smokes: 0 }));
  for (const e of filtered) {
    const jsDay = new Date(e.timestamp).getDay(); // 0=Sun..6=Sat
    const monIdx = (jsDay + 6) % 7; // 0=Mon..6=Sun
    if (e.type === 'craving') buckets[monIdx].cravings++;
    else buckets[monIdx].smokes++;
  }
  return buckets;
}

export function computeTriggerStats(events, days, now = Date.now()) {
  const filtered = filterEventsByDays(events, days, now);
  const map = new Map();
  for (const e of filtered) {
    if (!e.trigger) continue;
    let rec = map.get(e.trigger);
    if (!rec) {
      rec = { trigger: e.trigger, cravings: 0, smokes: 0, total: 0 };
      map.set(e.trigger, rec);
    }
    if (e.type === 'craving') rec.cravings++;
    else rec.smokes++;
    rec.total++;
  }
  return Array.from(map.values()).sort((a, b) => b.total - a.total).slice(0, 7);
}

export function computeGapAndSummaryStats(events, now = Date.now()) {
  const smokes = events
    .filter((e) => e.type === 'smoke' && e.timestamp <= now + 60000)
    .sort((a, b) => a.timestamp - b.timestamp);
  const cravings = events.filter((e) => e.type === 'craving' && e.intensity);

  let longestGapMs = null;
  let totalGapMs = 0;
  let gapCount = 0;
  for (let i = 1; i < smokes.length; i++) {
    const gap = smokes[i].timestamp - smokes[i - 1].timestamp;
    if (gap > 0) {
      totalGapMs += gap;
      gapCount++;
      if (longestGapMs === null || gap > longestGapMs) longestGapMs = gap;
    }
  }
  // Include current ongoing smoke-free streak if longer
  if (smokes.length > 0) {
    const ongoing = Math.max(0, now - smokes[smokes.length - 1].timestamp);
    if (longestGapMs === null || ongoing > longestGapMs) longestGapMs = ongoing;
  }

  const avgIntensity = cravings.length
    ? cravings.reduce((s, e) => s + e.intensity, 0) / cravings.length
    : null;

  return {
    longestSmokeFreeMs: longestGapMs,
    avgGapBetweenSmokesMs: gapCount ? totalGapMs / gapCount : null,
    avgCravingIntensity: avgIntensity,
    totalCravings: events.filter((e) => e.type === 'craving').length,
    totalSmokes: events.filter((e) => e.type === 'smoke').length,
  };
}
