// Zero-dependency interactive SVG chart renderers (100% offline, sharp on high-DPI Android screens).

import { formatHourLabel, formatHourRange, formatTime } from './analytics.js';

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function niceMax(val) {
  if (val <= 0) return 4;
  if (val <= 1) return Math.ceil(val * 4) / 4;
  if (val <= 4) return Math.ceil(val);
  if (val <= 10) return Math.ceil(val / 2) * 2;
  if (val <= 25) return Math.ceil(val / 5) * 5;
  if (val <= 100) return Math.ceil(val / 10) * 10;
  return Math.ceil(val / 25) * 25;
}

function fmtVal(v, isAvg) {
  if (!isAvg) return String(Math.round(v));
  return v === 0 ? '0' : v < 10 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v));
}

function smoothPath(pts) {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

function emptyState(container, msg) {
  container.innerHTML = `<div class="chart-empty">${msg}</div>`;
}

// 1. Compact 24-hour Today timeline strip for Home/Track screen
export function renderMiniTodayStrip(container, todayEvents, use24h = false) {
  container.innerHTML = '';
  const W = 340;
  const H = 62;
  const padL = 8;
  const padR = 8;
  const trackW = W - padL - padR;
  const now = new Date();
  const nowHour = now.getHours() + now.getMinutes() / 60;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'mini-strip-svg', role: 'img', 'aria-label': "Today's timeline of cravings and smokes" });

  // Track background line
  svg.appendChild(svgEl('rect', { x: padL, y: 26, width: trackW, height: 6, rx: 3, class: 'strip-track' }));
  // Elapsed daylight progress
  const nowX = padL + (nowHour / 24) * trackW;
  svg.appendChild(svgEl('rect', { x: padL, y: 26, width: Math.max(0, nowX - padL), height: 6, rx: 3, class: 'strip-elapsed' }));

  // Subtle tick marks every 6 hours
  [0, 6, 12, 18, 24].forEach((h) => {
    const x = padL + (h / 24) * trackW;
    svg.appendChild(svgEl('line', { x1: x, y1: 35, x2: x, y2: 40, class: 'strip-tick' }));
    if (h < 24) {
      const label = formatHourLabel(h, use24h);
      const t = svgEl('text', { x: h === 0 ? x : x, y: 54, 'text-anchor': h === 0 ? 'start' : 'middle', class: 'axis-text-sm' });
      t.textContent = label;
      svg.appendChild(t);
    } else {
      const t = svgEl('text', { x, y: 54, 'text-anchor': 'end', class: 'axis-text-sm' });
      t.textContent = use24h ? '24' : '12a';
      svg.appendChild(t);
    }
  });

  // Event dots (cravings sit slightly above track, smokes sit directly below)
  for (const e of todayEvents) {
    const d = new Date(e.timestamp);
    const frac = (d.getHours() + d.getMinutes() / 60) / 24;
    const cx = padL + frac * trackW;
    const isCrave = e.type === 'craving';
    const cy = isCrave ? 16 : 29;
    svg.appendChild(svgEl('circle', {
      cx: cx.toFixed(1),
      cy,
      r: isCrave ? 4.2 : 4.6,
      class: isCrave ? 'dot-craving' : 'dot-smoke',
    }));
  }

  // "Now" needle
  svg.appendChild(svgEl('line', { x1: nowX.toFixed(1), y1: 8, x2: nowX.toFixed(1), y2: 38, class: 'strip-now' }));

  container.appendChild(svg);
}

