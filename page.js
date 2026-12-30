'use strict';
const workspace = $('#workspace'),
  page = $('#document'),
  list = $('#revisionList');
let displayed,
  timer,
  request,
  mode = 'page';
// Match only complete Markdown paragraphs, before linkification or emphasis.
// No URL from the document is ever passed to an image or fetch.
function renderPage(text) {
  const env = {},
    tokens = md.parse(text, env),
    attachments = [];
  for (const [index, token] of tokens.entries()) {
    if (token.type !== 'inline' || tokens[index - 1]?.type !== 'paragraph_open') continue;
    const match =
      /^!\[([^\]\n]+)\]\(companion:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\)$/.exec(
        token.content,
      );
    if (!match) continue;
    attachments.push(match);
    // Raw HTML from authors stays disabled. Only this fixed placeholder is trusted.
    token.children = [{ type: 'html_inline', content: '<span data-attachment></span>' }];
  }
  clearImages(page);
  page.innerHTML = md.renderer.render(tokens, md.options, env);
  page.querySelectorAll('[data-attachment]').forEach((slot, i) => {
    const [, caption, id] = attachments[i];
    appendPhoto(slot, id, caption);
  });
  renderDiagrams(page);
}
function renderDiagrams(container) {
  container.querySelectorAll('pre > code.language-mermaid').forEach(diagram);
}
function diagram(code) {
  const frame = document.createElement('iframe');
  frame.title = 'Mermaid diagram';
  frame.className = 'diagram';
  frame.loading = 'lazy';
  frame.setAttribute('sandbox', 'allow-scripts');
  const source = document.createElement('details'),
    title = document.createElement('summary');
  title.textContent = 'Diagram source';
  const pre = code.parentNode;
  pre.replaceWith(source);
  source.append(title, pre);
  frame.onload = () => frame.contentWindow.postMessage(code.textContent, '*');
  frame.src = '/diagram';
  source.before(frame);
}
window.addEventListener('message', (event) => {
  if (event.origin !== 'null' || !event.source) return;
  const frame = [...document.querySelectorAll('iframe.diagram')].find(
    (item) => item.contentWindow === event.source,
  );
  if (!frame) return;
  const follow =
    frame.closest('main') &&
    !$('#live').hidden &&
    chatAtBottom();
  const anchor = follow ? undefined : captureMediaAnchor(frame);
  if (event.data?.failed) {
    frame.nextElementSibling.open = true;
    frame.remove();
  } else if (Number.isFinite(event.data?.height))
    frame.height = Math.min(680, Math.max(50, event.data.height + 4));
  if (follow) chatBottom();
  else restoreMediaAnchor(anchor);
});
// One unsent thought per session per tab. Only the explicit send goes to Pi.
let pageRevision,
  currentRevision,
  deferredPage,
  highlighted = '';
