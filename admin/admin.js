// DayHive control page. It only shows what the server returns; every permission check is in the
// "admin" function. Names and e-mails are written with textContent, never as HTML.
'use strict';
const $ = (id) => document.getElementById(id);
const { url, key } = window.DAYHIVE;
const DAY = 86400000;
let token = sessionStorage.getItem('dh-admin') || '';
let factor = '', pending = '', people = [], me = '', openId = '';
const picked = new Set();

/* ---------- server ---------- */
async function call(path, body, { bearer = token, method = 'POST' } = {}) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  let res;
  try { res = await fetch(url + path, { method, headers, body: body && JSON.stringify(body) }); }
  catch { throw new Error('No connection. Check the internet and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || data.msg || data.error_description || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}
const api = (body) => call('/functions/v1/admin', body);

/* ---------- small helpers ---------- */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v; else if (k in node) node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}
function icon(path) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', path); svg.append(p);
  return svg;
}
let toastTimer;
function toast(text, bad) {
  // A message must sit above an open window, so it moves into it.
  const windows = [...document.querySelectorAll('dialog[open]')];
  (windows.pop() || document.body).append($('toast'));
  $('toast').textContent = text; $('toast').className = bad ? 'on err' : 'on';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => ($('toast').className = ''), bad ? 6000 : 3200);
}
function doorSay(text, calm) { $('doormsg').textContent = text || ''; $('doormsg').className = calm ? 'calm' : ''; }
async function busy(work) {
  const buttons = [...document.querySelectorAll('button')].filter((b) => !b.disabled);
  buttons.forEach((b) => (b.disabled = true));
  try { await work(); } catch (e) {
    if (e.status === 401 && token) leave('Your session ended. Please sign in again.');
    else if ($('app').hidden) doorSay(e.message); else toast(e.message, true);
  } finally { buttons.forEach((b) => (b.disabled = false)); }
}
const many = (n) => (n === 1 ? '1 person' : `${n} people`);
const inDays = (n) => (n === 1 ? '1 day' : `${n} days`);
const date = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never');
const stamp = (value) => (value ? Date.parse(value) : 0);
function ago(time) {
  if (!time) return 'Never';
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(time).setHours(0, 0, 0, 0)) / DAY);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days < 30 ? `${days} days ago` : date(time);
}

/* ---------- about a person ---------- */
const left = (p) => (p.trialEnds ? (Date.parse(p.trialEnds) - Date.now()) / DAY : null);
const blocked = (p) => stamp(p.blockedUntil) > Date.now();
const active = (p) => Math.max(stamp(p.lastSeen), stamp(p.lastSignIn));
const title = (p) => p.name.trim() || p.email.split('@')[0] || 'No name';
const since = (time, days) => time > Date.now() - days * DAY;
const uses = (p, name) => p.platforms.some((x) => x.toLowerCase().startsWith(name));
function status(p) {
  const days = left(p);
  if (blocked(p)) return ['Blocked', 'bad'];
  if (!p.confirmed) return ['Not confirmed', 'warn'];
  if (days === null) return ['No free days', ''];
  if (days <= 0) return ['Free days ended', 'bad'];
  return [`${inDays(Math.ceil(days))} left`, days <= 3 ? 'warn' : 'good'];
}
function face(p) {
  let n = 0;
  for (const c of p.id) n = (n * 31 + c.charCodeAt(0)) % 7;
  return el('span', { class: `face k${n}`, 'aria-hidden': 'true' }, [...title(p)][0].toUpperCase());
}

