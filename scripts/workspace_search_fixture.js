// Real browser DOM + real renderer scripts. All file/session data is synthetic;
// no native terminal, filesystem write, credential or network API is invoked.
window.run_workspace_search_checks = async function () {
  const checks = [];
  const check = (name, passed) => {
    if (!passed) throw new Error(name);
    checks.push(name);
  };
  const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));
  async function until(predicate, label) {
    for (let i = 0; i < 200; i++) {
      const value = predicate();
      if (value) return value;
      await delay(20);
    }
    throw new Error('Timed out: ' + label);
  }
  const key = (element, value, options = {}) => element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options }));
  const type = (element, value) => { element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); };
  const host = document.getElementById('overlay-host');
  const opened = [];
  const requests = [];
  let root = '/fixture/a';
  const request = (mode, root, query) => new Promise((resolve, reject) => requests.push({ mode, root, query, resolve, reject }));
  const options = { host, get_root: () => root, on_open: (...args) => opened.push(args),
    search_names: (root, query) => request('name', root, query),
    search_text: (root, query) => request('text', root, query) };
  const open = mode => window.open_workspace_search({ ...options, mode });
  const prior = document.getElementById('prior');
  prior.focus();
  open('name');
  const input = host.querySelector('input');
  const rows = () => host.querySelectorAll('.tg-quick-item');
  const initial = await until(() => requests[0], 'initial query');
  initial.resolve({ results: [{ rel: 'old.txt' }] });
  await until(() => rows().length === 1, 'first result');
  type(input, 'new');
  check('input immediately clears stale selectable results', rows().length === 0);
  key(input, 'Enter');
  check('Enter during debounce cannot open an old result', opened.length === 0);
  const next = await until(() => requests.find(r => r.query === 'new'), 'new query');
  next.resolve({ results: [{ rel: 'new.txt' }] });
  await until(() => rows().length === 1, 'new result');
  type(input, 'slow');
  const slow = await until(() => requests.find(r => r.query === 'slow'), 'slow query');
  type(input, 'latest');
  slow.resolve({ results: [{ rel: 'stale.txt' }] });
  await delay(20);
  check('old reply is ignored even while the next query is debounced', rows().length === 0);
  const latest = await until(() => requests.find(r => r.query === 'latest'), 'latest query');
  latest.resolve({ results: [{ rel: 'latest.txt' }] });
  await until(() => rows().length === 1, 'latest response');
  root = '/fixture/b';
  key(input, 'Enter');
  check('old root results cannot be opened after switching roots', opened.length === 0 && rows().length === 0);
  const other_root = await until(() => requests.find(r => r.root === root && r.query === 'latest'), 'new root query');
  other_root.resolve({ results: [{ rel: 'current.txt' }] });
  await until(() => rows().length === 1, 'new root result');
  key(input, 'Enter');
  check('opening retains the searched root', opened[0][0] === 'current.txt' && opened[0][1] === '/fixture/b');

  prior.focus();
  open('name');
  // Let that initial name request actually start, then reopen in text mode.
  await delay(90);
  const pending_name = requests.filter(r => r.mode === 'name' && r.query === '').at(-1);
  open('text');
  type(input, 'needle');
  pending_name.resolve({ results: [{ rel: 'wrong-mode.txt' }] });
  await delay(20);
  check('switching search mode discards in-flight names', rows().length === 0);
  const text = await until(() => requests.find(r => r.mode === 'text' && r.query === 'needle'), 'text request');
  text.resolve({ results: [{ rel: 'one.txt', line: 3, text: 'needle' }, { rel: 'two.txt', line: 47, text: 'needle' }] });
  await until(() => rows().length === 2, 'text rows');
  key(input, 'ArrowDown');
  check('keyboard selection is exposed to accessibility APIs', input.getAttribute('aria-activedescendant') === rows()[1].id && rows()[1].getAttribute('aria-selected') === 'true');
  key(input, 'Enter');
  check('text selection sends exact file, root and line', opened[1][0] === 'two.txt' && opened[1][1] === root && opened[1][2].line === 47 && opened[1][2].query === 'needle');
  prior.focus();
  open('name');
  const failure_count = requests.length;
  const closing = await until(() => requests.length > failure_count && requests.at(-1), 'closing search');
  key(input, 'Escape');
  closing.reject(new Error('late failure'));
  await delay(30);
  check('Escape invalidates request and restores previous focus', host.__quick_open.hidden && document.activeElement === prior && rows().length === 0);

  // Mount actual terminal grid with local synthetic data. No agent sessions exist.
  const fixture_root = '/fixture/project';
  const content = Array.from({ length: 70 }, (_, i) => i === 44 ? 'needle in line 45' : 'line ' + (i + 1)).join('\n');
  const deferred = {};
  const deferred_result = name => new Promise((resolve, reject) => { deferred[name] = { resolve, reject }; });
  const file_data = value => ({ kind: 'text', editable: true, truncated: false, content: value, mtime: 1, size: value.length, loaded_bytes: value.length });
  const names = ['note.txt', 'slow.docx', 'missing.txt', 'slow.txt'];
  window.hub = {
    terminals: { on_data() {}, on_exit() {}, on_created() {}, on_closed() {}, list: async () => [] },
    files: {
      list: async () => names.map(name => ({ name, rel: name, kind: 'file', size: 1 })),
      read: async (_root, rel) => {
        if (rel === 'note.txt') return file_data(content);
        if (rel === 'slow.docx') return { kind: 'docx', size: 1, mtime: 1 };
        return deferred_result(rel);
      },
      render_document: async () => deferred_result('docx'),
      stat: async () => ({ exists: true, mtime: 1, size: 1 }),
      search: async () => ({ results: [{ rel: 'note.txt' }] }),
      search_text: async () => ({ results: [{ rel: 'note.txt', line: 45, text: 'needle in line 45' }] }),
      watch: async root => ({ root }),
      on_changed: () => () => {},
      write: async (_root, _path, snapshot) => ({ ok: true, mtime: 2, size: snapshot.length }),
    },
  };
  const grid = window.init_terminal_grid({ container: document.getElementById('fixture-grid') });
  grid.show_workspace({ id: 'fixture-1', name: 'Demo workspace', path: fixture_root });
  const view = await until(() => document.querySelector('.tg-view-active'), 'workspace view');
  const row = name => view.querySelector(`.fp-row[data-path="${name}"]`);
  await until(() => row('note.txt'), 'workspace tree');
  key(view, 'F', { ctrlKey: true, shiftKey: true });
  const search = await until(() => view.querySelector('.tg-quick-input'), 'workbench text-search input');
  type(search, 'needle');
  const match = await until(() => view.querySelector('.tg-quick-item'), 'workbench match');
  match.click();
  const editor = await until(() => {
    const e = view.querySelector('.tf-editor');
    return e && e.value.slice(e.selectionStart, e.selectionEnd) === 'needle in line 45' && e;
  }, 'matched line selected');
  check('real Files page selects and scrolls to the matching line', editor.scrollTop > 0 && document.activeElement === editor);

  // A later match on a moved line is found in the current editor buffer.
  const moved = document.createElement('textarea');
  moved.value = 'start\nneedle moved\nlast';
  document.body.append(moved);
  check('moved match is selected from the current text', window.reveal_workspace_search_line(moved, { line: 3, query: 'needle' }) && moved.value.slice(moved.selectionStart, moved.selectionEnd) === 'needle moved');
  moved.remove();

  // A conversion or disk read rejected after the user switched tabs cannot
  // append a preview to, or replace, the file that they now have open.
  row('slow.docx').click();
  await until(() => deferred.docx, 'delayed document conversion');
  row('note.txt').click();
  await until(() => view.querySelector('.tf-editor')?.value === content, 'note reopened');
  deferred.docx.resolve({ html: '<p>stale document</p>' });
  await delay(50);
  check('stale document conversion cannot append to another file', !view.querySelector('.tf-doc') && view.querySelector('.tf-editor')?.value === content);
  row('missing.txt').click();
  await until(() => deferred['missing.txt'], 'delayed disk read');
  row('note.txt').click();
  await until(() => view.querySelector('.tf-editor')?.value === content, 'note reopened again');
  deferred['missing.txt'].reject(new Error('late read failure'));
  await delay(50);
  check('stale read error cannot replace the current editor', !view.querySelector('.tf-unsupported') && view.querySelector('.tf-editor')?.value === content);

  const dirty_editor = view.querySelector('.tf-editor');
  const edited = content + '\nmy unsaved edit';
  type(dirty_editor, edited);
  row('slow.txt').click();
  await until(() => deferred['slow.txt'], 'slow pending file');
  view.querySelectorAll('.tf-file-tab').forEach(tab => { if (tab.textContent.startsWith('note.txt')) tab.click(); });
  await until(() => view.querySelector('.tf-editor')?.value === edited, 'dirty tab restored');
  deferred['slow.txt'].resolve(file_data('stale file'));
  await delay(50);
  check('late disk success cannot replace restored unsaved text', view.querySelector('.tf-editor')?.value === edited && view.querySelector('.tf-file-tab-active').textContent.startsWith('note.txt'));
  // Main-process disk writes can become observable before an IPC response.
  // Keep Discard while recovery is in flight, then remove it on acknowledgement.
  const save_status = () => view.querySelector('.tf-save')?.textContent;
  const has_discard = () => Boolean(view.querySelector('.tf-discard'));
  await until(() => save_status() === 'saved', 'previous fixture edit saved');
  window.hub.files.write = async () => { throw new Error('EPERM: fixture file is read-only'); };
  type(view.querySelector('.tf-editor'), 'blocked edit');
  await until(() => save_status() === 'error' && has_discard(), 'save failure offers recovery');
  check('an actual save error preserves unsaved text and offers Discard',
    view.querySelector('.tf-editor')?.value === 'blocked edit');
  let disk_snapshot;
  let acknowledge;
  window.hub.files.write = async (_root, _path, snapshot) => {
    disk_snapshot = snapshot; // bytes on disk, response not returned yet
    return new Promise(resolve => {
      acknowledge = () => resolve({ ok: true, mtime: 3, size: snapshot.length });
    });
  };
  type(view.querySelector('.tf-editor'), 'saved after unlock');
  await until(() => acknowledge, 'second write reached disk but IPC is pending');
  check('disk write alone does not imply renderer acknowledgement',
    disk_snapshot === 'saved after unlock' && save_status() === 'saving' && has_discard());
  acknowledge();
  await until(() => save_status() === 'saved', 'renderer acknowledged save');
  check('successful retry removes Discard after the IPC response',
    !has_discard() && view.querySelector('.tf-editor')?.value === 'saved after unlock');

  // File explorer changes context with the active worktree. A slow response
  // from the former root must not put clickable rows under the new root label.
  const explorer_host = document.createElement('div');
  document.body.append(explorer_host);
  const listing = [];
  window.hub.files.list = (root, rel) => new Promise(resolve => listing.push({ root, rel, resolve }));
  const explorer = window.init_file_panel({ container: explorer_host, workspace: {id: 'explorer-fixture', name: 'Fixture', path: '/fixture/old'} });
  const old_list = await until(() => listing.find(x => x.root === '/fixture/old'), 'old root list');
  explorer.set_context({ path: '/fixture/new', label: 'New worktree' });
  const new_list = await until(() => listing.find(x => x.root === '/fixture/new'), 'new root list');
  new_list.resolve([{ name: 'new.txt', rel: 'new.txt', kind: 'file' }]);
  await until(() => explorer_host.querySelector('.fp-row[data-path="new.txt"]'), 'new root painted');
  old_list.resolve([{ name: 'old.txt', rel: 'old.txt', kind: 'file' }]);
  await delay(50);
  check('late explorer listing cannot replace the new worktree rows',
    Boolean(explorer_host.querySelector('.fp-row[data-path="new.txt"]')) && !explorer_host.querySelector('.fp-row[data-path="old.txt"]'));
  explorer.set_context({ path: '/fixture/third', label: 'Third worktree' });
  check('old worktree rows are removed immediately during a context switch', !explorer_host.querySelector('.fp-row'));
  explorer.dispose();
  return checks;
};
