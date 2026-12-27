// File search overlay: Ctrl+P finds names, Ctrl+Shift+F finds text in the current workspace.
(function quick_open_module() {
  const TEXT_MIN = 2;
  const NAME_WAIT_MS = 60;
  const TEXT_WAIT_MS = 200;
  let next_list_id = 0;

  function create_el(tag, class_name, text) {
    const element = document.createElement(tag);
    if (class_name) element.className = class_name;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function current(options) {
    return !options.is_current || options.is_current();
  }

  function invalidate(overlay) {
    const state = overlay.__state;
    state.serial += 1;
    if (state.timer) window.clearTimeout(state.timer);
    state.timer = 0;
    state.active = 0;
    state.rows = [];
    state.result = null;
    overlay.querySelector('.tg-quick-list').replaceChildren();
    overlay.querySelector('input').removeAttribute('aria-activedescendant');
    return state.serial;
  }

  function close(overlay, restore_focus) {
    const previous = overlay.__state.previous_focus;
    invalidate(overlay);
    overlay.hidden = true;
    overlay.querySelector('input').setAttribute('aria-expanded', 'false');
    overlay.__state.previous_focus = null;
    if (restore_focus && previous && previous.isConnected && current(overlay.__options)) {
      previous.focus({ preventScroll: true });
    }
  }

  function open_workspace_search(options) {
    const host = options && options.host;
    if (!host) return;
    const mode = options.mode === 'text' ? 'text' : 'name';
    let overlay = host.__quick_open;
    if (!overlay) {
      overlay = create_el('div', 'tg-quick');
      overlay.hidden = true;
      const input = create_el('input', 'tg-quick-input');
      input.type = 'text';
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-autocomplete', 'list');
      const hint = create_el('div', 'tg-quick-hint');
      hint.setAttribute('role', 'status');
      const list = create_el('div', 'tg-quick-list');
      list.id = `tg-quick-list-${++next_list_id}`;
      list.setAttribute('role', 'listbox');
      input.setAttribute('aria-controls', list.id);
      overlay.append(input, hint, list);
      host.append(overlay);
      host.__quick_open = overlay;
      overlay.__state = { serial: 0, timer: 0, active: 0, rows: [], result: null, previous_focus: null };

      input.addEventListener('keydown', (event) => {
        const state = overlay.__state;
        if (event.isComposing) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          close(overlay, true);
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (state.rows.length === 0) return;
          const step = event.key === 'ArrowDown' ? 1 : -1;
          state.active = (state.active + step + state.rows.length) % state.rows.length;
          paint_active(overlay);
          return;
        }
        if (event.key === 'Enter') {
          event.preventDefault();
          const row = state.rows[state.active];
          if (row) choose(overlay, row, state.result);
        }
      });
      input.addEventListener('input', () => schedule(overlay));
      overlay.addEventListener('focusout', (event) => {
        if (!overlay.hidden && event.relatedTarget && !overlay.contains(event.relatedTarget)) close(overlay, false);
      });
    }

    if (overlay.hidden) overlay.__state.previous_focus = document.activeElement;
    overlay.__options = options;
    overlay.hidden = false;
    const input = overlay.querySelector('input');
    input.value = '';
    input.placeholder = mode === 'text' ? 'Text in this workspace' : 'File name in this workspace';
    input.setAttribute('aria-label', input.placeholder);
    input.setAttribute('aria-expanded', 'true');
    input.focus();
    schedule(overlay);
  }

  function choose(overlay, row, result) {
    const options = overlay.__options;
    const state = overlay.__state;
    if (overlay.hidden || !result || result !== state.result || !current(options)) return;
    // The selected result must belong to the root which actually produced it,
    // not to the terminal/worktree that happens to be active at click time.
    if (options.get_root() !== result.root) {
      schedule(overlay);
      return;
    }
    close(overlay, false);
    options.on_open(row.rel, result.root, result.mode === 'text' ? { line: row.line, query: result.query } : null);
  }

  function paint_active(overlay) {
    const state = overlay.__state;
    const buttons = overlay.querySelectorAll('.tg-quick-item');
    for (let i = 0; i < buttons.length; i += 1) {
      buttons[i].classList.toggle('tg-quick-active', i === state.active);
      buttons[i].setAttribute('aria-selected', String(i === state.active));
    }
    if (buttons[state.active]) {
      overlay.querySelector('input').setAttribute('aria-activedescendant', buttons[state.active].id);
      buttons[state.active].scrollIntoView({ block: 'nearest' });
    }
  }

  function schedule(overlay) {
    const state = overlay.__state;
    const token = invalidate(overlay); // invalidate *now*, not after the debounce
    const options = overlay.__options;
    const mode = options.mode === 'text' ? 'text' : 'name';
    const query = overlay.querySelector('input').value;
    const hint = overlay.querySelector('.tg-quick-hint');
    if (mode === 'text' && query.trim().length < TEXT_MIN) {
      hint.textContent = 'Type at least 2 characters. Ctrl+P finds a file name.';
      return;
    }
    hint.textContent = mode === 'text' ? 'Searching file text…' : 'Searching file names…';
    state.timer = window.setTimeout(() => {
      state.timer = 0;
      void run_query(overlay, { token, options, mode, query });
    }, mode === 'text' ? TEXT_WAIT_MS : NAME_WAIT_MS);
  }

  async function run_query(overlay, request) {
    const state = overlay.__state;
    const { options, mode, query, token } = request;
    const hint = overlay.querySelector('.tg-quick-hint');
    const list = overlay.querySelector('.tg-quick-list');
    const still_current = () => state.serial === token && !overlay.hidden &&
      options === overlay.__options && current(options);
    if (!still_current()) return;
    const root = options.get_root();
    let found;
    try {
      found = mode === 'text' ? await options.search_text(root, query) : await options.search_names(root, query);
    } catch (error) {
      if (!still_current()) return;
      if (options.get_root() !== root) { schedule(overlay); return; }
      hint.textContent = error && error.message ? error.message : 'Search failed';
      return;
    }
    if (!still_current()) return;
    if (options.get_root() !== root) { schedule(overlay); return; }

    const results = (found && Array.isArray(found.results)) ? found.results : [];
    state.rows = results;
    state.active = 0;
    const result = { root, mode, query, token };
    state.result = result;
    const partial = Boolean(found && found.truncated);
    if (results.length === 0) {
      hint.textContent = mode === 'text' ? 'No matching lines' : 'No matching files';
      hint.textContent += partial ? ' in the scanned part of this workspace. Try a narrower query.' : '.';
      return;
    }
    hint.textContent = partial ? `Showing ${results.length}. The search stopped early.` : `${results.length} result${results.length === 1 ? '' : 's'} · ↑ ↓ to select · Enter to open`;
    results.forEach((item, index) => {
      const button = create_el('button', 'tg-quick-item');
      button.type = 'button';
      button.id = `${list.id}-${token}-${index}`;
      button.setAttribute('role', 'option');
      button.tabIndex = -1;
      if (mode === 'text') {
        button.append(
          create_el('span', 'tg-quick-path', `${item.rel}:${item.line}`),
          create_el('span', 'tg-quick-meta', item.text || '')
        );
      } else {
        button.textContent = item.rel;
      }
      button.addEventListener('click', () => choose(overlay, item, result));
      list.append(button);
    });
    paint_active(overlay);
  }

  // Select the entire result line (textarea uses normalized LF). If edits moved
  // the match since the disk search, find the nearest matching line instead.
  function reveal_search_line(editor, hit) {
    const lines = editor.value.split('\n');
    const target = Math.max(0, Math.min(lines.length - 1, (Number(hit.line) || 1) - 1));
    const needle = String(hit.query || '').trim().toLowerCase();
    let index = target;
    let matched = !needle || lines[target].toLowerCase().includes(needle);
    if (!matched) {
      let nearest = Infinity;
      for (let i = 0; i < lines.length; i += 1) {
        if (Math.abs(i - target) < nearest && lines[i].toLowerCase().includes(needle)) {
          nearest = Math.abs(i - target);
          index = i;
          matched = true;
        }
      }
    }
    const start = lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0);
    editor.focus({ preventScroll: true });
    editor.setSelectionRange(start, start + lines[index].length);
    const line_height = parseFloat(getComputedStyle(editor).lineHeight) || 19;
    editor.scrollTop = Math.max(0, index * line_height - editor.clientHeight / 2 + line_height);
    editor.scrollLeft = 0;
    return matched;
  }
  window.open_workspace_search = open_workspace_search;
  window.close_workspace_search = (host) => {
    if (host && host.__quick_open && !host.__quick_open.hidden) close(host.__quick_open, false);
  };
  window.reveal_workspace_search_line = reveal_search_line;
})();