/* ---------- filters and sorting ---------- */
// One choice per line; the lines work together ("ended" + "iPhone"). Tapping a choice again takes it off.
const FILTERS = {
  access: ['Access', {
    free: ['Free days left', (p) => left(p) > 0],
    ending: ['Ending in 3 days', (p) => left(p) > 0 && left(p) <= 3],
    ended: ['Ended', (p) => left(p) !== null && left(p) <= 0],
  }],
  activity: ['Last active', {
    week: ['This week', (p) => since(active(p), 7)],
    month: ['This month', (p) => since(active(p), 30)],
    quiet: ['Not for 30 days', (p) => !since(active(p), 30)],
  }],
  joined: ['Joined', {
    week: ['This week', (p) => since(stamp(p.joined), 7)],
    month: ['This month', (p) => since(stamp(p.joined), 30)],
    older: ['Earlier', (p) => !since(stamp(p.joined), 30)],
  }],
  device: ['Device', {
    ios: ['iPhone', (p) => uses(p, 'ios') || uses(p, 'iphone')],
    android: ['Android', (p) => uses(p, 'android')],
    windows: ['Windows', (p) => uses(p, 'windows')],
    none: ['No device yet', (p) => !p.devices],
  }],
  account: ['Account', {
    confirmed: ['E-mail confirmed', (p) => p.confirmed],
    unconfirmed: ['Not confirmed', (p) => !p.confirmed],
    blocked: ['Blocked', blocked],
  }],
};
const TILES = [
  ['Everyone', null, null, 0],
  ['Joined this week', 'joined', 'week', 1],
  ['Active this week', 'activity', 'week', 2],
  ['Ending in 3 days', 'access', 'ending', 3],
  ['Free days ended', 'access', 'ended', 4],
];
let chosen = {};
const ending = (p, none) => { const d = left(p); return d === null || d <= 0 ? none : d; };
const byName = (a, b) => title(a).localeCompare(title(b));
const SORTS = {
  joined: ['Newest first', (a, b) => stamp(b.joined) - stamp(a.joined)],
  oldest: ['Oldest first', (a, b) => stamp(a.joined) - stamp(b.joined)],
  seen: ['Most recently active', (a, b) => active(b) - active(a)],
  unseen: ['Least recently active', (a, b) => active(a) - active(b)],
  soon: ['Free days: ending soonest', (a, b) => ending(a, 1e9) - ending(b, 1e9)],
  late: ['Free days: most left', (a, b) => ending(b, -1) - ending(a, -1)],
  az: ['Name A to Z', byName],
  za: ['Name Z to A', (a, b) => byName(b, a)],
};
$('sort').append(...Object.entries(SORTS).map(([id, [label]]) => el('option', { value: id }, label)));

