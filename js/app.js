// ClearLog — main application controller.

import {
  DEFAULT_SETTINGS,
  getAllEvents,
  addEvent,
  addEventsBulk,
  updateEvent,
  deleteEvent,
  clearSampleEvents,
  clearAllEvents,
  getSettings,
  saveSettings,
  buildExportJSON,
  buildExportCSV,
  getAllHrSamples,
  getAllHrDaily,
  saveHrDataBulk,
  clearSampleHrData,
  clearAllHrData,
} from './db.js';
import {
  TRIGGERS,
  toLocalDateKey,
  toDateInputValue,
  toTimeInputValue,
  combineDateAndTime,
  formatTime,
  formatHourRange,
  formatDayHeading,
  formatDuration,
  computeTodayStats,
  computeHourlyDistribution,
  computeTimeBlockDistribution,
  computeDailyTrend,
  computeWeekdayDistribution,
  computeTriggerStats,
  computeGapAndSummaryStats,
  computeQuitImpact,
  formatMoney,
  formatCount,
  formatMinutesAsTime,
  computeHrDailyTrend,
  computeHrAroundEvents,
  getHrAvailableDates,
  computeDayHrOverlay,
} from './analytics.js';
import {
  renderMiniTodayStrip,
  renderHourlyChart,
  renderTimeBlocksChart,
  renderTrendChart,
  renderWeekdayChart,
  renderTriggerChart,
  renderRestingHrTrendChart,
  renderHrOverlayChart,
} from './charts.js';
import { generateSampleEvents } from './sample.js';
import { parseGarminHeartRateFile, generateSampleHeartRate } from './garmin.js';

const INTENSITY_LABELS = {
  1: '1 · Very mild',
  2: '2 · Mild',
  3: '3 · Moderate',
  4: '4 · Strong',
  5: '5 · Intense',
};

const state = {
  events: [],
  hrSamples: [],
  hrDaily: [],
  hrOverlayDate: null,
  settings: { ...DEFAULT_SETTINGS },
  activeTab: 'track',
  // Insights filters
  insightRange: 30,
  insightSeries: 'both',
  distView: 'hourly', // 'hourly' | 'blocks'
  hourlyMetric: 'total', // 'total' | 'avg'
  // Impact filters
  impactPeriod: 'monthly', // 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly'
  milestoneHorizon: 'all', // 'all' | 'hourly' | 'daily' | 'weekly' | 'monthly'
  // History filters
  historyFilter: 'all',
  historySearch: '',
  // Modal form state
  editingId: null,
  formType: 'craving',
  formIntensity: null,
  formTrigger: null,
  // Install prompt
  deferredInstallPrompt: null,
  toastTimer: null,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function haptic(ms = 22) {
  if (state.settings.haptics && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(ms);
    } catch {
      // ignore
    }
  }
}

function applyTheme() {
  const pref = state.settings.theme || 'dark';
  let resolved = pref;
  if (pref === 'system') {
    resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  document.documentElement.setAttribute('data-theme', resolved);
  const meta = $('#metaThemeColor');
  if (meta) meta.setAttribute('content', resolved === 'light' ? '#f5f3ee' : '#0f1419');
  if (hasNativeHC() && typeof window.ClearLogHC.setTheme === 'function') {
    try {
      window.ClearLogHC.setTheme(resolved);
    } catch {
      // ignore
    }
  }
  $$('#themeToggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.themeVal === pref));
}

// ==================== Native Android Health Connect Bridge ====================
function hasNativeHC() {
  return typeof window !== 'undefined' && typeof window.ClearLogHC !== 'undefined';
}

function getHcStatus() {
  if (!hasNativeHC()) return { available: false, status: 'unavailable', hasPermission: false };
  try {
    return {
      available: Boolean(window.ClearLogHC.isAvailable()),
      status: String(window.ClearLogHC.getSdkStatusName() || 'unknown'),
      hasPermission: Boolean(window.ClearLogHC.hasPermission()),
    };
  } catch {
    return { available: false, status: 'error', hasPermission: false };
  }
}

function updateHcUI() {
  const native = hasNativeHC();
  const hc = getHcStatus();
  $('#hcSettingRow').hidden = !native;
  $('#btnSyncHcInline').hidden = !native;
  $('#btnSyncHcEmpty').hidden = !native;

  if (!native) return;

  if (!hc.available) {
    $('#hcSettingStatus').textContent = 'Health Connect not installed/enabled on this phone';
    $('#btnSyncHcSettings').textContent = 'Setup';
    $('#btnSyncHcInline').textContent = 'Setup';
    $('#btnSyncHcEmpty').textContent = 'Open Health Connect Setup';
    $('#hrEmptyCopy').textContent = 'Install or enable Android Health Connect so ClearLog can automatically read heart rate from Garmin Connect.';
  } else if (!hc.hasPermission) {
    $('#hcSettingStatus').textContent = 'Grant permission to read Garmin heart rate';
    $('#btnSyncHcSettings').textContent = 'Connect';
    $('#btnSyncHcInline').textContent = 'Connect';
    $('#btnSyncHcEmpty').textContent = 'Connect Health Connect (Garmin)';
    $('#hrEmptyCopy').textContent = 'Allow read access to Health Connect so ClearLog automatically pulls heart rate & resting HR synced from Garmin Connect — zero exports needed.';
  } else {
    $('#hcSettingStatus').textContent = 'Connected · auto-syncs Garmin heart rate on open';
    $('#btnSyncHcSettings').textContent = 'Sync';
    $('#btnSyncHcInline').textContent = 'Sync';
    $('#btnSyncHcEmpty').textContent = 'Sync Heart Rate from Health Connect';
    $('#hrEmptyCopy').textContent = 'Connected to Health Connect! Tap Sync to pull your latest heart rate readings from Garmin Connect.';
  }
}

function triggerHealthConnectSync(days = 30) {
  if (!hasNativeHC()) return;
  const hc = getHcStatus();
  if (!hc.available) {
    try {
      window.ClearLogHC.openHealthConnectSettings();
    } catch {
      showToast('Open Android Settings → Health Connect to enable it', [], 3500);
    }
    return;
  }
  if (!hc.hasPermission) {
    try {
      window.ClearLogHC.requestPermission();
    } catch {
      showToast('Could not open Health Connect permission dialog', [], 3500);
    }
    return;
  }
  showToast('Syncing heart rate from Health Connect…', [], 2600);
  try {
    window.ClearLogHC.syncHeartRate(days);
  } catch (err) {
    showToast(`Sync failed: ${err.message || err}`, [], 3500);
  }
}

// Callbacks invoked by native MainActivity.kt
window.__clearlogOnHcPermissionResult = (granted) => {
  updateHcUI();
  if (granted) {
    showToast('Health Connect connected! Syncing…', [], 2500);
    triggerHealthConnectSync(30);
  } else {
    showToast('Health Connect permission not granted', [], 3000);
  }
};

window.__clearlogOnHcSyncResult = async (payloadJson) => {
  try {
    const data = typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson;
    if (data && data.error) {
      showToast(`Health Connect error: ${data.error}`, [], 4000);
      return;
    }
    const samples = Array.isArray(data?.samples) ? data.samples : [];
    const daily = Array.isArray(data?.daily) ? data.daily : [];
    if (!samples.length && !daily.length) {
      showToast('No heart rate data in Health Connect yet — check Garmin Connect sync', [], 4000);
      updateHcUI();
      return;
    }
    await saveHrDataBulk({ samples, daily });
    [state.hrSamples, state.hrDaily] = await Promise.all([getAllHrSamples(), getAllHrDaily()]);
    const dates = getHrAvailableDates(state.hrSamples);
    if (dates.length) state.hrOverlayDate = dates[dates.length - 1];
    updateHcUI();
    renderActiveView();
    if (!data.silent) {
      const msg = samples.length
        ? `Synced ${samples.length.toLocaleString()} HR readings (${daily.length}d)`
        : `Synced ${daily.length} daily HR summaries`;
      showToast(msg, [], 3400);
    }
  } catch (err) {
    showToast(`Sync parse error: ${err.message}`, [], 3500);
  }
};

window.__clearlogQuickAction = async (type) => {
  if (type === 'craving' || type === 'smoke') {
    switchTab('track');
    await handleQuickLog(type, type === 'craving' ? $('#btnQuickCraving') : $('#btnQuickSmoke'));
  }
};

function showToast(msg, actions = [], durationMs = 4500) {
  const el = $('#toast');
  const msgEl = $('#toastMsg');
  const actEl = $('#toastActions');
  msgEl.textContent = msg;
  actEl.innerHTML = '';

  for (const a of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `toast-btn${a.undo ? ' is-undo' : ''}`;
    btn.textContent = a.label;
    btn.addEventListener('click', async () => {
      hideToast();
      await a.onClick();
    });
    actEl.appendChild(btn);
  }

  el.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, durationMs);
}

function hideToast() {
  clearTimeout(state.toastTimer);
  $('#toast').hidden = true;
}

function switchTab(tab) {
  state.activeTab = tab;
  $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === `view-${tab}`));
  $$('.nav-item').forEach((n) => n.classList.toggle('is-active', n.dataset.tab === tab));
  renderActiveView();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function hasSampleData() {
  return state.events.some((e) => e.isSample) || state.hrDaily.some((d) => d.isSample);
}

