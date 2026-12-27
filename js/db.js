// Local-first persistence using IndexedDB with localStorage fallback.

const DB_NAME = 'clearlog_db';
const DB_VERSION = 2;
const STORE_EVENTS = 'events';
const STORE_SETTINGS = 'settings';
const STORE_HR_SAMPLES = 'hr_samples';
const STORE_HR_DAILY = 'hr_daily';
const LS_EVENTS_KEY = 'clearlog_events_v1';
const LS_SETTINGS_KEY = 'clearlog_settings_v1';
const LS_HR_SAMPLES_KEY = 'clearlog_hr_samples_v1';
const LS_HR_DAILY_KEY = 'clearlog_hr_daily_v1';

export const DEFAULT_SETTINGS = {
  dailySmokeGoal: null,
  theme: 'dark', // 'dark' | 'light' | 'system'
  use24h: false,
  haptics: true,
  // Quit impact calculator settings
  baselinePerDay: null, // null = auto from logs (fallback 10)
  pricePerPack: 200,
  cigsPerPack: 20,
  currency: '₹',
  minsPerCig: 6,
};

let dbPromise = null;
let useFallback = false;

function genId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `evt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readLsEvents() {
  try {
    const raw = localStorage.getItem(LS_EVENTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLsEvents(events) {
  try {
    localStorage.setItem(LS_EVENTS_KEY, JSON.stringify(events));
  } catch {
    // ignore quota errors
  }
}

function readLsSettings() {
  try {
    const raw = localStorage.getItem(LS_SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function writeLsSettings(settings) {
  try {
    localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export function initDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      useFallback = true;
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_EVENTS)) {
          const store = db.createObjectStore(STORE_EVENTS, { keyPath: 'id' });
          store.createIndex('timestamp', 'timestamp', { unique: false });
          store.createIndex('type', 'type', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
          db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_HR_SAMPLES)) {
          db.createObjectStore(STORE_HR_SAMPLES, { keyPath: 'ts' });
        }
        if (!db.objectStoreNames.contains(STORE_HR_DAILY)) {
          db.createObjectStore(STORE_HR_DAILY, { keyPath: 'dateKey' });
        }
      };
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = () => {
        useFallback = true;
        resolve(null);
      };
      req.onblocked = () => {
        useFallback = true;
        resolve(null);
      };
    } catch {
      useFallback = true;
      resolve(null);
    }
  });
  return dbPromise;
}

export function normalizeEvent(input) {
  const now = Date.now();
  const type = input.type === 'smoke' ? 'smoke' : 'craving';
  const ts = Number.isFinite(Number(input.timestamp)) ? Number(input.timestamp) : now;
  const rawInt = input.intensity;
  const intensity =
    rawInt !== null && rawInt !== undefined && rawInt !== ''
      ? Math.max(1, Math.min(5, Math.round(Number(rawInt))))
      : null;
  const trigger = input.trigger && String(input.trigger).trim() ? String(input.trigger).trim() : null;
  const note = input.note ? String(input.note).trim() : '';

  return {
    id: input.id || genId(),
    type,
    timestamp: ts,
    intensity: Number.isFinite(intensity) ? intensity : null,
    trigger,
    note,
    isSample: Boolean(input.isSample),
    createdAt: input.createdAt || now,
    updatedAt: now,
  };
}

export async function getAllEvents() {
  const db = await initDB();
  if (useFallback || !db) {
    return readLsEvents().sort((a, b) => b.timestamp - a.timestamp);
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_EVENTS, 'readonly');
    const req = tx.objectStore(STORE_EVENTS).getAll();
    req.onsuccess = () => {
      const list = Array.isArray(req.result) ? req.result : [];
      list.sort((a, b) => b.timestamp - a.timestamp);
      resolve(list);
    };
    req.onerror = () => resolve(readLsEvents().sort((a, b) => b.timestamp - a.timestamp));
  });
}

export async function addEvent(input) {
  const evt = normalizeEvent(input);
  const db = await initDB();
  if (useFallback || !db) {
    const list = readLsEvents();
    list.push(evt);
    writeLsEvents(list);
    return evt;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).put(evt);
    tx.oncomplete = () => resolve(evt);
    tx.onerror = () => reject(tx.error);
  });
}

export async function addEventsBulk(inputs) {
  const items = inputs.map(normalizeEvent);
  const db = await initDB();
  if (useFallback || !db) {
    const list = readLsEvents();
    const map = new Map(list.map((e) => [e.id, e]));
    for (const item of items) map.set(item.id, item);
    writeLsEvents(Array.from(map.values()));
    return items;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);
    for (const item of items) store.put(item);
    tx.oncomplete = () => resolve(items);
    tx.onerror = () => reject(tx.error);
  });
}

export async function updateEvent(id, patch) {
  const all = await getAllEvents();
  const existing = all.find((e) => e.id === id);
  if (!existing) throw new Error('Event not found');
  const updated = normalizeEvent({
    ...existing,
    ...patch,
    id: existing.id,
    createdAt: existing.createdAt,
  });
  const db = await initDB();
  if (useFallback || !db) {
    const list = readLsEvents().map((e) => (e.id === id ? updated : e));
    writeLsEvents(list);
    return updated;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).put(updated);
    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteEvent(id) {
  const db = await initDB();
  if (useFallback || !db) {
    writeLsEvents(readLsEvents().filter((e) => e.id !== id));
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearSampleEvents() {
  const all = await getAllEvents();
  const sampleIds = all.filter((e) => e.isSample).map((e) => e.id);
  if (sampleIds.length === 0) return 0;
  const db = await initDB();
  if (useFallback || !db) {
    writeLsEvents(all.filter((e) => !e.isSample));
    return sampleIds.length;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    const store = tx.objectStore(STORE_EVENTS);
    for (const id of sampleIds) store.delete(id);
    tx.oncomplete = () => resolve(sampleIds.length);
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllEvents() {
  const db = await initDB();
  if (useFallback || !db) {
    writeLsEvents([]);
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_EVENTS, 'readwrite');
    tx.objectStore(STORE_EVENTS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getSettings() {
  const db = await initDB();
  if (useFallback || !db) return readLsSettings();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_SETTINGS, 'readonly');
    const req = tx.objectStore(STORE_SETTINGS).get('app');
    req.onsuccess = () => {
      const val = req.result ? req.result.value : {};
      resolve({ ...DEFAULT_SETTINGS, ...val });
    };
    req.onerror = () => resolve(readLsSettings());
  });
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  const db = await initDB();
  if (useFallback || !db) {
    writeLsSettings(next);
    return next;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_SETTINGS, 'readwrite');
    tx.objectStore(STORE_SETTINGS).put({ key: 'app', value: next });
    tx.oncomplete = () => resolve(next);
    tx.onerror = () => reject(tx.error);
  });
}

export function buildExportJSON(events, settings, hrSamples = [], hrDaily = []) {
  return JSON.stringify(
    {
      app: 'ClearLog',
      version: 2,
      exportedAt: new Date().toISOString(),
      settings,
      events,
      hrSamples,
      hrDaily,
    },
    null,
    2
  );
}

// ==================== Heart Rate Storage ====================

function readLs(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLs(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore quota errors
  }
}

export async function getAllHrSamples() {
  const db = await initDB();
  if (useFallback || !db) {
    return readLs(LS_HR_SAMPLES_KEY).sort((a, b) => a.ts - b.ts);
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_HR_SAMPLES, 'readonly');
    const req = tx.objectStore(STORE_HR_SAMPLES).getAll();
    req.onsuccess = () => {
      const list = Array.isArray(req.result) ? req.result : [];
      list.sort((a, b) => a.ts - b.ts);
      resolve(list);
    };
    req.onerror = () => resolve(readLs(LS_HR_SAMPLES_KEY).sort((a, b) => a.ts - b.ts));
  });
}

export async function getAllHrDaily() {
  const db = await initDB();
  if (useFallback || !db) {
    return readLs(LS_HR_DAILY_KEY).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_HR_DAILY, 'readonly');
    const req = tx.objectStore(STORE_HR_DAILY).getAll();
    req.onsuccess = () => {
      const list = Array.isArray(req.result) ? req.result : [];
      list.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      resolve(list);
    };
    req.onerror = () => resolve(readLs(LS_HR_DAILY_KEY).sort((a, b) => a.dateKey.localeCompare(b.dateKey)));
  });
}

export async function saveHrDataBulk({ samples = [], daily = [] }) {
  const db = await initDB();
  if (useFallback || !db) {
    const sMap = new Map(readLs(LS_HR_SAMPLES_KEY).map((s) => [s.ts, s]));
    for (const s of samples) sMap.set(s.ts, s);
    writeLs(LS_HR_SAMPLES_KEY, Array.from(sMap.values()));

    const dMap = new Map(readLs(LS_HR_DAILY_KEY).map((d) => [d.dateKey, d]));
    for (const d of daily) {
      const prev = dMap.get(d.dateKey) || {};
      dMap.set(d.dateKey, {
        dateKey: d.dateKey,
        restingHr: d.restingHr ?? prev.restingHr ?? null,
        minHr: d.minHr ?? prev.minHr ?? null,
        maxHr: d.maxHr ?? prev.maxHr ?? null,
        avgHr: d.avgHr ?? prev.avgHr ?? null,
        isSample: Boolean(d.isSample),
      });
    }
    writeLs(LS_HR_DAILY_KEY, Array.from(dMap.values()));
    return;
  }

  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_HR_SAMPLES, STORE_HR_DAILY], 'readwrite');
    const sStore = tx.objectStore(STORE_HR_SAMPLES);
    for (const s of samples) {
      sStore.put({ ts: Number(s.ts), bpm: Number(s.bpm), isSample: Boolean(s.isSample) });
    }
    const dStore = tx.objectStore(STORE_HR_DAILY);
    for (const d of daily) {
      dStore.put({
        dateKey: d.dateKey,
        restingHr: d.restingHr ?? null,
        minHr: d.minHr ?? null,
        maxHr: d.maxHr ?? null,
        avgHr: d.avgHr ?? null,
        isSample: Boolean(d.isSample),
      });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearSampleHrData() {
  const [samples, daily] = await Promise.all([getAllHrSamples(), getAllHrDaily()]);
  const db = await initDB();
  if (useFallback || !db) {
    writeLs(LS_HR_SAMPLES_KEY, samples.filter((s) => !s.isSample));
    writeLs(LS_HR_DAILY_KEY, daily.filter((d) => !d.isSample));
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_HR_SAMPLES, STORE_HR_DAILY], 'readwrite');
    const sStore = tx.objectStore(STORE_HR_SAMPLES);
    for (const s of samples) if (s.isSample) sStore.delete(s.ts);
    const dStore = tx.objectStore(STORE_HR_DAILY);
    for (const d of daily) if (d.isSample) dStore.delete(d.dateKey);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllHrData() {
  const db = await initDB();
  if (useFallback || !db) {
    writeLs(LS_HR_SAMPLES_KEY, []);
    writeLs(LS_HR_DAILY_KEY, []);
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_HR_SAMPLES, STORE_HR_DAILY], 'readwrite');
    tx.objectStore(STORE_HR_SAMPLES).clear();
    tx.objectStore(STORE_HR_DAILY).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function buildExportCSV(events) {
  const header = ['id', 'type', 'date', 'time', 'timestamp_iso', 'intensity', 'trigger', 'note'];
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = events
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((e) => {
      const d = new Date(e.timestamp);
      const pad = (n) => String(n).padStart(2, '0');
      const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      return [e.id, e.type, date, time, d.toISOString(), e.intensity ?? '', e.trigger ?? '', e.note ?? '']
        .map(esc)
        .join(',');
    });
  return [header.join(','), ...rows].join('\n');
}
