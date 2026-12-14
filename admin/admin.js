// DayHive control page. It only shows what the server returns; every permission check is in the
// "admin" function. Names and e-mails are written with textContent, never as HTML.
'use strict';
const $ = (id) => document.getElementById(id);
const { url, key } = window.DAYHIVE;
const DAY = 86400000;
let token = sessionStorage.getItem('dh-admin') || '';
let factor = '', pending = '', people = [], me = '';
const picked = new Set();

function say(text, bad) { $('msg').textContent = text || ''; $('msg').className = bad ? 'bad' : ''; }
async function call(path, body, { bearer = token, method = 'POST' } = {}) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (bearer) headers.Authorization = `Bearer ${bearer}`;
  const res = await fetch(url + path, { method, headers, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || data.msg || data.error_description || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return data;
}
const api = (body) => call('/functions/v1/admin', body);

function show(step) {
  $('signin').hidden = step !== 'signin';
  $('second').hidden = step !== 'second';
  $('main').hidden = step !== 'main';
  $('out').hidden = step === 'signin';
  if (step !== 'main') { $('actions').hidden = true; }
}
function leave(text, bad) {
  token = pending = factor = ''; people = []; picked.clear();
  sessionStorage.removeItem('dh-admin');
  $('list').textContent = ''; $('totals').textContent = ''; $('password').value = ''; $('code').value = '';
  show('signin'); say(text, bad);
}

async function busy(work) {
  const buttons = [...document.querySelectorAll('button')];
  buttons.forEach((b) => (b.disabled = true));
  try { await work(); } catch (e) {
    if (e.status === 401) leave('Please sign in again.', true); else say(e.message, true);
  } finally { buttons.forEach((b) => (b.disabled = false)); }
}

$('signin').addEventListener('submit', (event) => {
  event.preventDefault();
  busy(async () => {
    say('Signing in…');
    const session = await call('/auth/v1/token?grant_type=password', { email: $('email').value.trim(), password: $('password').value }, { bearer: '' })
      .catch((e) => { throw new Error(e.message); });
    pending = session.access_token;
    $('password').value = '';
    const user = await call('/auth/v1/user', undefined, { bearer: pending, method: 'GET' });
    const factors = user.factors || [];
    const ready = factors.find((f) => f.factor_type === 'totp' && f.status === 'verified');
    $('enrol').hidden = !!ready;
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
    say(''); show('second'); $('code').focus();
  });
});

$('second').addEventListener('submit', (event) => {
  event.preventDefault();
  busy(async () => {
    const challenge = await call(`/auth/v1/factors/${factor}/challenge`, {}, { bearer: pending });
    const session = await call(`/auth/v1/factors/${factor}/verify`, { challenge_id: challenge.id, code: $('code').value }, { bearer: pending });
    token = session.access_token;
    pending = ''; $('code').value = ''; $('qr').removeAttribute('src'); $('secret').textContent = '';
    await load();
    sessionStorage.setItem('dh-admin', token);
  });
});

$('out').addEventListener('click', () => {
  const bearer = token || pending;
  if (bearer) call('/auth/v1/logout?scope=local', {}, { bearer }).catch(() => {});
  leave('Signed out.');
});

async function load() {
  say('Loading…');
  const data = await api({ action: 'list' });
  people = data.users.sort((a, b) => b.joined.localeCompare(a.joined));
  me = data.me;
  for (const id of picked) if (!people.some((p) => p.id === id)) picked.delete(id);
  show('main'); say(''); totals(); draw();
}

const left = (p) => (p.trialEnds ? (Date.parse(p.trialEnds) - Date.now()) / DAY : null);
const blocked = (p) => !!p.blockedUntil && Date.parse(p.blockedUntil) > Date.now();
const date = (value) => (value ? new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never');
const recent = (value) => !!value && Date.now() - Date.parse(value) < 7 * DAY;
const FILTERS = {
  all: () => true,
  ending: (p) => left(p) !== null && left(p) > 0 && left(p) <= 3,
  ended: (p) => left(p) !== null && left(p) <= 0,
  unconfirmed: (p) => !p.confirmed,
  blocked,
};

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function totals() {
  const rows = [
    ['Accounts', people.length],
    ['Joined, last 7 days', people.filter((p) => recent(p.joined)).length],
    ['Seen, last 7 days', people.filter((p) => recent(p.lastSeen) || recent(p.lastSignIn)).length],
    ['Ending within 3 days', people.filter(FILTERS.ending).length],
    ['Free days ended', people.filter(FILTERS.ended).length],
  ];
  $('totals').replaceChildren(...rows.map(([label, n]) => { const d = el('div', label); d.prepend(el('b', String(n))); return d; }));
}
function shown() {
  const words = $('search').value.trim().toLowerCase(), filter = FILTERS[$('filter').value];
  return people.filter((p) => filter(p) && (!words || `${p.name} ${p.email} ${p.phone}`.toLowerCase().includes(words)));
}
function draw() {
  const rows = shown().map((p) => {
    const card = el('label', '', 'person'), box = el('input'), text = el('div');
    box.type = 'checkbox'; box.checked = picked.has(p.id);
    box.addEventListener('change', () => { box.checked ? picked.add(p.id) : picked.delete(p.id); bar(); });
    text.append(el('b', (p.name || 'No name') + (p.id === me ? ' (you)' : '')), el('span', [p.email, p.phone].filter(Boolean).join(' · ')));
    const days = left(p);
    text.append(el('span', days === null ? 'No free-day date' : days > 0 ? `Free until ${date(p.trialEnds)} (${Math.ceil(days)} days left)` : `Free days ended ${date(p.trialEnds)}`));
    text.append(el('span', `Joined ${date(p.joined)} · last sign-in ${date(p.lastSignIn)} · last seen ${date(p.lastSeen)}`));
    text.append(el('span', `${p.devices} device(s)${p.platforms.length ? ': ' + p.platforms.join(', ') : ''}`));
    if (!p.confirmed) text.append(el('span', 'E-mail not confirmed', 'flag'));
    if (blocked(p)) text.append(el('span', 'Blocked', 'flag'));
    card.append(box, text);
    return card;
  });
  $('list').replaceChildren(...(rows.length ? rows : [el('p', 'Nobody here.', 'note')]));
  bar();
}
function bar() {
  $('actions').hidden = !picked.size || $('main').hidden;
  $('chosen').textContent = `${picked.size} chosen`;
  const rows = shown();
  $('all').checked = rows.length > 0 && rows.every((p) => picked.has(p.id));
}
$('search').addEventListener('input', draw);
$('filter').addEventListener('change', draw);
$('all').addEventListener('change', () => { for (const p of shown()) $('all').checked ? picked.add(p.id) : picked.delete(p.id); draw(); });
$('reload').addEventListener('click', () => busy(load));

$('actions').addEventListener('click', (event) => {
  const what = event.target.dataset?.do;
  if (!what) return;
  const ids = [...picked], n = `${ids.length} account(s)`;
  let body;
  if (what === 'add') {
    const days = Number($('days').value);
    if (!Number.isInteger(days) || days < 1 || days > 3650) return say('Type a number of days from 1 to 3650.', true);
    if (!confirm(`Add ${days} free days to ${n}?`)) return;
    body = { action: 'trial', ids, days };
  } else if (what === 'until') {
    if (!$('until').value) return say('Choose a date first.', true);
    const until = new Date(`${$('until').value}T23:59:59`);
    if (!confirm(`Set the free days of ${n} to end on ${date(until)}?`)) return;
    body = { action: 'trial', ids, until: until.toISOString() };
  } else if (what === 'delete') {
    if (ids.length !== 1) return say('Delete one account at a time.', true);
    const person = people.find((p) => p.id === ids[0]);
    const typed = prompt(`This deletes the account and all its data, and cannot be undone.\nType ${person.email} to confirm.`);
    if (typed === null) return;
    body = { action: 'delete', ids, email: typed };
  } else {
    const words = { reset: 'Send a password reset e-mail to', block: 'Block', unblock: 'Unblock' }[what];
    if (!confirm(`${words} ${n}?`)) return;
    body = { action: what, ids };
  }
  busy(async () => {
    say('Working…');
    await api(body);
    if (body.action === 'delete') picked.clear();
    await load();
    say(body.action === 'delete' ? 'Deletion started. It finishes within a minute.' : 'Done.');
  });
});

if (token) busy(load); else show('signin');
