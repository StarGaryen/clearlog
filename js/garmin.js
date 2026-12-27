// Offline Garmin Connect Heart Rate parser (CSV & JSON) + optional sample HR generator.
// Zero dependencies — runs 100% locally in the browser.

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_BPM = 30;
const MAX_BPM = 240;

function pad2(n) {
  return String(n).padStart(2, '0');
}

function localDateKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function validBpm(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const r = Math.round(n);
  return r >= MIN_BPM && r <= MAX_BPM ? r : null;
}

function parseTimestamp(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number' && Number.isFinite(val)) {
    // Handle Unix seconds vs milliseconds
    if (val > 1e11) return Math.round(val);
    if (val > 1e9) return Math.round(val * 1000);
    return null;
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d{10,13}$/.test(s)) {
    const num = Number(s);
    return num > 1e11 ? num : num * 1000;
  }
  // Normalize "YYYY-MM-DD HH:MM:SS" -> "YYYY-MM-DDTHH:MM:SS" for local parsing
  const isoLike = s.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})/, '$1T$2');
  const parsed = Date.parse(isoLike);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseDateKey(val) {
  if (!val) return null;
  const s = String(val).trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  const ts = Date.parse(s);
  return Number.isFinite(ts) ? localDateKey(ts) : null;
}