function hasHrData() {
  return state.hrSamples.length > 0 || state.hrDaily.length > 0;
}

function updateHeaderAndBanner() {
  const now = new Date();
  const dateLabel = now.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  $('#headerSubtitle').textContent = dateLabel;
  const sample = hasSampleData();
  $('#sampleBanner').hidden = !sample;
  $('#btnClearSample').hidden = !sample;
  $('#btnClearHrData').hidden = !hasHrData();
}

function renderActiveView() {
  updateHeaderAndBanner();
  if (state.activeTab === 'track') renderTrackView();
  else if (state.activeTab === 'insights') renderInsightsView();
  else if (state.activeTab === 'impact') renderImpactView();
  else if (state.activeTab === 'history') renderHistoryView();
}

function createEventRow(e, showDate = false) {
  const isCrave = e.type === 'craving';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'event-item';
  const pips = e.intensity
    ? `<span class="int-pips" aria-label="Intensity ${e.intensity} of 5">${[1, 2, 3, 4, 5]
        .map((n) => `<i class="int-pip${n <= e.intensity ? ' on' : ''}"></i>`)
        .join('')}</span>`
    : '';
  const iconSvg = isCrave
    ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2z"/></svg>`
    : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22c4.4 0 7-3 7-7 0-4.2-3.4-6.4-4.5-10.5-1.2 1.8-2.3 3.1-3.2 4.8-.6-1.2-.8-2.3-.8-3.8C7.4 8.2 5 11.4 5 15c0 4 2.6 7 7 7z"/></svg>`;

  const dateStr = showDate ? formatDayHeading(toLocalDateKey(e.timestamp)) : '';
  btn.innerHTML = `
    <span class="evt-badge ${isCrave ? 'is-craving' : 'is-smoke'}">${iconSvg}</span>
    <span class="evt-main">
      <span class="evt-title-row">
        <span class="evt-type">${isCrave ? 'Craving' : 'Smoked'}</span>
        ${pips}
        ${e.trigger ? `<span class="evt-tag">${escHtml(e.trigger)}</span>` : ''}
      </span>
      ${e.note ? `<span class="evt-note">${escHtml(e.note)}</span>` : ''}
    </span>
    <span class="evt-time-col">
      <div class="evt-time">${formatTime(e.timestamp, state.settings.use24h)}</div>
      ${showDate ? `<div class="evt-date-sm">${escHtml(dateStr)}</div>` : ''}
    </span>
  `;
  btn.addEventListener('click', () => openEditModal(e));
  return btn;
}

