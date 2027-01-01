'use strict';
// Read-only reference panes. The conversation and its draft remain owned by phone.js.
(() => {
  const toolbar = document.createElement('div');
  toolbar.className = 'surface-layouts';
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Conversation layout');
  const meter = document.createElement('small');
  meter.className = 'surface-meter';
  toolbar.append(meter);
  let readSize = 0;
  function count(size) {
    readSize += size;
    meter.textContent = readSize ? `${readSize.toLocaleString()} characters opened` : 'Reference layout';
    meter.title =
      'Selected summary characters plus returned read sizes in this conversation view. Not model tokens.';
  }
  const labels = ['Conversation only', 'Two halves', 'Half and two quarters', 'Four quarters'];
  const slots = Array.from({ length: 3 }, (_, i) => {
    const node = document.createElement('section');
    node.dataset.slot = String(i + 1);
    node.className = 'surface-pane';
    node.setAttribute('aria-label', `Reference ${i + 1}`);
    workarea.append(node);
    return { node, data: null, request: 0 };
  });
  workarea.prepend(toolbar);
  let layout = 1,
    target = 0,
    focus = -1,
    mobileSlot = -1,
    route = '',
    generation = 0;
  const eligible = () =>
    connected && !!active && !artifactOpen && roster.some((session) => session.id === active);
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (text, action, cls) => {
    const node = el('button', text, cls);
    node.type = 'button';
    node.addEventListener('click', action);
    return node;
  };
  const change = (fn) => {
    if (typeof window.withSurfaceLayout === 'function') window.withSurfaceLayout(fn);
    else fn();
  };
  const mobile = () => !wideLayout.matches;
  const sameRoute = () => eligible() && active === route;
  // Only retain a reading view for the lifetime of this tab's live conversation.
  const saved = new Map();
  let ratio = 50;
  function divider(label, host, cls, get, set, limits, reset) {
    const handle = el('div', undefined, 'surface-divider ' + cls);
    host.append(handle);
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    handle.setAttribute('aria-label', label);
    handle.title = label + ' · Drag, use arrow keys or double-click to reset';
    let drag = null;
    function update(x) {
      const [min, max] = limits();
      change(() => set(Math.max(min, Math.min(x, max))));
      refresh();
    }
    function refresh() {
      const [min, max] = limits();
      handle.setAttribute('aria-valuemin', Math.round(min));
      handle.setAttribute('aria-valuemax', Math.round(max));
      handle.setAttribute('aria-valuenow', Math.round(get()));
    }
    handle.onpointerdown = (event) => {
      if (event.button !== 0) return;
      drag = { x: event.clientX, width: get() };
      handle.setPointerCapture(event.pointerId);
    };
    handle.onpointermove = (event) => {
      if (drag) update(drag.width + event.clientX - drag.x);
    };
    handle.onlostpointercapture = () => {
      drag = null;
    };
    handle.ondblclick = () => update(reset());
    handle.onkeydown = (event) => {
      const values = { ArrowLeft: get() - 24, ArrowRight: get() + 24, Home: limits()[0], End: limits()[1] };
      if (Object.hasOwn(values, event.key)) {
        event.preventDefault();
        update(values[event.key]);
      }
    };
    refresh();
    return refresh;
  }
  const rail = document.querySelector('#sessionRail');
  const railState = divider(
    'Workspace sidebar width',
    rail,
    'rail-width',
    () => rail.offsetWidth,
    (x) =>
      document.body.style.setProperty(
        document.body.classList.contains('rail-compact') ? '--compact-rail' : '--normal-rail',
        x + 'px',
      ),
    () => [155, Math.max(155, Math.min(innerWidth - 750, 430))],
    () => (document.body.classList.contains('rail-compact') ? 166 : 230),
  );
  const available = () => Math.max(1, workarea.clientWidth - 24);
  const chatState = divider(
    'Conversation width',
    workarea,
    'chat-width',
    () => document.querySelector('#live').offsetWidth,
    (x) => {
      ratio = (x / available()) * 100;
      resizeColumns();
    },
    () => [340, Math.max(340, available() - 340)],
    () => available() / 2,
  );
  function resizeColumns() {
    const width = available();
    const pixels = Math.max(340, Math.min(width - 340, (width * ratio) / 100));
    workarea.style.setProperty('--surface-width', pixels + 'px');
  }
  new ResizeObserver(() => {
    resizeColumns();
    chatState();
    railState();
  }).observe(workarea);
  function paintLayout() {
    change(() => {
      const shown = sameRoute();
      toolbar.hidden = !shown;
      const opened = shown && (mobile() ? mobileSlot >= 0 : layout > 1);
      // Removing the overlay changes the scroll range immediately on mobile.
      for (const slot of slots) {
        const body = slot.node.querySelector('.surface-body');
        if (
          body &&
          slot.data &&
          !slot.node.hidden &&
          !slot.data.loading &&
          slot.node.dataset.item === slot.data.item.id
        )
          slot.data.top = body.scrollTop;
      }
      workarea.classList.toggle('surface-open', opened);
      resizeColumns();
      workarea.dataset.surfaceLayout = String(layout);
      workarea.classList.toggle('surface-focus', opened && !mobile() && focus >= 0);
      slots.forEach((slot, i) => {
        const hidden =
          !opened || (mobile() ? i !== mobileSlot : i >= layout - 1 || (focus >= 0 && focus !== i));
        const body = slot.node.querySelector('.surface-body');
        const revealing = slot.node.hidden && !hidden;
        slot.node.hidden = hidden;
        if (revealing && body && slot.data) body.scrollTop = slot.data.top ?? 0;
        slot.node.classList.toggle('surface-selected', target === i);
        slot.node.classList.toggle('surface-focused', focus === i);
        if (mobile() && opened && i === mobileSlot) {
          slot.node.setAttribute('role', 'dialog');
          slot.node.setAttribute('aria-modal', 'true');
        } else {
          slot.node.removeAttribute('role');
          slot.node.removeAttribute('aria-modal');
        }
      });
      toolbar
        .querySelectorAll('button')
        .forEach((b, i) => b.setAttribute('aria-pressed', String(layout === i + 1)));
    });
  }
  labels.forEach((label, i) => {
    const b = button(label, () => {
      layout = i + 1;
      focus = -1;
      if (target >= layout - 1) target = 0;
      paintLayout();
      slots.forEach((_, n) => paintSlot(n));
    });
    b.dataset.surfaceLayout = String(i + 1);
    b.title = label;
    b.setAttribute('aria-label', label);
    const tiles = [
      '1 1 26 20',
      '1 1 12 20;15 1 12 20',
      '1 1 12 20;15 1 12 9;15 12 12 9',
      '1 1 12 9;1 12 12 9;15 1 12 9;15 12 12 9',
    ];
    b.innerHTML = `<svg aria-hidden="true" width="24" height="19" viewBox="0 0 28 22" fill="currentColor">${tiles[
      i
    ]
      .split(';')
      .map((tile) => {
        const [x, y, w, h] = tile.split(' ');
        return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>`;
      })
      .join('')}</svg>`;
    toolbar.append(b);
  });
  function paintSlot(i) {
    const slot = slots[i],
      node = slot.node,
      state = slot.data;
    const restoreFocus = node.contains(document.activeElement);
    const previous = node.querySelector('.surface-body');
    const scroll =
      !node.hidden &&
      state &&
      node.dataset.item === state.item.id &&
      node.dataset.workspace === state.workspace
        ? previous?.scrollTop
        : undefined;
    node.dataset.item = state?.item.id || '';
    node.dataset.workspace = state?.workspace || '';
    node.onpointerdown = null;
    node.replaceChildren();
    const bar = el('div', undefined, 'surface-bar');
    if (!state) {
      const empty = el('div', undefined, 'surface-empty');
      empty.append(
        el('strong', `Reference ${i + 1}`),
        el('p', 'Choose a saved page from the workspace rail.'),
        button('Use this pane', () => select(i)),
      );
      node.append(empty);
      return;
    }
    const heading = el('div', undefined, 'surface-heading');
    heading.append(el('span', state.name, 'surface-source'), el('strong', state.item.title));
    const controls = el('div', undefined, 'surface-controls');
    controls.append(
      button('Back to draft', back, 'surface-back'),
      button('Use this pane', () => select(i), 'surface-desktop-control'),
      button(
        focus === i ? 'Restore layout' : 'Focus reference',
        () => {
          focus = focus === i ? -1 : i;
          paintLayout();
          paintSlot(i);
        },
        'surface-desktop-control',
      ),
      button('Close reference', () => close(i)),
    );
    bar.append(heading, controls);
    const body = el('div', undefined, 'surface-body');
    const item = state.item;
    body.append(
      el('p', `${item.kind === 'directory' ? 'Directory overview' : 'Page'} · read only`, 'surface-eyebrow'),
      el('h2', item.title),
      el('p', item.summary || 'No summary', 'surface-summary'),
    );
    body.append(
      el(
        'p',
        `${Number(item.characters || 0).toLocaleString()} characters${item.kind === 'directory' ? ` · ${Number(item.children || 0)} children` : ''}${state.returned ? ` · ${state.returned.toLocaleString()} returned` : ''}`,
        'surface-meta',
      ),
    );
    const actions = el('div', undefined, 'surface-actions');
    if (state.loading) body.append(el('p', 'Loading saved work…', 'surface-meta'));
    if (state.error)
      body.append(
        el('p', 'Saved work is unavailable or changed. Reopen this reference to try again.', 'surface-error'),
      );
    const result = state.result;
    if (result && state.view === 'sections') {
      if (!result.sections?.length) body.append(el('p', 'No sections.', 'surface-meta'));
      for (const section of result.sections || [])
        body.append(
          button(
            section.name || `Section ${section.index + 1}`,
            () => read(i, 'section', undefined, section.index),
            'surface-section',
          ),
        );
    }
    if (result && typeof result.markdown === 'string') {
      // A chunk may cut a link or fence. Render only complete Markdown using phone.js's safe renderer.
      if (!state.offset && result.next == null) {
        const content = el('div', undefined, 'surface-markdown');
        content.innerHTML = md.render(result.markdown);
        const heads = [...content.querySelectorAll('h1,h2,h3,h4')];
        if (heads.length > 1) {
          for (const heading of heads)
            actions.append(
              button(heading.textContent, () => {
                body.scrollTop +=
                  heading.getBoundingClientRect().top -
                  body.getBoundingClientRect().top -
                  actions.offsetHeight -
                  12;
              }),
            );
          body.append(actions);
        }
        body.append(content);
      } else body.append(el('pre', result.markdown));
    }
    if (result && state.previous?.length)
      body.append(
        button('Previous part', () => read(i, state.view, state.previous.at(-1), state.index, true)),
      );
    if (result && result.next != null)
      body.append(button('Load more', () => read(i, state.view, result.next, state.index)));
    body.tabIndex = -1;
    body.setAttribute('aria-label', item.title);
    node.append(bar);
    window.pagePills?.(node, state, (entry, compare) => {
      let place = i;
      if (compare) {
        place = slots.findIndex((slot, n) => n !== i && !slot.data);
        if (place < 0) place = (i + 1) % slots.length;
        focus = -1;
        layout = Math.max(layout, place + 2);
      }
      target = place;
      open(entry, place);
    });
    node.append(body);
    if (restoreFocus) body.focus({ preventScroll: true });
    if (!state.loading) body.scrollTop = scroll ?? state.top ?? 0;
    body.addEventListener('scroll', () => {
      if (body.isConnected && !node.hidden && !state.loading) state.top = body.scrollTop;
    });
  }
  function select(i) {
    target = i;
    slots.forEach((_, n) => paintSlot(n));
    paintLayout();
  }
  function close(i) {
    const returning = mobile() && mobileSlot === i;
    slots[i].request++;
    slots[i].data = null;
    target = i;
    focus = -1;
    if (mobileSlot === i) mobileSlot = -1;
    const left = slots.filter((slot) => slot.data);
    if (!left.length) layout = 1;
    else if (left.length === 1) {
      layout = 2;
      target = 0;
      if (!slots[0].data) {
        const source = left[0];
        slots[0].request++;
        slots[0].data = source.data;
        source.data = null;
        source.request++;
        paintSlot(0);
        if (slots[0].data.loading) {
          const pending = slots[0].data.pending || { view: 'full' };
          read(0, pending.view, pending.offset, pending.index, pending.backwards);
        }
      }
    }
    slots.forEach((_, n) => paintSlot(n));
    paintLayout();
    if (returning) document.querySelector('#composer textarea')?.focus();
  }
  function back() {
    mobileSlot = -1;
    focus = -1;
    paintLayout();
    document.querySelector('#composer textarea')?.focus();
  }
  async function read(i, view, offset, index, backwards = false) {
    const slot = slots[i],
      state = slot.data;
    if (!state || !sameRoute()) return;
    // Explicit reselection checks for changes. Keep the current chunk and position
    // visible while revalidating; merely switching conversations never does this.
    const recheck = view === 'full' && offset === undefined && !!state.result;
    if (!recheck) state.top = 0;
    const request = ++slot.request,
      started = generation,
      startedRoute = route;
    if (!recheck) {
      state.loading = true;
      state.pending = { view, offset, index, backwards };
      state.error = false;
      paintSlot(i);
    }
    const args = { workspace: state.workspace, id: state.item.id, view };
    if (offset !== undefined) args.offset = offset;
    if (index !== undefined) args.index = index;
    // A directory listing may be older than a writer's last edit. Start a fresh
    // snapshot by stable ID; pin only continuations to the first response.
    if (offset !== undefined && state.revision !== undefined) args.revision = state.revision;
    try {
      const result = await window.readSaved(args);
      if (
        started !== generation ||
        slot.request !== request ||
        slot.data !== state ||
        !sameRoute() ||
        active !== startedRoute
      )
        return;
      state.loading = false;
      delete state.pending;
      if (recheck && result.revision === state.revision) return;
      if (recheck) {
        state.top = 0;
        slot.node.dataset.item = '';
      }
      if (result.id === state.item.id) {
        const { title, summary, characters, children } = result;
        state.item = { ...state.item, title, summary, characters, children };
      }
      state.result = result;
      // Remember actual boundaries: Unicode can shorten a chunk by one unit.
      state.previous =
        offset === undefined
          ? []
          : backwards
            ? state.previous.slice(0, -1)
            : [...(state.previous || []), state.offset ?? 0];
      state.view = view;
      state.offset = offset;
      state.index = index;
      state.revision = result.revision;
      count(result.returnedCharacters || 0);
      state.returned = (state.returned || 0) + (result.returnedCharacters || 0);
      paintSlot(i);
    } catch {
      if (
        started !== generation ||
        slot.request !== request ||
        slot.data !== state ||
        !sameRoute() ||
        active !== startedRoute
      )
        return;
      state.loading = false;
      delete state.pending;
      state.error = true;
      state.result = null;
      paintSlot(i);
    }
  }
  function clear() {
    if (route && connected && roster.some((session) => session.id === route)) {
      const pages = slots.map((slot) =>
        slot.data
          ? {
              ...slot.data,
              top: slot.node.hidden
                ? slot.data.top
                : slot.node.querySelector('.surface-body')?.scrollTop ?? slot.data.top ?? 0,
              result: slot.data.loading ? null : slot.data.result,
              loading: false,
            }
          : null,
      );
      saved.set(route, { pages, layout, target, ratio, readSize });
    }
    if (!connected) saved.clear();
    ratio = 50;
    generation++;
    readSize = 0;
    count(0);
    slots.forEach((slot) => {
      slot.request++;
      slot.data = null;
      slot.node.onpointerdown = null;
      slot.node.replaceChildren();
    });
    layout = 1;
    target = 0;
    focus = -1;
    mobileSlot = -1;
    route = '';
    paintLayout();
  }
  function sync() {
    for (const id of saved.keys()) {
      if (!connected || !roster.some((session) => session.id === id)) saved.delete(id);
    }
    if (!eligible()) {
      if (route) clear();
      else toolbar.hidden = true;
      return;
    }
    if (route === active) return;
    if (route) clear();
    route = active;
    const prior = saved.get(route);
    saved.delete(route);
    if (prior) {
      ({ layout, target, ratio, readSize } = prior);
      count(0);
      slots.forEach((slot, i) => {
        slot.data = prior.pages[i];
      });
    }
    paintLayout();
    if (prior)
      slots.forEach((slot, i) => {
        paintSlot(i);
        if (slot.data && !slot.data.result && !slot.data.error) {
          const pending = slot.data.pending || { view: 'full' };
          read(i, pending.view, pending.offset, pending.index, pending.backwards);
        }
      });
  }
  function open({ workspace, name, item, revision }, destination) {
    if (!eligible() || !workspace || !item || !item.id) return;
    sync();
    let i =
      destination === undefined
        ? slots.findIndex((slot) => slot.data?.workspace === workspace && slot.data.item.id === item.id)
        : destination;
    const existing = slots[i]?.data;
    if (
      i >= 0 &&
      (!existing ||
        existing.workspace !== workspace ||
        existing.item.id !== item.id ||
        (revision && existing.sourceRevision !== revision))
    ) {
      target = i;
      i = -1;
    }
    if (i < 0) {
      i = target;
      slots[i].request++;
      count((item.summary || '').length);
      slots[i].data = {
        workspace,
        name: name || 'Workspace',
        item: { ...item },
        revision,
        sourceRevision: revision,
      };
      target = i;
    }
    if (layout === 1) layout = 2;
    if (i >= layout - 1) layout = i + 2;
    focus = -1;
    if (mobile()) mobileSlot = i;
    paintLayout();
    slots.forEach((_, n) => paintSlot(n));
    if (!slots[i].data.loading) read(i, 'full');
    if (mobile()) slots[i].node.querySelector('.surface-back')?.focus();
  }
  document.addEventListener('keydown', (event) => {
    if (!sameRoute()) return;
    if (event.key === 'Tab' && mobileSlot >= 0 && mobile()) {
      const pane = slots[mobileSlot].node;
      const controls = [...pane.querySelectorAll('button:not([disabled]), a[href]')].filter(
        (node) => node.getClientRects().length,
      );
      if (!controls.length) return;
      const index = controls.indexOf(document.activeElement);
      if (
        index < 0 ||
        (event.shiftKey && index === 0) ||
        (!event.shiftKey && index === controls.length - 1)
      ) {
        event.preventDefault();
        controls[event.shiftKey ? controls.length - 1 : 0].focus();
      }
    } else if (event.key === 'Escape') {
      if (mobileSlot >= 0 && mobile()) {
        event.preventDefault();
        back();
      } else if (focus >= 0) {
        event.preventDefault();
        focus = -1;
        paintLayout();
        slots.forEach((_, i) => paintSlot(i));
      }
    }
  });
  wideLayout.addEventListener('change', () => {
    focus = -1;
    mobileSlot = -1;
    paintLayout();
  });
  window.workspaceSurface = { open, clear, sync };
  clear();
  sync();
})();
