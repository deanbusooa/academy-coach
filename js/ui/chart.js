// Hand-rolled responsive SVG line chart for 1–5 skill ratings over time.

import { h } from '../utils/dom.js';
import { daysBetween, formatShortDate } from '../utils/date.js';

const PAD = { top: 14, right: 22, bottom: 34, left: 30 };

/** Points of a marker shape of radius r centred on (cx, cy); null = a circle. */
function markerPoints(shape, cx, cy, r) {
  const pts = {
    square: [
      [-0.85, -0.85],
      [0.85, -0.85],
      [0.85, 0.85],
      [-0.85, 0.85],
    ],
    triangle: [
      [0, -1.1],
      [1, 0.75],
      [-1, 0.75],
    ],
    'triangle-down': [
      [0, 1.1],
      [1, -0.75],
      [-1, -0.75],
    ],
    diamond: [
      [0, -1.15],
      [1.15, 0],
      [0, 1.15],
      [-1.15, 0],
    ],
    plus: [
      [-0.35, -1.1],
      [0.35, -1.1],
      [0.35, -0.35],
      [1.1, -0.35],
      [1.1, 0.35],
      [0.35, 0.35],
      [0.35, 1.1],
      [-0.35, 1.1],
      [-0.35, 0.35],
      [-1.1, 0.35],
      [-1.1, -0.35],
      [-0.35, -0.35],
    ],
  }[shape];
  return pts ? pts.map(([dx, dy]) => `${(cx + dx * r).toFixed(1)},${(cy + dy * r).toFixed(1)}`).join(' ') : null;
}

/** One data-point marker in the series' shape (colour comes from the series). */
function marker(shape, cx, cy, r, extra = {}, ...children) {
  const points = markerPoints(shape, cx, cy, r);
  const props = { class: 'chart-dot', dataset: { marker: shape || 'circle' }, ...extra };
  return points ? h('polygon', { ...props, points }, ...children) : h('circle', { ...props, cx, cy, r }, ...children);
}

/** The marker shape as a small inline icon, for the legend and labels. */
export function markerIcon(shape) {
  return h(
    'svg',
    { class: 'marker-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' },
    marker(shape, 8, 8, 5.5),
  );
}

/**
 * @param {Array<{key,label,color,points:Array<{x:string,y:number}>}>} series
 * @param {{ yMin?: number, yMax?: number, hidden?: Set<string>, width?: number }} opts
 * `width` is the viewBox width: pass roughly the on-screen width so labels stay legible on phones.
 */
export function lineChart(series, { yMin = 1, yMax = 5, hidden = new Set(), width = 640 } = {}) {
  const W = Math.max(300, width);
  const H = W < 500 ? 240 : 280;
  const dates = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort();
  const first = dates[0];
  const span = Math.max(1, daysBetween(first, dates[dates.length - 1]));
  const iw = W - PAD.left - PAD.right;
  const ih = H - PAD.top - PAD.bottom;

  const x = (iso) => PAD.left + (dates.length === 1 ? iw / 2 : (daysBetween(first, iso) / span) * iw);
  const y = (v) => PAD.top + ih - ((v - yMin) / (yMax - yMin)) * ih;

  const grid = [];
  for (let v = yMin; v <= yMax; v++) {
    grid.push(
      h('line', { x1: PAD.left, x2: W - PAD.right, y1: y(v), y2: y(v), class: 'chart-grid' }),
      h('text', { x: PAD.left - 10, y: y(v) + 4, class: 'chart-label', 'text-anchor': 'end' }, String(v)),
    );
  }

  // Thin out x labels so they don't collide (~1 label per 80px).
  const maxLabels = Math.max(2, Math.floor(iw / 80));
  const step = Math.ceil(dates.length / maxLabels);
  const picked = [];
  for (const d of dates.filter((_, i) => i % step === 0)) {
    if (!picked.length || x(d) - x(picked[picked.length - 1]) >= 56) picked.push(d);
  }
  const last = dates[dates.length - 1];
  if (picked[picked.length - 1] !== last) {
    if (picked.length > 1 && x(last) - x(picked[picked.length - 1]) < 56) picked.pop();
    picked.push(last);
  }
  const xLabels = picked.map((d) =>
    h('text', { x: x(d), y: H - 10, class: 'chart-label', 'text-anchor': 'middle' }, formatShortDate(d)),
  );

  const lines = series
    .filter((s) => !hidden.has(s.key) && s.points.length)
    .map((s) => {
      const pts = s.points.map((p) => `${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(' ');
      return h(
        'g',
        { class: 'chart-series', dataset: { skill: s.key }, style: { color: s.color } },
        s.points.length > 1 ? h('polyline', { points: pts, class: 'chart-line' }) : null,
        s.points.map((p) =>
          marker(s.marker, x(p.x), y(p.y), 4.5, {}, h('title', {}, `${s.label}: ${p.y} (${formatShortDate(p.x)})`)),
        ),
      );
    });

  return h(
    'svg',
    {
      class: 'chart',
      viewBox: `0 0 ${W} ${H}`,
      role: 'img',
      'aria-label': `Skill ratings over ${dates.length} assessments`,
      preserveAspectRatio: 'xMidYMid meet',
    },
    grid,
    xLabels,
    lines,
  );
}