function renderTrackView() {
  const now = Date.now();
  const stats = computeTodayStats(state.events, now);
  $('#sinceLastSmoke').textContent = stats.sinceLastSmokeMs !== null ? formatDuration(stats.sinceLastSmokeMs) : 'None yet';
  $('#sinceLastCraving').textContent = stats.sinceLastCravingMs !== null ? formatDuration(stats.sinceLastCravingMs) : '—';
  $('#todayCravings').textContent = String(stats.cravingsToday);
  $('#todaySmokes').textContent = String(stats.smokesToday);
  $('#todayCravingsSub').textContent = `vs ${stats.cravingsYesterday} yesterday`;
  $('#todaySmokesSub').textContent = `vs ${stats.smokesYesterday} yesterday`;

  // Daily goal progress
  const goal = state.settings.dailySmokeGoal;
  const goalWrap = $('#goalWrap');
  if (goal && goal > 0) {
    goalWrap.hidden = false;
    $('#goalText').textContent = `${stats.smokesToday} / ${goal} smoked`;
    const pct = Math.min(100, (stats.smokesToday / goal) * 100);
    const fill = $('#goalFill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('is-over', stats.smokesToday > goal);
  } else {
    goalWrap.hidden = true;
  }

  // Next health milestone teaser
  const impact = computeQuitImpact(state.events, state.settings, now);
  const teaserBtn = $('#btnNextMilestoneTeaser');
  if (impact.sinceLastSmokeMs !== null && impact.nextMilestone) {
    teaserBtn.hidden = false;
    $('#teaserLabel').textContent = `Next milestone: ${impact.nextMilestone.label} · ${impact.nextMilestone.title}`;
    $('#teaserPct').textContent = `${impact.nextMilestone.progressPct}%`;
    $('#teaserFill').style.width = `${impact.nextMilestone.progressPct}%`;
  } else if (impact.sinceLastSmokeMs !== null && !impact.nextMilestone) {
    teaserBtn.hidden = false;
    $('#teaserLabel').textContent = 'All 12 recovery milestones reached!';
    $('#teaserPct').textContent = '100%';
    $('#teaserFill').style.width = '100%';
  } else {
    teaserBtn.hidden = true;
  }

  // Today's 24h timeline strip
  const todayKey = toLocalDateKey(now);
  const todayEvents = state.events.filter((e) => toLocalDateKey(e.timestamp) === todayKey);
  renderMiniTodayStrip($('#todayStripContainer'), todayEvents, state.settings.use24h);

  // Recent 4 events
  const listEl = $('#recentList');
  listEl.innerHTML = '';
  const recent = state.events.slice(0, 4);
  if (recent.length === 0) {
    listEl.innerHTML = `
      <div class="empty-state" style="padding:18px 14px; border-style:dashed;">
        <p style="margin-bottom:0;">No logs yet. Tap <strong>Craving</strong> or <strong>Smoked</strong> above whenever one happens — or backfill past events.</p>
      </div>`;
  } else {
    for (const e of recent) {
      const isToday = toLocalDateKey(e.timestamp) === todayKey;
      listEl.appendChild(createEventRow(e, !isToday));
    }
  }
}

function renderInsightsView() {
  const now = Date.now();
  const days = state.insightRange;
  const mode = state.insightSeries;
  const use24h = state.settings.use24h;

  // Toggle active pills
  $$('#insightRangeGroup .pill').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.range) === days));
  $$('#insightSeriesGroup .pill').forEach((b) => b.classList.toggle('is-active', b.dataset.series === mode));
  $$('#distViewToggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.distView === state.distView));
  $$('#hourlyMetricToggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.metric === state.hourlyMetric));
  $('#hourlyMetricToggle').style.visibility = state.distView === 'hourly' ? 'visible' : 'hidden';

  // Hourly or Time-Block distribution
  const hourlyDist = computeHourlyDistribution(state.events, days, now);
  const rangeLabel = days > 0 ? `Last ${days} days` : 'All time';
  $('#hourlySub').textContent = `${rangeLabel} · ${hourlyDist.totalCravings} cravings, ${hourlyDist.totalSmokes} smoked`;

  if (state.distView === 'hourly') {
    $('#hourlyReadout').hidden = false;
    renderHourlyChart($('#hourlyChartBox'), $('#hourlyReadout'), hourlyDist, {
      mode,
      metric: state.hourlyMetric,
      use24h,
    });
  } else {
    $('#hourlyReadout').hidden = true;
    const blockDist = computeTimeBlockDistribution(state.events, days, now);
    renderTimeBlocksChart($('#hourlyChartBox'), blockDist, { mode });
  }

  // Peak hour chips
  const chipsEl = $('#peakChips');
  chipsEl.innerHTML = '';
  if (hourlyDist.peakCravingHour !== null && (mode === 'both' || mode === 'craving')) {
    const chip = document.createElement('span');
    chip.className = 'info-chip is-crave';
    chip.textContent = `Peak craving: ${formatHourRange(hourlyDist.peakCravingHour, use24h)}`;
    chipsEl.appendChild(chip);
  }
  if (hourlyDist.peakSmokeHour !== null && (mode === 'both' || mode === 'smoke')) {
    const chip = document.createElement('span');
    chip.className = 'info-chip is-warn';
    chip.textContent = `Peak smoke: ${formatHourRange(hourlyDist.peakSmokeHour, use24h)}`;
    chipsEl.appendChild(chip);
  }

  // Trend over time
  const trend = computeDailyTrend(state.events, days, now);
  $('#trendSub').textContent = `${days > 0 ? `Last ${days} days` : `${trend.numDays} days`} · Avg ${trend.cravingAvgPerDay.toFixed(1)} cravings / ${trend.smokeAvgPerDay.toFixed(1)} smoked per day`;

  const deltaEl = $('#trendDeltas');
  deltaEl.innerHTML = '';
  const addDelta = (label, pct, suffix) => {
    if (pct === null || pct === undefined) return;
    const chip = document.createElement('span');
    const down = pct < 0;
    const arrow = pct < 0 ? '↓' : pct > 0 ? '↑' : '→';
    chip.className = `info-chip ${down ? 'is-good' : pct > 0 ? 'is-warn' : ''}`;
    chip.textContent = `${label} ${arrow} ${Math.abs(pct)}% ${suffix}`;
    deltaEl.appendChild(chip);
  };
  if (trend.hasPrevData && days > 0) {
    if (mode === 'both' || mode === 'smoke') addDelta('Smoked', trend.smokeDeltaPct, `vs prior ${days}d`);
    if (mode === 'both' || mode === 'craving') addDelta('Cravings', trend.cravingDeltaPct, `vs prior ${days}d`);
  } else if (trend.points.length >= 6 && (trend.currCravings + trend.currSmokes) > 0) {
    // Compare recent half vs earlier half of the selected window
    const mid = Math.floor(trend.points.length / 2);
    const early = trend.points.slice(0, mid);
    const recent = trend.points.slice(mid);
    const sum = (arr, k) => arr.reduce((s, p) => s + p[k], 0);
    const avgPct = (rArr, eArr, k) => {
      const eAvg = sum(eArr, k) / Math.max(1, eArr.length);
      const rAvg = sum(rArr, k) / Math.max(1, rArr.length);
      if (eAvg === 0) return rAvg === 0 ? 0 : null;
      return Math.round(((rAvg - eAvg) / eAvg) * 100);
    };
    const suffix = `recent vs early ${recent.length}d`;
    if (mode === 'both' || mode === 'smoke') addDelta('Smoked', avgPct(recent, early, 'smokes'), suffix);
    if (mode === 'both' || mode === 'craving') addDelta('Cravings', avgPct(recent, early, 'cravings'), suffix);
  }

  renderTrendChart($('#trendChartBox'), $('#trendReadout'), trend, { mode });

  // Summary metrics
  const summary = computeGapAndSummaryStats(state.events, now);
  $('#statLongestGap').textContent = formatDuration(summary.longestSmokeFreeMs);
  $('#statAvgGap').textContent = formatDuration(summary.avgGapBetweenSmokesMs);
  $('#statAvgIntensity').textContent = summary.avgCravingIntensity ? `${summary.avgCravingIntensity.toFixed(1)}/5` : '—';

  // Weekday pattern & Triggers
  renderWeekdayChart($('#weekdayChartBox'), computeWeekdayDistribution(state.events, days, now));
  renderTriggerChart($('#triggerChartBox'), computeTriggerStats(state.events, days, now));

  // Garmin Heart Rate section
  renderHrInsights(days, now);

  // Show helper to load sample data when completely empty
  $('#insightsSampleCard').hidden = state.events.length > 0;
}

function renderHrInsights(days, now) {
  updateHcUI();
  const hasAny = hasHrData();
  $('#hrEmptyState').hidden = hasAny;
  $('#hrContent').hidden = !hasAny;

  if (!hasAny) {
    $('#hrSubtitle').textContent = hasNativeHC()
      ? 'Auto-sync Garmin heart rate via Health Connect'
      : 'Import CSV or JSON exported from Garmin Connect';
    return;
  }

  const dayCount = state.hrDaily.length;
  const sampleCount = state.hrSamples.length;
  const dayWord = dayCount === 1 ? 'day' : 'days';
  $('#hrSubtitle').textContent = sampleCount
    ? `${sampleCount.toLocaleString()} readings · ${dayCount} ${dayWord} stored offline`
    : `${dayCount} daily ${dayCount === 1 ? 'summary' : 'summaries'} stored offline`;

  // Resting HR / Avg HR vs Smoked trend
  const trend = computeHrDailyTrend(state.hrDaily, state.events, days, now);
  const deltaEl = $('#hrTrendDeltas');
  deltaEl.innerHTML = '';
  if (trend.latestHr !== null) {
    const c = document.createElement('span');
    c.className = 'info-chip is-hr';
    c.textContent = `Latest ${trend.metricLabel}: ${trend.latestHr} bpm`;
    deltaEl.appendChild(c);
  }
  if (trend.deltaBpm !== null) {
    const c = document.createElement('span');
    const down = trend.deltaBpm < 0;
    const arrow = down ? '↓' : trend.deltaBpm > 0 ? '↑' : '→';
    c.className = `info-chip ${down ? 'is-good' : trend.deltaBpm > 0 ? 'is-warn' : ''}`;
    c.textContent = `${trend.metricLabel} ${arrow} ${Math.abs(trend.deltaBpm)} bpm`;
    deltaEl.appendChild(c);
  }
  renderRestingHrTrendChart($('#hrTrendChartBox'), $('#hrTrendReadout'), trend);

  // HR before vs after events
  const around = computeHrAroundEvents(state.hrSamples, state.events);
  const paintAround = (valId, subId, rec) => {
    if (!rec) {
      $(valId).textContent = '—';
      $(subId).textContent = sampleCount ? 'No nearby samples yet' : 'Needs timestamped HR';
      return;
    }
    const sign = rec.delta > 0 ? '+' : '';
    $(valId).textContent = `${sign}${rec.delta} bpm`;
    $(subId).textContent = `${rec.before} → ${rec.after} bpm (${rec.matched} event${rec.matched === 1 ? '' : 's'})`;
  };
  paintAround('#hrCravingDelta', '#hrCravingSub', around.craving);
  paintAround('#hrSmokeDelta', '#hrSmokeSub', around.smoke);

  // 24h Heart Rate & Events Overlay
  const dates = getHrAvailableDates(state.hrSamples);
  const hasOverlay = dates.length > 0;
  $('#hrOverlayHead').hidden = !hasOverlay;
  $('#hrOverlayReadout').hidden = !hasOverlay;
  $('#hrOverlayChartBox').hidden = !hasOverlay;

  if (hasOverlay) {
    if (!state.hrOverlayDate || !dates.includes(state.hrOverlayDate)) {
      state.hrOverlayDate = dates[dates.length - 1];
    }
    const idx = dates.indexOf(state.hrOverlayDate);
    $('#hrDayLabel').textContent = formatDayHeading(state.hrOverlayDate, now);
    $('#btnHrPrevDay').disabled = idx <= 0;
    $('#btnHrNextDay').disabled = idx >= dates.length - 1;
    $('#btnHrPrevDay').style.opacity = idx <= 0 ? '0.35' : '1';
    $('#btnHrNextDay').style.opacity = idx >= dates.length - 1 ? '0.35' : '1';

    const overlayData = computeDayHrOverlay(state.hrSamples, state.events, state.hrOverlayDate);
    renderHrOverlayChart($('#hrOverlayChartBox'), $('#hrOverlayReadout'), overlayData, state.settings.use24h);
  }
}

const PERIOD_LABELS = {
  hourly: 'Per hour',
  daily: 'Per day',
  weekly: 'Per week (7d)',
  monthly: 'Per month (30d)',
  yearly: 'Per year (365d)',
};

function renderImpactView() {
  const now = Date.now();
  const imp = computeQuitImpact(state.events, state.settings, now);
  const period = state.impactPeriod;
  const cur = imp.currency;

  // Toggle active pills
  $$('#impactPeriodGroup .pill').forEach((b) => b.classList.toggle('is-active', b.dataset.period === period));
  $$('#milestoneFilterGroup .pill').forEach((b) => b.classList.toggle('is-active', b.dataset.horizon === state.milestoneHorizon));

  // Streak hero card
  $('#impactStreakTime').textContent = imp.sinceLastSmokeMs !== null ? formatDuration(imp.sinceLastSmokeMs) : 'None yet';
  $('#impactMilestoneCount').textContent = `${imp.completedCount} / ${imp.totalMilestones}`;

  if (imp.sinceLastSmokeMs !== null) {
    $('#streakMoney').textContent = formatMoney(imp.streakSavings.money, cur);
    $('#streakCigs').textContent = formatCount(imp.streakSavings.cigs);
    $('#streakTimeSaved').textContent = formatMinutesAsTime(imp.streakSavings.minutes);
  } else {
    $('#streakMoney').textContent = '—';
    $('#streakCigs').textContent = '—';
    $('#streakTimeSaved').textContent = '—';
  }

  // Reduction bonus card (only when cutting back below baseline)
  const redCard = $('#impactReductionCard');
  if (imp.reduction) {
    redCard.hidden = false;
    $('#reductionBadge').textContent = `↓ ${imp.reduction.pct}% vs baseline`;
    $('#reductionRate').textContent = `${formatCount(imp.reduction.recentPerDay)}/day recent`;
    $('#reductionCopy').innerHTML = `At your last ${imp.reduction.recentWindowDays}-day pace (vs ${formatCount(imp.reduction.baselinePerDay)}/day baseline), you're already on track to save <strong>${formatMoney(imp.reduction.monthlyMoney, cur)}</strong>, avoid <strong>${formatCount(imp.reduction.monthlyCigs)}</strong> cigarettes, and reclaim <strong>${formatMinutesAsTime(imp.reduction.monthlyMinutes)}</strong> every month.`;
  } else {
    redCard.hidden = true;
  }

  // Baseline note
  const srcNote =
    imp.baselineSource === 'custom'
      ? 'custom baseline'
      : imp.baselineSource === 'logs'
      ? `auto-estimated from your ${imp.loggedDaySpan}d log history`
      : 'default estimate — customize below';
  $('#impactBaselineNote').textContent = `Based on ${formatCount(imp.baselinePerDay)} cigs/day (${srcNote})`;

  // Selected timeframe big tiles
  const sel = imp.periods[period];
  $('#impactMoneyVal').textContent = formatMoney(sel.money, cur);
  $('#impactCigsVal').textContent = formatCount(sel.cigs);
  $('#impactTimeVal').textContent = formatMinutesAsTime(sel.minutes);

  // Full comparison table (Hourly, Daily, Weekly, Monthly, Yearly)
  const tbody = $('#impactTableBody');
  tbody.innerHTML = '';
  for (const key of ['hourly', 'daily', 'weekly', 'monthly', 'yearly']) {
    const p = imp.periods[key];
    const tr = document.createElement('tr');
    if (key === period) tr.className = 'is-selected';
    tr.innerHTML = `
      <td>${PERIOD_LABELS[key]}</td>
      <td>${formatCount(p.cigs)}</td>
      <td>${formatMoney(p.money, cur)}</td>
      <td>${formatMinutesAsTime(p.minutes)}</td>
    `;
    tr.style.cursor = 'pointer';
    tr.addEventListener('click', () => {
      state.impactPeriod = key;
      renderImpactView();
    });
    tbody.appendChild(tr);
  }

  // Health recovery milestones
  const listEl = $('#milestoneList');
  listEl.innerHTML = '';
  const visible = imp.milestones.filter((m) => state.milestoneHorizon === 'all' || m.horizon === state.milestoneHorizon);
  for (const m of visible) {
    const item = document.createElement('div');
    item.className = `milestone-item${m.done ? ' is-done' : ''}`;
    const statusText = m.done
      ? 'Reached ✓'
      : imp.sinceLastSmokeMs === null
      ? 'Log a smoke to start'
      : `${m.progressPct}% · ${formatDuration(m.remainingMs)} left`;
    item.innerHTML = `
      <div class="milestone-item-head">
        <div class="milestone-item-left">
          <span class="milestone-badge">${m.label}</span>
          <span class="milestone-title">${escHtml(m.title)}</span>
        </div>
        <span class="milestone-status">${statusText}</span>
      </div>
      <p class="milestone-detail">${escHtml(m.detail)}</p>
      <div class="milestone-bar">
        <div class="milestone-bar-fill" style="width:${m.progressPct}%"></div>
      </div>
    `;
    listEl.appendChild(item);
  }

  // Sync assumptions inputs (only overwrite if not actively focused)
  const syncInput = (id, val) => {
    const el = $(id);
    if (el && document.activeElement !== el) el.value = val;
  };
  syncInput('#impBaseline', state.settings.baselinePerDay ?? '');
  syncInput('#impPricePack', state.settings.pricePerPack ?? 200);
  syncInput('#impCigsPack', state.settings.cigsPerPack ?? 20);
  syncInput('#impMinsCig', state.settings.minsPerCig ?? 6);
  $$('#impCurrencyToggle button').forEach((b) => b.classList.toggle('is-active', b.dataset.cur === cur));
}

function renderHistoryView() {
  const container = $('#historyListContainer');
  container.innerHTML = '';
  const q = state.historySearch.trim().toLowerCase();
  const filter = state.historyFilter;

  $$('#historyFilterGroup .pill').forEach((b) => b.classList.toggle('is-active', b.dataset.filter === filter));

  const filtered = state.events.filter((e) => {
    if (filter !== 'all' && e.type !== filter) return false;
    if (q) {
      const hay = `${e.type} ${e.trigger || ''} ${e.note || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    if (state.events.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No history recorded yet</h3>
          <p>Use the quick buttons on the Track tab, backfill past events manually, or preview the charts with sample data.</p>
          <div class="empty-state-actions">
            <button type="button" class="btn-primary" id="btnEmptyAddHistory">Add Past Event</button>
            <button type="button" class="btn-secondary" id="btnEmptyLoadSample">Load 30-day sample preview</button>
          </div>
        </div>`;
      $('#btnEmptyAddHistory').addEventListener('click', () => openAddModal());
      $('#btnEmptyLoadSample').addEventListener('click', handleLoadSample);
    } else {
      container.innerHTML = `
        <div class="empty-state">
          <h3>No matching entries</h3>
          <p>Try clearing the search or switching filters.</p>
        </div>`;
    }
    return;
  }

  // Group by local day
  const groups = new Map();
  for (const e of filtered) {
    const key = toLocalDateKey(e.timestamp);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }

  const now = Date.now();
  for (const [dateKey, items] of groups.entries()) {
    const cCount = items.filter((e) => e.type === 'craving').length;
    const sCount = items.filter((e) => e.type === 'smoke').length;
    const sec = document.createElement('div');
    sec.className = 'day-group';
    sec.innerHTML = `
      <div class="day-group-head">
        <span>${escHtml(formatDayHeading(dateKey, now))}</span>
        <span class="day-group-totals">
          ${cCount ? `<span class="txt-crave">${cCount} craving${cCount === 1 ? '' : 's'}</span>` : ''}
          ${cCount && sCount ? ' · ' : ''}
          ${sCount ? `<span class="txt-smoke">${sCount} smoked</span>` : ''}
        </span>
      </div>`;
    const list = document.createElement('div');
    list.className = 'event-list';
    for (const e of items) {
      list.appendChild(createEventRow(e, false));
    }
    sec.appendChild(list);
    container.appendChild(sec);
  }
}

// ==================== Quick Logging ====================
async function handleQuickLog(type, triggerBtn) {
  haptic(type === 'smoke' ? 35 : 20);
  if (triggerBtn) {
    triggerBtn.classList.remove('is-pulse');
    void triggerBtn.offsetWidth;
    triggerBtn.classList.add('is-pulse');
  }
  const evt = await addEvent({ type, timestamp: Date.now() });
  state.events = await getAllEvents();
  renderActiveView();

  const label = type === 'craving' ? 'Craving' : 'Smoked';
  showToast(
    `${label} logged · ${formatTime(evt.timestamp, state.settings.use24h)}`,
    [
      { label: 'Details', onClick: () => openEditModal(evt) },
      {
        label: 'Undo',
        undo: true,
        onClick: async () => {
          await deleteEvent(evt.id);
          state.events = await getAllEvents();
          renderActiveView();
          showToast('Entry removed', [], 2000);
        },
      },
    ],
    5000
  );
}

// ==================== Add / Edit Modal ====================
function buildTriggerChips() {
  const wrap = $('#triggerChips');
  wrap.innerHTML = '';
  for (const trig of TRIGGERS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.trigger = trig;
    b.textContent = trig;
    b.addEventListener('click', () => {
      state.formTrigger = state.formTrigger === trig ? null : trig;
      syncModalUI();
    });
    wrap.appendChild(b);
  }
}

function syncModalUI() {
  $$('.type-opt').forEach((b) => b.classList.toggle('is-active', b.dataset.evtType === state.formType));
  $$('.int-btn').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.int) === state.formIntensity));
  $('#intensityLabel').textContent = state.formIntensity ? INTENSITY_LABELS[state.formIntensity] : 'Not set';
  $$('#triggerChips .chip').forEach((b) => b.classList.toggle('is-active', b.dataset.trigger === state.formTrigger));
}

