// Import only the shape-map vocabulary. Never serve the author's HTML, scripts or CSS.
import { randomUUID } from 'node:crypto';
import { parse } from 'parse5';
import { resolveExchange, resolveQuestion } from './map-chat.mjs';
import { read, save } from './artifact.mjs';
const attr = (n, k) => n?.attrs?.find((a) => a.name === k)?.value || '';
const kids = (n) => n?.childNodes || [];
const has = (n, cls) => attr(n, 'class') === cls;
const find = (n, cls) => kids(n).find((c) => has(c, cls));
const text = (n) =>
  kids(n)
    .filter((x) => x.nodeName === '#text')
    .map((x) => x.value)
    .join('')
    .trim()
    .replace(/\s+/g, ' ');
const tag = (n, name) => kids(n).find((c) => c.tagName === name);
const checkId = (id) => {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(id)) throw Error('Invalid shape name');
  return id;
};
const allowed = {
  svg: ['viewBox', 'width', 'height'],
  rect: ['x', 'y', 'width', 'height', 'rx', 'fill', 'stroke'],
  circle: ['cx', 'cy', 'r', 'fill'],
  defs: [],
  marker: ['id', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient'],
  path: ['d', 'fill', 'stroke', 'stroke-width', 'opacity', 'stroke-dasharray', 'marker-end'],
  text: ['x', 'y', 'text-anchor', 'fill', 'class'],
  g: [],
};
function primitive(n) {
  if (!Object.hasOwn(allowed, n.tagName)) return null;
  const attrs = {};
  for (const key of allowed[n.tagName]) {
    const s = attr(n, key);
    if (!s) continue;
    if (
      key === 'marker-end'
        ? !/^url\(#a\d+-\d+\)$/.test(s)
        : key === 'id'
          ? !/^a\d+-\d+$/.test(s)
          : !/^[-#a-zA-Z0-9., ]+$/.test(s)
    )
      continue;
    attrs[key] = s;
  }
  return {
    tag: n.tagName,
    attrs,
    children: n.tagName === 'text' ? text(n) : kids(n).map(primitive).filter(Boolean),
  };
}
function panel(section) {
  const id = checkId(attr(section, 'id')),
    svg = tag(tag(section, 'figure'), 'svg');
  if (!svg) throw Error('Expected a shape map figure');
  const nodes = kids(svg)
    .filter((n) => has(n, 'box'))
    .map((n) => ({
      id: checkId(attr(n, 'data-id')),
      name: text(find(n, 'heading')),
      fields: kids(n)
        .filter((c) => has(c, 'field'))
        .map((c, i) => text(c) + ': ' + text(kids(n).filter((x) => has(x, 'value'))[i])),
    }));
  const edges = kids(svg)
    .filter((n) => has(n, 'wire'))
    .map((n) => {
      const from = checkId(attr(n, 'data-from')),
        to = checkId(attr(n, 'data-to'));
      const a = nodes.find((x) => x.id === from),
        b = nodes.find((x) => x.id === to);
      if (!a || !b) throw Error('Unknown endpoint');
      return {
        id: `${from}--${to}`,
        from,
        to,
        name: `${a.name} → ${b.name}`,
        label: text(find(n, 'edge')),
      };
    });
  const items = [...nodes, ...edges];
  if (
    !nodes.length ||
    items.some((i) => !i.name) ||
    new Set(items.map((x) => x.id)).size !== items.length
  )
    throw Error('Expected unique named shapes');
  const drawing = primitive(svg);
  // Match only direct groups; user-supplied CSS classes and handlers are not copied onto groups.
  const groups = drawing.children.filter((c) => c.tag === 'g');
  kids(svg)
    .filter((c) => c.tagName === 'g')
    .forEach((c, i) => {
      if (has(c, 'wire')) groups[i].anchor = attr(c, 'data-from') + '--' + attr(c, 'data-to');
      if (has(c, 'box')) groups[i].anchor = attr(c, 'data-id');
    });
  return {
    id,
    title: text(tag(section, 'h2')),
    tab: text(find(section, 'kicker')).split('·').at(-1).trim(),
    intro: text(find(section, 'lead')),
    source: text(find(section, 'source')),
    notes: kids(find(section, 'notes'))
      .filter((n) => n.tagName === 'div')
      .map((n) => {
        const body = tag(n, 'div');
        return text(tag(body, 'strong')) + ' ' + text(body);
      }),
    items,
    drawing,
  };
}
export function parseMap(html) {
  if (Buffer.byteLength(html) > 1024 * 1024) throw Error('Map too large');
  const doc = tag(tag(parse(html), 'html'), 'body');
  const main = tag(doc, 'main');
  const title = text(tag(tag(doc, 'header'), 'h1'));
  const panels = kids(main)
    .filter((n) => n.tagName === 'section')
    .map(panel);
  if (!title || !panels.length || new Set(panels.map((p) => p.id)).size !== panels.length)
    throw Error('Missing title or unique panels');
  return { title, panels };
}
export async function publish(session, base, html, summary) {
  return save(session, base, JSON.stringify(parseMap(html)), summary, true);
}
export async function loadMap(session, revision = '') {
  const { text: source, ...meta } = await read(session, revision, true);
  return { ...meta, ...(source ? JSON.parse(source) : { title: '', panels: [] }) };
}
function refuse(status, message) {
  throw Object.assign(Error(message), { status });
}
function selection(doc, panel, anchor) {
  const sheet = doc.panels.find((p) => p.id === panel),
    item = sheet?.items.find((i) => i.id === anchor);
  if (!item) refuse(404, 'Unknown map selection.');
  return { sheet, item, name: item.name + (item.label ? ' · ' + item.label : '') };
}
export async function point(session, revision, request) {
  const { panel, anchor, kind, text: body } = request || {};
  if (
    !revision ||
    !['question', 'decision'].includes(kind) ||
    typeof body !== 'string' ||
    !body.trim() ||
    body.length > 4000
  )
    refuse(400, 'Choose a point and enter a message.');
  const doc = await loadMap(session, revision).catch(() =>
    refuse(404, 'Unknown revision for this session.'),
  );
  const { sheet, item, name } = selection(doc, panel, anchor);
  if (kind === 'decision' && doc.current !== revision)
    refuse(409, 'The map changed. Review the current drawing before deciding.');
  const context = item.from
    ? sheet.items.filter((i) => i.id === item.from || i.id === item.to)
    : [item];
  const reference = kind === 'question' ? ` · questionId: ${randomUUID()}` : '';
  return [
    `Map ${kind} · ${revision} / ${panel} / ${anchor}${reference}`,
    `${doc.title} · ${sheet.title}`,
    name,
    ...context.map((n) => n.name + ' — ' + n.fields.join('; ')),
    '',
    body.trim(),
  ].join('\n');
}

// A question may have been asked on an earlier drawing. Never substitute today's selection.
async function checkOriginal(session, { revision, panel, anchor, name }, drawings = new Map()) {
  if (!drawings.has(revision)) drawings.set(revision, loadMap(session, revision));
  const doc = await drawings.get(revision);
  if (selection(doc, panel, anchor).name !== name)
    throw Error('Unknown map selection for this question.');
}

// A copied branch is evidence for display, never permission to address the parent's IDs.
export async function restoreMapHistory(session, history, lineage) {
  const branches = new Map(),
    drawings = new Map(),
    restored = [];
  for (const { inheritedFrom, line } of history) {
    if (!inheritedFrom || !lineage?.pins.shape_map || !lineage.ancestors.includes(inheritedFrom))
      continue;
    if (!branches.has(inheritedFrom)) branches.set(inheritedFrom, []);
    branches.get(inheritedFrom).push(line);
  }
  for (const entry of history) {
    if (!entry.inheritedFrom) {
      restored.push(entry);
      continue;
    }
    const branch = branches.get(entry.inheritedFrom);
    if (!branch) continue;
    const { line } = entry;
    const source = line.mapReply || line.mapLink?.source;
    try {
      if (source) {
        const reply = resolveExchange(branch, source.questionId, source.replyId);
        if (!Object.keys(reply).every((key) => source[key] === reply[key])) continue;
        await checkOriginal(session, source, drawings);
      }
      if (!line.mapReply) await checkOriginal(session, line.mapQuestion || line.mapLink, drawings);
      restored.push({ ...line, inherited: true });
    } catch {
      // Keep the original question as ordinary transcript text if its map is unavailable.
      if (entry.fallback) restored.push(entry.fallback);
    }
  }
  return restored;
}

export async function replyToMapQuestion(session, history, { questionId, answer }) {
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 4000)
    throw Error('Enter a map answer of up to 4000 characters.');
  const question = resolveQuestion(history, questionId);
  await checkOriginal(session, question);
  return { ...question, session, replyId: randomUUID(), answer: answer.trim() };
}

export async function linkMapExchange(session, history, { questionId, replyId, revision, panel, anchor }) {
  const source = resolveExchange(history, questionId, replyId);
  await checkOriginal(session, source);
  const doc = await loadMap(session);
  if (!revision || revision !== doc.current)
    throw Error('Use read_shape_map and select a point on the current revision.');
  if (revision === source.revision) throw Error('Choose an exchange from an earlier drawing.');
  const { name } = selection(doc, panel, anchor);
  // Pin IDs, not a summary. The browser quotes the two original lines from this branch.
  return { session, source, revision, panel, anchor, name };
}
