// The hub supplies the registered session ID. Tool arguments never choose a repo or file.
import { read, save } from './artifact.mjs';
import { parseMap } from './shape.mjs';

function label(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value))
    throw Error(`Use nonempty single-line text up to ${max} characters`);
  return value.trim().replace(/\s+/g, ' ');
}
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// A short vertical sequence fits the Pixel. Extra connections route around the right side.
// The same importer validates CLI and generated drawings; no authored HTML reaches the client.
function draw(input) {
  const title = label(input.title, 100);
  if (
    !Array.isArray(input.nodes) ||
    !input.nodes.length ||
    input.nodes.length > 12 ||
    !Array.isArray(input.links) ||
    input.links.length > 16
  )
    throw Error('Expected 1–12 nodes and up to 16 links');
  const nodes = input.nodes.map(({ id, name, detail }) => {
    if (typeof id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(id))
      throw Error('Use a stable alphanumeric node ID beginning with a letter');
    return { id, name: label(name, 30), ...(detail ? { detail: label(detail, 34) } : {}) };
  });
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  if (index.size !== nodes.length) throw Error('Duplicate node ID');
  const links = input.links.map(({ from, to, label: text }) => {
    if (!index.has(from) || !index.has(to) || from === to)
      throw Error('Links must connect two distinct known nodes');
    return { from, to, label: label(text, 28) };
  });
  const boxes = nodes.map((n, i) => {
    const y = 10 + i * 122;
    return `<g class="box" data-id="${n.id}"><rect x="8" y="${y}" width="286" height="68" rx="11" fill="#152f36" stroke="#60c6b0"/>
  <text class="heading" x="22" y="${y + (n.detail ? 26 : 39)}" fill="#b6f5e5">${escape(n.name)}</text>
  ${n.detail ? `<text class="field" x="22" y="${y + 50}" fill="#93aab5">↳</text><text class="value" x="39" y="${y + 50}" fill="#d4e3eb">${escape(n.detail)}</text>` : ''}</g>`;
  });
  const notes = [];
  let lanes = 0;
  const wires = links.map(({ from, to, label: text }) => {
    const a = index.get(from),
      b = index.get(to),
      direct = b === a + 1,
      x = direct ? 32 : 324 + lanes++ * 32;
    const y = 44 + a * 122,
      end = 44 + b * 122;
    const path = direct ? `M32 ${y + 34} V${end - 37}` : `M294 ${y + 10} H${x} V${end - 10} H297`;
    if (!direct) notes.push(`${nodes[a].name} → ${nodes[b].name}: ${text}`);
    return `<g class="wire" data-from="${from}" data-to="${to}"><path d="${path}" stroke="#80bdee" stroke-width="2" fill="none" marker-end="url(#a1-1)"/>
    <text class="edge" x="${direct ? 47 : x + 4}" y="${direct ? y + 65 : (y + end) / 2}" fill="#b8dafa">${direct ? escape(text) : notes.length}</text></g>`;
  });
  const doc =
    parseMap(`<header><h1>${escape(title)}</h1></header><main><section id="overview"><div class="kicker">Overview</div><h2>Connections</h2>
 <figure><svg viewBox="0 0 ${304 + lanes * 32 + 12} ${nodes.length * 122 - 34}"><defs><marker id="a1-1" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="#80bdee"/></marker></defs>${wires.join('')}${boxes.join('')}</svg></figure></section></main>`);
  const panel = doc.panels[0];
  panel.notes = notes;
  panel.items.forEach((item, i) => {
    if (item.from) item.label = links[i - nodes.length].label;
    else item.fields = nodes[i].detail ? [nodes[i].detail] : [];
  });
  return { ...doc, graph: { nodes, links } };
}

export async function artifactTool(session, operation, args = {}) {
  if (!['read_page', 'update_page', 'read_shape_map', 'update_shape_map'].includes(operation))
    throw Error('Unknown artifact tool');
  const map = operation.endsWith('_shape_map');
  if (operation === 'read_page' && args.revision !== undefined) {
    if (typeof args.revision !== 'string' || !args.revision) throw Error('Unknown revision');
    const { revision, current, text } = await read(session, args.revision);
    // A historical read grants no edit base and must not replace the branch lineage receipt.
    return { revision, isCurrent: revision === current, markdown: text };
  }
  const current = await read(session, '', map);
  const base = current.current || 'new';
  const doc = map && current.text ? JSON.parse(current.text) : null;
  if (operation.startsWith('read_')) {
    if (!map) return { base, markdown: current.text };
    if (!doc) return { base, title: '', nodes: [], links: [] };
    if (doc.graph) return { base, title: doc.title, ...doc.graph };
    return {
      base,
      title: doc.title,
      custom: true,
      panels: doc.panels.map(({ drawing, ...panel }) => panel),
    };
  }
  const conflict = () =>
    Error(
      `Revision changed. Use ${map ? 'read_shape_map' : 'read_page'} and reconcile before updating.`,
    );
  if (base !== args.base) throw conflict();
  if (doc && !doc.graph)
    throw Error('Custom drawing preserved. Revise its original source with publish-map.mjs.');
  const text = map ? JSON.stringify(draw(args)) : args.markdown;
  if (!text?.trim()) throw Error('Missing content');
  if (text === current.text) return { base, changed: false };
  try {
    return { base: await save(session, base, text, args.summary, map), changed: true };
  } catch (error) {
    if (((await read(session, '', map)).current || 'new') !== base) throw conflict();
    throw error;
  }
}
