'use strict';
// The map is data. Only this client can build controls or submit text to a session.
let mapDoc, sheet, focusItem;
function mapReference(line) {
  if (line.role === 'assistant' && line.mapLink)
    return { ...line.mapLink, kind: 'prior exchange', body: line.text };
  if (line.role === 'assistant' && line.mapReply)
    return { ...line.mapReply, kind: 'reply', body: line.text };
  if (line.role !== 'user') return;
  if (line.mapQuestion) return { ...line.mapQuestion, kind: 'question', body: line.text };
  // Legacy questions and decisions remain navigable but cannot be targeted by ID.
  const match = line.text.match(
    /^Map (question|decision) · ([0-9a-f]{40}) \/ (\w+) \/ ([\w-]+)\n([^\n]+)\n([^\n]+)\n[\s\S]*?\n\n([\s\S]+)$/,
  );
  if (!match) return;
  const [, kind, revision, panel, anchor, title, name, body] = match;
  return { kind, revision, panel, anchor, title, name, body };
}
function updateThreads(data) {
  const view = views.get(active);
  if (data.history || !view.refs) {
    view.refs = [];
    view.receipts = new Set();
  }
  // Replay the same receipt just once in both chat and the drawing. A new answer has its own ID.
  function collect(line) {
    const ref = mapReference(line);
    if (!ref) return true;
    if (ref.replyId || ref.source) {
      const key = JSON.stringify(ref);
      if (view.receipts.has(key)) return false;
      view.receipts.add(key);
    }
    view.refs.push(ref);
    return true;
  }
  const history = data.history?.filter(collect);
  const append = data.append && collect(data.append) ? data.append : undefined;
  showThread();
  return { history, append };
}
function showThread() {
  $('#threads').replaceChildren();
  if (!focusItem) return;
  const refs = views.get(active)?.refs || [],
    questions = new Map(),
    replies = new Map();
  const here = (ref) =>
    ref.revision === mapDoc.revision && ref.panel === sheet.id && ref.anchor === focusItem.id;
  const matches = (ref, source) =>
    ref && ['questionId', 'revision', 'panel', 'anchor', 'name'].every((key) => ref[key] === source[key]);
  function entry(label, text) {
    const block = document.createElement('div'),
      p = document.createElement('p');
    block.textContent = label;
    p.textContent = text;
    block.append(p);
    return block;
  }
  // Index both sides first. Missing or ambiguous receipts never supply historical context.
  for (const ref of refs) {
    if (ref.source) continue;
    if (ref.replyId) {
      replies.set(ref.replyId, replies.has(ref.replyId) ? null : ref);
      continue;
    }
    const block = here(ref) && entry(ref.kind === 'decision' ? 'Decision' : 'Question', ref.body);
    if (ref.questionId)
      questions.set(ref.questionId, questions.has(ref.questionId) ? null : { ...ref, block });
    if (block) $('#threads').append(block);
  }
  for (const ref of refs) {
    if ((!ref.replyId && !ref.source) || !here(ref)) continue;
    const source = ref.source || ref;
    const question = questions.get(source.questionId),
      reply = replies.get(source.replyId);
    if (!matches(question, source) || !matches(reply, source)) continue;
    if (!ref.source) {
      const response = entry('Pi replied', reply.body);
      response.className = 'mapReply';
      question.block.append(response);
      continue;
    }
    const prior = entry('Prior exchange · context only', question.body);
    prior.className = 'priorExchange';
    const original = button(`View original · ${source.name} · ${source.revision.slice(0, 7)}`, () => {
      location.hash = active + '/map/' + source.revision + '/' + source.panel + '/' + source.anchor;
    });
    prior.append(entry('Pi replied then', reply.body), original);
    $('#threads').append(prior);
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
  const width = svg.viewBox.baseVal.width;
  $('#drawing').style.setProperty('--drawing-width', Math.min(1200, Math.max(360, width || 1200)) + 'px');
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
      if (!splitView()) location.hash = id;
      else {
        if ($('#question').value.trim() === text) $('#question').value = '';
        $('#pointNotice').textContent = message || 'Submitted';
        chatBottom();
      }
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
function updateFitLabel() {
  const full = splitView() ? !$('#drawing').classList.contains('fit-width') : $('#drawing').classList.contains('actual');
  $('#fit').textContent = full ? 'Fit width' : 'Actual size';
}
$('#fit').onclick = () => {
  if (splitView()) $('#drawing').classList.toggle('fit-width');
  else $('#drawing').classList.toggle('actual');
  updateFitLabel();
};