// 2. 24-Hour Distribution Chart
export function renderHourlyChart(container, readoutEl, dist, options = {}) {
  const { mode = 'both', metric = 'total', use24h = false } = options;
  container.innerHTML = '';
  const { buckets, totalEvents } = dist;

  if (totalEvents === 0) {
    emptyState(container, 'Log a few events to see how cravings and smoking are spread across your day.');
    if (readoutEl) readoutEl.textContent = 'No data in selected range';
    return;
  }

  const isAvg = metric === 'avg';
  const showCrave = mode === 'both' || mode === 'craving';
  const showSmoke = mode === 'both' || mode === 'smoke';

  let rawMax = 0;
  for (const b of buckets) {
    if (showCrave) rawMax = Math.max(rawMax, isAvg ? b.avgCravings : b.cravings);
    if (showSmoke) rawMax = Math.max(rawMax, isAvg ? b.avgSmokes : b.smokes);
  }
  const yMax = niceMax(rawMax);

  const W = 380;
  const H = 210;
  const padL = 28;
  const padR = 8;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const colW = plotW / 24;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': 'Hourly distribution chart' });

  // Gridlines
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const val = (yMax / steps) * i;
    const y = padT + plotH - (val / yMax) * plotH;
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: i === 0 ? 'grid-baseline' : 'grid-line' }));
    if (i === 0 || i === 2 || i === 4) {
      const label = svgEl('text', { x: padL - 6, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' });
      label.textContent = fmtVal(val, isAvg);
      svg.appendChild(label);
    }
  }

  const highlightRect = svgEl('rect', { x: 0, y: padT, width: colW, height: plotH, rx: 4, class: 'hover-band', opacity: 0 });
  svg.appendChild(highlightRect);

  const setReadout = (b) => {
    if (!readoutEl) return;
    if (!b) {
      readoutEl.innerHTML = 'Tap any hour bar to inspect counts';
      highlightRect.setAttribute('opacity', '0');
      return;
    }
    const cVal = isAvg ? `${fmtVal(b.avgCravings, true)}/d` : b.cravings;
    const sVal = isAvg ? `${fmtVal(b.avgSmokes, true)}/d` : b.smokes;
    readoutEl.innerHTML = `<strong>${formatHourRange(b.hour, use24h)}</strong> · <span class="txt-crave">${cVal} craving${!isAvg && b.cravings === 1 ? '' : 's'}</span> · <span class="txt-smoke">${sVal} smoked</span>`;
    highlightRect.setAttribute('x', (padL + b.hour * colW).toFixed(1));
    highlightRect.setAttribute('opacity', '1');
  };

  buckets.forEach((b, i) => {
    const x0 = padL + i * colW;
    const cVal = isAvg ? b.avgCravings : b.cravings;
    const sVal = isAvg ? b.avgSmokes : b.smokes;

    if (mode === 'both') {
      const bw = Math.max(3.5, colW * 0.34);
      const gap = 1.5;
      const startX = x0 + (colW - (bw * 2 + gap)) / 2;
      if (cVal > 0) {
        const bh = Math.max(3, (cVal / yMax) * plotH);
        svg.appendChild(svgEl('rect', { x: startX, y: padT + plotH - bh, width: bw, height: bh, rx: 2, class: 'bar-craving' }));
      }
      if (sVal > 0) {
        const bh = Math.max(3, (sVal / yMax) * plotH);
        svg.appendChild(svgEl('rect', { x: startX + bw + gap, y: padT + plotH - bh, width: bw, height: bh, rx: 2, class: 'bar-smoke' }));
      }
    } else {
      const bw = Math.max(5, colW * 0.62);
      const startX = x0 + (colW - bw) / 2;
      const v = mode === 'craving' ? cVal : sVal;
      if (v > 0) {
        const bh = Math.max(3, (v / yMax) * plotH);
        svg.appendChild(svgEl('rect', {
          x: startX,
          y: padT + plotH - bh,
          width: bw,
          height: bh,
          rx: 2.5,
          class: mode === 'craving' ? 'bar-craving' : 'bar-smoke',
        }));
      }
    }

    // X-axis tick labels every 4 hours
    if (i % 4 === 0 || i === 23) {
      if (i % 4 === 0) {
        const lbl = svgEl('text', { x: x0 + colW / 2, y: H - 8, 'text-anchor': 'middle', class: 'axis-text' });
        lbl.textContent = formatHourLabel(i, use24h);
        svg.appendChild(lbl);
      }
    }

    // Hit zone
    const hit = svgEl('rect', { x: x0, y: padT, width: colW, height: plotH + padB, fill: 'transparent', class: 'chart-hit' });
    hit.addEventListener('pointerenter', () => setReadout(b));
    hit.addEventListener('click', (e) => {
      e.stopPropagation();
      setReadout(b);
    });
    svg.appendChild(hit);
  });

  svg.addEventListener('pointerleave', () => setReadout(null));
  setReadout(null);
  container.appendChild(svg);
}

