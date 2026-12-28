'use strict';
// The map is data. Only this client can build controls or submit text to a session.
let mapDoc, sheet, focusItem;
function mapReference(line) {
  if (line.role !== 'user') return;
  const match = line.text.match(
    /^Map (question|decision) · ([0-9a-f]{40}) \/ (\w+) \/ ([\w-]+)\n([^\n]+)\n([^\n]+)\n[\s\S]*?\n\n([\s\S]+)$/,
  );
  if (!match) return;
  const [, kind, revision, panel, anchor, title, name, body] = match;
  return { kind, revision, panel, anchor, title, name, body };
}
function updateThreads(data) {
  const view = views.get(active);
  if (data.history) view.refs = data.history.map(mapReference).filter(Boolean);
  if (data.append) {
    const ref = mapReference(data.append);
    if (ref) (view.refs ??= []).push(ref);
  }
  showThread();
}
function showThread() {
  $('#threads').replaceChildren();
  if (!focusItem) return;
  for (const ref of views.get(active)?.refs || []) {
    if (ref.revision !== mapDoc.revision || ref.panel !== sheet.id || ref.anchor !== focusItem.id)
      continue;
    const block = document.createElement('div'),
      p = document.createElement('p');
    block.textContent = ref.kind === 'decision' ? 'Decision' : 'Question';
    p.textContent = ref.body;
    block.append(p);
    $('#threads').append(block);
  }
}
function clearMap() {
  mapDoc = sheet = focusItem = undefined;
  $('#drawing').replaceChildren();
  $('#panels').replaceChildren();
  $('#allPoints').replaceChildren();
  $('#question').value = '';
  $('#pointForm').hidden = true;
  $('#pointNotice').textContent = '';
  $('#threads').replaceChildren();
  for (const id of [
    '#mapTitle',
    '#panelTitle',
    '#intro',
    '#selection',
    '#neighbors',
    '#notes',
    '#sources',
    '#contextInfo',
  ])
    $(id).textContent = '';
}
function button(text, click) {
  const item = document.createElement('button');
  item.textContent = text;
  item.onclick = click;
  return item;
}
function drawMap(doc, panel, anchor) {
  mapDoc = doc;
  if (!doc.panels.length) {
    $('#edition').textContent = 'No shape map in this session yet.';
    return;
  }
  $('#shapeMap').hidden = false;
  $('#mapTitle').textContent = doc.title;
  $('#panels').replaceChildren(
    ...doc.panels.map((part, index) => {
      const tab = button(index + 1 + ' · ' + part.tab, () => openPanel(part));
      tab.dataset.panel = part.id;
      return tab;
    }),
  );
  const part = panel ? doc.panels.find((x) => x.id === panel) : doc.panels[0];
  if (!part) {
    $('#shapeMap').hidden = true;
    $('#edition').textContent = 'Selection not found in this revision.';
    return;
  }
  openPanel(part, anchor);
}
const tags = new Set(['svg', 'rect', 'circle', 'defs', 'marker', 'text', 'path', 'g']);
const attributes = new Set([
  'viewBox',
  'width',
  'height',
  'x',
  'y',
  'rx',
  'fill',
  'stroke',
  'cx',
  'cy',
  'r',
  'id',
  'markerWidth',
  'markerHeight',
  'refX',
  'refY',
  'orient',
  'd',
  'stroke-width',
  'opacity',
  'stroke-dasharray',
  'marker-end',
  'text-anchor',
  'class',
]);
function buildSVG(node) {
  if (!tags.has(node.tag)) throw Error('Unknown drawing element');
  const el = document.createElementNS('http://www.w3.org/2000/svg', node.tag);
  for (const [key, value] of Object.entries(node.attrs)) {
    if (!attributes.has(key)) continue;
    if (key === 'id' && !/^a\d+-\d+$/.test(value)) continue;
    if (key === 'marker-end' ? !/^url\(#a\d+-\d+\)$/.test(value) : !/^[-#a-zA-Z0-9., ]+$/.test(value))
      continue;
    el.setAttribute(key, value);
  }
  if (node.tag === 'text') el.textContent = node.children;
  else el.append(...node.children.map(buildSVG));
  if (node.anchor) {
    const item = sheet.items.find((i) => i.id === node.anchor);
    if (!item) throw Error('Unknown anchor');
    el.dataset.anchor = item.id;
    el.classList.add(item.from ? 'edgeGroup' : 'nodeGroup');
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', item.name);
    if (item.from) {
      const hit = el.querySelector('path').cloneNode(false);
      hit.removeAttribute('marker-end');
      hit.setAttribute('class', 'hit');
      el.prepend(hit);
    }
    el.addEventListener('click', () => selectItem(item));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectItem(item);
      }
    });
  }
  return el;
}
function openPanel(part, anchor) {
  sheet = part;
  for (const tab of $('#panels').children)
    tab.setAttribute('aria-pressed', String(tab.dataset.panel === part.id));
  $('#panelTitle').textContent = part.title;
  $('#intro').textContent = part.intro;
  const svg = buildSVG(part.drawing);
  svg.classList.add('shape');
  $('#drawing').replaceChildren(svg);
  $('#drawing').scrollLeft = 0;
  $('#notes').replaceChildren(
    ...part.notes.map((text, i) => {
      const p = document.createElement('p');
      p.textContent = `${i + 1} · ${text}`;
      return p;
    }),
  );
  $('#sources').textContent = part.source;
  $('#allPoints').replaceChildren(
    ...part.items.map((item) =>
      button(item.name, () => {
        selectItem(item);
        $('#pointPanel').scrollIntoView({ block: 'center' });
      }),
    ),
  );
  selectItem(part.items.find((i) => i.id === anchor));
  if (anchor && focusItem) $('#pointPanel').scrollIntoView({ block: 'center' });
}
function draftKey() {
  return [mapDoc.revision, sheet.id, focusItem.id].join('/');
}
function selectItem(item) {
  focusItem = item;
  const related = sheet.items.filter(
    (other) =>
      item &&
      (item.from ? [item.from, item.to].includes(other.id) : [other.from, other.to].includes(item.id)),
  );
  const highlighted = new Set([item, ...related].filter(Boolean).flatMap((i) => [i.id, i.from, i.to]));
  for (const g of $('#drawing').querySelectorAll('[data-anchor]')) {
    const picked = item?.id === g.dataset.anchor;
    g.classList.toggle('lit', !!item && highlighted.has(g.dataset.anchor));
    g.classList.toggle('dim', !!item && !highlighted.has(g.dataset.anchor));
    g.classList.toggle('picked', picked);
    g.setAttribute('aria-pressed', String(picked));
  }
  $('#selection').textContent = item
    ? item.name + (item.label ? ' · ' + item.label : '')
    : 'Choose a box or a line. Nothing is sent until you ask or decide.';
  $('#neighbors').replaceChildren(
    ...related.map((other) => button(other.name, () => selectItem(other))),
  );
  $('#pointNotice').textContent = '';
  $('#pointForm').hidden = !item;
  showThread();
  if (!item) return;
  const view = views.get(active);
  view.points ??= new Map();
  $('#question').value = view.points.get(draftKey()) || '';
  const fields = item.from ? related : [item];
  $('#contextInfo').textContent = fields.map((n) => n.name + ' · ' + n.fields.join(' / ')).join('\n');
  $('#target').textContent = `${selected().name} · ${sheet.tab} · ${mapDoc.revision.slice(0, 7)}`;
  pointControls();
}
function pointControls() {
  if (!focusItem) return;
  const blocked =
    !connected || !loaded || waiting || selected()?.waiting || views.get(active)?.pointSending;
  $('#askPoint').disabled = !!blocked;
  $('#decidePoint').disabled = !!blocked || mapDoc.revision !== mapDoc.current;
}
async function submitPoint(kind) {
  const id = active,
    view = views.get(id),
    text = $('#question').value.trim();
  if (!text) {
    $('#question').focus();
    return;
  }
  if (!focusItem || !view || view.pointSending) return;
  const key = draftKey(),
    doc = mapDoc;
  const body = JSON.stringify({ panel: sheet.id, anchor: focusItem.id, kind, text });
  view.pointSending = true;
  pointControls();
  $('#pointNotice').textContent = 'Submitting…';
  try {
    const result = await fetch(`/point/${id}/${doc.revision}`, {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'text/plain' },
      body,
    });
    const message = await result.text();
    if (result.ok && view.points.get(key)?.trim() === text) view.points.delete(key);
    if (id !== active || doc !== mapDoc || !focusItem || draftKey() !== key) return;
    if (result.ok) {
      view.position = undefined;
      location.hash = id;
    } else {
      $('#pointNotice').textContent = message;
      if (result.status === 409) $('#latest').hidden = false;
    }
  } catch {
    if (doc === mapDoc)
      $('#pointNotice').textContent = 'Delivery uncertain. Check chat before retrying.';
  } finally {
    view.pointSending = false;
    pointControls();
  }
}
$('#question').oninput = () => {
  if (focusItem) views.get(active).points.set(draftKey(), $('#question').value);
};
$('#askPoint').onclick = () => submitPoint('question');
$('#decidePoint').onclick = () => submitPoint('decision');
$('#clearPoint').onclick = () => selectItem();
$('#fit').onclick = () => {
  const full = $('#drawing').classList.toggle('actual');
  $('#fit').textContent = full ? 'Fit width' : 'Actual size';
};