function openAddModal(defaultType = 'craving') {
  state.editingId = null;
  state.formType = defaultType;
  state.formIntensity = null;
  state.formTrigger = null;
  const now = Date.now();
  $('#evtId').value = '';
  $('#eventSheetTitle').textContent = 'Add Past Event';
  $('#btnSaveEvent').textContent = 'Save Event';
  $('#btnDeleteEvent').hidden = true;
  $('#evtDate').value = toDateInputValue(now);
  $('#evtTime').value = toTimeInputValue(now);
  $('#evtNote').value = '';
  syncModalUI();
  $('#eventSheetBackdrop').hidden = false;
}

function openEditModal(evt) {
  state.editingId = evt.id;
  state.formType = evt.type;
  state.formIntensity = evt.intensity ?? null;
  state.formTrigger = evt.trigger ?? null;
  $('#evtId').value = evt.id;
  $('#eventSheetTitle').textContent = 'Edit Event';
  $('#btnSaveEvent').textContent = 'Update Event';
  $('#btnDeleteEvent').hidden = false;
  $('#evtDate').value = toDateInputValue(evt.timestamp);
  $('#evtTime').value = toTimeInputValue(evt.timestamp);
  $('#evtNote').value = evt.note || '';
  syncModalUI();
  $('#eventSheetBackdrop').hidden = false;
}