// 3. Time-of-Day Blocks (Horizontal bars — super scannable on mobile)
export function renderTimeBlocksChart(container, data, options = {}) {
  const { mode = 'both' } = options;
  container.innerHTML = '';
  const { blocks, totalEvents } = data;
  if (totalEvents === 0) {
    emptyState(container, 'No events in this time range yet.');
    return;
  }

  const showCrave = mode === 'both' || mode === 'craving';
  const showSmoke = mode === 'both' || mode === 'smoke';
  let maxVal = 1;
  for (const b of blocks) {
    if (showCrave) maxVal = Math.max(maxVal, b.cravings);
    if (showSmoke) maxVal = Math.max(maxVal, b.smokes);
  }

  const wrap = document.createElement('div');
  wrap.className = 'block-bars';
  for (const b of blocks) {
    const row = document.createElement('div');
    row.className = 'block-row';
    const cPct = (b.cravings / maxVal) * 100;
    const sPct = (b.smokes / maxVal) * 100;
    row.innerHTML = `
      <div class="block-meta">
        <span class="block-name">${b.label}</span>
        <span class="block-range">${b.range}</span>
      </div>
      <div class="block-tracks">
        ${showCrave ? `<div class="h-bar-line"><div class="h-bar bar-fill-craving" style="width:${b.cravings ? Math.max(4, cPct) : 0}%"></div><span class="h-bar-val">${b.cravings}</span></div>` : ''}
        ${showSmoke ? `<div class="h-bar-line"><div class="h-bar bar-fill-smoke" style="width:${b.smokes ? Math.max(4, sPct) : 0}%"></div><span class="h-bar-val">${b.smokes}</span></div>` : ''}
      </div>
    `;
    wrap.appendChild(row);
  }
  container.appendChild(wrap);
}

