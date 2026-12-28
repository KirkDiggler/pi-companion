'use strict';
let pendingReview;
function element(tag, value, cls = '') {
  const el = document.createElement(tag);
  el.textContent = value;
  el.className = cls;
  return el;
}
function issueLink(issue, owner) {
  const a = element('a', issue);
  a.href = `https://github.com/${owner}/` + issue.replace('#', '/issues/');
  a.target = '_blank';
  a.rel = 'noreferrer noopener';
  return a;
}
// Only use opted-in session labels. A name match suggests related work, not ownership.
function related(issue) {
  return roster.filter(({ name }) =>
    name
      .toLowerCase()
      .split(/[^a-z0-9_.#-]+/)
      .includes(issue.toLowerCase()),
  );
}
function updateWarning(issue) {
  const matches = related(issue);
  const note = $('#existingWarning');
  note.hidden = !matches.length;
  note.textContent = matches.length
    ? `Possible existing work: ${matches.map((s) => s.name).join(', ')}. Cancel to inspect it, or launch another session deliberately.`
    : '';
  $('#confirmLaunch').textContent = matches.length ? 'Launch another' : 'Launch session';
}
function drawBoard(items) {
  if (pendingReview) updateWarning($('#jobTitle').textContent);
  const cards = items.map((item) => {
    const { gap } = item;
    const card = element('article', '', 'gap');
    card.append(
      element('small', gap.initiative + ' · From ' + item.source),
      element('h2', gap.title),
      element('div', item.phase + (item.problem ? ' · ' + item.problem : ''), 'phase'),
      issueLink(gap.issue, item.owner),
      ' → ',
      issueLink(gap.consumer, item.owner),
      element('h3', 'Blocked'),
      element('p', gap.blocked),
      element('h3', 'Can continue'),
      element('p', gap.independent),
    );
    if (item.phase === 'Launching')
      card.append(element('p', 'Waiting for Pi to register. Check Konsole for a trust prompt.'));
    for (const report of item.reports) {
      card.append(
        element(
          'small',
          `${report.kind} · ${report.by} · ${new Date(report.at).toLocaleTimeString()}`,
          'report',
        ),
        element('p', report.text),
      );
    }
    if (item.worker) {
      const session = roster.find((s) => s.id === item.worker);
      const label = session?.waiting ? 'Waiting at terminal' : session?.running ? 'Working' : 'Ready';
      const open = element('button', 'Open session · ' + label);
      open.onclick = () => (location.hash = item.worker);
      card.append(open);
    } else if (['Available', 'Failed'].includes(item.phase)) {
      if (!item.origin) card.append(element('p', 'Source disconnected. Re-offer the gap to review it.'));
      else {
        for (const match of related(gap.issue)) {
          const open = element('button', `Open existing · ${match.name}`, 'existing');
          open.onclick = () => (location.hash = match.id);
          card.append(open);
        }
        const review = element('button', 'Review brief');
        review.onclick = () => reviewGap(item.id, review);
        card.append(review);
      }
    }
    return card;
  });
  $('#work').replaceChildren(...cards);
}
async function dispatchAction(action, info) {
  const r = await fetch('/dispatch', {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'text/plain' },
    body: JSON.stringify({ action, ...info }),
  });
  if (!r.ok)
    throw Error(
      r.status === 409
        ? 'This review is no longer valid. Check the board before reviewing again.'
        : 'Check the terminal and board before retrying.',
    );
  return r.json();
}
async function reviewGap(id, button) {
  button.disabled = true;
  $('#notice').textContent = '';
  try {
    const { ticket, brief, name, directory } = await dispatchAction('review', { id });
    pendingReview = { id, ticket };
    $('#jobTitle').textContent = name;
    updateWarning(name);
    $('#workdir').textContent = directory;
    $('#briefText').textContent = brief;
    $('#launchError').textContent = '';
    $('#confirmLaunch').disabled = false;
    $('#reviewDialog').showModal();
    $('#reviewDialog').scrollTop = 0;
    $('#cancelLaunch').focus({ preventScroll: true });
  } catch (error) {
    $('#notice').textContent = error.message;
  } finally {
    button.disabled = false;
  }
}
window.addEventListener('DOMContentLoaded', () => {
  const dialog = $('#reviewDialog');
  $('#cancelLaunch').onclick = () => dialog.close();
  dialog.onclose = () => {
    if (pendingReview) dispatchAction('cancel', pendingReview).catch(() => {});
    pendingReview = undefined;
  };
  $('#confirmLaunch').onclick = async () => {
    if (!pendingReview) return;
    const info = pendingReview;
    pendingReview = undefined;
    $('#confirmLaunch').disabled = true;
    try {
      await dispatchAction('launch', info);
      dialog.close();
    } catch (error) {
      $('#launchError').textContent = error.message;
    }
  };
});