function parseCsvRow(line, delim) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function detectDelimiter(line) {
  const counts = [
    [',', (line.match(/,/g) || []).length],
    [';', (line.match(/;/g) || []).length],
    ['\t', (line.match(/\t/g) || []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ',';
}

function mergeDailyFromSamples(sampleMap, dailyMap) {
  const groups = new Map();
  for (const s of sampleMap.values()) {
    const dk = localDateKey(s.ts);
    let g = groups.get(dk);
    if (!g) {
      g = { sum: 0, count: 0, min: s.bpm, max: s.bpm };
      groups.set(dk, g);
    }
    g.sum += s.bpm;
    g.count++;
    if (s.bpm < g.min) g.min = s.bpm;
    if (s.bpm > g.max) g.max = s.bpm;
  }

  for (const [dk, g] of groups.entries()) {
    const prev = dailyMap.get(dk) || { dateKey: dk, restingHr: null, minHr: null, maxHr: null, avgHr: null };
    dailyMap.set(dk, {
      dateKey: dk,
      restingHr: prev.restingHr ?? null,
      minHr: prev.minHr ?? g.min,
      maxHr: prev.maxHr ?? g.max,
      avgHr: Math.round(g.sum / g.count),
      isSample: Boolean(prev.isSample),
    });
  }
}

function ingestJsonObject(obj, sampleMap, dailyMap) {
  if (!obj || typeof obj !== 'object') return;

  // 1. Garmin daily heart rate JSON: { calendarDate, restingHeartRate, minHeartRate, maxHeartRate, heartRateValues: [[ts, bpm], ...] }
  const dk = parseDateKey(obj.calendarDate || obj.date || obj.day || obj.summaryDate);
  const rhr = validBpm(obj.restingHeartRate ?? obj.restingHr ?? obj.rhr ?? obj.restingHeartRateInBeatsPerMinute);
  const minHr = validBpm(obj.minHeartRate ?? obj.minHr ?? obj.minHeartRateInBeatsPerMinute);
  const maxHr = validBpm(obj.maxHeartRate ?? obj.maxHr ?? obj.maxHeartRateInBeatsPerMinute);
  const avgHr = validBpm(obj.avgHeartRate ?? obj.avgHr ?? obj.averageHeartRate);

  if (dk && (rhr || minHr || maxHr || avgHr)) {
    const prev = dailyMap.get(dk) || { dateKey: dk, restingHr: null, minHr: null, maxHr: null, avgHr: null };
    dailyMap.set(dk, {
      dateKey: dk,
      restingHr: rhr ?? prev.restingHr,
      minHr: minHr ?? prev.minHr,
      maxHr: maxHr ?? prev.maxHr,
      avgHr: avgHr ?? prev.avgHr,
    });
  }

  // 2. Garmin heartRateValues: [[epochMs, bpm], ...]
  if (Array.isArray(obj.heartRateValues)) {
    for (const pair of obj.heartRateValues) {
      if (Array.isArray(pair) && pair.length >= 2) {
        const ts = parseTimestamp(pair[0]);
        const bpm = validBpm(pair[1]);
        if (ts && bpm) sampleMap.set(ts, { ts, bpm });
      }
    }
  }

  // 3. Generic sample object: { timestamp/ts/time/dateTime, bpm/hr/heartRate/value }
  const tsDirect = parseTimestamp(obj.timestamp ?? obj.ts ?? obj.dateTime ?? obj.startTimeGMT ?? obj.startTimeLocal ?? obj.time);
  const bpmDirect = validBpm(obj.bpm ?? obj.hr ?? obj.heartRate ?? obj.heart_rate ?? obj.value);
  if (tsDirect && bpmDirect) {
    sampleMap.set(tsDirect, { ts: tsDirect, bpm: bpmDirect });
  }

  // 4. Nested ClearLog backup or wrapper arrays
  if (Array.isArray(obj.hrSamples)) {
    for (const s of obj.hrSamples) ingestJsonObject(s, sampleMap, dailyMap);
  }
  if (Array.isArray(obj.hrDaily)) {
    for (const d of obj.hrDaily) {
      const k = parseDateKey(d.dateKey || d.date);
      if (k) {
        dailyMap.set(k, {
          dateKey: k,
          restingHr: validBpm(d.restingHr),
          minHr: validBpm(d.minHr),
          maxHr: validBpm(d.maxHr),
          avgHr: validBpm(d.avgHr),
        });
      }
    }
  }
  if (Array.isArray(obj.data)) {
    for (const item of obj.data) ingestJsonObject(item, sampleMap, dailyMap);
  }
  if (Array.isArray(obj.heartRate)) {
    for (const item of obj.heartRate) ingestJsonObject(item, sampleMap, dailyMap);
  }
  if (Array.isArray(obj.days)) {
    for (const item of obj.days) ingestJsonObject(item, sampleMap, dailyMap);
  }
}

function parseJson(text) {
  const parsed = JSON.parse(text);
  const sampleMap = new Map();
  const dailyMap = new Map();

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (Array.isArray(item) && item.length >= 2) {
        const ts = parseTimestamp(item[0]);
        const bpm = validBpm(item[1]);
        if (ts && bpm) sampleMap.set(ts, { ts, bpm });
      } else {
        ingestJsonObject(item, sampleMap, dailyMap);
      }
    }
  } else {
    ingestJsonObject(parsed, sampleMap, dailyMap);
  }

  mergeDailyFromSamples(sampleMap, dailyMap);
  return {
    format: 'JSON',
    samples: Array.from(sampleMap.values()).sort((a, b) => a.ts - b.ts),
    daily: Array.from(dailyMap.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
  };
}

function parseCsv(text) {
  const rawLines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (rawLines.length < 2) {
    throw new Error('CSV file needs a header row and at least one data row.');
  }

  const delim = detectDelimiter(rawLines[0]);
  const headers = parseCsvRow(rawLines[0], delim).map((h) => h.toLowerCase().trim());

  const findIdx = (patterns) => headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const tsIdx = findIdx([/^timestamp/, /^datetime/, /timestamp/, /datetime/]);
  const dateIdx = findIdx([/^date$/, /calendar.*date/, /^day$/, /date/]);
  const timeIdx = findIdx([/^time$/, /local.*time/, /time/]);
  const rhrIdx = findIdx([/resting/, /\brhr\b/]);
  const minIdx = findIdx([/\bmin\b/, /minimum/, /min.*hr/, /low/]);
  const maxIdx = findIdx([/\bmax\b/, /maximum/, /max.*hr/, /high/]);
  const avgIdx = findIdx([/\bavg\b/, /average/, /mean/]);
  const bpmIdx = findIdx([/\bbpm\b/, /^hr$/, /heart[\s_-]*rate/, /pulse/]);

  const isSummaryMode = rhrIdx !== -1 || (minIdx !== -1 && maxIdx !== -1 && tsIdx === -1 && timeIdx === -1);
  const sampleMap = new Map();
  const dailyMap = new Map();

  for (let i = 1; i < rawLines.length; i++) {
    const row = parseCsvRow(rawLines[i], delim);
    if (row.length < 2) continue;

    if (isSummaryMode) {
      const dk = parseDateKey(dateIdx !== -1 ? row[dateIdx] : row[0]);
      if (!dk) continue;
      const rhr = rhrIdx !== -1 ? validBpm(row[rhrIdx]) : null;
      const minHr = minIdx !== -1 ? validBpm(row[minIdx]) : null;
      const maxHr = maxIdx !== -1 ? validBpm(row[maxIdx]) : null;
      const avgHr = avgIdx !== -1 ? validBpm(row[avgIdx]) : bpmIdx !== -1 ? validBpm(row[bpmIdx]) : null;
      if (rhr || minHr || maxHr || avgHr) {
        dailyMap.set(dk, { dateKey: dk, restingHr: rhr, minHr, maxHr, avgHr });
      }
      continue;
    }

    // Timestamped HR samples
    let ts = null;
    if (tsIdx !== -1) {
      ts = parseTimestamp(row[tsIdx]);
    } else if (dateIdx !== -1 && timeIdx !== -1 && dateIdx !== timeIdx) {
      ts = parseTimestamp(`${row[dateIdx]} ${row[timeIdx]}`);
    } else if (dateIdx !== -1) {
      ts = parseTimestamp(row[dateIdx]);
    } else if (timeIdx !== -1) {
      // Fallback: date omitted — skip ambiguous rows
      continue;
    } else {
      ts = parseTimestamp(row[0]);
    }

    const bpmCol = bpmIdx !== -1 ? bpmIdx : avgIdx !== -1 ? avgIdx : row.length >= 2 ? 1 : -1;
    const bpm = bpmCol !== -1 ? validBpm(row[bpmCol]) : null;
    if (ts && bpm) {
      sampleMap.set(ts, { ts, bpm });
    }
  }

  mergeDailyFromSamples(sampleMap, dailyMap);
  return {
    format: 'CSV',
    samples: Array.from(sampleMap.values()).sort((a, b) => a.ts - b.ts),
    daily: Array.from(dailyMap.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
  };
}

export function parseGarminHeartRateFile(text, filename = '') {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('File is empty.');

  const lower = String(filename || '').toLowerCase();
  const looksJson = lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[');
  const result = looksJson ? parseJson(trimmed) : parseCsv(trimmed);

  if (!result.samples.length && !result.daily.length) {
    throw new Error(
      'No valid heart rate readings found. Expected Garmin HR JSON (heartRateValues / restingHeartRate) or CSV with date/time and bpm/resting columns.'
    );
  }
  return result;
}

// Optional realistic 30-day Garmin-like HR dataset correlated with sample events.
function seededRand(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function generateSampleHeartRate(events = [], now = Date.now()) {
  const rand = seededRand(8842);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const todayStart = today.getTime();

  const smokes = events.filter((e) => e.type === 'smoke').map((e) => e.timestamp);
  const cravings = events.filter((e) => e.type === 'craving').map((e) => e.timestamp);

  const samples = [];
  const daily = [];

  // 10-minute spacing over 30 days keeps sample dataset fast & compact (~4,200 points)
  for (let d = 29; d >= 0; d--) {
    const dayStart = todayStart - d * DAY_MS;
    const progress = (29 - d) / 29; // gradual resting HR improvement as sample smoking drops
    const baseResting = Math.round(67 - progress * 5 + (rand() - 0.5) * 2);
    let minHr = 240;
    let maxHr = 0;
    let sum = 0;
    let count = 0;

    for (let min = 0; min < 1440; min += 10) {
      const ts = dayStart + min * 60000;
      if (ts > now) break;
      const hour = min / 60;
      // Natural circadian HR wave (lowest around 3-4 AM, higher midday/afternoon)
      const circadian = hour < 6 ? -3 + hour * 0.5 : 8 + Math.sin(((hour - 8) / 14) * Math.PI) * 11;
      let bpm = baseResting + circadian + (rand() - 0.5) * 7;

      // Subtle bump around cravings and stronger bump right after smoking
      for (const sTs of smokes) {
        const diffMin = (ts - sTs) / 60000;
        if (diffMin >= 0 && diffMin <= 25) {
          bpm += 11 * (1 - diffMin / 30);
        }
      }
      for (const cTs of cravings) {
        const diffMin = (ts - cTs) / 60000;
        if (diffMin >= -10 && diffMin <= 15) {
          bpm += 5 * (1 - Math.abs(diffMin) / 20);
        }
      }

      const r = Math.max(46, Math.min(165, Math.round(bpm)));
      samples.push({ ts, bpm: r, isSample: true });
      sum += r;
      count++;
      if (r < minHr) minHr = r;
      if (r > maxHr) maxHr = r;
    }

    if (count > 0) {
      daily.push({
        dateKey: localDateKey(dayStart),
        restingHr: baseResting,
        minHr,
        maxHr,
        avgHr: Math.round(sum / count),
        isSample: true,
      });
    }
  }

  return { samples, daily };
}
