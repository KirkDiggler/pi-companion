'use strict';
// A pane-local, read-only workspace browser. Listing never opens a page by itself.
window.pagePills = (node, state, choose) => {
  const el = (tag, cls, text) => {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (text != null) element.textContent = text;
    return element;
  };
  const button = (text, action, cls) => {
    const element = el('button', cls, text);
    element.type = 'button';
    element.addEventListener('click', action);
    return element;
  };
  const box = el('div', 'picker-row');
  const panel = el('div', 'page-picker');
  const hint = el('div', 'pill-hint');
  panel.hidden = true;
  let compare = false,
    ticket = 0,
    timer,
    pinned = false;
  const hide = () => {
    clearTimeout(timer);
    ticket++;
    panel.hidden = true;
    pinned = false;
  };
  const describe = (element, item) => {
    const enter = () => {
      hint.textContent = item.summary || 'No summary';
    };
    const leave = () => {
      hint.textContent = 'Hover or focus a page for its summary.';
    };
    element.addEventListener('mouseenter', enter);
    element.addEventListener('focus', enter);
    element.addEventListener('mouseleave', leave);
    element.addEventListener('blur', leave);
    return element;
  };
  async function show(home, trail = [], offset = 0, revision) {
    clearTimeout(timer);
    if (!box.isConnected) return;
    const request = ++ticket;
    const current = () => request === ticket && box.isConnected;
    panel.hidden = false;
    panel.replaceChildren(el('p', '', 'Opening directory…'));
    try {
      const homes = await window.readSaved();
      if (!current()) return;
      const selected = home || homes.items.find((item) => item.id === state.workspace);
      if (!selected) throw new Error('Workspace unavailable');
      const args = { workspace: selected.id };
      if (trail.length) args.parent = trail.at(-1).id;
      if (offset) {
        args.offset = offset;
        args.revision = revision;
      }
      const tree = await window.readSaved(args);
      if (!current()) return;
      const heading = el('div', 'picker-heading');
      heading.append(el('strong', '', compare ? 'Add a comparison' : 'Read in this pane'), button('×', hide));
      panel.replaceChildren(heading);
      for (const workspace of homes.items) {
        const active = workspace.id === selected.id;
        const tab = button('', () => show(workspace), 'picker-home');
        tab.append(el('span', '', active ? '▾' : '▸'), el('span', '', workspace.name));
        tab.setAttribute('aria-expanded', String(active));
        panel.append(tab);
        if (!active) continue;
        const pills = el('div', 'pills');
        if (trail.length)
          pills.append(
            button('← ' + trail.at(-1).title, () => show(workspace, trail.slice(0, -1)), 'pill-folder'),
          );
        for (const entry of tree.items) {
          const folder = entry.kind === 'directory';
          const pill = button(
            (folder ? '▸ ' : '') + entry.title,
            () => {
              if (!current()) return;
              if (folder) return show(workspace, [...trail, entry]);
              hide();
              choose(
                { workspace: workspace.id, name: workspace.name, item: entry, revision: tree.revision },
                compare,
              );
            },
            folder ? 'pill-folder' : 'pill',
          );
          if (workspace.id === state.workspace && entry.id === state.item.id) pill.classList.add('here');
          pills.append(describe(pill, entry));
        }
        if (offset) pills.append(button('First', () => show(workspace, trail)));
        if (tree.next != null)
          pills.append(button('More →', () => show(workspace, trail, tree.next, tree.revision)));
        if (!tree.items.length) pills.append(el('small', '', 'No pages yet.'));
        panel.append(pills);
      }
      hint.textContent = 'Hover or focus a page for its summary.';
      panel.append(hint);
    } catch {
      if (current()) panel.replaceChildren(button('Unavailable · Close', hide));
    }
  }
  const browse = button(
    'Pages ▾',
    () => {
      if (!panel.hidden && !compare && pinned) return hide();
      pinned = true;
      compare = false;
      show();
    },
    'picker-trigger',
  );
  browse.addEventListener('mouseenter', () => {
    clearTimeout(timer);
    if (panel.hidden && matchMedia('(hover:hover)').matches)
      timer = setTimeout(() => {
        compare = false;
        show();
      }, 190);
  });
  const add = button(
    '+ Peek workspace',
    () => {
      clearTimeout(timer);
      pinned = true;
      compare = true;
      show();
    },
    'compare-trigger',
  );
  box.addEventListener('mouseenter', () => clearTimeout(timer));
  box.addEventListener('mouseleave', () => {
    clearTimeout(timer);
    if (!pinned) timer = setTimeout(hide, 320);
  });
  box.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) {
      event.stopPropagation();
      hide();
      browse.focus();
    }
  });
  box.append(browse, add, panel);
  node.append(box);
  node.onpointerdown = (event) => {
    if (!box.contains(event.target)) hide();
  };
};