function pageSelection() {
  const s = window.getSelection();
  return s && page.contains(s.anchorNode) && page.contains(s.focusNode) ? s.toString().trim() : '';
}
function releaseDeferredPage() {
  if (!deferredPage || commentDialog.open || pageSelection()) return;
  const doc = deferredPage;
  deferredPage = undefined;
  paint(doc);
}
const commentDialog = $('#commentDialog');
function commentControls() {
  const view = views.get(active),
    draft = view?.comment;
  $('#commentBar').hidden = workspace.hidden || mode !== 'page' || !pageRevision;
  $('#commentPage').textContent = draft
    ? 'Resume comment'
    : highlighted
      ? 'Quote selection'
      : 'Comment on Page';
  $('#commentStatus').textContent = view?.commentStatus || '';
  if (!draft) {
    $('#commentBody').value = '';
    for (const id of ['#commentQuote', '#commentTarget', '#commentNotice']) $(id).textContent = '';
    return;
  }
  const earlier = draft.revision !== currentRevision;
  $('#commentTarget').textContent =
    `${selected()?.name || 'Session'} · ${draft.revision.slice(0, 7)} · ${earlier ? 'Earlier revision' : 'Current revision'}`;
  $('#commentBody').disabled = $('#discardComment').disabled = !!draft.sending;
  $('#sendComment').disabled =
    !draft.body.trim() ||
    !!draft.sending ||
    !connected ||
    !loaded ||
    waiting ||
    !!selected()?.waiting;
  $('#sendComment').textContent = selected()?.running ? 'Follow up' : 'Send to Pi';
  $('#commentNotice').textContent = draft.notice || '';
}
document.addEventListener('selectionchange', () => {
  if (workspace.hidden || mode !== 'page' || commentDialog.open) return;
  highlighted = pageSelection();
  releaseDeferredPage();
  commentControls();
});
// Keep the selection when a pointer moves focus to the action button.
$('#commentPage').onpointerdown = (e) => e.preventDefault();
$('#commentPage').onclick = () => {
  const view = views.get(active);
  if (!view || !pageRevision) return;
  if (!view.comment && highlighted.length > 2000) {
    view.commentStatus = 'Select up to 2,000 characters.';
    commentControls();
    return;
  }
  view.commentStatus = '';
  const draft = (view.comment ??= { revision: pageRevision, quote: highlighted, body: '' });
  $('#commentQuote').textContent =
    draft.quote || 'Whole Page · select text first to quote a passage.';
  $('#commentBody').value = draft.body;
  commentControls();
  commentDialog.showModal();
};
$('#commentBody').oninput = (e) => {
  views.get(active).comment.body = e.target.value;
  commentControls();
};
$('#closeComment').onclick = () => commentDialog.close();
commentDialog.onclose = () => {
  $('#commentQuote').textContent = '';
  $('#commentBody').value = '';
  releaseDeferredPage();
};
$('#discardComment').onclick = () => {
  delete views.get(active).comment;
  commentDialog.close();
  commentControls();
};
$('#sendComment').onclick = async () => {
  const id = active,
    view = views.get(id),
    draft = view?.comment;
  if (!commentDialog.open || !draft || draft.sending || $('#sendComment').disabled) return;
  const quote = draft.quote
    ? '\n\nQuoted Page text (reference only):\n> ' + draft.quote.replaceAll('\n', '\n> ')
    : '';
  const body = `[Page feedback · revision ${draft.revision}]${quote}\n\nMy feedback:\n${draft.body.trim()}`;
  draft.sending = true;
  draft.notice = 'Submitting…';
  commentControls();
  try {
    const response = await fetch('/send/' + id, {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'text/plain' },
      body,
    });
    draft.notice = (await response.text()) || (response.ok ? 'Submitted' : `Not sent (${response.status})`);
    if (response.ok) {
      view.commentStatus = draft.notice;
      delete view.comment;
      if (active === id) commentDialog.close();
    }
  } catch {
    draft.notice = 'Delivery uncertain. Check chat before retrying.';
  } finally {
    draft.sending = false;
    if (active === id) commentControls();
  }
};
function paint(doc, panel, anchor) {
  // Replacing the Markdown DOM destroys a live browser selection. Hold the newest
  // whole revision until the reader clears it or finishes the open composer.
  if (mode === 'page' && pageRevision && doc.revision !== pageRevision &&
      (pageSelection() || commentDialog.open)) {
    deferredPage = doc;
    currentRevision = doc.current;
    $('#edition').textContent = 'New revision available · viewing earlier version';
    $('#latest').hidden = false;
    commentControls();
    return;
  }
  deferredPage = undefined;
  const number = doc.revisions.length - doc.revisions.findIndex((entry) => entry.id === doc.revision);
  const latest = doc.revision === doc.current;
  $('#latest').hidden = latest;
  $('#edition').textContent = doc.current
    ? `Revision ${number} · ${latest ? 'Current' : 'Earlier version'}`
    : 'No document yet';
  const key = [doc.revision, doc.current, panel, anchor].join('/');
  if (displayed === key) return;
  displayed = key;
  highlighted = '';
  pageRevision = doc.current ? doc.revision : undefined;
  currentRevision = doc.current;
  commentControls();
  if (mode === 'map') drawMap(doc, panel, anchor);
  else {
    renderPage(doc.text);
  }
  list.replaceChildren(
    ...doc.revisions.map(({ id, summary }, index) => {
      const button = document.createElement('button');
      button.textContent = `${doc.revisions.length - index} · ${summary}`;
      button.onclick = () => {
        location.hash = active + '/' + mode + (index === 0 ? '' : '/' + id);
        list.hidden = true;
      };
      return button;
    }),
  );
}
async function refresh(revision, panel, anchor) {
  const controller = (request = new AbortController());
  try {
    const result = await fetch(
      (mode === 'map' ? '/map/' : '/artifact/') + active + (revision ? '/' + revision : ''),
      {
        headers: headers(),
        signal: controller.signal,
      },
    );
    if (!result.ok) throw Error();
    const doc = await result.json();
    if (!controller.signal.aborted) paint(doc, panel, anchor);
  } catch {
    if (!controller.signal.aborted) $('#edition').textContent = 'Could not refresh this page.';
  } finally {
    if (!controller.signal.aborted && !revision && mode === 'page')
      timer = setTimeout(() => refresh(''), 3500);
  }
}
function artifactChanged(kind) {
  if (workspace.hidden || kind !== mode) return;
  const [, , revision] = location.hash.split('/');
  if (revision || (mode === 'map' && focusItem)) {
    // Keep the exact revision under an in-progress question or decision.
    $('#edition').textContent = 'New revision available · viewing earlier version';
    $('#latest').hidden = false;
    return;
  }
  clearTimeout(timer);
  request?.abort();
  refresh('');
}
function showPage(id, section, revision, changed, panel, anchor) {
  deferredPage = undefined;
  clearTimeout(timer);
  request?.abort();
  list.hidden = true;
  workspace.hidden = !id || !section;
  mode = section === 'map' ? 'map' : 'page';
  $('#openPage').setAttribute('aria-pressed', String(mode === 'page'));
  $('#openMap').setAttribute('aria-pressed', String(mode === 'map'));
  $('#shapeMap').hidden = true;
  page.hidden = mode === 'map';
  clearMap();
  commentDialog.close();
  highlighted = '';
  pageRevision = currentRevision = undefined;
  commentControls();
  if (changed || section) {
    clearImages(page);
    page.replaceChildren();
    list.replaceChildren();
    displayed = undefined;
    $('#edition').textContent = '';
    $('#latest').hidden = true;
  }
  if (!workspace.hidden) refresh(revision || '', panel, anchor);
}
$('#revisions').onclick = () => (list.hidden = !list.hidden);