// 4. Trend Over Time Chart (Daily bars + smooth moving average trendline)
export function renderTrendChart(container, readoutEl, trend, options = {}) {
  const { mode = 'both' } = options;
  container.innerHTML = '';
  const { points, windowSize } = trend;
  const total = trend.currCravings + trend.currSmokes;

  if (total === 0) {
    emptyState(container, 'Log events across a few days (or backfill history) to see your trend over time.');
    if (readoutEl) readoutEl.textContent = 'No data in selected range';
    return;
  }

  const showCrave = mode === 'both' || mode === 'craving';
  const showSmoke = mode === 'both' || mode === 'smoke';

  let rawMax = 0;
  for (const p of points) {
    if (showCrave) rawMax = Math.max(rawMax, p.cravings, p.cravingMA);
    if (showSmoke) rawMax = Math.max(rawMax, p.smokes, p.smokeMA);
  }
  const yMax = niceMax(rawMax);

  const W = 380;
  const H = 220;
  const padL = 28;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = points.length;
  const stepX = n > 1 ? plotW / (n - 1) : plotW;
  const barSlotW = n > 1 ? plotW / n : plotW * 0.4;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': 'Trend over time chart' });

  // Soft gradients for trendline area
  const defs = svgEl('defs');
  defs.innerHTML = `
    <linearGradient id="gradCrave" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--craving)" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="var(--craving)" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="gradSmoke" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--smoke)" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="var(--smoke)" stop-opacity="0"/>
    </linearGradient>
  `;
  svg.appendChild(defs);

  // Horizontal gridlines
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const val = (yMax / steps) * i;
    const y = padT + plotH - (val / yMax) * plotH;
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: i === 0 ? 'grid-baseline' : 'grid-line' }));
    if (i === 0 || i === 2 || i === 4) {
      const lbl = svgEl('text', { x: padL - 6, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' });
      lbl.textContent = fmtVal(val, false);
      svg.appendChild(lbl);
    }
  }

  const getX = (i) => (n > 1 ? padL + (i + 0.5) * barSlotW : padL + plotW / 2);
  const getY = (v) => padT + plotH - (v / yMax) * plotH;

  // Daily subtle bars behind moving average line
  const maxBarW = Math.min(12, Math.max(2, barSlotW * (mode === 'both' ? 0.32 : 0.56)));
  points.forEach((p, i) => {
    const cx = getX(i);
    if (mode === 'both') {
      if (p.cravings > 0) {
        const h = Math.max(2, (p.cravings / yMax) * plotH);
        svg.appendChild(svgEl('rect', { x: cx - maxBarW - 0.5, y: padT + plotH - h, width: maxBarW, height: h, rx: 1.5, class: 'trend-bar-craving' }));
      }
      if (p.smokes > 0) {
        const h = Math.max(2, (p.smokes / yMax) * plotH);
        svg.appendChild(svgEl('rect', { x: cx + 0.5, y: padT + plotH - h, width: maxBarW, height: h, rx: 1.5, class: 'trend-bar-smoke' }));
      }
    } else {
      const v = mode === 'craving' ? p.cravings : p.smokes;
      if (v > 0) {
        const h = Math.max(2, (v / yMax) * plotH);
        svg.appendChild(svgEl('rect', { x: cx - maxBarW / 2, y: padT + plotH - h, width: maxBarW, height: h, rx: 1.5, class: mode === 'craving' ? 'trend-bar-craving' : 'trend-bar-smoke' }));
      }
    }
  });

  // Moving average lines
  if (showCrave && n > 1) {
    const cPts = points.map((p, i) => ({ x: getX(i), y: getY(p.cravingMA) }));
    const d = smoothPath(cPts);
    const areaD = `${d} L ${cPts[cPts.length - 1].x.toFixed(1)} ${padT + plotH} L ${cPts[0].x.toFixed(1)} ${padT + plotH} Z`;
    svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#gradCrave)' }));
    svg.appendChild(svgEl('path', { d, fill: 'none', class: 'line-craving' }));
  }
  if (showSmoke && n > 1) {
    const sPts = points.map((p, i) => ({ x: getX(i), y: getY(p.smokeMA) }));
    const d = smoothPath(sPts);
    const areaD = `${d} L ${sPts[sPts.length - 1].x.toFixed(1)} ${padT + plotH} L ${sPts[0].x.toFixed(1)} ${padT + plotH} Z`;
    svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#gradSmoke)' }));
    svg.appendChild(svgEl('path', { d, fill: 'none', class: 'line-smoke' }));
  }

  // X-axis date labels (5 evenly spaced)
  const labelCount = Math.min(n, 5);
  const labelIndices = new Set();
  for (let k = 0; k < labelCount; k++) {
    labelIndices.add(Math.round((k / Math.max(1, labelCount - 1)) * (n - 1)));
  }
  for (const idx of labelIndices) {
    const lbl = svgEl('text', { x: getX(idx), y: H - 8, 'text-anchor': idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle', class: 'axis-text' });
    lbl.textContent = points[idx].axisLabel;
    svg.appendChild(lbl);
  }

  // Interactive scrubber crosshair
  const crosshair = svgEl('line', { x1: 0, y1: padT, x2: 0, y2: padT + plotH, class: 'crosshair', opacity: 0 });
  const cDot = svgEl('circle', { r: 4.5, class: 'dot-craving-outline', opacity: 0 });
  const sDot = svgEl('circle', { r: 4.5, class: 'dot-smoke-outline', opacity: 0 });
  svg.appendChild(crosshair);
  if (showCrave) svg.appendChild(cDot);
  if (showSmoke) svg.appendChild(sDot);

  const showPoint = (idx) => {
    if (!readoutEl) return;
    if (idx === null || idx < 0 || idx >= n) {
      readoutEl.innerHTML = `Bars = daily count · Curve = ${windowSize}-day avg (tap to inspect)`;
      crosshair.setAttribute('opacity', '0');
      cDot.setAttribute('opacity', '0');
      sDot.setAttribute('opacity', '0');
      return;
    }
    const p = points[idx];
    const x = getX(idx).toFixed(1);
    crosshair.setAttribute('x1', x);
    crosshair.setAttribute('x2', x);
    crosshair.setAttribute('opacity', '1');
    if (showCrave) {
      cDot.setAttribute('cx', x);
      cDot.setAttribute('cy', getY(p.cravingMA).toFixed(1));
      cDot.setAttribute('opacity', '1');
    }
    if (showSmoke) {
      sDot.setAttribute('cx', x);
      sDot.setAttribute('cy', getY(p.smokeMA).toFixed(1));
      sDot.setAttribute('opacity', '1');
    }
    readoutEl.innerHTML = `<strong>${p.shortLabel}</strong> · <span class="txt-crave">${p.cravings} craving${p.cravings === 1 ? '' : 's'}</span> · <span class="txt-smoke">${p.smokes} smoked</span>`;
  };

  const overlay = svgEl('rect', { x: padL, y: padT, width: plotW, height: plotH + padB, fill: 'transparent', class: 'chart-hit' });
  const handlePointer = (ev) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((ev.clientX - rect.left) / rect.width) * W;
    const rawIdx = Math.floor((relX - padL) / barSlotW);
    const idx = Math.max(0, Math.min(n - 1, rawIdx));
    showPoint(idx);
  };
  overlay.addEventListener('pointerdown', handlePointer);
  overlay.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'mouse' || ev.buttons > 0) handlePointer(ev);
  });
  overlay.addEventListener('pointerleave', () => showPoint(null));
  svg.appendChild(overlay);

  // Silence unused var
  void stepX;

  showPoint(null);
  container.appendChild(svg);
}

