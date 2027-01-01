'use strict';
// Read-only workspace navigation. Original session rows remain owned by phone.js.
(() => {
  const rail = document.querySelector('#sessionRail');
  const rows = document.querySelector('#railRows');
  const root = document.createElement('nav');
  root.id = 'workspaceRail';
  root.setAttribute('aria-label', 'Saved workspaces');
  root.hidden = true;
  rows.before(root);
  const trigger = document.createElement('button');
  trigger.id = 'workspaceRailTrigger';
  trigger.type = 'button';
  trigger.textContent = '☰';
  trigger.title = 'Workspaces';
  trigger.setAttribute('aria-label', 'Workspaces');
  trigger.setAttribute('aria-controls', 'sessionRail');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.hidden = true;
  document.querySelector('header .row').append(trigger);
  const backdrop = document.createElement('div');
  backdrop.id = 'workspaceRailBackdrop';
  backdrop.hidden = true;
  document.body.append(backdrop);
  const mobile = matchMedia('(max-width: 1099px)');
  let enabled = false,
    context = '',
    generation = 0,
    homes = null,
    homesPending = false;
  let homesError = false,
    drawer = false;
  const directories = new Map(),
    expanded = new Map();
  const key = (home, parent) => `${home.id}:${parent || 'root'}`;
  const node = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  function button(text, action, cls) {
    const b = node('button', text, cls);
    b.type = 'button';
    b.onclick = action;
    return b;
  }
  function close() {
    const wasOpen = drawer;
    drawer = false;
    document.body.classList.remove('workspace-rail-drawer');
    backdrop.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    if (mobile.matches) rail.hidden = true;
    if (wasOpen && !trigger.hidden) trigger.focus();
  }
  function reset() {
    generation++;
    homes = null;
    homesPending = false;
    homesError = false;
    directories.clear();
  }
  function valid(g) {
    return (
      g === generation &&
      enabled &&
      connected &&
      !!active &&
      !artifactOpen &&
      context === active + '\0' + location.hash
    );
  }
  async function loadHomes() {
    if (homesPending || !enabled) return;
    homesPending = true;
    const g = generation;
    try {
      const data = await window.readSaved();
      if (!valid(g)) return;
      homes = Array.isArray(data.items) ? data.items : [];
      homesError = false;
    } catch {
      if (!valid(g)) return;
      homes = null;
      homesError = true;
    } finally {
      if (valid(g)) {
        homesPending = false;
        render();
      }
    }
  }
  async function loadDirectory(home, parent, next = false) {
    const k = key(home, parent),
      previous = directories.get(k);
    if (previous?.pending) return;
    const g = generation;
    const state = previous || { items: [] };
    state.pending = true;
    state.error = false;
    directories.set(k, state);
    try {
      const args = { workspace: home.id };
      if (parent) args.parent = parent;
      if (next) {
        args.offset = state.next;
        args.revision = state.revision;
      }
      const data = await window.readSaved(args);
      if (!valid(g)) return;
      state.items = next ? state.items.concat(data.items) : data.items;
      state.revision = data.revision;
      state.next = data.next;
      state.loaded = true;
    } catch {
      if (!valid(g)) return;
      state.error = true;
    } finally {
      if (valid(g)) {
        state.pending = false;
        render();
      }
    }
  }
  function identified(element, id) {
    element.dataset.railFocus = id;
    return element;
  }
  function peek(home, item, revision) {
    close();
    window.workspaceSurface?.open({ workspace: home.id, name: home.name, item, revision });
  }
  function contents(container, home, parent) {
    const state = directories.get(key(home, parent));
    if (!state) {
      loadDirectory(home, parent);
      container.append(node('p', 'Loading…', 'surface-rail-note'));
      return;
    }
    if (state.pending && !state.loaded) container.append(node('p', 'Loading…', 'surface-rail-note'));
    if (state.error)
      container.append(
        button('Could not load · Retry', () => loadDirectory(home, parent), 'surface-rail-note'),
      );
    if (!state.loaded) return;
    if (!state.items.length) container.append(node('p', 'No saved pages here.', 'surface-rail-note'));
    for (const item of state.items) {
      if (item.kind === 'directory') {
        const k = key(home, item.id),
          details = node('details', undefined, 'surface-rail-directory');
        details.open = expanded.get(k) === true;
        details.append(identified(node('summary', item.title), 'directory:' + k));
        details.addEventListener('toggle', () => {
          if ((expanded.get(k) === true) === details.open) return;
          if (!details.isConnected) return;
          if (details.open)
            for (const sibling of state.items) {
              if (sibling.kind === 'directory') expanded.set(key(home, sibling.id), false);
            }
          expanded.set(k, details.open);
          if (details.open && !directories.has(k)) loadDirectory(home, item.id);
          render();
        });
        if (details.open) {
          details.append(
            identified(
              button('Directory overview', () => peek(home, item, state.revision), 'surface-rail-overview'),
              'overview:' + k,
            ),
          );
          contents(details, home, item.id);
        }
        container.append(details);
      } else if (item.kind === 'page')
        container.append(
          identified(
            button(item.title, () => peek(home, item, state.revision), 'surface-rail-page'),
            'page:' + home.id + ':' + item.id,
          ),
        );
    }
    if (state.next != null)
      container.append(button('Load more', () => loadDirectory(home, parent, true), 'surface-rail-note'));
  }
  function render() {
    const focused = root.contains(document.activeElement)
      ? document.activeElement.dataset.railFocus
      : undefined;
    const scroll = root.scrollTop;
    root.replaceChildren();
    const show = enabled && (homesError || homes !== null || homesPending);
    root.hidden = !show;
    trigger.hidden = !show; // Refresh must remain reachable when the first workspace is created.
    for (const row of rows.children) row.classList.remove('surface-rail-grouped');
    if (!show) {
      if (drawer) close();
      return;
    }
    const heading = node('div', undefined, 'surface-rail-heading');
    const refresh = button('Refresh', () => {
      reset();
      loadHomes();
      render();
    });
    refresh.disabled = homesPending;
    refresh.id = 'workspaceRailRefresh';
    identified(refresh, 'refresh');
    heading.append(node('strong', 'Workspaces'), refresh);
    root.append(heading);
    if (homesPending) root.append(node('p', 'Loading saved work…', 'surface-rail-note'));
    else if (homesError) root.append(node('p', 'Saved work is unavailable.', 'surface-rail-note'));
    else if (homes && !homes.length) root.append(node('p', 'No saved workspaces yet.', 'surface-rail-note'));
    for (const home of homes || []) {
      const k = key(home),
        details = node('details', undefined, 'surface-rail-home');
      if (!expanded.has(k)) expanded.set(k, home.id === homes[0].id);
      details.open = expanded.get(k) === true;
      details.append(identified(node('summary', home.name), 'home:' + home.id));
      details.addEventListener('toggle', () => {
        if (!details.isConnected || (expanded.get(k) === true) === details.open) return;
        if (details.open) for (const sibling of homes) expanded.set(key(sibling), false);
        expanded.set(k, details.open);
        if (details.open && !directories.has(k)) loadDirectory(home);
        render();
      });
      if (details.open) contents(details, home);
      const state = directories.get(k);
      const sessions = roster.filter((s) => s.workspaceId === home.id);
      // A failed root leaves its original rows visible, so existing navigation always works.
      if (state?.loaded && !state.error) {
        const group = node('div', undefined, 'surface-rail-sessions');
        if (sessions.length) group.append(node('div', 'Conversations', 'surface-rail-caption'));
        for (const session of sessions) {
          const original = [...rows.children].find((row) => row.dataset.id === session.id);
          if (!original) continue;
          if (details.open) original.classList.add('surface-rail-grouped');
          const label = original.querySelector('small')?.textContent;
          const b = button(
            '',
            () => {
              close();
              original.click();
            },
            'surface-rail-session',
          );
          identified(b, 'session:' + session.id);
          b.append(
            node('span', original.querySelector('strong')?.textContent || session.name),
            ...(label ? [node('small', label)] : []),
          );
          if (session.id === active) b.setAttribute('aria-current', 'page');
          group.append(b);
        }
        if (details.open) details.append(group);
      }
      root.append(details);
    }
    root.scrollTop = scroll;
    if (focused)
      [...root.querySelectorAll('[data-rail-focus]')]
        .find((element) => element.dataset.railFocus === focused)
        ?.focus({ preventScroll: true });
  }
  function sync() {
    const nextEnabled = connected && !!active && !artifactOpen;
    if (!connected && (homes || homesPending || homesError)) reset();
    const nextContext = nextEnabled ? active + '\0' + location.hash : '';
    if (context !== nextContext || enabled !== nextEnabled) {
      generation++;
      // A route change invalidates pending responses; retain only completed snapshots.
      homesPending = false;
      for (const [k, state] of directories) if (state.pending) directories.delete(k);
      context = nextContext;
      enabled = nextEnabled;
      if (!enabled) close();
    }
    render();
    if (enabled && !homes && !homesPending && !homesError) loadHomes();
    if (mobile.matches) rail.hidden = !drawer;
  }
  trigger.onclick = () => {
    if (!enabled) return;
    drawer = true;
    rail.hidden = false;
    backdrop.hidden = false;
    document.body.classList.add('workspace-rail-drawer');
    trigger.setAttribute('aria-expanded', 'true');
    root.querySelector('summary,button')?.focus();
  };
  backdrop.onclick = close;
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drawer) {
      event.preventDefault();
      close();
    }
  });
  mobile.addEventListener('change', () => {
    close();
    if (!mobile.matches) updateRail();
    sync();
  });
  window.workspaceRail = { sync, close };
  sync();
})();
