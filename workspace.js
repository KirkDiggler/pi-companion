'use strict';
// Independent, read-only reader. No session navigation or draft state is touched.
(() => {
  const root = document.querySelector('#workspaceReader');
  const opener = document.querySelector('#openWorkspaces');
  let stack = [],
    serial = 0,
    characters = 0;
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  function button(text, click, cls) {
    const node = el('button', text, cls);
    node.type = 'button';
    node.onclick = click;
    return node;
  }
  function push(state) {
    stack.push(state);
    render();
  }
  function close() {
    serial++;
    stack = [];
    root.hidden = true;
    root.replaceChildren();
    opener.focus();
  }
  function back() {
    if (stack.length > 1) {
      stack.pop();
      render();
    } else close();
  }
  const params = (state) => {
    const q = new URLSearchParams();
    for (const key of ['workspace', 'parent', 'id', 'view', 'index', 'offset', 'revision'])
      if (state[key] !== undefined) q.set(key, state[key]);
    return q.toString();
  };
  async function render() {
    const state = stack.at(-1),
      request = ++serial;
    root.hidden = false;
    root.replaceChildren();
    const toolbar = el('div', undefined, 'ws-toolbar');
    toolbar.append(button('Back', back), button('Close workspaces', close));
    root.append(toolbar, el('p', 'Loading saved work…', 'ws-muted'));
    try {
      const query = params(state);
      const response = await fetch('/workspaces' + (query ? '?' + query : ''), { headers: headers() });
      if (request !== serial) return;
      if (response.status === 401) {
        close();
        unpair();
        return;
      }
      if (!response.ok) throw Error();
      const data = await response.json();
      if (request !== serial) return;
      characters += data.returnedCharacters ?? JSON.stringify(data).length;
      root.replaceChildren(
        toolbar,
        el('p', `${characters.toLocaleString()} characters this visit`, 'ws-muted'),
      );
      if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' });
      if (!state.workspace) return showHomes(data);
      if (!state.id) return showDirectory(state, data);
      showNode(state, data);
    } catch {
      if (request !== serial) return;
      root.replaceChildren(
        toolbar,
        el(
          'p',
          state.revision
            ? 'This view may have changed. Reopen the workspace for the latest version.'
            : 'Saved work is unavailable. Check the hub and try again.',
          'ws-error',
        ),
        state.revision
          ? button('Reopen workspace', () => {
              stack = [{}, { workspace: state.workspace, name: state.name }];
              render();
            })
          : button('Retry', render),
      );
    }
  }
  function showHomes(data) {
    root.append(
      el('p', 'Saved · read only', 'ws-eyebrow'),
      el('h2', 'Workspaces'),
      el('p', 'Saved work is independent of live sessions.', 'ws-muted'),
    );
    if (!data.items.length)
      root.append(
        el(
          'p',
          'No saved workspaces yet. In a connected Pi terminal, use /workspace create <name>.',
          'ws-muted',
        ),
      );
    for (const item of data.items) {
      const row = button('', () => push({ workspace: item.id, name: item.name }), 'ws-item');
      row.append(el('strong', item.name), el('span', 'Open workspace →', 'ws-meta'));
      root.append(row);
    }
  }
  function nextPage(state, next, revision) {
    if (next !== undefined && next !== null)
      root.append(button('Load more', () => push({ ...state, offset: next, revision })));
  }
  function showDirectory(state, data) {
    root.append(
      el('p', 'Workspace · read only', 'ws-eyebrow'),
      el('h2', state.title || data.workspace?.name || state.name),
      el('p', state.summary || 'Browse saved pages and directories.', 'ws-muted'),
    );
    const actions = el('div', undefined, 'ws-actions');
    actions.append(
      button('Directory overview', () =>
        push({ workspace: state.workspace, id: state.parent ?? 'root', name: state.name }),
      ),
    );
    root.append(actions);
    if (data.returnedCharacters !== undefined)
      root.append(el('p', `${data.returnedCharacters} characters returned`, 'ws-muted'));
    const stats = data.stats;
    if (stats)
      root.append(
        el(
          'p',
          `Tree depth · ${stats.count} ${stats.count === 1 ? 'directory' : 'directories'} · mean ${stats.mean?.toFixed(2) ?? '—'} · standard deviation ${stats.stddev?.toFixed(2) ?? '—'} · maximum ${stats.max ?? '—'} · over three ${stats.overThree}`,
          'ws-stats',
        ),
      );
    if (!data.items.length) root.append(el('p', 'This directory is empty.', 'ws-muted'));
    for (const item of data.items) {
      const row = button(
        '',
        () =>
          push(
            item.kind === 'directory'
              ? {
                  workspace: state.workspace,
                  parent: item.id,
                  title: item.title,
                  summary: item.summary,
                  name: state.name,
                }
              : { workspace: state.workspace, id: item.id, name: state.name },
          ),
        'ws-item',
      );
      row.append(
        el('strong', item.title),
        el('span', item.summary || 'No summary'),
        el(
          'span',
          `${item.kind === 'directory' ? 'Directory' : 'Page'} · ${item.characters} characters${item.kind === 'directory' ? ` · ${item.children} ${item.children === 1 ? 'child' : 'children'}` : ''} →`,
          'ws-meta',
        ),
      );
      root.append(row);
    }
    nextPage(state, data.next, data.revision);
  }
  function showNode(state, data) {
    root.append(
      el('p', `${data.kind === 'directory' ? 'Directory overview' : 'Page'} · read only`, 'ws-eyebrow'),
      el('h2', data.title),
      el('p', data.summary || 'No summary', 'ws-muted'),
      el(
        'p',
        `${data.characters} characters${data.kind === 'directory' ? ` · ${data.children} ${data.children === 1 ? 'child' : 'children'}` : ''}${data.returnedCharacters !== undefined ? ` · ${data.returnedCharacters} returned` : ''}`,
        'ws-muted',
      ),
    );
    const actions = el('div', undefined, 'ws-actions');
    actions.append(
      button('Sections', () =>
        push({ workspace: state.workspace, id: state.id, view: 'sections', name: state.name }),
      ),
      button('Full page', () =>
        push({ workspace: state.workspace, id: state.id, view: 'full', name: state.name }),
      ),
    );
    root.append(actions);
    if (Array.isArray(data.sections)) {
      if (!data.sections.length) root.append(el('p', 'No sections.', 'ws-muted'));
      for (const section of data.sections)
        root.append(
          button(
            section.name || `Section ${section.index + 1}`,
            () =>
              push({
                workspace: state.workspace,
                id: state.id,
                view: 'section',
                index: section.index,
                name: state.name,
                revision: data.revision,
              }),
            'ws-item',
          ),
        );
    }
    if (typeof data.markdown === 'string') {
      // Only render complete Markdown; splitting a link or fence changes its meaning.
      if (!state.offset && data.next == null && typeof md !== 'undefined') {
        const body = el('div', undefined, 'ws-body');
        body.innerHTML = md.render(data.markdown);
        root.append(body);
      } else root.append(el('pre', data.markdown));
    }
    nextPage(state, data.next, data.revision);
  }
  opener.onclick = () => {
    characters = 0;
    stack = [{}];
    render();
  };
})();