// 5. Weekday Pattern (Mon - Sun)
export function renderWeekdayChart(container, buckets) {
  container.innerHTML = '';
  const maxVal = Math.max(1, ...buckets.map((b) => Math.max(b.cravings, b.smokes)));
  const total = buckets.reduce((s, b) => s + b.cravings + b.smokes, 0);
  if (total === 0) {
    emptyState(container, 'No weekday data yet.');
    return;
  }

  const W = 380;
  const H = 148;
  const padL = 12;
  const padR = 12;
  const padT = 20;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const colW = plotW / 7;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': 'Day of week distribution' });
  svg.appendChild(svgEl('line', { x1: padL, y1: padT + plotH, x2: W - padR, y2: padT + plotH, class: 'grid-baseline' }));

  buckets.forEach((b, i) => {
    const x0 = padL + i * colW;
    const bw = Math.min(16, colW * 0.30);
    const gap = 3;
    const startX = x0 + (colW - (bw * 2 + gap)) / 2;

    if (b.cravings > 0) {
      const h = Math.max(4, (b.cravings / maxVal) * plotH);
      svg.appendChild(svgEl('rect', { x: startX, y: padT + plotH - h, width: bw, height: h, rx: 3, class: 'bar-craving' }));
      const tv = svgEl('text', { x: startX + bw / 2, y: padT + plotH - h - 4, 'text-anchor': 'middle', class: 'axis-text-sm' });
      tv.textContent = String(b.cravings);
      svg.appendChild(tv);
    }
    if (b.smokes > 0) {
      const h = Math.max(4, (b.smokes / maxVal) * plotH);
      svg.appendChild(svgEl('rect', { x: startX + bw + gap, y: padT + plotH - h, width: bw, height: h, rx: 3, class: 'bar-smoke' }));
      const tv = svgEl('text', { x: startX + bw + gap + bw / 2, y: padT + plotH - h - 4, 'text-anchor': 'middle', class: 'axis-text-sm' });
      tv.textContent = String(b.smokes);
      svg.appendChild(tv);
    }

    const lbl = svgEl('text', { x: x0 + colW / 2, y: H - 7, 'text-anchor': 'middle', class: 'axis-text' });
    lbl.textContent = b.label;
    svg.appendChild(lbl);
  });

  container.appendChild(svg);
}