/* ---------- sign in ---------- */
function show(step) {
  $('door').hidden = step === 'app'; $('app').hidden = step !== 'app';
  $('signin').hidden = step !== 'signin'; $('second').hidden = step !== 'second';
}
function leave(text, calm) {
  token = pending = factor = openId = ''; people = []; picked.clear(); chosen = {};
  sessionStorage.removeItem('dh-admin');
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  document.body.append($('toast'));
  for (const id of ['list', 'tiles', 'pbody', 'aform', 'updated']) $(id).textContent = '';
  $('password').value = $('code').value = $('search').value = '';
  $('bulk').hidden = true;
  show('signin'); doorSay(text, calm);
}
$('signin').addEventListener('submit', (event) => {
  event.preventDefault();
  busy(async () => {
    doorSay('Signing in…', true);
    const session = await call('/auth/v1/token?grant_type=password', { email: $('email').value.trim(), password: $('password').value }, { bearer: '' });
    pending = session.access_token; $('password').value = '';
    const user = await call('/auth/v1/user', undefined, { bearer: pending, method: 'GET' });
    const factors = user.factors || [];
    const ready = factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
    $('enrol').hidden = !!ready; $('codehelp').hidden = !ready;
    if (ready) factor = ready.id;
    else {
      for (const old of factors.filter((f) => f.status !== 'verified')) {
        await call(`/auth/v1/factors/${old.id}`, undefined, { bearer: pending, method: 'DELETE' });
      }
      const made = await call('/auth/v1/factors', { factor_type: 'totp', friendly_name: 'DayHive control' }, { bearer: pending });
      factor = made.id;
      const svg = made.totp.qr_code;
      $('qr').src = svg.startsWith('data:') ? svg : `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
      $('secret').textContent = made.totp.secret;
    }
    doorSay(''); show('second'); $('code').focus();
  });
});
let checking = false;
$('second').addEventListener('submit', (event) => {
  event.preventDefault();
  if (checking) return;
  checking = true;
  busy(async () => {
    doorSay('Checking…', true);
    try {
      const challenge = await call(`/auth/v1/factors/${factor}/challenge`, {}, { bearer: pending });
      const session = await call(`/auth/v1/factors/${factor}/verify`, { challenge_id: challenge.id, code: $('code').value }, { bearer: pending });
      token = session.access_token;
    } catch (e) { $('code').value = ''; $('code').focus(); throw e; }
    pending = ''; $('code').value = ''; $('qr').removeAttribute('src'); $('secret').textContent = '';
    await load();
    sessionStorage.setItem('dh-admin', token);
  }).finally(() => (checking = false));
});
// The sixth digit opens the page by itself.
$('code').addEventListener('input', () => { if (/^\d{6}$/.test($('code').value)) $('second').requestSubmit(); });
for (const b of document.querySelectorAll('[data-out]')) b.addEventListener('click', () => {
  const bearer = token || pending;
  if (bearer) call('/auth/v1/logout?scope=local', {}, { bearer }).catch(() => {});
  leave('You are signed out.', true);
});

/* ---------- the list ---------- */
async function load() {
  if (!people.length) $('list').replaceChildren(...[1, 2, 3, 4].map(() => el('li', { class: 'ghostrow' })));
  const data = await api({ action: 'list' });
  people = data.users; me = data.me;
  for (const id of [...picked]) if (!people.some((p) => p.id === id)) picked.delete(id);
  doorSay(''); show('app');
  $('updated').textContent = `Updated at ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  draw();
  if ($('person').open) { if (people.some((p) => p.id === openId)) drawPerson(); else $('person').close(); }
}
function shown() {
  const words = $('search').value.trim().toLowerCase();
  const tests = Object.entries(chosen).map(([line, id]) => FILTERS[line][1][id][1]);
  return people
    .filter((p) => tests.every((t) => t(p)) && (!words || `${p.name} ${p.email} ${p.phone}`.toLowerCase().includes(words)))
    .sort(SORTS[$('sort').value][1]);
}
function draw() {
  const used = Object.keys(chosen).length;
  $('tiles').replaceChildren(...TILES.map(([label, line, id, colour]) => {
    const test = line ? FILTERS[line][1][id][1] : () => true;
    const on = line ? used === 1 && chosen[line] === id : !used;
    return el('button', { class: `tile k${colour}`, 'aria-pressed': String(on), onclick: () => { chosen = line && !on ? { [line]: id } : {}; draw(); } },
      el('b', {}, el('i'), String(people.filter(test).length)), label);
  }));
  $('filters').replaceChildren(...Object.entries(FILTERS).map(([line, [label, options]]) =>
    el('div', { class: 'frow', role: 'group', 'aria-label': label }, el('span', {}, label),
      el('div', { class: 'opts' }, ...Object.entries(options).map(([id, [text]]) =>
        el('button', { 'aria-pressed': String(chosen[line] === id), onclick: () => { if (chosen[line] === id) delete chosen[line]; else chosen[line] = id; draw(); } }, text))))));
  $('fcount').textContent = used; $('fcount').hidden = !used;
  $('clear').hidden = !used && !$('search').value;

  const rows = shown();
  $('list').replaceChildren(...rows.map((p) => {
    const [text, tone] = status(p);
    const box = el('input', { type: 'checkbox', checked: picked.has(p.id), 'aria-label': `Select ${title(p)}` });
    const row = el('li', { class: picked.has(p.id) ? 'row on' : 'row' }, box,
      el('button', { class: 'open', onclick: () => { openId = p.id; drawPerson(); $('person').showModal(); $('person').scrollTop = 0; } }, face(p),
        el('span', { class: 'who' }, el('b', { dir: 'auto' }, title(p) + (p.id === me ? ' (you)' : '')), el('small', {}, p.email)),
        el('span', { class: 'seen' }, active(p) ? `Active ${/^\d+ \w+ \d{4}$/.test(ago(active(p))) ? ago(active(p)) : ago(active(p)).toLowerCase()}` : 'Never active'),
        el('span', { class: `pill ${tone}` }, text), icon('m9 6 6 6-6 6')));
    box.addEventListener('change', () => {
      if (box.checked) picked.add(p.id); else picked.delete(p.id);
      row.className = box.checked ? 'row on' : 'row'; bar();
    });
    return row;
  }));
  if (!rows.length) $('list').append(el('li', { class: 'empty' }, 'Nobody matches. Try fewer filters.'));
  $('count').textContent = rows.length === people.length ? many(rows.length) : `${rows.length} of ${many(people.length)}`;
  bar();
}
function bar() {
  const rows = shown(), on = rows.filter((p) => picked.has(p.id)).length;
  $('bulk').hidden = !picked.size;
  $('chosen').textContent = `${many(picked.size)} selected`;
  $('all').checked = rows.length > 0 && on === rows.length; $('all').indeterminate = on > 0 && on < rows.length;
}
$('search').addEventListener('input', draw);
$('sort').addEventListener('change', draw);
$('filterbtn').addEventListener('click', () => {
  $('filters').hidden = !$('filters').hidden;
  $('filterbtn').setAttribute('aria-expanded', String(!$('filters').hidden));
});
$('clear').addEventListener('click', () => { chosen = {}; $('search').value = ''; draw(); });
$('all').addEventListener('change', () => {
  const on = $('all').checked;
  for (const p of shown()) if (on) picked.add(p.id); else picked.delete(p.id);
  draw();
});
$('reload').addEventListener('click', () => busy(async () => { await load(); toast('Up to date'); }));

/* ---------- one person ---------- */
function drawPerson() {
  const p = people.find((x) => x.id === openId);
  if (!p) return;
  const days = left(p), [text, tone] = status(p), mine = p.id === me;
  const fact = (k, v) => [el('dt', {}, k), el('dd', {}, v)];
  const devices = p.platforms.map((x) => x.replace(/^ios/i, 'iPhone').replace(/^./, (c) => (x.toLowerCase().startsWith('ios') ? c : c.toUpperCase()))).join(', ');
  $('pbody').replaceChildren(
    el('div', { class: 'top' }, face(p), el('div', {}, el('h2', { id: 'pname', dir: 'auto' }, title(p)), el('small', {}, p.email)),
      el('button', { class: 'x', 'aria-label': 'Close', onclick: () => $('person').close() }, '✕')),
    el('div', { class: 'box' },
      el('div', { class: 'line' }, el('span', { class: 'soft' }, 'Free access'), el('span', { class: `pill ${tone}` }, text)),
      el('div', { class: 'big' }, days === null ? 'No date set' : days > 0 ? `Until ${date(p.trialEnds)}` : `Ended ${date(p.trialEnds)}`),
      el('div', { class: 'chips' }, ...[[7, '+7 days'], [30, '+30 days'], [90, '+90 days'], [365, '+1 year']].map(([n, label]) =>
        el('button', { onclick: () => give([p.id], { days: n }) }, label))),
      el('button', { class: 'ghost', onclick: () => askFree([p.id]) }, 'Other amount or exact date')),
    el('dl', {}, ...fact('Phone', p.phone || 'Not given'), ...fact('Joined', date(p.joined)), ...fact('Last active', ago(active(p))),
      ...fact('Last sign-in', ago(stamp(p.lastSignIn))), ...fact('Devices', p.devices ? `${p.devices}${devices ? ` (${devices})` : ''}` : 'None yet'),
      ...fact('E-mail', p.confirmed ? 'Confirmed' : 'Not confirmed yet')),
    el('div', { class: 'acts' },
      el('button', { class: 'ghost', onclick: () => askReset([p.id]) }, 'Send password reset'),
      mine ? null : el('button', { class: 'ghost', onclick: () => askBlock([p.id], blocked(p)) }, blocked(p) ? 'Unblock this person' : 'Block this person'),
      mine ? null : el('button', { class: 'danger', onclick: () => askDelete(p) }, 'Delete account')));
}
$('person').addEventListener('click', (e) => { if (e.target === $('person')) $('person').close(); });

/* ---------- actions ---------- */
function act(body, done) {
  return busy(async () => {
    await api(body);
    if (body.action === 'delete') { picked.delete(body.ids[0]); $('person').close(); }
    await load(); toast(done);
  });
}
const who = (ids) => (ids.length === 1 ? title(people.find((p) => p.id === ids[0])) : many(ids.length));
const give = (ids, what) => act({ action: 'trial', ids, ...what }, what.days ? `Added ${inDays(what.days)} for ${who(ids)}` : `Free access changed for ${who(ids)}`);

// A question window. `check` returns a problem to show, or runs the action and returns nothing.
function ask({ heading, text, fields = [], yes, danger, check }) {
  const problem = el('p', { class: 'pill bad', role: 'alert', hidden: true });
  const form = $('aform');
  form.replaceChildren(el('h2', { id: 'atitle' }, heading), ...(text ? [el('p', { class: 'soft' }, text)] : []), ...fields, problem,
    el('div', { class: 'two' }, el('button', { type: 'button', class: 'ghost', onclick: () => $('ask').close() }, 'Cancel'),
      el('button', { class: danger ? 'danger' : '' }, yes)));
  form.onsubmit = (e) => {
    e.preventDefault();
    const wrong = check();
    if (wrong) { problem.textContent = wrong; problem.hidden = false; } else $('ask').close();
  };
  $('ask').showModal();
}
$('ask').addEventListener('click', (e) => { if (e.target === $('ask')) $('ask').close(); });

function askFree(ids) {
  const days = el('input', { type: 'number', min: 1, max: 3650, value: 30, inputMode: 'numeric' }), until = el('input', { type: 'date' });
  const chips = el('div', { class: 'chips' }), presets = [7, 30, 90, 365];
  const mark = () => [...chips.children].forEach((b, i) => (b.className = !until.value && Number(days.value) === presets[i] ? 'sel' : ''));
  chips.append(...presets.map((n) => el('button', { type: 'button', 'aria-label': `${n} days`, onclick: () => { days.value = n; until.value = ''; mark(); } }, String(n))));
  days.oninput = () => { until.value = ''; mark(); };
  until.oninput = mark;
  mark();
  ask({
    heading: `Free access for ${who(ids)}`, yes: 'Save',
    fields: [chips, el('label', {}, 'Days to add', days), el('label', {}, 'Or end on an exact date', until)],
    check() {
      if (until.value) { give(ids, { until: new Date(`${until.value}T23:59:59`).toISOString() }); return; }
      const n = Number(days.value);
      if (!Number.isInteger(n) || n < 1 || n > 3650) return 'Type a number from 1 to 3650.';
      give(ids, { days: n });
    },
  });
}
const askReset = (ids) => ask({
  heading: 'Send password reset?', text: `${who(ids)} will get an e-mail with a link to choose a new password.`, yes: 'Send',
  check() { act({ action: 'reset', ids }, 'E-mail sent'); },
});
const askBlock = (ids, undo) => ask({
  heading: undo ? `Unblock ${who(ids)}?` : `Block ${who(ids)}?`, danger: !undo, yes: undo ? 'Unblock' : 'Block',
  text: undo ? 'They will be able to sign in again.' : 'They will not be able to sign in. Nothing is deleted, and you can unblock them at any time.',
  check() { act({ action: undo ? 'unblock' : 'block', ids }, undo ? 'Unblocked' : 'Blocked'); },
});
function askDelete(p) {
  const typed = el('input', { type: 'text', autocomplete: 'off', spellcheck: false, inputMode: 'email' });
  ask({
    heading: `Delete ${title(p)}?`, yes: 'Delete', danger: true, text: 'This deletes the account and all its data. It cannot be undone.',
    fields: [el('label', {}, `Type ${p.email} to confirm`, typed)],
    check() {
      if (typed.value.trim().toLowerCase() !== p.email.toLowerCase()) return 'That e-mail does not match.';
      act({ action: 'delete', ids: [p.id], email: typed.value }, 'Deletion started. It finishes within a minute.');
    },
  });
}
$('bulk').addEventListener('click', (e) => {
  const what = e.target.dataset?.bulk, ids = [...picked];
  if (what === 'clear') { picked.clear(); draw(); }
  if (what === 'free') askFree(ids);
  if (what === 'reset') askReset(ids);
  if (what === 'block') { if (ids.includes(me)) toast('Your own account is selected. Untick it first.', true); else askBlock(ids, false); }
});

if (token) { show('app'); busy(load); } else show('signin');
