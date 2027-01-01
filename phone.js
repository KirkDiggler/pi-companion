'use strict';
const $ = (query) => document.querySelector(query);
const md = window.markdownit({ html: false, linkify: true }).disable('image');
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.validateLink = (href) => /^https?:\/\//i.test(href);
md.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
  tokens[i].attrSet('target', '_blank');
  tokens[i].attrSet('rel', 'noopener noreferrer');
  return renderer.renderToken(tokens, i, options);
};
const viewer = $('#imageViewer');
viewer.querySelector('button').onclick = () => viewer.close();
viewer.querySelector('img').onclick = (e) => e.target.classList.toggle('zoomed');
viewer.onclose = () => {
  const img = viewer.querySelector('img');
  img.classList.remove('zoomed');
  img.removeAttribute('src');
};
const images = new Map();
function clearImages(container) {
  for (const [button, url] of images) {
    if (container && !container.contains(button)) continue;
    if (viewer.open && url && viewer.querySelector('img').src === url) viewer.close();
    observer.unobserve(button);
    if (url) URL.revokeObjectURL(url);
    images.delete(button);
  }
}
const observer = new IntersectionObserver(
  (entries) => {
    for (const { target, isIntersecting } of entries)
      if (isIntersecting && images.has(target)) {
        observer.unobserve(target);
        loadImage(target);
      }
  },
  { rootMargin: '600px' },
);
async function loadImage(button) {
  try {
    const res = await fetch(button.dataset.source, { headers: headers() });
    if (!res.ok) throw Error();
    const blob = await res.blob();
    if (!images.has(button)) return;
    const img = new Image();
    img.alt = button.dataset.caption;
    img.src = URL.createObjectURL(blob);
    images.set(button, img.src);
    await img.decode();
    if (!images.has(button)) return;
    const follow = chatAtBottom();
    const anchor = captureMediaAnchor(button);
    button.replaceChildren(img);
    button.disabled = false;
    button.onclick = () => {
      const full = viewer.querySelector('img');
      full.src = img.src;
      full.alt = img.alt;
      viewer.querySelector('strong').textContent = img.alt;
      viewer.showModal();
    };
    if (follow && $('#live').contains(button) && !$('#live').hidden) chatBottom();
    else restoreMediaAnchor(anchor);
  } catch {
    const follow = chatAtBottom();
    const anchor = captureMediaAnchor(button);
    button.textContent = 'Image unavailable';
    if (follow && $('#live').contains(button) && !$('#live').hidden) chatBottom();
    else restoreMediaAnchor(anchor);
  }
}
function appendPhoto(container, id, text) {
  const button = document.createElement('button'),
    caption = document.createElement('small');
  button.className = 'photo';
  button.type = 'button';
  button.disabled = true;
  button.textContent = 'Loading image…';
  button.dataset.source = `/image/${active}/${id}`;
  button.dataset.caption = text || 'Photo';
  button.setAttribute('aria-label', 'Enlarge ' + button.dataset.caption);
  caption.textContent = button.dataset.caption;
  container.append(button, caption);
  images.set(button, null);
  observer.observe(button);
}
function render(line, complete = true) {
  const article = document.createElement('article');
  article.className = line.role;
  article.dataset.who = line.role === 'user' ? 'You' : 'Pi';
  const finish = () => {
    if (complete && line.role === 'user') {
      const receipt = document.createElement('small');
      receipt.className = 'receipt';
      receipt.textContent = 'Received by Pi';
      article.append(receipt);
    }
    return article;
  };
  if (line.image) {
    appendPhoto(article, line.image, line.text);
    return finish();
  }
  const ref = mapReference(line);
  if (ref) {
    const button = document.createElement('button');
    button.className = 'pointRef';
    button.textContent = ref.kind + ' · ' + ref.name + ' · ' + ref.revision.slice(0, 7);
    button.onclick = () =>
      (location.hash = active + '/map/' + ref.revision + '/' + ref.panel + '/' + ref.anchor);
    const body = document.createElement('p');
    body.textContent = ref.body;
    article.append(button, body);
    return finish();
  }
  try {
    article.innerHTML = md.render(line.text);
    if (complete) renderDiagrams(article);
  } catch {
    article.textContent = line.text;
  }
  return finish();
}
const views = new Map();
let roster = [],
  active = '',
  connected = false,
  loaded = false,
  chatStream,
  waiting = false,
  workActivity;
const activityLabel = /^(?:Tool|Page update|Map update) [1-9][0-9]{0,14}$/;
const resultLabels = new Set([
  'Tool failed', 'Page updated', 'Page unchanged', 'Page update failed', 'Page update outcome unknown',
  'Map updated', 'Map unchanged', 'Map update failed', 'Map update outcome unknown',
]);
const recentLabels = new Set([...resultLabels, 'Tool finished', 'Tool outcome unknown']);
const publicHeadings = new Set(['Activity', 'Reviewing documentation', 'Checking configuration', 'Comparing options', 'Investigating a problem', 'Editing files', 'Running tests', 'Verifying changes']);
const publicActions = new Map([
  ['Reading a file', ['Reading a file', 'Read a file', 'Could not read a file', 'Reading a file · outcome unknown']],
  ['Editing a file', ['Editing a file', 'Edited a file', 'Could not edit a file', 'Editing a file · outcome unknown']],
  ['Writing a file', ['Writing a file', 'Wrote a file', 'Could not write a file', 'Writing a file · outcome unknown']],
  ['Running a command', ['Running a command', 'Ran a command', 'Command failed', 'Command outcome unknown']],
  ['Tool', ['Using a tool', 'Tool finished', 'Tool failed', 'Tool outcome unknown']],
  ['Page update', ['Updating the Page', 'Updated the Page', 'Page unchanged', 'Could not update the Page', 'Page update outcome unknown']],
  ['Map update', ['Updating the Map', 'Updated the Map', 'Map unchanged', 'Could not update the Map', 'Map update outcome unknown']],
]);
const safeTarget = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/.test(value) && !value.endsWith(' ');
function activityRow(item) {
  const rows = publicActions.get(item.label);
  if (item.label === 'Page update' || item.label === 'Map update') {
    if (item.status === 'in progress') return rows[0];
    return rows[item.receipt === 'updated' ? 1 : item.receipt === 'unchanged' ? 2 : item.receipt === 'failed' ? 3 : 4];
  }
  const text = rows[item.status === 'in progress' ? 0 : item.status === 'finished' ? 1 : item.status === 'failed' ? 2 : 3];
  return item.target && ['Reading a file', 'Editing a file', 'Writing a file'].includes(item.label) ? text.replace('a file', item.target) : text;
}
const publicStatuses = new Set(['in progress', 'finished', 'failed', 'not completed']);
const publicReceipts = new Set(['updated', 'unchanged', 'failed', 'unknown']);
let workRunning;
function displayLines(snapshot) {
  if (!Array.isArray(snapshot)) return [];
  const caption = (s) => typeof s === 'string' && /^[A-Za-z][A-Za-z0-9 -]{0,25}$/.test(s);
  return snapshot
    .slice(0, 9) // Eight configured sources plus the built-in event observer.
    .filter((row) => caption(row?.title))
    .map(({ title, state, metrics, rows, info }) => {
      if (
        state !== 'live' ||
        !Array.isArray(metrics) ||
        !metrics.length ||
        metrics.length > 6 ||
        !metrics.every(
          (m) => caption(m?.label) && Number.isSafeInteger(m.value) && m.value >= 0 && m.value <= 999999,
        )
      )
        return {
          title,
          summary: `${title}: ${state === 'stale' ? 'no recent signal' : 'unavailable'}`,
          metrics: [],
          tone: 'warn',
        };
      const publicCounts = metrics.filter((m) => !m.detail);
      const tone =
        ['warn', 'busy', 'ok'].find((t) => metrics.some((m) => m.tone === t && m.value)) || 'plain';
      const records = Array.isArray(rows)
        ? rows
            .slice(0, 24)
            .filter(
              (r) =>
                caption(r?.name) &&
                caption(r.state) &&
                Number.isSafeInteger(r.slot) &&
                Array.isArray(r.fields) &&
                r.fields.length <= 6 &&
                r.fields.every((f) => typeof f === 'string' && /^[A-Za-z0-9., -]{1,48}$/.test(f)),
            )
        : [];
      return {
        title,
        metrics,
        records,
        info,
        tone,
        summary: `${title}: ` + publicCounts.map((m) => `${m.value} ${m.label}`).join(' · '),
      };
    });
}
const briefTip = $('#briefTip');
let tipOwner,
  tipPinned = false;