function closeEventModal() {
  $('#eventSheetBackdrop').hidden = true;
}

async function handleSaveEvent(ev) {
  ev.preventDefault();
  const dateVal = $('#evtDate').value;
  const timeVal = $('#evtTime').value;
  if (!dateVal || !timeVal) return;

  const ts = combineDateAndTime(dateVal, timeVal);
  const payload = {
    type: state.formType,
    timestamp: ts,
    intensity: state.formIntensity,
    trigger: state.formTrigger,
    note: $('#evtNote').value.trim(),
  };

  if (state.editingId) {
    await updateEvent(state.editingId, payload);
    state.events = await getAllEvents();
    closeEventModal();
    renderActiveView();
    showToast('Event updated', [], 2400);
  } else {
    const created = await addEvent(payload);
    state.events = await getAllEvents();
    closeEventModal();
    renderActiveView();
    showToast(`${created.type === 'craving' ? 'Craving' : 'Smoked'} added to history`, [
      {
        label: 'Undo',
        undo: true,
        onClick: async () => {
          await deleteEvent(created.id);
          state.events = await getAllEvents();
          renderActiveView();
        },
      },
    ]);
  }
}

async function handleDeleteCurrentEvent() {
  if (!state.editingId) return;
  const target = state.events.find((e) => e.id === state.editingId);
  if (!target) return;
  await deleteEvent(target.id);
  state.events = await getAllEvents();
  closeEventModal();
  renderActiveView();
  showToast('Event deleted', [
    {
      label: 'Undo',
      undo: true,
      onClick: async () => {
        await addEvent(target);
        state.events = await getAllEvents();
        renderActiveView();
      },
    },
  ]);
}