// 6. Top Triggers Breakdown
export function renderTriggerChart(container, stats) {
  container.innerHTML = '';
  if (!stats.length) {
    emptyState(container, 'Add optional trigger tags (like Coffee or Stress) to discover what sparks cravings.');
    return;
  }
  const maxTotal = Math.max(1, stats[0].total);
  const wrap = document.createElement('div');
  wrap.className = 'trigger-bars';

  for (const s of stats) {
    const cW = (s.cravings / maxTotal) * 100;
    const sW = (s.smokes / maxTotal) * 100;
    const row = document.createElement('div');
    row.className = 'trigger-row';
    row.innerHTML = `
      <div class="trigger-head">
        <span class="trigger-name">${escapeHtml(s.trigger)}</span>
        <span class="trigger-counts"><span class="txt-crave">${s.cravings}</span> / <span class="txt-smoke">${s.smokes}</span></span>
      </div>
      <div class="trigger-track">
        ${s.cravings ? `<div class="trigger-seg bar-fill-craving" style="width:${cW}%"></div>` : ''}
        ${s.smokes ? `<div class="trigger-seg bar-fill-smoke" style="width:${sW}%"></div>` : ''}
      </div>
    `;
    wrap.appendChild(row);
  }
  container.appendChild(wrap);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 7. Dual-axis Resting HR vs Daily Smoked Trend Chart
export function renderRestingHrTrendChart(container, readoutEl, data) {
  container.innerHTML = '';
  const { points, metricLabel } = data;
  const withHr = points.filter((p) => p.hr !== null);
  if (withHr.length === 0) {
    emptyState(container, 'No heart rate summaries in this date range.');
    if (readoutEl) readoutEl.textContent = 'No HR data in selected range';
    return;
  }

  const hrVals = withHr.map((p) => p.hr);
  const hrMin = Math.floor((Math.min(...hrVals) - 4) / 5) * 5;
  const hrMax = Math.ceil((Math.max(...hrVals) + 4) / 5) * 5;
  const hrSpan = Math.max(5, hrMax - hrMin);
  const smokeMax = Math.max(1, ...points.map((p) => p.smokes));

  const W = 380;
  const H = 190;
  const padL = 32;
  const padR = 12;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const n = points.length;
  const slotW = n > 1 ? plotW / n : plotW * 0.5;
  const getX = (i) => (n > 1 ? padL + (i + 0.5) * slotW : padL + plotW / 2);
  const getHrY = (v) => padT + plotH - ((v - hrMin) / hrSpan) * plotH;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': `${metricLabel} vs smoked count chart` });
  const defs = svgEl('defs');
  defs.innerHTML = `
    <linearGradient id="gradHr" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--hr)" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="var(--hr)" stop-opacity="0"/>
    </linearGradient>
  `;
  svg.appendChild(defs);

  // Horizontal gridlines (BPM scale)
  for (let i = 0; i <= 2; i++) {
    const val = hrMin + (hrSpan / 2) * i;
    const y = getHrY(val);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: i === 0 ? 'grid-baseline' : 'grid-line' }));
    const lbl = svgEl('text', { x: padL - 5, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' });
    lbl.textContent = String(Math.round(val));
    svg.appendChild(lbl);
  }

  // Subtle daily smoke bars (scaled to bottom 45% of plot so HR line reads clearly)
  const barW = Math.min(10, Math.max(2, slotW * 0.48));
  points.forEach((p, i) => {
    if (p.smokes > 0) {
      const h = Math.max(3, (p.smokes / smokeMax) * (plotH * 0.44));
      svg.appendChild(svgEl('rect', { x: getX(i) - barW / 2, y: padT + plotH - h, width: barW, height: h, rx: 1.5, class: 'trend-bar-smoke' }));
    }
  });

  // Resting HR smooth line across valid points
  const hrPts = points
    .map((p, i) => (p.hr !== null ? { x: getX(i), y: getHrY(p.hr) } : null))
    .filter(Boolean);
  if (hrPts.length > 1) {
    const d = smoothPath(hrPts);
    const areaD = `${d} L ${hrPts[hrPts.length - 1].x.toFixed(1)} ${padT + plotH} L ${hrPts[0].x.toFixed(1)} ${padT + plotH} Z`;
    svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#gradHr)' }));
    svg.appendChild(svgEl('path', { d, fill: 'none', class: 'line-hr' }));
  } else if (hrPts.length === 1) {
    svg.appendChild(svgEl('circle', { cx: hrPts[0].x, cy: hrPts[0].y, r: 4, class: 'dot-hr-outline' }));
  }

  // X-axis date ticks
  const labelCount = Math.min(n, 5);
  const labelIndices = new Set();
  for (let k = 0; k < labelCount; k++) {
    labelIndices.add(Math.round((k / Math.max(1, labelCount - 1)) * (n - 1)));
  }
  for (const idx of labelIndices) {
    const lbl = svgEl('text', { x: getX(idx), y: H - 8, 'text-anchor': idx === 0 ? 'start' : idx === n - 1 ? 'end' : 'middle', class: 'axis-text' });
    lbl.textContent = points[idx].axisLabel;
    svg.appendChild(lbl);
  }

  // Interactive scrubber
  const crosshair = svgEl('line', { x1: 0, y1: padT, x2: 0, y2: padT + plotH, class: 'crosshair', opacity: 0 });
  const hDot = svgEl('circle', { r: 4.5, class: 'dot-hr-outline', opacity: 0 });
  svg.appendChild(crosshair);
  svg.appendChild(hDot);

  const showPoint = (idx) => {
    if (!readoutEl) return;
    if (idx === null || idx < 0 || idx >= n) {
      readoutEl.innerHTML = `Line = ${metricLabel} (bpm) · Bars = smoked/day (tap to inspect)`;
      crosshair.setAttribute('opacity', '0');
      hDot.setAttribute('opacity', '0');
      return;
    }
    const p = points[idx];
    const x = getX(idx).toFixed(1);
    crosshair.setAttribute('x1', x);
    crosshair.setAttribute('x2', x);
    crosshair.setAttribute('opacity', '1');
    if (p.hr !== null) {
      hDot.setAttribute('cx', x);
      hDot.setAttribute('cy', getHrY(p.hr).toFixed(1));
      hDot.setAttribute('opacity', '1');
    } else {
      hDot.setAttribute('opacity', '0');
    }
    const hrTxt = p.hr !== null ? `<span class="txt-hr">${p.hr} bpm</span>` : '<span class="txt-dim">no HR</span>';
    readoutEl.innerHTML = `<strong>${p.shortLabel}</strong> · ${hrTxt} · <span class="txt-smoke">${p.smokes} smoked</span>`;
  };

  const overlay = svgEl('rect', { x: padL, y: padT, width: plotW, height: plotH + padB, fill: 'transparent', class: 'chart-hit' });
  const onPtr = (ev) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((ev.clientX - rect.left) / rect.width) * W;
    const idx = Math.max(0, Math.min(n - 1, Math.floor((relX - padL) / slotW)));
    showPoint(idx);
  };
  overlay.addEventListener('pointerdown', onPtr);
  overlay.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'mouse' || ev.buttons > 0) onPtr(ev);
  });
  overlay.addEventListener('pointerleave', () => showPoint(null));
  svg.appendChild(overlay);

  showPoint(null);
  container.appendChild(svg);
}