function dismissBrief() {
  if (tipOwner && briefTip.hidePopover) briefTip.hidePopover();
  briefTip.textContent = '';
  tipOwner = undefined;
  tipPinned = false;
}
function briefTrigger(row) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'brief-trigger';
  button.textContent = 'ⓘ';
  button.setAttribute('aria-label', `More information about ${row.name}`);
  button.setAttribute('aria-describedby', 'briefTip');
  if (!briefTip.showPopover) {
    button.title = row.info;
    return button;
  }
  const show = () => {
    if (tipOwner !== button) dismissBrief();
    tipOwner = button;
    briefTip.textContent = row.info;
    if (!briefTip.matches(':popover-open')) briefTip.showPopover();
    const r = button.getBoundingClientRect();
    briefTip.style.left = Math.max(8, Math.min(r.left, innerWidth - briefTip.offsetWidth - 8)) + 'px';
    briefTip.style.top =
      (r.top > briefTip.offsetHeight + 14 ? r.top - briefTip.offsetHeight - 6 : r.bottom + 6) + 'px';
  };
  button.onmouseenter = button.onfocus = show;
  button.onmouseleave = () => {
    if (tipOwner === button && !tipPinned && button !== document.activeElement) dismissBrief();
  };
  button.onblur = () => {
    if (tipOwner === button) dismissBrief();
  };
  button.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (tipPinned && tipOwner === button) dismissBrief();
    else {
      show();
      tipPinned = true;
    }
  };
  return button;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && tipOwner) {
    e.preventDefault();
    dismissBrief();
  }
});
document.addEventListener('pointerdown', (e) => {
  if (tipOwner && e.target !== tipOwner && !briefTip.contains(e.target)) dismissBrief();
});
$('#activityDetails').addEventListener('scroll', dismissBrief);
window.addEventListener('resize', dismissBrief);
function paintActivity() {
  const box = $('#workActivity');
  const online = connected && loaded;
  const groups = Array.isArray(workActivity?.groups)
    ? workActivity.groups.slice(0, 8).flatMap((group) => {
        if (!group || !Array.isArray(group.items)) return [];
        const items = group.items
          .slice(0, 20)
          .filter((item) => item && publicActions.has(item.label) && publicStatuses.has(item.status))
          .map((item) => ({
            label: item.label,
            status: item.status,
            receipt: publicReceipts.has(item.receipt) ? item.receipt : 'unknown',
            target: safeTarget(item.target) ? item.target : undefined,
          }));
        return items.length
          ? [{ heading: publicHeadings.has(group.heading) ? group.heading : 'Activity', items }]
          : [];
      })
    : [];
  const latest = resultLabels.has(workActivity?.latest) ? workActivity.latest : '';
  const recent = Array.isArray(workActivity?.recent)
    ? workActivity.recent.filter((label) => recentLabels.has(label)).slice(0, 20)
    : [];
  const activeWork = Array.isArray(workActivity?.active)
    ? workActivity.active.filter((label) => typeof label === 'string' && activityLabel.test(label))
    : [];
  const running = typeof workRunning === 'boolean' ? workRunning : !!selected()?.running;
  const focus = typeof workActivity?.focus === 'boolean' ? workActivity.focus : groups.length > 0;
  const warning = latest.endsWith(' update outcome unknown') ? latest : '';
  let summary = '';
  if (!online && active && workActivity) summary = 'Connection lost · activity unavailable';
  else if (online && running && groups.length && focus) summary = groups[0].heading;
  else if (online && running && activeWork.length)
    summary = `${activeWork.length} ${activeWork.length === 1 ? 'activity' : 'activities'} in progress`;
  else if (online && running) summary = 'Pi is working';
  else if (online && typeof workActivity?.focus !== 'boolean' && activeWork.length)
    summary = `${activeWork.length} ${activeWork.length === 1 ? 'activity' : 'activities'} in progress`;
  else if (online && latest) summary = 'Latest observed · ' + latest;
  else if (online && groups.length) summary = 'Recent activity';
  else if (online && recent.length) summary = 'Latest observed · ' + recent[0];
  if (online && running && warning) summary += ' · ' + warning;
  const displays = displayLines(online ? workActivity?.displays : null);
  const parts = displays.length ? [...displays.map((d) => d.summary), summary].filter(Boolean) : [summary];
  const liveRow = displays
    .flatMap((d) => d.records ?? [])
    .find((row) => typeof row.current === 'string' && row.current);
  const liveAction = groups
    .flatMap((g) => [...g.items].reverse())
    .find((item) => item.status === 'in progress');
  const currentText =
    online && running && liveAction
      ? `Lead · ${activityRow(liveAction)}`
      : liveRow
        ? `${liveRow.name} · ${liveRow.current}`
        : '';
  const currentLine = $('#currentLine');
  currentLine.hidden = !currentText;
  if (currentLine.lastElementChild.textContent !== currentText)
    currentLine.lastElementChild.textContent = currentText;
  summary = parts.join(' ');
  const summaryNode = $('#activitySummary');
  box.classList.toggle('composed', !!displays.length);
  const presentation = JSON.stringify([summary, displays.map((d) => d.tone)]);
  if (summaryNode.dataset.presentation !== presentation) {
    summaryNode.dataset.presentation = presentation;
    summaryNode.replaceChildren(
      ...parts.flatMap((text, index) => {
        const line = document.createElement('span');
        if (displays[index]) line.className = 'signal ' + displays[index].tone;
        line.textContent = text;
        return index ? [' ', line] : [line];
      }),
    );
    $('#activityAnnouncement').textContent = summary;
  }
  box.hidden = !summary;
  const details = $('#activityDetails');
  const signature = JSON.stringify([online, running, focus, groups, latest, recent, activeWork, displays]);
  if (details.dataset.signature === signature) return;
  details.dataset.signature = signature;
  const oldTop = details.scrollTop;
  const folded = new Set(
    [...details.querySelectorAll('.status-group:not([open])')].map((el) => el.dataset.key),
  );
  const tipKey = tipOwner?.closest('details')?.dataset.key;
  const pinned = tipPinned;
  dismissBrief();
  const opened = new Set([...details.querySelectorAll('details[open]')].map((el) => el.dataset.key));
  const focused = details.contains(document.activeElement)
    ? document.activeElement.closest('details')?.dataset.key
    : null;
  const nodes = displays.map(({ title, metrics, records = [], summary, tone, info }) => {
    const line = document.createElement(records.length ? 'summary' : 'div');
    line.className = 'signal-row';
    const name = document.createElement('strong');
    name.className = 'signal ' + tone;
    name.textContent = metrics.length ? title : summary;
    line.append(name);
    if (typeof info === 'string' && info) line.append(briefTrigger({name:title,info}));
    for (const metric of metrics) {
      const item = document.createElement('span');
      item.textContent = `${metric.value} ${metric.label}`;
      if (metric.value && ['warn', 'ok', 'busy'].includes(metric.tone)) item.className = metric.tone;
      line.append(item);
    }
    if (!records.length) return line;
    const block = document.createElement('details');
    block.className = 'status-group';
    block.dataset.key = `group:${title}`;
    block.open = !folded.has(block.dataset.key);
    block.append(line);
    const history = document.createElement('details');
    history.className = 'status-history';
    history.dataset.key = title;
    const finished = records.filter((r) => r.done);
    const caption = document.createElement('summary');
    caption.textContent = `Ended (${finished.length})`;
    history.append(caption);
    history.open = opened.has(title);
    for (const row of records) {
      const entry = document.createElement('details');
      entry.className = 'status-record';
      entry.dataset.key = `${title}:${row.slot}`;
      entry.open = opened.has(entry.dataset.key);
      const head = document.createElement('summary');
      const name = document.createElement('strong');
      name.textContent = row.name;
      const badge = document.createElement('small');
      badge.textContent = row.state;
      if (row.warning) badge.className = 'warning';
      head.append(badge, name);
      if (row.purpose) {
        const purpose = document.createElement('span');
        purpose.className = 'row-purpose';
        purpose.textContent = row.purpose;
        head.append(' · ', purpose);
      } else if (row.fields.length) head.append(' · ' + row.fields[0]);
      if (row.activity) {
        const label = document.createElement('span');
        label.className = 'row-action';
        label.textContent = row.activity;
        head.append(' · ', label);
      }
      const note = document.createElement('div');
      note.textContent = row.fields.slice(1).join(' · ') || row.state;
      if (row.purpose) note.textContent = row.fields.join(' · ');
      entry.append(head, note);
      if (typeof row.info === 'string' && row.info) head.append(briefTrigger(row));
      (row.done ? history : block).append(entry);
    }
    if (finished.length) block.append(history);
    return block;
  });
  if (!online) {
    const p = document.createElement('p');
    p.textContent = 'Last known activity; status may be out of date.';
    nodes.push(p);
  }
  for (const [index, group] of groups.entries()) {
    const section = document.createElement('div');
    section.className = 'activity-group';
    if (index !== 0 || !online || !running || !focus) {
      const title = document.createElement('div');
      title.className = 'activity-group-head';
      title.textContent =
        (index === 0 && online && (!running || !focus) ? 'Previous · ' : '') + group.heading;
      section.append(title);
    } else if (groups.length > 1) {
      const focus = document.createElement('div');
      focus.className = 'activity-focus';
      focus.textContent = 'Newest focus';
      section.append(focus);
    }
    const actions = document.createElement('div');
    actions.className = 'activity-actions';
    for (const item of group.items) {
      const row = document.createElement('div');
      row.className = 'activity-action' + (item.status === 'failed' ? ' failed' : '');
      row.textContent = activityRow(item);
      actions.append(row);
    }
    section.append(actions);
    nodes.push(section);
  }
  if (online && !groups.length && activeWork.length) {
    const p = document.createElement('p');
    p.textContent = 'Working · ' + activeWork.slice(0, 20).join(' · ');
    nodes.push(p);
  }
  const represented = new Set(
    groups.flatMap((group) =>
      group.items.flatMap((item) => {
        if (item.label !== 'Page update' && item.label !== 'Map update') return [];
        if (item.status === 'in progress') return [];
        const subject = item.label === 'Page update' ? 'Page' : 'Map';
        return [
          item.receipt === 'updated'
            ? `${subject} updated`
            : item.receipt === 'unchanged'
              ? `${subject} unchanged`
              : item.receipt === 'failed'
                ? `${subject} update failed`
                : `${subject} update outcome unknown`,
        ];
      }),
    ),
  );
  if (latest && !represented.has(latest)) {
    const p = document.createElement('p');
    p.textContent = (online ? 'Latest observed · ' : 'Last known · ') + latest;
    nodes.push(p);
  }
  const visibleRecent = groups.length
    ? recent.filter((text) => text !== 'Tool finished' && !represented.has(text))
    : recent;
  if (visibleRecent.length) {
    const heading = document.createElement('p');
    heading.textContent = online ? 'Recent activity' : 'Last known recent activity';
    const list = document.createElement('ul');
    for (const text of visibleRecent) {
      const li = document.createElement('li');
      li.textContent = text;
      list.append(li);
    }
    nodes.push(heading, list);
  }
  if (!nodes.length) {
    const p = document.createElement('p');
    p.textContent = 'No recent outcomes observed.';
    nodes.push(p);
  }
  details.replaceChildren(...nodes);
  if (focused) {
    const current = [...details.querySelectorAll('details')].find((el) => el.dataset.key === focused);
    const visible = current?.parentElement.closest('details:not([open])') ?? current;
    const target =
      tipKey === focused && visible === current
        ? current?.querySelector('.brief-trigger')
        : visible?.firstElementChild;
    target?.focus({ preventScroll: true });
    if (tipOwner) tipPinned = pinned;
  }
  if (displays.length) details.scrollTop = oldTop;
}
$('#activityToggle').onclick = () => {
  const position = chatTop();
  const follow = chatAtBottom();
  const details = $('#activityDetails');
  details.hidden = !details.hidden;
  $('#activityToggle').setAttribute('aria-expanded', String(!details.hidden));
  if (follow) chatBottom();
  else scrollChat(position);
};
function headers() {
  return { Authorization: 'Bearer ' + sessionStorage.getItem('access') };
}
let nextActivity = 0;
function activity(event) {
  if (!event.isTrusted || !connected || document.hidden || Date.now() < nextActivity) return;
  nextActivity = Date.now() + 60_000;
  fetch('/activity', {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'text/plain' },
    body: '',
  })
    .then((response) => {
      if (response.status === 401) unpair();
    })
    .catch(() => {
      nextActivity = 0;
    });
}
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove'])
  window.addEventListener(type, activity, { passive: true, capture: true });