// ==================== Settings & Backup ====================
function openSettings() {
  $('#settingGoal').value = state.settings.dailySmokeGoal ?? '';
  $('#setting24h').checked = Boolean(state.settings.use24h);
  $('#settingHaptics').checked = Boolean(state.settings.haptics);
  $('#btnClearSample').hidden = !hasSampleData();
  $('#settingsSheetBackdrop').hidden = false;
}

function closeSettings() {
  $('#settingsSheetBackdrop').hidden = true;
}

function downloadFile(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function handleLoadSample() {
  if (hasSampleData()) {
    showToast('Sample data is already loaded', [], 2200);
    return;
  }
  const now = Date.now();
  const items = generateSampleEvents(now);
  await addEventsBulk(items);
  const hrSample = generateSampleHeartRate(items, now);
  await saveHrDataBulk(hrSample);
  [state.events, state.hrSamples, state.hrDaily] = await Promise.all([
    getAllEvents(),
    getAllHrSamples(),
    getAllHrDaily(),
  ]);
  state.hrOverlayDate = null;
  renderActiveView();
  showToast(`Loaded ${items.length} sample events + HR preview`, [], 3000);
}

async function handleClearSample() {
  const count = await clearSampleEvents();
  await clearSampleHrData();
  [state.events, state.hrSamples, state.hrDaily] = await Promise.all([
    getAllEvents(),
    getAllHrSamples(),
    getAllHrDaily(),
  ]);
  state.hrOverlayDate = null;
  renderActiveView();
  showToast(count ? `Removed ${count} sample events & sample HR` : 'Sample preview removed', [], 2600);
}

async function handleClearHrData() {
  if (!hasHrData()) return;
  const ok = window.confirm('Delete all imported Garmin heart rate data from this device?');
  if (!ok) return;
  await clearAllHrData();
  state.hrSamples = [];
  state.hrDaily = [];
  state.hrOverlayDate = null;
  renderActiveView();
  showToast('Heart rate data cleared', [], 2400);
}

async function handleClearAll() {
  if (!state.events.length && !hasHrData()) {
    showToast('No data to clear', [], 2000);
    return;
  }
  const ok = window.confirm(`Delete all ${state.events.length} logged events and any heart rate data from this device? This cannot be undone.`);
  if (!ok) return;
  await Promise.all([clearAllEvents(), clearAllHrData()]);
  state.events = [];
  state.hrSamples = [];
  state.hrDaily = [];
  state.hrOverlayDate = null;
  renderActiveView();
  closeSettings();
  showToast('All local data cleared', [], 2500);
}

async function handleImportJSON(file) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.events) ? parsed.events : null;
    if (!list) throw new Error('Invalid format');
    const valid = list.filter((e) => e && (e.type === 'craving' || e.type === 'smoke') && Number.isFinite(Number(e.timestamp)));
    if (valid.length) await addEventsBulk(valid);

    let hrImported = 0;
    if (Array.isArray(parsed.hrSamples) || Array.isArray(parsed.hrDaily)) {
      await saveHrDataBulk({
        samples: Array.isArray(parsed.hrSamples) ? parsed.hrSamples : [],
        daily: Array.isArray(parsed.hrDaily) ? parsed.hrDaily : [],
      });
      hrImported = (parsed.hrSamples || []).length + (parsed.hrDaily || []).length;
    }

    if (!valid.length && !hrImported) throw new Error('No valid events found');
    [state.events, state.hrSamples, state.hrDaily] = await Promise.all([
      getAllEvents(),
      getAllHrSamples(),
      getAllHrDaily(),
    ]);
    renderActiveView();
    showToast(`Imported ${valid.length} events${hrImported ? ' + HR data' : ''}`, [], 3000);
  } catch (err) {
    showToast(`Import failed: ${err.message}`, [], 3500);
  }
}