// 8. 24-Hour Heart Rate + Craving/Smoke Overlay Chart
export function renderHrOverlayChart(container, readoutEl, data, use24h = false) {
  container.innerHTML = '';
  const { samples, events, minHr, maxHr } = data;
  if (!samples || samples.length === 0) {
    emptyState(container, 'No intraday heart rate samples for this day.');
    if (readoutEl) readoutEl.textContent = 'Daily summary only — import timestamped HR for 24h curve';
    return;
  }

  // Downsample gently for crisp SVG rendering if > 300 points
  const step = Math.max(1, Math.ceil(samples.length / 280));
  const plotted = samples.filter((_, i) => i % step === 0 || i === samples.length - 1);

  const yMin = Math.floor((minHr - 5) / 10) * 10;
  const yMax = Math.ceil((maxHr + 5) / 10) * 10;
  const ySpan = Math.max(10, yMax - yMin);

  const W = 380;
  const H = 190;
  const padL = 32;
  const padR = 10;
  const padT = 14;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xForHour = (h) => padL + (h / 24) * plotW;
  const yForBpm = (b) => padT + plotH - ((b - yMin) / ySpan) * plotH;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': '24-hour heart rate and events overlay' });
  const defs = svgEl('defs');
  defs.innerHTML = `
    <linearGradient id="gradHrDay" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="var(--hr)" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="var(--hr)" stop-opacity="0"/>
    </linearGradient>
  `;
  svg.appendChild(defs);

  // Horizontal gridlines
  for (let i = 0; i <= 2; i++) {
    const val = yMin + (ySpan / 2) * i;
    const y = yForBpm(val);
    svg.appendChild(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, class: i === 0 ? 'grid-baseline' : 'grid-line' }));
    const lbl = svgEl('text', { x: padL - 5, y: y + 3.5, 'text-anchor': 'end', class: 'axis-text' });
    lbl.textContent = String(Math.round(val));
    svg.appendChild(lbl);
  }

  // Hour ticks
  [0, 4, 8, 12, 16, 20, 24].forEach((h) => {
    const x = xForHour(h);
    const lbl = svgEl('text', { x, y: H - 8, 'text-anchor': h === 0 ? 'start' : h === 24 ? 'end' : 'middle', class: 'axis-text' });
    lbl.textContent = h === 24 ? (use24h ? '24' : '12a') : formatHourLabel(h, use24h);
    svg.appendChild(lbl);
  });

  // HR line path (split when gap > 90 min so watch-off periods don't draw fake straight lines)
  let pathD = '';
  let prev = null;
  for (const s of plotted) {
    const x = xForHour(s.hourFrac).toFixed(1);
    const y = yForBpm(s.bpm).toFixed(1);
    if (!prev || s.ts - prev.ts > 90 * 60000) pathD += ` M ${x} ${y}`;
    else pathD += ` L ${x} ${y}`;
    prev = s;
  }
  svg.appendChild(svgEl('path', { d: pathD.trim(), fill: 'none', class: 'line-hr-thin' }));

  // Helper to estimate BPM at event hour
  const nearestBpm = (ts) => {
    let best = samples[0];
    let bestDiff = Math.abs(samples[0].ts - ts);
    for (const s of samples) {
      const diff = Math.abs(s.ts - ts);
      if (diff < bestDiff) { best = s; bestDiff = diff; }
    }
    return best.bpm;
  };

  // Overlay logged cravings and smokes right onto the HR curve
  for (const e of events) {
    const ex = xForHour(e.hourFrac).toFixed(1);
    const ey = yForBpm(nearestBpm(e.timestamp)).toFixed(1);
    const isCrave = e.type === 'craving';
    svg.appendChild(svgEl('line', {
      x1: ex, y1: padT, x2: ex, y2: padT + plotH,
      class: isCrave ? 'event-guide-crave' : 'event-guide-smoke',
    }));
    svg.appendChild(svgEl('circle', {
      cx: ex, cy: ey, r: isCrave ? 4 : 4.6,
      class: isCrave ? 'dot-craving-outline' : 'dot-smoke-outline',
    }));
  }

  // Interactive scrubber
  const crosshair = svgEl('line', { x1: 0, y1: padT, x2: 0, y2: padT + plotH, class: 'crosshair', opacity: 0 });
  const hDot = svgEl('circle', { r: 4.5, class: 'dot-hr-outline', opacity: 0 });
  svg.appendChild(crosshair);
  svg.appendChild(hDot);

  const showSample = (s) => {
    if (!readoutEl) return;
    if (!s) {
      readoutEl.innerHTML = `<span class="txt-hr">${minHr}–${maxHr} bpm</span> · Avg <strong>${data.avgHr}</strong> · Tap/drag curve to inspect`;
      crosshair.setAttribute('opacity', '0');
      hDot.setAttribute('opacity', '0');
      return;
    }
    const x = xForHour(s.hourFrac).toFixed(1);
    crosshair.setAttribute('x1', x);
    crosshair.setAttribute('x2', x);
    crosshair.setAttribute('opacity', '1');
    hDot.setAttribute('cx', x);
    hDot.setAttribute('cy', yForBpm(s.bpm).toFixed(1));
    hDot.setAttribute('opacity', '1');
    readoutEl.innerHTML = `<strong>${formatTime(s.ts, use24h)}</strong> · <span class="txt-hr">${s.bpm} bpm</span>`;
  };

  const overlay = svgEl('rect', { x: padL, y: padT, width: plotW, height: plotH + padB, fill: 'transparent', class: 'chart-hit' });
  const onPtr = (ev) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((ev.clientX - rect.left) / rect.width) * W;
    const hour = Math.max(0, Math.min(24, ((relX - padL) / plotW) * 24));
    let best = samples[0];
    let bestDiff = Math.abs(samples[0].hourFrac - hour);
    for (const s of samples) {
      const diff = Math.abs(s.hourFrac - hour);
      if (diff < bestDiff) { best = s; bestDiff = diff; }
    }
    showSample(best);
  };
  overlay.addEventListener('pointerdown', onPtr);
  overlay.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'mouse' || ev.buttons > 0) onPtr(ev);
  });
  overlay.addEventListener('pointerleave', () => showSample(null));
  svg.appendChild(overlay);

  showSample(null);
  container.appendChild(svg);
}
