// Local schemas supply all public strings. Extension events supply only numeric selections and counts.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readConfig } from './activity-targets.mjs';
export function approvedDisplays(file = join(homedir(), '.config', 'pi-companion', 'displays.json')) {
  return readConfig(file) ?? {};
}
const caption = (s) => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9 -]{0,25}$/.test(s);
const field = (s) => typeof s === 'string' && /^[a-z][a-zA-Z0-9_-]{0,31}$/.test(s);
function projectRows(schema, rows, currentSlot) {
  if (!schema || !Array.isArray(rows)) return [];
  const used = new Set();
  const pick = (items, n) => (Number.isSafeInteger(n) && n >= 0 && caption(items?.[n]) ? items[n] : null);
  return rows.slice(0, 24).flatMap((row) => {
    const slot = row?.slot,
      name = pick(schema.names, row?.name),
      state = pick(schema.states, row?.state);
    if (!name || !state || !Number.isSafeInteger(slot) || slot < 1 || slot > 999999 || used.has(slot))
      return [];
    used.add(slot);
    const fields = (schema.fields ?? [])
      .slice(0, 6)
      .filter((f) => field(f.key) && caption(f.label))
      .map((f) => {
        const n = row[f.key];
        if (f.choices) return pick(f.choices, n) ?? `${f.label} unknown`;
        if (!Number.isSafeInteger(n) || n < 0 || n > 1e9) return `${f.label} unknown`;
        return f.seconds
          ? `${Math.floor(n / 60)}m ${n % 60}s ${f.label}`
          : `${n.toLocaleString('en-US')} ${f.label}`;
      });
    const brief = Number.isSafeInteger(row.brief) ? schema.briefs?.[row.brief] : undefined;
    const purpose = typeof brief?.[0] === 'string' ? brief[0].slice(0, 80) : undefined;
    const info = purpose && typeof brief[1] === 'string' ? brief[1].slice(0, 600) : undefined;
    const focus = schema.activity;
    const activity = focus?.states.includes(row.state) ? pick(focus.labels, row[focus.key]) : undefined;
    // Only local approved descriptions are eligible; never forward a tool argument.
    const line = activity && Number.isSafeInteger(row.line) ? schema.lines?.[row.line] : undefined;
    const current = slot === currentSlot && typeof line === 'string' ? line.slice(0, 150) : undefined;
    return [
      {
        slot,
        name,
        state,
        current,
        fields: fields.filter((f) => f !== activity),
        purpose,
        activity,
        info,
        done: schema.done?.includes(row.state) === true,
        warning: schema.warning?.includes(row.state) === true,
      },
    ];
  });
}
export function compose(manifest, changed, lifetime = 12000) {
  const sources = new Map(),
    latest = new Map(),
    timers = new Map();
  for (const [id, desc] of Object.entries(manifest ?? {}).slice(0, 8)) {
    if (
      !field(id) ||
      !caption(desc?.title) ||
      !Array.isArray(desc.metrics) ||
      !desc.metrics.length ||
      desc.metrics.length > 6
    )
      continue;
    if (!desc.metrics.every((m) => field(m?.key) && caption(m.label)) || !desc.metrics.some((m) => !m.detail))
      continue;
    if (desc.title === 'Observed jobs' || [...sources.values()].some((d) => d.title === desc.title)) continue;
    const r = desc.rows;
    if (
      r &&
      (!Array.isArray(r.names) ||
        !Array.isArray(r.states) ||
        !['done', 'warning', 'fields', 'briefs', 'lines'].every(
          (k) => r[k] === undefined || Array.isArray(r[k]),
        ) ||
        (r.activity &&
          (!field(r.activity.key) || !Array.isArray(r.activity.states) || !Array.isArray(r.activity.labels))))
    )
      continue;
    sources.set(id, desc);
  }
  function update(id, value) {
    if (JSON.stringify(latest.get(id)) === JSON.stringify(value)) return;
    if (value) latest.set(id, value);
    else latest.delete(id);
    changed();
  }
  return {
    hasSource: (id) => sources.has(id),
    enabled: sources.size > 0,
    receive(msg) {
      const id = msg?.source,
        desc = sources.get(id);
      if (!desc) return;
      const { title, metrics } = desc;
      clearTimeout(timers.get(id));
      timers.delete(id);
      if (msg.removed === true) return update(id, undefined);
      if (
        msg.unavailable === true ||
        !metrics.every(
          ({ key }) =>
            Object.hasOwn(msg, key) && Number.isSafeInteger(msg[key]) && msg[key] >= 0 && msg[key] <= 999999,
        )
      )
        return update(id, { title, state: 'unavailable' });
      // A producer renews its own lease. No management queries or browser polling.
      const timer = setTimeout(() => {
        timers.delete(id);
        update(id, { title, state: 'stale' });
      }, lifetime);
      timer.unref();
      timers.set(id, timer);
      update(id, {
        title,
        state: 'live',
        rows: projectRows(desc.rows, msg.rows, msg.currentSlot),
        metrics: metrics.map((m) => ({
          label: m.label,
          value: msg[m.key],
          detail: m.detail === true,
          tone: ['ok', 'warn', 'busy'].includes(m.tone) ? m.tone : 'plain',
        })),
      });
    },
    view() {
      return [...sources.keys()].filter((id) => latest.has(id)).map((id) => latest.get(id));
    },
    reset() {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      latest.clear();
    },
  };
}