async function handleImportGarminHR(file) {
  try {
    const text = await file.text();
    const parsed = parseGarminHeartRateFile(text, file.name);
    await saveHrDataBulk({ samples: parsed.samples, daily: parsed.daily });
    [state.hrSamples, state.hrDaily] = await Promise.all([getAllHrSamples(), getAllHrDaily()]);
    const dates = getHrAvailableDates(state.hrSamples);
    if (dates.length) state.hrOverlayDate = dates[dates.length - 1];
    switchTab('insights');
    const summary = parsed.samples.length
      ? `${parsed.samples.length.toLocaleString()} HR readings (${parsed.daily.length}d)`
      : `${parsed.daily.length} daily HR summaries`;
    showToast(`Imported ${summary} from ${parsed.format}`, [], 3600);
  } catch (err) {
    showToast(`Garmin import failed: ${err.message}`, [], 4500);
  }
}

async function triggerInstallPrompt() {
  if (!state.deferredInstallPrompt) return;
  state.deferredInstallPrompt.prompt();
  await state.deferredInstallPrompt.userChoice;
  state.deferredInstallPrompt = null;
  $('#btnInstallTop').hidden = true;
  $('#installCard').hidden = true;
}

// ==================== Init ====================
function bindEvents() {
  // Bottom nav
  $$('.nav-item').forEach((n) => n.addEventListener('click', () => switchTab(n.dataset.tab)));
  $('#btnViewAllHistory').addEventListener('click', () => switchTab('history'));
  $('#btnNextMilestoneTeaser').addEventListener('click', () => switchTab('impact'));

  // Impact controls
  $$('#impactPeriodGroup .pill').forEach((b) => {
    b.addEventListener('click', () => {
      state.impactPeriod = b.dataset.period;
      renderImpactView();
    });
  });
  $$('#milestoneFilterGroup .pill').forEach((b) => {
    b.addEventListener('click', () => {
      state.milestoneHorizon = b.dataset.horizon;
      renderImpactView();
    });
  });
  $$('#impCurrencyToggle button').forEach((b) => {
    b.addEventListener('click', async () => {
      state.settings = await saveSettings({ currency: b.dataset.cur });
      renderImpactView();
    });
  });
  $('#impBaseline').addEventListener('change', async (e) => {
    const raw = e.target.value.trim();
    const n = raw === '' ? null : Math.max(0.5, Math.min(100, Number(raw)));
    state.settings = await saveSettings({ baselinePerDay: n && Number.isFinite(n) ? n : null });
    renderImpactView();
  });
  $('#impPricePack').addEventListener('change', async (e) => {
    const n = Math.max(0, Math.min(10000, Number(e.target.value)));
    state.settings = await saveSettings({ pricePerPack: Number.isFinite(n) ? n : 200 });
    renderImpactView();
  });
  $('#impCigsPack').addEventListener('change', async (e) => {
    const n = Math.max(1, Math.min(50, Math.round(Number(e.target.value))));
    state.settings = await saveSettings({ cigsPerPack: Number.isFinite(n) && n >= 1 ? n : 20 });
    renderImpactView();
  });
  $('#impMinsCig').addEventListener('change', async (e) => {
    const n = Math.max(1, Math.min(30, Math.round(Number(e.target.value))));
    state.settings = await saveSettings({ minsPerCig: Number.isFinite(n) && n >= 1 ? n : 6 });
    renderImpactView();
  });

  // Quick buttons
  $('#btnQuickCraving').addEventListener('click', (e) => handleQuickLog('craving', e.currentTarget));
  $('#btnQuickSmoke').addEventListener('click', (e) => handleQuickLog('smoke', e.currentTarget));

  // Add history buttons
  $('#btnAddHistoryHome').addEventListener('click', () => openAddModal('craving'));
  $('#btnAddHistoryTab').addEventListener('click', () => openAddModal('craving'));

  // Sample banner
  $('#btnClearSampleBanner').addEventListener('click', handleClearSample);
  $('#btnLoadSampleInsights').addEventListener('click', handleLoadSample);

  // Insights controls
  $$('#insightRangeGroup .pill').forEach((b) => {
    b.addEventListener('click', () => {
      state.insightRange = Number(b.dataset.range);
      renderInsightsView();
    });
  });
  $$('#insightSeriesGroup .pill').forEach((b) => {
    b.addEventListener('click', () => {
      state.insightSeries = b.dataset.series;
      renderInsightsView();
    });
  });
  $$('#distViewToggle button').forEach((b) => {
    b.addEventListener('click', () => {
      state.distView = b.dataset.distView;
      renderInsightsView();
    });
  });
  $$('#hourlyMetricToggle button').forEach((b) => {
    b.addEventListener('click', () => {
      state.hourlyMetric = b.dataset.metric;
      renderInsightsView();
    });
  });

  // History controls
  $$('#historyFilterGroup .pill').forEach((b) => {
    b.addEventListener('click', () => {
      state.historyFilter = b.dataset.filter;
      renderHistoryView();
    });
  });
  $('#historySearch').addEventListener('input', (e) => {
    state.historySearch = e.target.value;
    renderHistoryView();
  });

  // Event modal
  $('#btnCloseEventSheet').addEventListener('click', closeEventModal);
  $('#eventSheetBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'eventSheetBackdrop') closeEventModal();
  });
  $$('.type-opt').forEach((b) => {
    b.addEventListener('click', () => {
      state.formType = b.dataset.evtType;
      syncModalUI();
    });
  });
  $$('#quickTimeChips .chip').forEach((b) => {
    b.addEventListener('click', () => {
      const off = b.dataset.offset;
      let ts = Date.now();
      if (off === 'yesterday') ts -= 24 * 60 * 60 * 1000;
      else ts -= Number(off) * 60 * 1000;
      $('#evtDate').value = toDateInputValue(ts);
      $('#evtTime').value = toTimeInputValue(ts);
    });
  });
  $$('.int-btn').forEach((b) => {
    b.addEventListener('click', () => {
      const val = Number(b.dataset.int);
      state.formIntensity = state.formIntensity === val ? null : val;
      syncModalUI();
    });
  });
  $('#eventForm').addEventListener('submit', handleSaveEvent);
  $('#btnDeleteEvent').addEventListener('click', handleDeleteCurrentEvent);

  // Settings modal
  $('#btnOpenSettings').addEventListener('click', openSettings);
  $('#btnCloseSettingsSheet').addEventListener('click', closeSettings);
  $('#settingsSheetBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'settingsSheetBackdrop') closeSettings();
  });
  $$('#themeToggle button').forEach((b) => {
    b.addEventListener('click', async () => {
      state.settings = await saveSettings({ theme: b.dataset.themeVal });
      applyTheme();
    });
  });
  $('#settingGoal').addEventListener('change', async (e) => {
    const raw = e.target.value.trim();
    const n = raw === '' ? null : Math.max(0, Math.min(100, Math.round(Number(raw))));
    state.settings = await saveSettings({ dailySmokeGoal: n > 0 ? n : null });
    renderTrackView();
  });
  $('#setting24h').addEventListener('change', async (e) => {
    state.settings = await saveSettings({ use24h: e.target.checked });
    renderActiveView();
  });
  $('#settingHaptics').addEventListener('change', async (e) => {
    state.settings = await saveSettings({ haptics: e.target.checked });
  });

  // Backup & data actions
  $('#btnExportJSON').addEventListener('click', () => {
    const date = toDateInputValue(Date.now());
    downloadFile(
      buildExportJSON(state.events, state.settings, state.hrSamples, state.hrDaily),
      `clearlog-backup-${date}.json`,
      'application/json'
    );
    showToast('Exported JSON backup', [], 2200);
  });
  $('#btnExportCSV').addEventListener('click', () => {
    const date = toDateInputValue(Date.now());
    downloadFile(buildExportCSV(state.events), `clearlog-logs-${date}.csv`, 'text/csv');
    showToast('Exported CSV spreadsheet', [], 2200);
  });
  $('#btnImportJSON').addEventListener('click', () => $('#importFileInput').click());
  $('#importFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportJSON(file);
    e.target.value = '';
  });
  const triggerHrImport = () => $('#importHrFileInput').click();
  $('#btnImportGarminHR').addEventListener('click', triggerHrImport);
  $('#btnImportHrInline').addEventListener('click', triggerHrImport);
  $('#btnImportHrEmpty').addEventListener('click', triggerHrImport);
  $('#btnSyncHcInline').addEventListener('click', () => triggerHealthConnectSync(30));
  $('#btnSyncHcEmpty').addEventListener('click', () => triggerHealthConnectSync(30));
  $('#btnSyncHcSettings').addEventListener('click', () => {
    closeSettings();
    triggerHealthConnectSync(30);
  });
  $('#importHrFileInput').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportGarminHR(file);
    e.target.value = '';
  });
  $('#btnHrPrevDay').addEventListener('click', () => {
    const dates = getHrAvailableDates(state.hrSamples);
    const idx = dates.indexOf(state.hrOverlayDate);
    if (idx > 0) {
      state.hrOverlayDate = dates[idx - 1];
      renderHrInsights(state.insightRange, Date.now());
    }
  });
  $('#btnHrNextDay').addEventListener('click', () => {
    const dates = getHrAvailableDates(state.hrSamples);
    const idx = dates.indexOf(state.hrOverlayDate);
    if (idx >= 0 && idx < dates.length - 1) {
      state.hrOverlayDate = dates[idx + 1];
      renderHrInsights(state.insightRange, Date.now());
    }
  });
  $('#btnLoadSampleSettings').addEventListener('click', async () => {
    await handleLoadSample();
    closeSettings();
  });
  $('#btnClearSample').addEventListener('click', async () => {
    await handleClearSample();
    closeSettings();
  });
  $('#btnClearHrData').addEventListener('click', async () => {
    await handleClearHrData();
    closeSettings();
  });
  $('#btnClearAll').addEventListener('click', handleClearAll);

  // Install prompt buttons
  $('#btnInstallTop').addEventListener('click', triggerInstallPrompt);
  $('#btnInstallSettings').addEventListener('click', triggerInstallPrompt);
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    $('#btnInstallTop').hidden = false;
    $('#installCard').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    state.deferredInstallPrompt = null;
    $('#btnInstallTop').hidden = true;
    $('#installCard').hidden = true;
    showToast('ClearLog installed to home screen', [], 2800);
  });

  // Escape closes modals
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!$('#eventSheetBackdrop').hidden) closeEventModal();
      if (!$('#settingsSheetBackdrop').hidden) closeSettings();
    }
  });

  // Follow system theme changes if set to 'system'
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (state.settings.theme === 'system') applyTheme();
    });
  }
}