function selected() {
  return roster.find((s) => s.id === active);
}
function controls() {
  const current = selected();
  pointControls();
  commentControls();
  $('#composer button').disabled =
    !connected || !current || !loaded || waiting || current.waiting || views.get(active)?.sending;
  $('#composer button').textContent = current?.running ? 'Follow up' : 'Send';
  paintActivity();
  $('#status').textContent = !connected
    ? 'Disconnected'
    : !active
      ? 'Paired'
      : !current || !loaded
        ? 'Connecting…'
        : current.waiting
          ? 'Waiting'
          : current.running
            ? 'Working'
            : 'Ready';
}
const railRows = $('#railRows');
let railOpen = true, railCompact = false;
try {
  railOpen = localStorage.getItem('companion.railOpen') !== 'false';
  railCompact = localStorage.getItem('companion.railCompact') === 'true';
} catch {}
function updateRail() {
  const available = connected && !!sessionStorage.getItem('access');
  $('#toggleRail').hidden = !available;
  $('#sessionRail').hidden = !available || !railOpen;
  document.body.classList.toggle('rail-open', available && railOpen && !railCompact);
  document.body.classList.toggle('rail-compact', available && railOpen && railCompact);
  $('#toggleRail').setAttribute('aria-expanded', String(available && railOpen));
  $('#toggleRail').textContent = railOpen ? 'Hide sessions' : 'Show sessions';
  $('#compactRail').setAttribute('aria-pressed', String(railCompact));
  $('#compactRail').textContent = railCompact ? 'Comfortable' : 'Compact';
}
// Capture before the rail changes the available width, not after reflow.
function changeRailLayout(change) {
  const split = splitView(), visible = chatVisible();
  const follow = visible && chatAtBottom();
  const chatAnchor = split && visible && !follow ? captureReadingAnchor(chatScroll) : null;
  const workAnchor = split ? captureReadingAnchor($('#workspace')) : null;
  change();
  updateRail();
  if (split) {
    updateSplit();
    if (follow) chatBottom();
    else if (chatAnchor) restoreReadingAnchor(chatScroll, chatAnchor);
    if (workAnchor) restoreReadingAnchor($('#workspace'), workAnchor);
  }
}
$('#toggleRail').onclick = () => {
  changeRailLayout(() => { railOpen = !railOpen; });
  try { localStorage.setItem('companion.railOpen', String(railOpen)); } catch {}
};
$('#compactRail').onclick = () => {
  changeRailLayout(() => { railCompact = !railCompact; });
  try { localStorage.setItem('companion.railCompact', String(railCompact)); } catch {}
};
function paintRail() {
  const present = new Set(roster.map(s => s.id));
  for (const row of [...railRows.children]) if (!present.has(row.dataset.id)) row.remove();
  for (const s of roster) {
    let row = [...railRows.children].find(item => item.dataset.id === s.id);
    if (!row) {
      row = document.createElement('button');
      row.type = 'button';
      row.dataset.id = s.id;
      const dot = document.createElement('i'), label = document.createElement('span');
      label.className = 'rail-label';
      label.append(document.createElement('strong'), document.createElement('small'));
      row.append(dot, label);
      row.onclick = () => {
        if (active === s.id) return;
        location.hash = views.get(s.id)?.route || s.id;
      };
      railRows.append(row);
    }
    row.className = s.waiting ? 'waiting' : s.running ? 'working' : 'ready';
    row.disabled = !connected;
    if (s.id === active) row.setAttribute('aria-current', 'page');
    else row.removeAttribute('aria-current');
    const name = row.querySelector('strong');
    name.textContent = s.name;
    if (roster.filter(other => other.name === s.name).length > 1) {
      const suffix = document.createElement('em'); suffix.textContent = s.id.slice(0, 6); name.append(suffix);
    }
    const status = s.waiting ? 'Waiting at terminal' : s.running ? 'Working' : 'Ready';
    row.querySelector('small').textContent = status + (views.get(s.id)?.text || views.get(s.id)?.photo ? ' · Draft' : '');
    row.title = s.name + ' · ' + row.querySelector('small').textContent;
  }
  updateRail();
  window.workspaceRail?.sync();
  window.workspaceSurface?.sync();
}
function paintRoster() {
  const count = roster.filter((s) => s.waiting).length;
  $('#counts').textContent = `${roster.length} connected · ${count} waiting at terminal`;
  const ordered = [...roster].sort((a, b) => Number(b.waiting) - Number(a.waiting));
  $('#cards').replaceChildren(
    ...ordered.map((s) => {
      const card = document.createElement('button');
      card.dataset.id = s.id;
      card.className = 'session ' + (s.waiting ? 'waiting' : s.running ? 'working' : 'ready');
      const label = document.createElement('span');
      label.textContent = s.name;
      if (roster.filter((other) => other.name === s.name).length > 1) {
        const suffix = document.createElement('em');
        suffix.textContent = s.id.slice(0, 6);
        label.append(suffix);
      }
      const status = document.createElement('small');
      status.textContent = s.waiting
        ? 'Waiting at terminal'
        : s.running
          ? 'Working'
          : 'Ready';
      if (views.get(s.id)?.text || views.get(s.id)?.photo) status.textContent += ' · Draft';
      label.append(status);
      card.append(document.createElement('i'), label);
      card.onclick = () => {
        location.hash = s.id;
      };
      card.disabled = !connected;
      return card;
    }),
  );
  paintRail();
  const item = selected();
  $('#title').textContent = item?.name || 'Pi Companion';
  $('#title').title = item?.name || '';
  $('#origin').textContent = item ? 'Session · ' + item.name : '';
  controls();
}
// Keep in sync with the split-view media query in index.html.
const wideLayout = matchMedia('(min-width: 1100px)');
const workarea = $('#workarea'), chatScroll = $('#chatScroll');
let artifactOpen = false, workspacePosition = 0, chatPosition = 0;
// Keep a preferred percentage, clamping only the rendered width as the viewport changes.
const divider = $('#splitDivider'), splitKey = 'companion.splitWidth';
// Keep in sync with the split grid in index.html.
const SPLIT = { min: 360, divider: 12, fallback: .42 };
let splitPreference = SPLIT.fallback;
try {
  const saved = localStorage.getItem(splitKey);
  if (saved !== null && Number.isFinite(Number(saved)) && Number(saved) > 0 && Number(saved) < 1)
    splitPreference = Number(saved);
} catch {} // Storage may be unavailable in private or restricted browsers.
function updateSplit() {
  if (!splitView() || workarea.classList.contains('focus-workspace')) return;
  const width = workarea.clientWidth, min = SPLIT.min, max = Math.max(min, width - SPLIT.divider - SPLIT.min);
  const pixels = Math.max(min, Math.min(max, width * splitPreference));
  const follow = chatAtBottom(), chat = chatScroll.scrollTop, workspace = $('#workspace');
  const chatAnchor = follow ? null : captureReadingAnchor(chatScroll);
  const workspaceAnchor = captureReadingAnchor(workspace), workspaceTop = workspace.scrollTop;
  workarea.style.setProperty('--chat-width', pixels + 'px');
  divider.setAttribute('aria-valuemin', String(min));
  divider.setAttribute('aria-valuemax', String(max));
  divider.setAttribute('aria-valuenow', String(Math.round(pixels)));
  divider.setAttribute('aria-valuetext', Math.round(pixels / width * 100) + '% conversation');
  resizeDraft();
  if (follow) chatBottom();
  else if (!restoreReadingAnchor(chatScroll, chatAnchor)) chatScroll.scrollTop = chat;
  if (!restoreReadingAnchor(workspace, workspaceAnchor)) workspace.scrollTop = workspaceTop;
}
function setSplit(pixels) {
  const width = workarea.clientWidth;
  const clamped = Math.max(SPLIT.min, Math.min(width - SPLIT.divider - SPLIT.min, pixels));
  const preference = clamped / width;
  if (preference === splitPreference) return;
  splitPreference = preference;
  updateSplit();
}
function saveSplit() {
  try { localStorage.setItem(splitKey, String(splitPreference)); } catch {}
}
new ResizeObserver(updateSplit).observe(workarea);
divider.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  event.preventDefault();
  divider.focus();
  divider.setPointerCapture(event.pointerId);
  const startX = event.clientX, startWidth = $('#live').getBoundingClientRect().width;
  let changed = false;
  const move = (e) => {
    if (e.pointerId !== event.pointerId) return;
    const previous = splitPreference;
    setSplit(startWidth + e.clientX - startX);
    changed ||= splitPreference !== previous;
  };
  const end = (e) => {
    if (e.pointerId !== event.pointerId) return;
    divider.removeEventListener('pointermove', move);
    divider.removeEventListener('pointerup', end);
    divider.removeEventListener('pointercancel', end);
    divider.removeEventListener('lostpointercapture', end);
    if (changed) saveSplit();
  };
  divider.addEventListener('pointermove', move);
  divider.addEventListener('pointerup', end);
  divider.addEventListener('pointercancel', end);
  divider.addEventListener('lostpointercapture', end);
});
divider.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const width = workarea.clientWidth, current = $('#live').getBoundingClientRect().width;
  let next;
  if (event.key === 'ArrowLeft') next = current - width * .02;
  else if (event.key === 'ArrowRight') next = current + width * .02;
  else if (event.key === 'Home') next = SPLIT.min;
  else if (event.key === 'End') next = width - SPLIT.divider - SPLIT.min;
  else return;
  event.preventDefault();
  const previous = splitPreference;
  setSplit(next);
  if (splitPreference !== previous) saveSplit();
});
$('#resetSplit').onclick = () => {
  splitPreference = SPLIT.fallback;
  try { localStorage.removeItem(splitKey); } catch {}
  updateSplit();
};
function splitView() { return (artifactOpen || workarea.classList.contains('surface-open')) && wideLayout.matches; }
// Carry the same visible words between the window and the independent chat scroller.
let surfaceAnchor;
window.withSurfaceLayout = change => {
  if (!wideLayout.matches || !active || artifactOpen) return change();
  if (chatVisible()) {
    const follow = chatAtBottom();
    surfaceAnchor = {follow, top:chatTop(), point:follow ? null : captureReadingAnchor(chatScroll)};
  }
  change();
  if (!chatVisible() || !surfaceAnchor) return;
  const {follow, top, point} = surfaceAnchor;
  surfaceAnchor = undefined;
  if (follow) chatBottom();
  else if (point?.range.startContainer.isConnected) scrollChat(chatTop()+point.range.getBoundingClientRect().top-point.top);
  else scrollChat(top);
};
window.readSaved = async (args = {}) => {
  const query = new URLSearchParams(args).toString();
  const res = await fetch('/workspaces' + (query ? '?' + query : ''), {headers:headers()});
  if (res.status === 401) unpair();
  if (!res.ok) throw Error('Saved reference unavailable');
  return res.json();
};
function chatVisible() {
  return !$('#live').hidden && !(splitView() && (workarea.classList.contains('focus-workspace') || workarea.classList.contains('surface-focus')));
}
function chatTop() { return splitView() ? chatScroll.scrollTop : scrollY; }
function chatAtBottom() {
  if (!chatVisible()) return false;
  return splitView()
    ? chatScroll.scrollTop + chatScroll.clientHeight >= chatScroll.scrollHeight - 100
    : innerHeight + scrollY >= document.documentElement.scrollHeight - 100;
}
function scrollChat(top) {
  if (!chatVisible()) return;
  if (splitView()) chatScroll.scrollTop = top;
  else window.scrollTo(0, top);
}
function chatBottom() {
  if (chatVisible()) scrollChat(splitView() ? chatScroll.scrollHeight : document.body.scrollHeight);
}
// Capture a visible text position, not just an article: a single response (or
// workspace document) can be taller than the pane and rewrap internally.
// Sampling stays bounded by the visible viewport, independent of history size.
function captureReadingAnchor(pane) {
  const bounds = pane.getBoundingClientRect();
  const top = Math.max(0, bounds.top), bottom = Math.min(innerHeight, bounds.bottom);
  const left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
  for (let y = top + 2; y < bottom; y += 12) {
    for (const fraction of [.1, .3, .5, .7, .9]) {
      const x = left + (right - left) * fraction;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !pane.contains(hit)) continue;
      let range;
      if (document.caretPositionFromPoint) {
        const caret = document.caretPositionFromPoint(x, y);
        if (caret) {
          range = document.createRange();
          range.setStart(caret.offsetNode, caret.offset);
          range.collapse(true);
        }
      } else range = document.caretRangeFromPoint?.(x, y);
      if (!range || range.startContainer.nodeType !== Node.TEXT_NODE || !pane.contains(range.startContainer)) continue;
      const rect = range.getBoundingClientRect();
      if (rect.height && y >= rect.top - 1 && y <= rect.bottom + 1)
        return { range, top: rect.top };
    }
  }
}
function restoreReadingAnchor(pane, saved) {
  if (!saved || !saved.range.startContainer.isConnected || !pane.contains(saved.range.startContainer)) return false;
  const rect = saved.range.getBoundingClientRect();
  if (!rect.height) return false;
  pane.scrollTop += rect.top - saved.top;
  return true;
}
// Hold the currently visible article when media above it settles. Read the
// position after layout as well: native scroll anchoring may already compensate.
function captureMediaAnchor(media) {
  const main = $('main');
  if (!chatVisible() || !main.contains(media)) return;
  const bounds = splitView() ? chatScroll.getBoundingClientRect() :
    { top: Math.max(0, $('header').getBoundingClientRect().bottom), bottom: innerHeight };
  const rect = main.getBoundingClientRect();
  const x = Math.max(0, Math.min(innerWidth - 1, rect.left + rect.width / 2));
  let anchor;
  // Sampling the visible pane stays bounded even when the reader loaded many pages.
  for (let y = Math.max(0, bounds.top) + 2; y < Math.min(innerHeight, bounds.bottom); y += 20) {
    const article = document.elementFromPoint(x, y)?.closest('article');
    if (article && main.contains(article)) { anchor = article; break; }
  }
  if (!anchor || !(media.compareDocumentPosition(anchor) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
  return { anchor, top: anchor.getBoundingClientRect().top };
}
function restoreMediaAnchor(saved) {
  if (!saved?.anchor.isConnected || !chatVisible()) return;
  const delta = saved.anchor.getBoundingClientRect().top - saved.top;
  if (delta) scrollChat(chatTop() + delta);
}
chatScroll.addEventListener('scroll', () => { if (splitView() && chatVisible()) chatPosition = chatScroll.scrollTop; });
$('#workspace').addEventListener('scroll', () => { if (splitView()) workspacePosition = $('#workspace').scrollTop; });
window.addEventListener('scroll', () => {
  if (!splitView() && artifactOpen) workspacePosition = scrollY;
  else if (!artifactOpen) chatPosition = scrollY;
});
wideLayout.addEventListener('change', () => {
  if (!active || !artifactOpen) return;
  $('#live').hidden = !wideLayout.matches;
  if (wideLayout.matches) {
    if (chatVisible()) {
      resizeDraft();
      chatScroll.scrollTop = views.get(active)?.position ?? chatPosition;
    }
    $('#workspace').scrollTop = workspacePosition;
    window.scrollTo(0, 0);
  } else {
    views.get(active).position = chatPosition;
    window.scrollTo(0, workspacePosition);
  }
  updateFitLabel();
  updateSplit();
});
$('#focusWorkspace').onclick = () => {
  if (chatVisible()) {
    chatPosition = chatTop();
    views.get(active).position = chatPosition;
  }
  const focused = workarea.classList.toggle('focus-workspace');
  $('#focusWorkspace').setAttribute('aria-pressed', String(focused));
  $('#focusWorkspace').textContent = focused ? 'Show conversation' : 'Focus work';
  if (!focused) {
    updateSplit();
    resizeDraft();
    chatScroll.scrollTop = views.get(active).position ?? chatPosition;
  }
};
const chatPageSize = 50;
const autoChatLimit = 100;
function chatControls(view) {
  $('#loadEarlier').hidden = !view?.lines || view.start === 0;
  const notice = view?.historyNotice || '';
  $('#historyChange').hidden = !notice;
  if ($('#historyNotice').textContent !== notice) $('#historyNotice').textContent = notice;
  const pending = view?.lines ? view.lines.length - view.end : 0;
  $('#rollingNotice').hidden = !view?.rolling;
  $('#newerPending').hidden = !pending;
  $('#draft').hidden = !!pending;
  const newerNotice = pending ? `${pending} newer message${pending === 1 ? '' : 's'} not shown${view.hasDraft ? ' · live response hidden' : ''}` : '';
  if ($('#newerCount').textContent !== newerNotice) $('#newerCount').textContent = newerNotice;
}
function appendChatPage(view, limit) {
  const end = Math.min(view.lines.length, view.end + limit);
  const fragment = document.createDocumentFragment();
  for (const line of view.lines.slice(view.end, end)) fragment.append(render(line));
  $('main').append(fragment);
  view.end = end;
}
function autoCatchUp(view, follow, wasCaughtUp) {
  const pending = view.lines.length - view.end;
  const limit = Math.max(autoChatLimit, view.capacity || 0);
  const count = view.end - view.start;
  const amount = Math.min(chatPageSize, pending);
  let room = Math.max(0, limit - count);
  const selection = document.getSelection();
  const selecting = selection && !selection.isCollapsed &&
    ($('main').contains(selection.anchorNode) || $('main').contains(selection.focusNode));
  const needed = Math.max(0, amount - room);
  // Only roll a small new delta for a caught-up follower, and only when every
  // evicted article is fully above the visible pane. Existing backlogs and big
  // reconnect gaps remain explicit; active reading/selection is never trimmed.
  if (needed && pending <= chatPageSize && wasCaughtUp && follow && !viewer.open && !selecting) {
    const top = splitView() ? chatScroll.getBoundingClientRect().top :
      Math.max(0, $('header').getBoundingClientRect().bottom);
    let node = $('main').firstElementChild;
    let safe = true;
    for (let i = 0; i < needed; i++) {
      if (!node || node.getBoundingClientRect().bottom > top) { safe = false; break; }
      node = node.nextElementSibling;
    }
    if (safe) {
      for (let i = 0; i < needed; i++) {
        const first = $('main').firstElementChild;
        clearImages(first);
        first.remove();
      }
      view.start += needed;
      view.rolling = true;
      room += needed;
    }
  }
  if (room) appendChatPage(view, Math.min(amount, room));
}
$('#loadEarlier').onclick = () => {
  const view = views.get(active);
  if (!view?.lines || !view.start) return;
  const first = $('main').firstElementChild;
  const before = first?.getBoundingClientRect().top;
  const start = Math.max(0, view.start - chatPageSize);
  const fragment = document.createDocumentFragment();
  for (const line of view.lines.slice(start, view.start)) fragment.append(render(line));
  $('main').prepend(fragment);
  view.start = start;
  view.capacity = Math.max(autoChatLimit, view.capacity || 0, view.end - view.start);
  view.rolling = false;
  chatControls(view);
  if (first && chatVisible()) scrollChat(chatTop() + first.getBoundingClientRect().top - before);
};
$('#dismissHistoryNotice').onclick = () => {
  const view = views.get(active);
  if (!view) return;
  delete view.historyNotice;
  chatControls(view);
};
$('#loadNewer').onclick = () => {
  const view = views.get(active);
  if (!view?.lines || view.end >= view.lines.length) return;
  const follow = chatAtBottom();
  appendChatPage(view, chatPageSize);
  view.capacity = Math.max(autoChatLimit, view.capacity || 0, view.end - view.start);
  chatControls(view);
  if (follow) chatBottom();
};
$('#jumpLatest').onclick = () => {
  const view = views.get(active);
  if (!view?.lines || view.end >= view.lines.length) return;
  // Explicitly replace the displayed window; all earlier lines remain available above.
  clearImages($('main'));
  view.capacity = autoChatLimit;
  view.rolling = false;
  view.start = Math.max(0, view.lines.length - chatPageSize);
  view.end = view.start;
  $('main').replaceChildren();
  appendChatPage(view, chatPageSize);
  chatControls(view);
  chatBottom();
};
// Only ordinary, text-only assistant snapshots have no other transcript work.
// Unknown fields and unusual state always take the normal rendering path.
function textDraftState(data) {
  return data && typeof data === 'object' && !Array.isArray(data) &&
    Object.keys(data).every((key) => ['running', 'waiting', 'activity', 'draft'].includes(key)) &&
    typeof data.running === 'boolean' && typeof data.waiting === 'boolean' &&
    data.activity && typeof data.activity === 'object' && !Array.isArray(data.activity) &&
    Object.keys(data.activity).every((key) => key === 'active' || key === 'latest' || key === 'recent' || key === 'groups' || key === 'focus' || key === 'displays') &&
    (!Object.prototype.hasOwnProperty.call(data.activity, 'focus') || typeof data.activity.focus === 'boolean') &&
    (!Object.prototype.hasOwnProperty.call(data.activity, 'groups') || (Array.isArray(data.activity.groups) && data.activity.groups.every((group) => group && typeof group === 'object' && typeof group.heading === 'string' && Array.isArray(group.items) && group.items.every((item) => item && typeof item.label === 'string' && typeof item.status === 'string')))) &&
    Array.isArray(data.activity.active) && data.activity.active.every((label) => typeof label === 'string') &&
    (!Object.prototype.hasOwnProperty.call(data.activity, 'latest') || data.activity.latest === null || typeof data.activity.latest === 'string') &&
    (!Object.prototype.hasOwnProperty.call(data.activity, 'recent') || (Array.isArray(data.activity.recent) &&
      data.activity.recent.every((label) => typeof label === 'string'))) &&
    data.draft && typeof data.draft === 'object' && !Array.isArray(data.draft) &&
    Object.keys(data.draft).every((key) => key === 'role' || key === 'text') &&
    data.draft.role === 'assistant' && typeof data.draft.text === 'string';
}
function transcript(data, skipDraft = false) {
  const follow = chatAtBottom();
  const view = views.get(active);
  let replaced = false;
  if (data.history || data.append) {
    const { history, append } = updateThreads(data);
    if (history) {
      const previous = view.lines;
      const extendsPrevious = previous?.length && previous.length <= history.length &&
        previous.every((line, i) => JSON.stringify(line) === JSON.stringify(history[i]));
      view.lines = history;
      if (extendsPrevious) {
        // Keep the mounted window, including a reader's position. Catch-up is bounded;
        // the rest remains available through explicit controls.
        autoCatchUp(view, follow, view.end === previous.length);
      } else {
        if (previous?.length)
          view.historyNotice = 'Conversation history changed. Showing the current branch.';
        clearImages($('main'));
        view.capacity = autoChatLimit;
        view.rolling = false;
        view.start = Math.max(0, history.length - chatPageSize);
        view.end = view.start;
        $('main').replaceChildren();
        appendChatPage(view, chatPageSize);
        replaced = true;
      }
    }
    if (append) {
      view.lines ||= [];
      view.start ??= 0;
      view.end ??= 0;
      const wasCaughtUp = view.end === view.lines.length;
      view.lines.push(append);
      autoCatchUp(view, follow, wasCaughtUp);
    }
  }
  if (!skipDraft) {
    if ($('#draft .photo')) clearImages($('#draft'));
    $('#draft').replaceChildren(...(data.draft ? [render(data.draft, false)] : []));
  }
  view.hasDraft = !!data.draft;
  chatControls(view);
  loaded = true;
  workActivity = data.activity;
  if (typeof data.running === 'boolean') workRunning = data.running;
  waiting = data.waiting;
  controls();
  if (chatVisible()) {
    if (data.history && replaced) scrollChat(view.position ?? (splitView() ? chatScroll.scrollHeight : document.body.scrollHeight));
    else if (follow && view.end === view.lines?.length) chatBottom();
  }
}
function unpair() {
  dismissBrief();
  connected = false;
  window.workspaceSurface?.clear();
  window.workspaceRail?.sync();
  window.syncPeeks?.();
  clearImages();
  sessionStorage.removeItem('access');
  location.replace('/');
}
// Forward signal to transcript so walk.mjs can identify a reconnected stream's snapshot.
async function stream(id, signal) {
  try {
    const response = await fetch(id ? '/events/' + id : '/events', { headers: headers(), signal });
    if (response.status === 401) return unpair();
    if (!response.ok) throw Error();
    if (!id) $('#device').textContent = 'Browser ' + response.headers.get('X-Companion-Device');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    for (;;) {
      // A Wi-Fi change can leave a silent TCP stream rather than an EOF.
      const timeout = setTimeout(() => reader.cancel().catch(() => {}), 50_000);
      const { value, done } = await reader.read().finally(() => clearTimeout(timeout));
      if (done || signal.aborted) return;
      const lines = (pending + value).split('\n');
      pending = lines.pop();
      for (let i = 0; i < lines.length; i++) {
        const data = JSON.parse(lines[i]);
        if (!data) continue;
        if (data.revoked) return unpair();
        if (data.grant) {
          $('#grant').hidden = false;
          continue;
        }
        if (id) {
          if (data.artifactChanged) {
            if (id === active) artifactChanged(data.artifactChanged);
            continue;
          }
          let skipDraft = false;
          // Look only at the next complete record already in this read. When the
          // reader is not following, rendering a shorter draft could change a
          // later follow decision, so retain every render in that case. Existing
          // photos must also be cleared immediately, including their viewer.
          if (i + 1 < lines.length && id === active && textDraftState(data) && chatAtBottom() && !$('#draft .photo')) {
            let next;
            try { next = JSON.parse(lines[i + 1]); } catch { /* Preserve normal parse/error order. */ }
            skipDraft = !!(textDraftState(next) && data.running === next.running &&
              data.waiting === next.waiting &&
              Object.prototype.hasOwnProperty.call(data.activity, 'latest') === Object.prototype.hasOwnProperty.call(next.activity, 'latest') &&
              data.activity.latest === next.activity.latest &&
              data.activity.focus === next.activity.focus &&
              JSON.stringify(data.activity.displays) === JSON.stringify(next.activity.displays) &&
              JSON.stringify(data.activity.groups) === JSON.stringify(next.activity.groups) &&
              data.activity.active.length === next.activity.active.length &&
              data.activity.active.every((label, index) => label === next.activity.active[index]) &&
              Object.prototype.hasOwnProperty.call(data.activity, 'recent') === Object.prototype.hasOwnProperty.call(next.activity, 'recent') &&
              (!Object.prototype.hasOwnProperty.call(data.activity, 'recent') ||
                (data.activity.recent.length === next.activity.recent.length &&
                  data.activity.recent.every((label, index) => label === next.activity.recent[index]))));
          }
          transcript(data, skipDraft, signal);
          continue;
        }
        const reconnect = !connected;
        connected = true;
        roster = data.sessions;
        window.syncPeeks?.();
        $('#build').textContent = data.version;
        drawBoard(data.work || []);
        if (reconnect || (active && !selected())) navigate();
        for (const [key, view] of views) if (!roster.some((s) => s.id === key)) {
          if (view.main) clearImages(view.main);
          views.delete(key);
        }
        paintRoster();
      }
    }
  } catch {
  } finally {
    if (!signal.aborted && sessionStorage.getItem('access')) {
      if (id) loaded = false;
      else {
        connected = false;
        window.syncPeeks?.();
        paintRoster();
      }
      controls();
      setTimeout(() => {
        if (!signal.aborted) stream(id, signal);
      }, 2400);
    }
  }
}
let currentRoute = '', restoreWorkspace;
function navigate() {
  if (!connected) return;
  const [, id = '', section, revision, panel, anchor] =
    location.hash.match(
      /^#([a-f0-9-]{36})(?:\/(page|map)(?:\/([a-f0-9]{40})(?:\/([a-zA-Z0-9_]+)\/([a-zA-Z0-9_-]+))?)?)?$/,
    ) || [];
  const next = roster.some((s) => s.id === id) ? id : '';
  if (id && !next) {
    history.replaceState(null, '', '/');
    $('#notice').textContent = 'Session disconnected. Choose another session.';
  } else if (next) $('#notice').textContent = '';
  const changed = active !== next;
  // Save the offset in the split that will be restored, before clear() reflows it.
  const surfaceTop = changed && splitView() && !artifactOpen && chatVisible() ? chatTop() : undefined;
  // The same chat wraps at different widths in reference and session Page modes.
  const detour = !changed && active && splitView() && chatVisible() && !chatAtBottom()
    ? captureReadingAnchor(chatScroll) : null;
  if (changed || section) window.workspaceSurface?.clear();
  restoreWorkspace?.disconnect();
  restoreWorkspace = undefined;
  if (changed && active && views.has(active)) {
    const previous = views.get(active);
    // Hand the independent Page scroll position back before saving the route.
    clearPeeks();
    previous.route = currentRoute;
    if (artifactOpen) previous.workspacePosition = splitView() ? $('#workspace').scrollTop : scrollY;
  }
  currentRoute = next ? location.hash.slice(1) : '';
  if (active && chatVisible()) views.get(active).position = surfaceTop ?? chatTop();
  if (changed) {
    if (active && views.has(active)) views.get(active).main = $('main');
    clearImages($('#draft'));
    if (viewer.open) viewer.close();
    chatStream?.abort();
    loaded = waiting = false;
    workActivity = undefined;
    workRunning = undefined;
    $('#activityDetails').hidden = false;
    $('#activityToggle').setAttribute('aria-expanded', 'true');
    active = next;
    $('#draft').replaceChildren();
    if (active && !views.has(active)) views.set(active, { text: '', result: '' });
    const view = views.get(active);
    $('main').replaceWith(view?.main || document.createElement('main'));
    if (view) view.main = $('main');
    chatControls(view);
    $('textarea').value = view?.text || '';
    showAttachment();
    $('#result').textContent = view?.result || '';
  }
  $('#pair').hidden = true;
  $('#dashboard').hidden = !!active;
  $('#sessions').hidden = !active;
  $('#openArtifact').hidden = !active || !!section;
  artifactOpen = !!active && !!section;
  workarea.classList.toggle('split', artifactOpen);
  if (changed || !artifactOpen) {
    workarea.classList.remove('focus-workspace');
    $('#focusWorkspace').setAttribute('aria-pressed', 'false');
    $('#focusWorkspace').textContent = 'Focus work';
  }
  $('#live').hidden = !active || (artifactOpen && !wideLayout.matches);
  updateSplit();
  showPage(active, section, revision, changed, panel, anchor);
  paintRoster();
  if (active && changed) {
    chatStream = new AbortController();
    stream(active, chatStream.signal);
  }
  if (active && chatVisible()) {
    resizeDraft();
    scrollChat(views.get(active).position ?? (splitView() ? chatScroll.scrollHeight : document.body.scrollHeight));
    if (detour && splitView() && restoreReadingAnchor(chatScroll, detour)) views.get(active).position = chatTop();
  }
  if (artifactOpen) {
    workspacePosition = changed ? (views.get(active)?.workspacePosition || 0) : 0;
    if (changed && workspacePosition) {
      const target = active, position = workspacePosition;
      restoreWorkspace = new MutationObserver(() => {
        if (active !== target) return;
        restoreWorkspace.disconnect();
        restoreWorkspace = undefined;
        if (splitView()) $('#workspace').scrollTop = position;
        else window.scrollTo(0, position);
        workspacePosition = position;
      });
      restoreWorkspace.observe($(section === 'map' ? '#shapeMap' : '#document'), {childList:true, subtree:section === 'map'});
    }
    $('#workspace').scrollTop = 0;
    if (!splitView()) window.scrollTo(0, 0);
  } else if (!active) window.scrollTo(0, 0);
  updateFitLabel();
}
function resizeDraft() {
  if (!chatVisible()) return;
  const input = $('textarea');
  input.style.height = 'auto';
  input.style.height = input.scrollHeight + 3 + 'px';
}
$('textarea').oninput = () => {
  if (active) {
    const view = views.get(active), hadText = !!view.text;
    view.text = $('textarea').value;
    if (hadText !== !!view.text) paintRail();
  }
  resizeDraft();
};
let previewURL;
function showAttachment() {
  const view = views.get(active),
    file = view?.photo;
  if (previewURL) URL.revokeObjectURL(previewURL);
  const img = $('#attachment img');
  img.removeAttribute('src');
  $('#attachment').hidden = !file;
  if (file) {
    previewURL = URL.createObjectURL(file);
    img.src = previewURL;
  }
  for (const input of document.querySelectorAll('#composer input,#removePhoto'))
    input.disabled = !!view?.sending;
}
function attach(file) {
  const view = views.get(active);
  if (!view || view.sending) return;
  view.photo = undefined;
  view.result = '';
  if (file) {
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      !file.size ||
      file.size > 12 * 1024 * 1024
    )
      view.result = 'Choose a PNG, JPEG or WebP up to 12 MiB.';
    else view.photo = file;
  }
  $('#result').textContent = view.result;
  showAttachment();
  paintRail();
}
for (const input of document.querySelectorAll('#composer input[type=file]')) {
  let target;
  input.onclick = () => {
    target = active;
  };
  input.onchange = () => {
    if (input.files[0] && (!target || target === active)) attach(input.files[0]);
    input.value = '';
    target = undefined;
  };
}
$('#removePhoto').onclick = () => attach();
$('#composer textarea').onpaste = (e) => {
  const photo = [...e.clipboardData.files].find((file) => file.type.startsWith('image/'));
  if (photo) {
    e.preventDefault();
    attach(photo);
  }
};
$('#composer textarea').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.isComposing || e.defaultPrevented) return;
  e.preventDefault();
  const submit = $('#composer button');
  if (!e.repeat && !submit.disabled) submit.form.requestSubmit(submit);
});
$('#composer').onsubmit = async (e) => {
  e.preventDefault();
  const id = active,
    view = views.get(id),
    body = $('textarea').value,
    photo = view?.photo;
  if (!view || (!body.trim() && !photo) || $('#composer button').disabled) return;
  view.sending = true;
  controls();
  let payload = body;
  if (photo) {
    payload = new FormData();
    payload.append('photo', photo, 'image');
    payload.append('text', body);
    showAttachment();
    $('#result').textContent = 'Sending photo…';
  }
  try {
    const r = await fetch((photo ? '/upload/' : '/send/') + id, {
      method: 'POST',
      headers: photo ? headers() : { ...headers(), 'Content-Type': 'text/plain' },
      body: payload,
    });
    view.result = await r.text();
    if (r.ok && view.photo === photo) view.photo = undefined;
    if (r.ok && view.text === body) {
      view.text = '';
      view.position = undefined;
    }
  } catch {
    view.result = 'Delivery uncertain. Check Pi before retrying.';
  } finally {
    view.sending = false;
    paintRail();
    if (id === active) {
      if (photo) showAttachment();
      $('#result').textContent = view.result;
      $('textarea').value = view.text;
      resizeDraft();
      if (!view.text && !$('#live').hidden) chatBottom();
      controls();
    }
  }
};
const pairSubmit = $('#pair button[type=submit]');
function enterDashboard(token) {
  sessionStorage.setItem('access', token);
  $('#pair').hidden = true;
  stream('', new AbortController().signal);
}
async function passkey(kind) {
  const registering = kind === 'register';
  const button = registering ? $('#createPasskey') : $('#unlock');
  const output = registering ? $('#keyResult') : $('#pair output');
  async function post(step, body = '') {
    const response = await fetch(`/passkey/${kind}/${step}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', ...(registering ? headers() : {}) },
      body,
    });
    if (!response.ok) throw Error();
    return response;
  }
  button.disabled = true;
  pairSubmit.disabled = true;
  output.textContent = '';
  try {
    const optionsJSON = await (await post('begin')).json();
    const api = window.SimpleWebAuthnBrowser;
    const result = registering
      ? await api.startRegistration({ optionsJSON })
      : await api.startAuthentication({ optionsJSON });
    const response = await post('finish', JSON.stringify(result));
    if (registering) {
      $('#grant').hidden = true;
      output.textContent = 'Passkey saved.';
    } else enterDashboard(await response.text());
  } catch {
    output.textContent = registering
      ? 'Could not save passkey. Check the desktop grant and try again.'
      : 'Could not unlock. Retry or pair from your desktop.';
  } finally {
    button.disabled = false;
    pairSubmit.disabled = false;
  }
}
$('#unlock').hidden = !window.SimpleWebAuthnBrowser;
$('#unlock').onclick = () => passkey('unlock');
$('#createPasskey').onclick = () => passkey('register');
$('#pair').onsubmit = async (e) => {
  e.preventDefault();
  pairSubmit.disabled = true;
  $('#unlock').disabled = true;
  const body = $('#pin').value;
  $('#pin').value = '';
  try {
    const r = await fetch('/pair', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body });
    if (!r.ok) {
      $('#pair output').textContent = await r.text();
      return;
    }
    enterDashboard(await r.text());
  } catch {
    $('#pair output').textContent = 'Pairing unavailable. Check the terminal.';
  } finally {
    pairSubmit.disabled = false;
    $('#unlock').disabled = false;
  }
};
// Native fragment jumps (including #sessions) run before hashchange. Save the view first.
$('#sessions').onclick = () => {
  history.pushState(null, '', '/');
  navigate();
};
$('#openArtifact').onclick = () => (location.hash = active + '/page');
$('#backChat').onclick = () => (location.hash = active);
$('#latest').onclick = () => {
  const latest = '#' + active + '/' + mode;
  if (location.hash === latest) navigate();
  else location.hash = latest;
};
$('#openPage').onclick = () => (location.hash = active + '/page');
$('#openMap').onclick = () => (location.hash = active + '/map');
history.scrollRestoration = 'manual';
window.addEventListener('hashchange', navigate);
window.addEventListener('DOMContentLoaded', () => {
  pairSubmit.disabled = false;
  if (sessionStorage.getItem('access')) {
    $('#pair').hidden = true;
    stream('', new AbortController().signal);
  }
});