async function handleShortcutParam() {
  const params = new URLSearchParams(window.location.search);
  const quick = params.get('quick');
  if (quick === 'craving' || quick === 'smoke') {
    window.history.replaceState({}, '', window.location.pathname);
    await handleQuickLog(quick, quick === 'craving' ? $('#btnQuickCraving') : $('#btnQuickSmoke'));
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // ignore registration issues in restricted preview environments
    });
  }
}

async function bootstrap() {
  buildTriggerChips();
  bindEvents();

  state.settings = await getSettings();
  applyTheme();
  [state.events, state.hrSamples, state.hrDaily] = await Promise.all([
    getAllEvents(),
    getAllHrSamples(),
    getAllHrDaily(),
  ]);
  updateHcUI();
  renderActiveView();

  // Auto-sync Garmin heart rate silently when running inside Android APK with Health Connect permission
  if (hasNativeHC() && getHcStatus().available && getHcStatus().hasPermission) {
    try {
      window.ClearLogHC.syncHeartRateSilent(30);
    } catch {
      // ignore
    }
  }

  // Handle Android home-screen shortcut launch (?quick=craving | ?quick=smoke)
  await handleShortcutParam();

  // Update live "time since" counters every 30s
  setInterval(() => {
    if (state.activeTab === 'track') renderTrackView();
    else if (state.activeTab === 'impact') renderImpactView();
  }, 30000);

  registerServiceWorker();
}

bootstrap();
