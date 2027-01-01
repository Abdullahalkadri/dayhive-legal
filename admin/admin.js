// DayHive control page. It only shows what the server returns; every permission check is in the
// "admin" function. Names and e-mails are written with textContent, never as HTML.
'use strict';
const $ = (id) => document.getElementById(id);
const { url, key } = window.DAYHIVE;
const DAY = 86400000;
const STORE = 'dh-control';
let token = '', refresh = '', expires = 0;
let mailReady = true;
let factor = '', pending = '', people = [], me = '', openId = '';
const picked = new Set();

/* ---------- server ---------- */
async function call(path, body, { bearer = token, method = 'POST', step } = {}) {
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (step) headers['x-step'] = step;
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

/* ---------- staying signed in ----------
   The code from the authenticator is asked once per device: the sign-in is kept here and renewed by itself. */
function kept() {
  try { return JSON.parse(localStorage.getItem(STORE) || sessionStorage.getItem(STORE)) || null; } catch { return null; }
}
function use(s) { token = s.token; refresh = s.refresh; expires = s.expires; }
function keep(session, lasting) {
  use({ token: session.access_token, refresh: session.refresh_token, expires: Date.now() + (session.expires_in || 3600) * 1000 });
  const place = lasting ?? !!localStorage.getItem(STORE) ? localStorage : sessionStorage;
  place.setItem(STORE, JSON.stringify({ token, refresh, expires }));
}
const alone = (work) => (navigator.locks ? navigator.locks.request(STORE, work) : work());
async function ready() {
  if (expires - Date.now() > 60000) return;
  // One tab at a time: a sign-in can be renewed only once, and the other tabs then read the new one.
  await alone(async () => {
    const now = kept();
    if (now) use(now);
    if (expires - Date.now() > 60000) return;
    try { keep(await call('/auth/v1/token?grant_type=refresh_token', { refresh_token: refresh }, { bearer: '' })); }
    catch (e) { if (e.status >= 400 && e.status < 500 && e.status !== 429) e.status = 401; throw e; }
  });
}
async function api(body) {
  await ready();
  try { return await call('/functions/v1/admin', body); }
  catch (e) { if (e.status === 403) { e.status = 401; e.why = 'That is not the control login. Use the one you made for this page.'; } throw e; }
}

/* ---------- small helpers ---------- */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v; else if (k in node) node[k] = v; else node.setAttribute(k, v);
  }
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}
// Like replaceChildren, but leaves out the parts that are empty.
const fill = (node, ...kids) => node.replaceChildren(...kids.filter((k) => k !== null && k !== undefined));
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
    if (e.status === 401 && token) leave(e.why || 'Please sign in again.');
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
  return days <= 0 ? `Today at ${new Date(time).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : days === 1 ? 'Yesterday' : days < 30 ? `${days} days ago` : date(time);
}

/* ---------- about a person ---------- */
const left = (p) => (p.trialEnds ? (Date.parse(p.trialEnds) - Date.now()) / DAY : null);
const blocked = (p) => stamp(p.blockedUntil) > Date.now();
const active = (p) => Math.max(stamp(p.lastSeen), stamp(p.lastSignIn));
const FOUND = { tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube', facebook: 'Facebook', friend: 'A friend or family', store: 'Searching the store', other: 'Somewhere else' };
// The country: where RevenueCat last saw the app opened, else the calling code of the phone number.
const LAND = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
const landName = (code) => ({ AE: 'UAE', GB: 'UK', US: 'USA', SA: 'Saudi Arabia', MM: 'Myanmar' })[code] ?? (() => { try { return LAND?.of(code); } catch { return null; } })() ?? code;
const DIAL = Object.fromEntries(('20EG 211SS 212MA 213DZ 216TN 218LY 220GM 221SN 222MR 223ML 224GN 225CI 226BF 227NE 228TG 229BJ 230MU 231LR 232SL 233GH 234NG 235TD 236CF 237CM 238CV 239ST 240GQ 241GA 242CG 243CD 244AO 245GW 248SC 249SD 250RW 251ET 252SO 253DJ 254KE 255TZ 256UG 257BI 258MZ 260ZM 261MG 262RE 263ZW 264NA 265MW 266LS 267BW 268SZ 269KM 27ZA 291ER 297AW 298FO 299GL '
  + '30GR 31NL 32BE 33FR 34ES 350GI 351PT 352LU 353IE 354IS 355AL 356MT 357CY 358FI 359BG 36HU 370LT 371LV 372EE 373MD 374AM 375BY 376AD 377MC 378SM 380UA 381RS 382ME 383XK 385HR 386SI 387BA 389MK 39IT 40RO 41CH 420CZ 421SK 423LI 43AT 44GB 45DK 46SE 47NO 48PL 49DE '
  + '501BZ 502GT 503SV 504HN 505NI 506CR 507PA 509HT 51PE 52MX 53CU 54AR 55BR 56CL 57CO 58VE 591BO 592GY 593EC 595PY 597SR 598UY 60MY 61AU 62ID 63PH 64NZ 65SG 66TH 670TL 673BN 675PG 679FJ 7RU 76KZ 77KZ '
  + '81JP 82KR 84VN 852HK 853MO 855KH 856LA 86CN 880BD 886TW 90TR 91IN 92PK 93AF 94LK 95MM 960MV 961LB 962JO 963SY 964IQ 965KW 966SA 967YE 968OM 970PS 971AE 972IL 973BH 974QA 975BT 976MN 977NP 98IR 992TJ 993TM 994AZ 995GE 996KG 998UZ').split(' ').map((x) => [x.slice(0, -2), x.slice(-2)]));
function dialled(phone) {
  const digits = /^\s*(\+|00)/.test(phone || '') ? phone.replace(/\D/g, '').replace(/^00/, '') : '';
  if (digits[0] === '1') return { code: '', name: 'USA or Canada' };
  for (const k of [3, 2, 1]) { const code = DIAL[digits.slice(0, k)]; if (code) return { code, name: landName(code) }; }
  return null;
}
function country(p) {
  if (p.country) return { code: p.country, name: landName(p.country), from: 'where the app was last opened' };
  const d = dialled(p.phone);
  return d && { ...d, from: 'from the phone number' };
}
const title = (p) => p.name.trim() || p.email.split('@')[0] || 'No name';
const since = (time, days) => time > Date.now() - days * DAY;
const uses = (p, name) => p.platforms.some((x) => x.toLowerCase().startsWith(name));
const pays = (p) => !!p.paid && p.paid.active && !p.paid.test && !p.paid.gift;
const gifted = (p) => !!p.paid?.gift; // premium given from this page
const STORES = { play_store: 'Google Play', app_store: 'the App Store', mac_app_store: 'the App Store', stripe: 'the web' };
function status(p) {
  const days = left(p);
  if (blocked(p)) return ['Blocked', 'bad'];
  if (pays(p)) return [`★ ${p.paid.plan}`, 'paid'];
  if (gifted(p)) return ['★ Premium', 'gift'];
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
    paying: ['Paying', pays],
    gift: ['Premium from you', gifted],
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
  ['Paying', 'access', 'paying', 'g'],
  ['Joined this week', 'joined', 'week', 1],
  ['Active this week', 'activity', 'week', 2],
  ['Ending in 3 days', 'access', 'ending', 3],
  ['Free days ended', 'access', 'ended', 4],
];
let chosen = {};
const ending = (p, none) => { const d = left(p); return d === null || d <= 0 ? none : d; };
const byName = (a, b) => title(a).localeCompare(title(b));
const SORTS = {
  paying: ['Paying first', (a, b) => pays(b) - pays(a) || stamp(b.joined) - stamp(a.joined)],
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
  token = refresh = pending = factor = openId = ''; expires = 0; people = []; picked.clear(); chosen = {}; world = null; reviews = null; shownNew.clear(); clearInterval(reviewTimer); badges();
  localStorage.removeItem(STORE); sessionStorage.removeItem(STORE);
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  document.body.append($('toast'));
  for (const id of ['list', 'tiles', 'pbody', 'aform', 'updated', 'view-stats', 'view-plan']) $(id).textContent = '';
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
    // Before any code: a code signs an account out everywhere else, so only the control login may get there.
    try { await call('/functions/v1/admin', {}, { bearer: pending, step: 'hello' }); } catch (e) {
      call('/auth/v1/logout?scope=local', {}, { bearer: pending }).catch(() => {});
      pending = '';
      if (e.status === 403) throw new Error('This is not the control login. Use the e-mail you made for this page (the one with +control).');
      throw e;
    }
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
    let session;
    try {
      const challenge = await call(`/auth/v1/factors/${factor}/challenge`, {}, { bearer: pending });
      session = await call(`/auth/v1/factors/${factor}/verify`, { challenge_id: challenge.id, code: $('code').value }, { bearer: pending });
    } catch (e) { $('code').value = ''; $('code').focus(); throw e; }
    keep(session, $('remember').checked);
    pending = ''; $('code').value = ''; $('qr').removeAttribute('src'); $('secret').textContent = '';
    await load();
  }).finally(() => (checking = false));
});
// The sixth digit opens the page by itself.
$('code').addEventListener('input', () => { if (/^\d{6}$/.test($('code').value)) $('second').requestSubmit(); });
function signOut() {
  const bearer = token || pending;
  if (bearer) call('/auth/v1/logout?scope=local', {}, { bearer }).catch(() => {});
  leave('You are signed out.', true);
}
// Here the answer matters: it must not say "every device" unless it happened.
const signOutAll = () => busy(async () => {
  await ready();
  await call('/auth/v1/logout?scope=global', {});
  leave('You are signed out on every device.', true);
});
document.querySelector('[data-out]').addEventListener('click', signOut);
$('bye').addEventListener('click', () => {
  const every = el('input', { type: 'checkbox' });
  ask({
    heading: 'Sign out?', text: 'Next time you will need your password and a code again.', yes: 'Sign out',
    fields: [el('label', { class: 'tick' }, every, 'On all my devices (if one was lost)')],
    check() { setTimeout(every.checked ? signOutAll : signOut); },
  });
});

/* ---------- the list ---------- */
async function load() {
  if (!people.length) $('list').replaceChildren(...[1, 2, 3, 4].map(() => el('li', { class: 'ghostrow' })));
  const data = await api({ action: 'list' });
  const known = new Map(people.map((p) => [p.id, p]));
  me = data.me;
  // The control login itself is not a DayHive user.
  people = data.users.filter((p) => p.id !== me);
  mailReady = data.mailReady !== false;
  for (const p of people) { const old = known.get(p.id); p.paid = old?.paid; p.country = old?.country; p.ad = old?.ad; }
  for (const id of [...picked]) if (!people.some((p) => p.id === id)) picked.delete(id);
  doorSay(''); show('app');
  $('updated').textContent = `Updated at ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  draw();
  if (openId && $('person').open) { if (people.some((p) => p.id === openId)) drawPerson(); else $('person').close(); }
  payments(); whereFrom(); // the list does not wait for these
  world = null; promos = null; checkReviews(); checkTasks(); // the menu shows new reviews and due tasks on every page
  if (!['users', 'reviews', 'tasks'].includes(view)) drawView();
}
async function payments() {
  const ids = people.filter((p) => p.lastSignIn).map((p) => p.id);
  let failed = 0;
  try {
    for (let i = 0; i < ids.length; i += 100) {
      const some = ids.slice(i, i + 100), data = await api({ action: 'paid', ids: some });
      failed += data.failed;
      for (const p of people) if (some.includes(p.id) && (data.paid[p.id] || !data.failed)) { p.paid = data.paid[p.id]; p.ad = data.ads?.[p.id] ?? p.ad; }
    }
    $('paynote').textContent = failed ? `${many(failed)} could not be checked just now. Press Refresh to try again.` : 'Checked with RevenueCat just now.';
  } catch { $('paynote').textContent = 'Payments could not be checked just now. Press Refresh to try again.'; }
  if (!people.length) return;
  draw();
  if (view === 'stats' || view === 'mail' || view === 'promos') drawView();
  if (openId && $('person').open) drawPerson();
}
async function whereFrom() {
  const ids = people.map((p) => p.id);
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const data = await api({ action: 'countries', ids: ids.slice(i, i + 200) });
      if (!data.ready) return;
      for (const p of people) if (data.countries[p.id]) p.country = data.countries[p.id];
    }
  } catch { return; } // the phone number still tells some
  draw();
  if (openId && $('person').open) drawPerson();
}
function shown() {
  const words = $('search').value.trim().toLowerCase();
  const tests = Object.entries(chosen).map(([line, id]) => FILTERS[line][1][id][1]);
  return people
    .filter((p) => tests.every((t) => t(p)) && (!words || `${p.name} ${p.email} ${p.phone} ${country(p)?.name ?? ''}`.toLowerCase().includes(words)))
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
    const look = () => `row${pays(p) ? ' gold' : gifted(p) ? ' gift' : ''}${picked.has(p.id) ? ' on' : ''}`;
    const land = country(p);
    const row = el('li', { class: look() }, box,
      el('button', { class: 'open', onclick: () => { openId = p.id; drawPerson(); $('person').showModal(); $('person').scrollTop = 0; } }, face(p),
        el('span', { class: 'who' }, el('b', { dir: 'auto' }, title(p) + (p.id === me ? ' (you)' : '')), el('small', {}, p.email),
          el('small', { class: land ? 'land' : 'land none' }, land?.code ? el('i', { 'aria-hidden': 'true' }, land.code) : null, land?.name ?? 'Country not known')),
        el('span', { class: 'seen' }, active(p) ? `Active ${/^\d+ \w+ \d{4}$/.test(ago(active(p))) ? ago(active(p)) : ago(active(p)).toLowerCase()}` : 'Never active'),
        el('span', { class: `pill ${tone}` }, text), icon('m9 6 6 6-6 6')));
    box.addEventListener('change', () => {
      if (box.checked) picked.add(p.id); else picked.delete(p.id);
      row.className = look(); bar();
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
  fill($('pbody'),
    el('div', { class: pays(p) ? 'top gold' : 'top' }, face(p), el('div', {}, el('h2', { id: 'pname', dir: 'auto' }, title(p)), el('small', {}, p.email)),
      el('button', { class: 'x', 'aria-label': 'Close', onclick: () => $('person').close() }, '✕')),
    paidBox(p),
    pays(p) ? null : el('button', { class: gifted(p) ? 'ghost' : 'premium', onclick: () => askPremium(p) }, gifted(p) ? 'Remove premium' : '★ Make premium'),
    el('div', { class: 'box' },
      el('div', { class: 'line' }, el('span', { class: 'soft' }, 'Free access'), pays(p) || gifted(p) ? null : el('span', { class: `pill ${tone}` }, text)),
      el('div', { class: 'big' }, days === null ? 'No date set' : days > 0 ? `Until ${date(p.trialEnds)}` : `Ended ${date(p.trialEnds)}`),
      el('div', { class: 'chips' }, ...[[7, '+7 days'], [30, '+30 days'], [90, '+90 days'], [365, '+1 year']].map(([n, label]) =>
        el('button', { onclick: () => give([p.id], { days: n }) }, label))),
      el('button', { class: 'ghost', onclick: () => askFree([p.id]) }, 'Other amount or exact date')),
    el('dl', {}, ...fact('Country', country(p) ? `${country(p).name} (${country(p).from})` : 'Not known yet'), ...fact('Phone', p.phone || 'Not given'), ...fact('Joined', date(p.joined)), ...fact('Last active', ago(active(p))),
      ...fact('Last sign-in', ago(stamp(p.lastSignIn))), ...fact('Devices', p.devices ? `${p.devices}${devices ? ` (${devices})` : ''}` : 'None yet'),
      ...fact('E-mail', p.confirmed ? 'Confirmed' : 'Not confirmed yet'),
      ...fact('Heard of us', FOUND[p.foundVia] || 'Not asked'),
      ...(p.source && p.source !== 'google-play' ? fact('Install link', p.source) : []), ...(p.ad ? fact('Came from', `Apple Ads: ${p.ad}`) : [])),
    el('div', { class: 'acts' },
      el('button', { class: 'ghost', onclick: () => askReset([p.id]) }, 'Send password reset'),
      mine ? null : el('button', { class: 'ghost', onclick: () => askBlock([p.id], blocked(p)) }, blocked(p) ? 'Unblock this person' : 'Block this person'),
      mine ? null : el('button', { class: 'danger', onclick: () => askDelete(p) }, 'Delete account')));
}
function paidBox(p) {
  const s = p.paid;
  if (!s) return null;
  if (s.gift) return el('div', { class: 'goldbox plain' }, el('b', {}, '★ Premium from you'), el('span', {}, `Free, with no end date${s.since ? `. Given on ${date(s.since)}` : ''}`));
  const where = STORES[s.store] || 'the store';
  const line = !s.active ? `Ended ${date(s.until)}` : !s.until ? 'Never ends' : s.renews ? `Renews on ${date(s.until)}` : `Cancelled. Works until ${date(s.until)}`;
  return el('div', { class: pays(p) ? 'goldbox' : 'goldbox plain' }, el('b', {}, s.test ? `Test purchase: ${s.plan}` : s.active ? `★ ${s.plan} member` : `Paid before: ${s.plan}`),
    el('span', {}, line), el('span', {}, `Bought on ${where}${s.since ? `, ${date(s.since)}` : ''}`));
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
function askPremium(p) {
  const give = !gifted(p);
  // RevenueCat knows people by their sign-in, and the list only checks those.
  if (give && !p.lastSignIn) return toast('They need to sign in to DayHive once first.', true);
  ask({
    heading: give ? `Make ${title(p)} premium?` : `Remove premium from ${title(p)}?`, yes: give ? 'Make premium' : 'Remove', danger: !give,
    text: give ? 'They get everything in DayHive, free, until you remove it. Nothing is charged.' : 'They go back to their free days. If those have ended, DayHive will ask them to subscribe. Their data is kept.',
    check() { act({ action: 'premium', ids: [p.id], give }, give ? `${title(p)} is now premium` : 'Premium removed'); },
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

/* ---------- the side menu and its pages ---------- */
const VIEWS = { tasks: 'Tasks', users: 'Users', mail: 'Follow up', stats: 'Statistics', promos: 'Promotions', reviews: 'Reviews', plan: 'Posting plan' };
let view = 'users', world = null, tab = 'next';
const small = matchMedia('(max-width: 900px)');
function menu(open) { $('app').classList.toggle('shut', !open); $('menu').setAttribute('aria-expanded', String(open)); }
$('menu').addEventListener('click', () => menu($('app').classList.contains('shut')));
$('veil').addEventListener('click', () => menu(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && small.matches) menu(false); });
small.addEventListener('change', () => menu(!small.matches));
for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => { location.hash = b.dataset.go; if (small.matches) menu(false); });
function openView() {
  const want = location.hash.slice(1);
  view = VIEWS[want] ? want : 'users';
  for (const id of Object.keys(VIEWS)) $(`view-${id}`).hidden = id !== view;
  for (const b of document.querySelectorAll('[data-go]')) { if (b.dataset.go === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  badges();
  $('bulk').classList.toggle('away', view !== 'users');
  scrollTo(0, 0);
  if (view !== 'users' && token && !$('app').hidden && (people.length || view === 'reviews' || view === 'tasks')) drawView();
}
addEventListener('hashchange', openView);
async function drawView() {
  const box = $(`view-${view}`), now = view;
  if (view === 'reviews') return drawReviews(box);
  if (view === 'tasks') return tasks ? drawTasks(box) : checkTasks();
  if (view === 'mail') return drawMail(box);
  if (!world) {
    if (!box.childElementCount) box.replaceChildren(el('h1', {}, VIEWS[view]), ...[1, 2, 3].map(() => el('div', { class: 'ghostrow' })));
    try { world = await api({ action: 'content' }); } catch (e) {
      if (e.status === 401) return leave(e.why || 'Please sign in again.');
      return box.replaceChildren(el('h1', {}, VIEWS[view]), el('p', { class: 'empty' }, 'This could not be loaded. Press Refresh to try again.'));
    }
  }
  if (now !== view) return;
  if (view === 'stats') { drawStats(box); if (reportAge() > 2 * 60000) refreshStats(); } else if (view === 'plan') drawPlan(box); else if (view === 'promos') loadPromos(box);
}

/* ---------- statistics ---------- */
const n = (v) => (v === null || v === undefined ? '–' : Number(v).toLocaleString('en'));
const short = (v) => (v === null || v === undefined ? '–' : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(v));
const sum = (list, f) => list.reduce((a, x) => a + (f(x) || 0), 0);
const shortDay = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const agoMs = (ms) => (ms < 60000 ? 'just now' : ms < 3600000 ? `${Math.round(ms / 60000)} min ago` : ms < 86400000 ? `${Math.round(ms / 3600000)} h ago` : `${Math.round(ms / 86400000)} days ago`);
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) { const node = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v); node.append(...kids); return node; }
// A small trend line for the number tiles: the shape only, the number above it says the value.
function spark(values) {
  if (values.length < 2) return null;
  const top = Math.max(1, ...values), w = 120, h = 34, x = (i) => (i / (values.length - 1)) * w, y = (v) => h - 3 - (v / top) * (h - 8);
  const line = values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return svg('svg', { class: 'spark', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' },
    svg('polygon', { points: `0,${h} ${line} ${w},${h}` }), svg('polyline', { points: line }),
    svg('circle', { cx: x(values.length - 1), cy: y(values.at(-1)), r: 3.2 }));
}
// rows: [label, value, full text]; the highest and the newest bar carry their number, every bar its tooltip.
function bars(rows, every = 1, tone = '') {
  const top = Math.max(1, ...rows.map((r) => r[1])), peak = rows.findIndex((r) => r[1] === top);
  return [el('div', { class: `bars ${tone}`, role: 'img', 'aria-label': rows.map((r) => r[2]).join('; ') }, ...rows.map(([, value, text], i) => {
    const bar = el('i');
    bar.style.height = `${Math.max(value ? 3 : 0, (value / top) * 82)}%`;
    return el('div', { title: text }, value && (i === peak || i === rows.length - 1) ? short(value) : '', bar);
  })), el('div', { class: 'days', 'aria-hidden': 'true' }, ...rows.map(([label], i) => el('span', {}, (rows.length - 1 - i) % every ? '' : label)))];
}
const table = (head, rows) => el('table', {}, el('thead', {}, el('tr', {}, ...head.map((h) => el('th', {}, h)))), el('tbody', {}, ...rows.map((r) => el('tr', {}, ...r.map((c) => el('td', {}, c))))));
let landsOpen = false; // the full list of countries on Statistics
const panel = (name, note, ...kids) => el('section', { class: 'panel' }, el('h2', {}, name), note ? el('p', { class: 'soft' }, note) : null, ...kids);
const SOCIAL = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok' };
// Each platform keeps its own colour everywhere on this page; charts also name them, so colour is never the only key.
// Stacked in this order so that neighbours differ in lightness as well as hue.
const BRAND = { instagram: '#c13584', youtube: '#e0262f', tiktok: '#0d9488', facebook: '#1877f2' };
const STACK = ['instagram', 'youtube', 'tiktok', 'facebook'];
const GLYPH = { youtube: '▶', instagram: '◎', facebook: 'f', tiktok: '♪' };
const legend = (keys) => el('div', { class: 'legend' }, ...keys.map((k) => el('span', {}, el('i', { style: `background:${BRAND[k]}` }), SOCIAL[k])));

// The numbers are read again when Statistics opens and every 5 minutes while it stays open (the function itself
// skips a read made less than 2 minutes ago, and a timer reads them every 15 minutes anyway).
let statsBusy = false, statsNote = '';
async function refreshStats() {
  if (statsBusy || !token) return;
  statsBusy = true;
  if (view === 'stats' && world) drawStats($('view-stats'));
  try {
    const fresh = await api({ action: 'stats-refresh' });
    const why = fresh.refresh?.reason;
    world = fresh;
    statsNote = why === 'not-connected' ? 'Automatic reading is not switched on yet, so these are the numbers from this morning.' : why === 'failed' ? 'The numbers could not be read again just now. These are the last ones.' : '';
  } catch (e) {
    statsBusy = false;
    if (e.status === 401) return leave(e.why || 'Please sign in again.');
    statsNote = 'The numbers could not be read again just now. These are the last ones.';
  }
  statsBusy = false;
  if (view === 'stats' && world) drawStats($('view-stats'));
}
const reportAge = () => (world?.report ? Date.now() - Date.parse(world.report.createdAt) : Infinity);
setInterval(() => {
  if (view !== 'stats' || !world || document.hidden || $('app').hidden) return;
  if (reportAge() > 5 * 60000) refreshStats(); else { const t = $('stats-age'); if (t && !statsBusy) t.textContent = `Updated ${agoMs(reportAge())}`; }
}, 30000);

function drawStats(box) {
  const r = world.report, days = world.days ?? [], platforms = Object.keys(SOCIAL).filter((k) => r?.platforms?.[k]);
  const play = r?.play?.daily ?? [], apple = r?.apple?.daily ?? [], checked = people.some((p) => p.paid !== undefined) || $('paynote').textContent;
  // Every list goes from the highest number to the lowest.
  platforms.sort((a, b) => (r.platforms[b].viewsTotal || 0) - (r.platforms[a].viewsTotal || 0));
  const monday = new Date(); monday.setHours(0, 0, 0, 0); monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const weeks = [7, 6, 5, 4, 3, 2, 1, 0].map((back) => {
    const from = new Date(monday), to = new Date(monday);
    from.setDate(from.getDate() - back * 7); to.setDate(to.getDate() - back * 7 + 7);
    const count = people.filter((p) => stamp(p.joined) >= +from && stamp(p.joined) < +to).length;
    return [shortDay(from), count, `Week of ${shortDay(from)}: ${count} new`];
  });
  // New views per platform per day, from the totals kept each day (a day without a platform counts as none).
  const gain = (k, i) => { const a = days[i]?.p?.[k]?.[1], b = days[i + 1]?.p?.[k]?.[1]; return a == null || b == null ? 0 : Math.max(0, b - a); };
  const daily = days.slice(1).map((d, i) => ({ d: d.d, by: Object.fromEntries(STACK.map((k) => [k, gain(k, i)])) })).slice(-14);
  const dayTotal = (x) => sum(STACK, (k) => x.by[k]);
  const downloads = new Map();
  for (const d of [...play, ...apple]) downloads.set(d.d, (downloads.get(d.d) ?? 0) + (d.n || 0));
  const dl = [...downloads.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
  const seen = (v) => sum(Object.keys(SOCIAL), (k) => v[k]?.v);
  const best = [...(r?.videos ?? [])].sort((a, b) => seen(b) - seen(a)).slice(0, 6);
  const views = sum(platforms, (k) => r.platforms[k].viewsTotal), activeNow = people.filter((p) => since(active(p), 7)).length;

  const age = reportAge();
  const status = el('div', { class: 'livebar' },
    el('span', { class: `live ${statsBusy ? 'busy' : age < 20 * 60000 ? 'on' : ''}`, id: 'stats-age', role: 'status' },
      statsBusy ? 'Reading the latest numbers…' : r ? `Updated ${agoMs(age)}` : 'Not read yet'),
    el('button', { class: 'ghost slim', disabled: statsBusy, onclick: () => refreshStats() }, icon('M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.75 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4z'), 'Read again'),
    statsNote ? el('span', { class: 'soft' }, statsNote) : null);

  const kpi = (tone, value, label, extra) => el('div', { class: `kpi ${tone}` }, el('span', {}, label), el('b', {}, value), extra ?? null);
  const kpis = el('div', { class: 'kpis' },
    kpi('k-users', n(people.length), 'Users', spark(weeks.map((w) => w[1]))),
    kpi('k-active', n(activeNow), 'Active this week', el('small', {}, people.length ? `${Math.round((activeNow / people.length) * 100)}% of all users` : '')),
    kpi('k-paying', checked ? n(people.filter(pays).length) : '…', 'Paying', el('small', {}, 'Test and gift plans left out')),
    kpi('k-views', r ? short(views) : '–', 'Video views', spark(daily.map(dayTotal))),
    kpi('k-downloads', r ? n(sum(play, (d) => d.n) + sum(apple, (d) => d.n)) : '–', 'App downloads', spark(dl.map((d) => d[1]))));

  const platformCards = platforms.length ? el('div', { class: 'plats' }, ...platforms.map((k) => {
    const p = r.platforms[k], share = views ? p.viewsTotal / views : 0, mine = daily.map((x) => [shortDay(x.d), x.by[k], `${shortDay(x.d)}: ${n(x.by[k])} new views on ${SOCIAL[k]}`]);
    return el('article', { class: 'plat', style: `--b:${BRAND[k]}` },
      el('div', { class: 'chead' }, el('i', { class: 'mark', 'aria-hidden': 'true' }, GLYPH[k]), el('h3', {}, SOCIAL[k]), el('span', { class: 'share' }, `${Math.round(share * 100)}% of views`)),
      el('b', { class: 'big' }, n(p.viewsTotal)), el('span', { class: 'soft' }, 'views'),
      el('div', { class: 'meter', role: 'img', 'aria-label': `${Math.round(share * 100)}% of all views` }, el('i', { style: `width:${Math.max(2, share * 100)}%` })),
      el('dl', {}, el('div', {}, el('dt', {}, 'Followers'), el('dd', {}, n(p.followers))), el('div', {}, el('dt', {}, 'Videos'), el('dd', {}, n(p.posts))),
        el('div', {}, el('dt', {}, '14 days'), el('dd', {}, n(sum(mine, (m) => m[1]))))),
      mine.length ? el('div', { class: 'mini' }, ...bars(mine, 99, 'brand')) : null);
  })) : null;

  const top = Math.max(1, ...daily.map(dayTotal)), peak = daily.findIndex((x) => dayTotal(x) === top);
  const stacked = daily.length ? panel('New video views each day', 'All platforms, the last 14 days', legend(STACK.filter((k) => platforms.includes(k))),
    el('div', { class: 'stack', role: 'img', 'aria-label': daily.map((x) => `${shortDay(x.d)}: ${n(dayTotal(x))} new views`).join('; ') }, ...daily.map((x, i) => {
      const t = dayTotal(x), col = el('div', { title: [`${shortDay(x.d)}: ${n(t)} new views`, ...STACK.filter((k) => x.by[k]).map((k) => `${SOCIAL[k]} ${n(x.by[k])}`)].join('\n') });
      col.append(i === peak || i === daily.length - 1 ? el('small', {}, t ? short(t) : '') : el('small', {}, ''));
      const tower = el('div', { class: 'tower' });
      tower.style.height = `${(t / top) * 86}%`;
      for (const k of [...STACK].reverse()) if (x.by[k]) { const seg = el('i'); seg.style.cssText = `flex:${x.by[k]};background:${BRAND[k]}`; tower.append(seg); }
      col.append(tower);
      return col;
    })), el('div', { class: 'days', 'aria-hidden': 'true' }, ...daily.map((x, i) => el('span', {}, (daily.length - 1 - i) % 3 ? '' : shortDay(x.d))))) : null;

  const store = (name, cls, data, info, late) => el('article', { class: `store ${cls}` },
    el('div', { class: 'chead' }, el('h3', {}, name), el('span', { class: 'rating' }, info?.rating ? `★ ${Number(info.rating).toFixed(1)}` : 'No ratings yet')),
    el('b', { class: 'big' }, n(sum(data, (d) => d.n))), el('span', { class: 'soft' }, 'downloads'),
    data.length ? el('div', { class: 'mini' }, ...bars(data.slice(-14).map((d) => [shortDay(d.d), d.n || 0, `${shortDay(d.d)}: ${n(d.n || 0)} downloads`]), 99, 'brand')) : null,
    el('p', { class: 'soft fine' }, info?.upTo ? `Counted until ${shortDay(info.upTo)}. ${late}` : 'No numbers yet.'));
  const stores = r ? el('section', { class: 'panel wide' }, el('h2', {}, 'App stores'), el('div', { class: 'stores' },
    store('Google Play', 'gp', play, r.play, 'Google shares these 3 to 5 days late.'),
    store('App Store', 'as', apple, r.apple, 'Apple shares these a day or two late.'))) : null;

  const watched = best.length ? panel('Most watched videos', 'All platforms together', legend(STACK.filter((k) => platforms.includes(k))),
    el('ol', { class: 'topvids' }, ...best.map((v, rank) => {
      const total = seen(v), first = seen(best[0]) || 1, split = el('div', { class: 'split', role: 'img', 'aria-label': STACK.filter((k) => v[k]?.v).map((k) => `${SOCIAL[k]} ${n(v[k].v)}`).join(', '), style: `width:${Math.max(8, (total / first) * 100)}%` });
      for (const k of STACK) if (v[k]?.v) { const seg = el('i', { title: `${SOCIAL[k]}: ${n(v[k].v)}` }); seg.style.cssText = `flex:${v[k].v};background:${BRAND[k]}`; split.append(seg); }
      return el('li', {}, el('div', { class: 'thumb' }, el('img', { src: `${world.media}/thumbs/${v.id}.jpg`, alt: '', loading: 'lazy', width: 135, height: 240 }), el('span', { class: 'rank' }, String(rank + 1))),
        el('span', { class: 'vname', dir: 'auto', title: `${v.n}. ${v.name}` }, `${v.n}. ${v.name}`), el('b', {}, `${short(total)} views`), split);
    }))) : null;
  if (watched) watched.classList.add('wide');

  const deviceRows = [['Android', 'android', '#16a34a'], ['iPhone', 'ios', '#6366f1'], ['Windows', 'windows', '#0284c7']].map(([name, id, c]) => [name, people.filter((p) => uses(p, id)).length, c]).sort((a, b) => b[1] - a[1]);
  const most = Math.max(1, ...deviceRows.map((d) => d[1]));
  const devices = panel('Devices', 'Users who opened DayHive on each', el('div', { class: 'hbars' }, ...deviceRows.map(([name, count, c]) =>
    el('div', {}, el('span', {}, name), el('div', { class: 'track' }, el('i', { style: `width:${Math.max(count ? 3 : 0, (count / most) * 100)}%;background:${c}` })), el('b', {}, n(count))))));

  // Where downloads come from: both stores' country counts (each store reports the country of the store account).
  const STORE = [['play', 'Google Play', '#01875f'], ['apple', 'App Store', '#0a6cff']];
  const lands = new Map();
  for (const [id] of STORE) for (const [c, k] of Object.entries(r?.[id]?.countries ?? {})) {
    const code = String(c).toUpperCase(), row = lands.get(code) ?? { code, play: 0, apple: 0 };
    row[id] += Number(k) || 0; lands.set(code, row);
  }
  const allLands = [...lands.values()].filter((x) => x.play + x.apple).sort((a, b) => b.play + b.apple - (a.play + a.apple) || a.code.localeCompare(b.code));
  const fold = allLands.length > 8, rest = fold ? allLands.slice(7) : [];
  const landRows = fold ? [...allLands.slice(0, 7), { code: '', other: rest.length, play: sum(rest, (x) => x.play), apple: sum(rest, (x) => x.apple) }, ...rest] : allLands;
  const landTop = Math.max(1, ...landRows.map((x) => x.play + x.apple)), landAll = sum(allLands, (x) => x.play + x.apple);
  const countries = r ? panel('Countries', 'Where the downloads come from, both stores', el('div', { class: 'legend' }, ...STORE.map(([, name, c]) => el('span', {}, el('i', { style: `background:${c}` }), name))),
    landRows.length ? el('div', { class: 'lands' }, ...landRows.map((x, i) => {
      const total = x.play + x.apple, name = x.code ? landName(x.code) : `${x.other} others`;
      const track = el('div', { class: 'track', role: 'img', 'aria-label': `${name}: ${STORE.filter(([id]) => x[id]).map(([id, s]) => `${s} ${x[id]}`).join(', ')}` });
      const fillBar = el('div', { class: 'fill' }); fillBar.style.width = `${Math.max(4, (total / landTop) * 100)}%`;
      for (const [id, s, c] of STORE) if (x[id]) { const seg = el('i', { title: `${s}: ${n(x[id])}` }); seg.style.cssText = `flex:${x[id]};background:${c}`; fillBar.append(seg); }
      track.append(fillBar);
      const parts = [el('span', { class: 'flag', 'aria-hidden': 'true' }, x.code || '…'), el('span', { class: 'cname', title: name }, name), track,
        el('b', {}, n(total)), el('small', {}, `${Math.round((total / landAll) * 100)}%`)];
      if (x.code) return el('div', { class: fold && i > 7 ? 'more-land' : '', hidden: fold && i > 7 && !landsOpen }, ...parts);
      return el('button', { type: 'button', class: 'others', 'aria-expanded': String(landsOpen), onclick: (e) => {
        landsOpen = !landsOpen;
        e.currentTarget.setAttribute('aria-expanded', String(landsOpen));
        for (const row of e.currentTarget.parentNode.querySelectorAll('.more-land')) row.hidden = !landsOpen;
      } }, ...parts);
    })) : el('p', { class: 'empty' }, 'No downloads counted yet.'),
    el('p', { class: 'soft fine' }, 'The country of the person’s store account. Same delay as the store numbers.')) : null;

  fill(box, el('h1', {}, 'Statistics'), status, kpis, platformCards,
    el('div', { class: 'grid' }, watched, stores, panel('New users each week', 'Each bar is a week, starting on Monday', ...bars(weeks, 1, 'grape')), devices, stacked, countries),
    el('a', { class: 'more', href: 'https://claude.ai/artifact/UPHwJVc2qteChJKhaJMJTq', target: '_blank', rel: 'noopener noreferrer' }, 'Open the detailed statistics page ↗'));
}

/* ---------- posting plan ---------- */
const STATES = { posted: ['Posted', 'good'], scheduled: ['Scheduled', 'warn'], stopped: ['Stopped', 'bad'], missed: ['Missed', 'bad'], none: ['Not scheduled', ''] };
const dubai = (t, options) => new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Dubai', ...options });
const slot = (t) => (t ? dubai(t, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'No date');
function drawPlan(box) {
  if (!world.plan) return box.replaceChildren(el('h1', {}, 'Posting plan'), el('p', { class: 'empty' }, 'The plan could not be read just now. Press Refresh to try again.'));
  const by = (a, b) => stamp(a.at) - stamp(b.at);
  const coming = world.plan.filter((p) => p.state !== 'posted' && stamp(p.at) > Date.now()).sort(by), next = coming.find((p) => p.state === 'scheduled');
  const past = world.plan.filter((p) => p.state === 'posted').sort((a, b) => by(b, a));
  const groups = { next: ['Coming up', coming], past: ['Posted', past], all: ['All', [...world.plan].sort((a, b) => a.n - b.n)] };
  const last = coming.filter((p) => p.state === 'scheduled').at(-1);
  fill(box, el('h1', {}, 'Posting plan'),
    el('p', { class: 'soft' }, last ? `Posts are scheduled until ${dubai(last.at, { day: 'numeric', month: 'long' })}. Times are Dubai time.` : 'Nothing is scheduled right now.'),
    el('div', { class: 'tabs' }, ...Object.entries(groups).map(([id, [label, list]]) => el('button', { 'aria-pressed': String(tab === id), onclick: () => { tab = id; drawPlan(box); } }, `${label} (${list.length})`))),
    el('ul', { class: 'posts' }, ...groups[tab][1].map((p) => {
      const picture = el('img', { src: `${world.media}/thumbs/${p.id}.jpg`, alt: '', loading: 'lazy', width: 78, height: 112 });
      const [text, tone] = STATES[p.state];
      return el('li', {}, el('button', { class: p === next ? 'post next' : 'post', onclick: () => drawPost(p) }, picture,
        el('div', {}, el('small', {}, slot(p.at)), el('b', { dir: 'auto' }, `${p.n}. ${p.name}`), el('span', { class: `pill ${tone}` }, p === next ? 'Next' : text))));
    })),
    groups[tab][1].length ? null : el('p', { class: 'empty' }, 'Nothing here.'),
    el('a', { class: 'more', href: 'https://claude.ai/artifact/XJehXgXWqkmMMTYJyZLm2K', target: '_blank', rel: 'noopener noreferrer' }, 'Approve or change posts ↗'));
}
function drawPost(p) {
  openId = '';
  const [text, tone] = STATES[p.state], words = [p.caption, p.link, p.hashtags].filter(Boolean).join('\n\n');
  const on = Object.entries(SOCIAL).filter(([k]) => p.on[k]).map(([, name]) => name).join(', ');
  fill($('pbody'),
    el('div', { class: 'line head' }, el('div', {}, el('h2', { id: 'pname', dir: 'auto' }, `${p.n}. ${p.name}`), el('small', {}, slot(p.at))),
      el('button', { class: 'x', 'aria-label': 'Close', onclick: () => $('person').close() }, '✕')),
    el('video', { src: `${world.media}/queue/${p.id}.mp4`, poster: `${world.media}/thumbs-hd/${p.id}.jpg`, controls: true, preload: 'none', playsInline: true }),
    el('div', {}, el('span', { class: `pill ${tone}` }, text)),
    on ? el('p', {}, `On ${on}`) : null,
    el('div', { class: 'box' }, el('p', { class: 'cap', dir: 'auto' }, words),
      el('button', { class: 'ghost', onclick: () => navigator.clipboard.writeText(words).then(() => toast('Copied'), () => toast('Could not copy', true)) }, 'Copy the text')));
  $('person').showModal(); $('person').scrollTop = 0;
}
$('person').addEventListener('close', () => { openId = ''; $('pbody').replaceChildren(); document.body.append($('toast')); });

/* ---------- paid promotions ----------
   Nothing is typed in by hand: Instagram's cost comes from Meta's receipts, the rest from the statistics and the accounts. */
const ADS = { tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', apple: 'Apple Ads' };
const PEG = 3.6725; // dirhams in a dollar (fixed rate)
let promos = null;
const aed = (p, v) => (v === null ? null : p.currency === 'USD' ? v * PEG : v);
const money = (v) => (v === null ? '–' : `AED ${v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const own = (p, v) => (v === null ? '–' : `${p.currency === 'USD' ? '$' : 'AED '}${v.toLocaleString('en', { maximumFractionDigits: 2 })}`);
const dubaiDay = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });
const plusDays = (d, k) => new Date(Date.parse(d) + k * DAY).toISOString().slice(0, 10);
const lastDay = (p) => plusDays(p.start, p.days - 1);
// Planned until the owner says it has started: a date alone does not start an ad.
const promoState = (p) => { const now = dubaiDay(Date.now()); return !p.on || now < p.start ? 'planned' : now > lastDay(p) ? 'ended' : 'running'; };
const filmViews = (p) => world.report?.videos?.find((v) => v.id === p.post)?.[p.platform]?.v ?? null;
const middle = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : null);
// People who joined while it ran, or in the three days after.
const joinedFor = (p) => people.filter((x) => { const d = dubaiDay(stamp(x.joined)); return d >= p.start && d <= plusDays(lastDay(p), 3); });
const fromLink = (p) => (p.tag ? people.filter((x) => x.source?.split(' / ')[1] === p.tag) : []);
async function loadPromos(box) {
  if (!promos) {
    try { ({ promos } = await api({ action: 'promos' })); } catch (e) {
      if (e.status === 401) return leave(e.why || 'Please sign in again.');
      if (view === 'promos') box.replaceChildren(el('h1', {}, 'Promotions'), el('p', { class: 'empty' }, 'The promotions could not be loaded. Press Refresh to try again.'));
      return;
    }
  }
  if (view === 'promos') drawPromos(box);
}
async function changePromo(body, done) {
  try { ({ promos } = await api({ action: 'promo', ...body })); toast(done); } catch (e) {
    if (e.status === 401) return leave(e.why || 'Please sign in again.');
    toast(e.message, true);
  }
  if (view === 'promos') drawPromos($('view-promos'));
}
// A TikTok film seen far more often than the others was promoted: TikTok tells nobody else, so it is read from the views.
function seenPromos() {
  const listed = new Set(promos.filter((p) => p.platform === 'tiktok').map((p) => p.post)), films = (world.report?.videos || []).filter((v) => v.tiktok?.v);
  const usual = middle(films.filter((v) => !listed.has(v.id)).map((v) => v.tiktok.v));
  return films.filter((v) => !listed.has(v.id) && v.tiktok.v >= 5000 && v.tiktok.v >= usual * 20).map((v) => ({
    id: `seen-${v.id}`, seen: true, platform: 'tiktok', post: v.id, name: v.name, on: true, start: dubaiDay(stamp(v.tiktok.at) || Date.now()), days: 1, currency: 'AED', tag: '', note: '', budget: null, spent: null, views: null, visits: null, installs: null, followers: null,
  }));
}
// How often people saw it: Meta's own count for Instagram, the film's views on TikTok.
const reached = (p) => (p.platform === 'instagram' ? p.views : p.platform === 'apple' ? null : filmViews(p));
function promoCard(p, usual) {
  const state = promoState(p), live = filmViews(p), cost = aed(p, p.spent), fact = (name, value, note) => el('div', {}, el('dt', {}, name), el('dd', {}, value, note ? el('small', {}, note) : null));
  const facts = [], saw = reached(p);
  if (state !== 'planned') {
    if (p.platform === 'apple') {
      const got = world.report?.apple, came = people.filter((x) => x.ad).length;
      facts.push(fact('Budget', own(p, p.budget), 'the spending is only shown in Apple Ads'));
      if (got?.connected) facts.push(fact('App Store downloads', n(sum(got.daily.filter((d) => d.d >= p.start && d.d <= lastDay(p)), (d) => d.n)), `all sources, to ${shortDay(got.upTo)}`));
      if (came) facts.push(fact('Accounts from the ad', n(came), 'reported by Apple'));
    } else {
      facts.push(fact('Spent', p.spent === null ? 'Not shared' : own(p, p.spent), p.receipt ? 'tax included' : p.spent === null ? 'TikTok shows it only in its app' : ''));
      if (saw !== null) facts.push(fact(p.platform === 'instagram' ? 'Times the ad was shown' : 'Film views', n(saw), p.platform === 'instagram' ? '' : usual ? `a usual film: ${n(usual)}` : 'paid and free'));
      if (cost !== null && saw) facts.push(fact('Cost of 1,000 views', money(cost / saw * 1000)));
      if (p.platform === 'instagram' && live !== null) facts.push(fact('Free views', n(live), 'without the ad'));
      if (p.tag) { const link = fromLink(p); facts.push(fact('Came by the link', n(link.length), `Android only${link.some(pays) ? `, ${link.filter(pays).length} paying` : ''}`)); }
      if (!p.seen && !p.receipt) facts.push(fact(`Said "${ADS[p.platform]}"`, n(joinedFor(p).filter((x) => x.foundVia === p.platform).length), 'new accounts'));
    }
  }
  const head = p.post ? el('img', { src: `${world.media}/thumbs/${p.post}.jpg`, alt: '', loading: 'lazy', width: 78, height: 112 }) : el('span', { class: `adface ${p.platform}`, 'aria-hidden': 'true' }, ADS[p.platform][0]);
  const last = lastDay(p), when = p.seen ? `posted ${shortDay(p.start)}` : p.start === last ? shortDay(p.start) : `${shortDay(p.start)} to ${shortDay(last)}`;
  const note = p.seen ? 'Found by its views: far more than any film without an ad' : p.receipt ? `From Meta's receipts, to ${shortDay(p.receipt)}` : p.note;
  const [label, tone] = p.receipt || p.seen ? ['Paid', 'good'] : { planned: ['Planned', 'warn'], running: ['Running', 'good'], ended: ['Ended', ''] }[state];
  return el('li', { class: `promo ${p.platform}` }, el('div', { class: 'promohead' }, head, el('div', {},
      el('small', {}, `${ADS[p.platform]} · ${when}`), el('b', { dir: 'auto' }, p.name), el('span', { class: `pill ${tone}` }, label),
      note || state === 'planned' ? el('small', {}, [note, state === 'planned' && p.budget !== null ? `Budget ${own(p, p.budget)}` : ''].filter(Boolean).join(' · ')) : null)),
    facts.length ? el('dl', { class: 'facts' }, ...facts) : null,
    p.tag && state !== 'ended' ? copyButton(`https://dayhive.online/get/?c=${p.tag}`) : null,
    state === 'planned' ? el('div', { class: 'two' }, el('button', { class: 'ghost', onclick: () => editPromo(p) }, 'Edit'), el('button', { onclick: () => changePromo({ do: 'save', ...p, on: true, start: dubaiDay(Date.now()) }, 'Marked as started today') }, 'It has started')) : null);
}
function drawPromos(box) {
  const all = [...promos, ...seenPromos()], begun = all.filter((p) => promoState(p) !== 'planned'), order = { running: 0, ended: 1, planned: 2 };
  const sorted = [...all].sort((a, b) => order[promoState(a)] - order[promoState(b)] || (promoState(a) === 'planned' ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start)));
  const usual = (pf) => { const paid = new Set(begun.filter((p) => p.platform === pf).map((p) => p.post)); return middle((world.report?.videos || []).filter((v) => v[pf] && !paid.has(v.id)).map((v) => v[pf].v ?? 0)); };
  const known = begun.filter((p) => p.spent !== null), spent = sum(known, (p) => aed(p, p.spent)), from = begun.map((p) => p.start).sort()[0];
  const saw = begun.filter((p) => reached(p)), priced = saw.filter((p) => p.spent !== null);
  const tile = (tone, name, value, note) => el('div', { class: `kpi ${tone}` }, el('span', {}, name), el('b', {}, value), el('small', {}, note));
  const wait = begun.length - known.length, lastDays = Array.from({ length: 14 }, (_, i) => plusDays(dubaiDay(Date.now()), i - 13));
  const since = from ? people.filter((x) => dubaiDay(stamp(x.joined)) >= from) : [];
  const row = (d, v, what) => [String(+d.slice(8)), v, `${shortDay(d)}: ${n(v)} ${what}`];
  const joined = lastDays.map((d) => row(d, people.filter((x) => dubaiDay(stamp(x.joined)) === d).length, 'new accounts'));
  const store = (world.report?.apple?.daily || []).slice(-14).map((d) => row(d.d, d.n, 'downloads'));
  const totals = (world.days || []).filter((d) => d.p?.tiktok), gained = totals.slice(1).map((d, i) => row(d.d, Math.max(0, d.p.tiktok[1] - totals[i].p.tiktok[1]), 'views')).slice(-14);
  const ads = from ? `The first ad started on ${shortDay(from)}` : '';
  // One line per platform, so that they can be compared.
  const sums = Object.keys(ADS).map((pf) => { const mine = begun.filter((p) => p.platform === pf), paid = mine.filter((p) => p.spent !== null); return [pf, mine.length, paid.length ? sum(paid, (p) => aed(p, p.spent)) : null, mine.length - paid.length, sum(mine, (p) => reached(p) || 0)]; }).filter((x) => x[1]);
  fill(box, el('h1', {}, 'Promotions'),
    el('p', { class: 'soft' }, 'Every paid ad, filled in for you. Instagram comes from Meta\'s receipts. TikTok and Apple Ads show what you spent only in their own apps, so those ads are measured by views, downloads and new accounts.'),
    el('div', { class: 'kpis four' },
      tile('k-active', 'Known spending', known.length ? money(spent) : '–', wait ? `${wait} ${wait === 1 ? 'ad does' : 'ads do'} not share the cost` : `about $${(spent / PEG).toFixed(2)}`),
      tile('k-views', 'Views on paid films', n(sum(saw, reached)), priced.length ? `${money(sum(priced, (p) => aed(p, p.spent)) / sum(priced, reached) * 1000)} for 1,000, where the cost is known` : ''),
      tile('k-users', 'New accounts', n(since.length), from ? `from all sources since ${shortDay(from)}` : ''),
      tile('k-paying', 'Now paying', n(since.filter(pays).length), 'of those new accounts')),
    sums.length ? panel('By platform', '', el('ul', { class: 'adsums' }, ...sums.map(([pf, count, cost, unknown, views]) => el('li', {}, el('b', {}, ADS[pf]), el('span', {}, `${count} ${count === 1 ? 'ad' : 'ads'}`),
      el('span', {}, cost === null ? 'Cost not shared' : `${money(cost)}${unknown ? ` + ${unknown} not shared` : ''}`), el('span', {}, views ? `${n(views)} views` : 'Views not shared'))))) : null,
    el('ul', { class: 'promos' }, ...sorted.map((p) => promoCard(p, usual(p.platform)))),
    el('div', { class: 'grid' },
      panel('New accounts each day', ads, ...bars(joined, 2)),
      gained.length ? panel('TikTok views gained each day', ads, ...bars(gained, 2)) : null,
      store.length ? panel('App Store downloads each day', `${ads}. Apple's figures are a day or two late`, ...bars(store, 2)) : null),
    el('a', { class: 'more', href: 'https://app-ads.apple.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Open Apple Ads ↗'));
}
function editPromo(p) {
  const made = { platform: 'tiktok', post: null, name: '', on: false, start: dubaiDay(Date.now()), days: 2, currency: 'AED', tag: '', note: '', budget: null, spent: null, views: null, visits: null, installs: null, followers: null, ...p };
  const pick = (options, value) => { const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v }, t))); s.value = value; return s; };
  const figure = (v) => el('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', value: v ?? '' });
  const films = [...(world.plan || [])].sort((a, b) => b.n - a.n);
  const f = {
    platform: pick(Object.entries(ADS), made.platform), post: pick([['', 'No film'], ...films.map((x) => [x.id, `${x.n}. ${x.name}`])], made.post || ''),
    name: el('input', { type: 'text', maxLength: 120, value: made.name, dir: 'auto' }), start: el('input', { type: 'date', value: made.start }), days: el('input', { type: 'number', min: 1, max: 365, step: 1, value: made.days }),
    currency: pick([['AED', 'AED'], ['USD', 'USD']], made.currency), budget: figure(made.budget), tag: el('input', { type: 'text', maxLength: 40, value: made.tag, placeholder: 'tt-goingup', autocapitalize: 'off' }), note: el('input', { type: 'text', maxLength: 300, value: made.note, dir: 'auto' }),
  };
  const label = (t, field) => el('label', {}, t, field), two = (...kids) => el('div', { class: 'two' }, ...kids);
  const film = label('Film', f.post), tag = label('Link tag (optional)', f.tag);
  const suit = () => { film.hidden = tag.hidden = f.platform.value === 'apple'; };
  suit(); f.platform.addEventListener('change', suit);
  f.post.addEventListener('change', () => { const x = films.find((v) => v.id === f.post.value); if (x && (!f.name.value || films.some((v) => v.name === f.name.value))) f.name.value = x.name; });
  const fields = [two(label('Where', f.platform), label('Currency', f.currency)), film, label('Name', f.name), two(label('Starts', f.start), label('Days', f.days)), label('Budget', f.budget), tag, label('Note', f.note)];
  const drop = p ? el('button', { type: 'button', class: 'ghost small', onclick: () => { $('ask').close(); ask({ heading: 'Remove this promotion?', text: `"${p.name}" and its figures leave this page. The ad itself is not stopped.`, yes: 'Remove', danger: true, check() { changePromo({ do: 'remove', id: p.id }, 'Removed'); } }); } }, 'Remove') : null;
  ask({
    heading: p ? p.name : 'Add a promotion', text: 'What you plan to pay for.', yes: 'Save',
    fields: [...fields, ...(drop ? [drop] : [])],
    check() {
      const apple = f.platform.value === 'apple', value = (x) => (x.value === '' ? null : Number(x.value));
      if (f.budget.validity.badInput || value(f.budget) < 0) return 'Use plain numbers, for example 34.02.';
      if (!f.name.value.trim()) return 'Write a name first.';
      if (!f.start.value || !(Number(f.days.value) >= 1)) return 'Choose the day it starts and how many days it runs.';
      const t = f.tag.value.trim().toLowerCase();
      if (!/^[a-z0-9-]*$/.test(t)) return 'The link tag may hold letters, numbers and dashes.';
      changePromo({
        do: 'save', ...made, platform: f.platform.value, post: apple ? null : f.post.value || null, name: f.name.value, start: f.start.value, days: Number(f.days.value), currency: f.currency.value, tag: apple ? '' : t, note: f.note.value,
        budget: value(f.budget),
      }, 'Saved');
    },
  });
}

/* ---------- store reviews ----------
   Read from Google Play and the App Store by the server; a reply is posted there and shows publicly on the store.
   A review is new until it has been shown on this page; the menu, the store chips and the tab title count them. */
let reviews = null, writing = '', draft = '', reviewTimer = 0, fetchingReviews = null;
const rf = { store: 'all', status: 'all', stars: '', sort: 'new', q: '' };
const shownNew = new Set(); // new this visit: keeps its "New" mark after it is marked as read
const LIMIT = { play: 350, apple: 5970 };
const STORE_NAME = { play: 'Google Play', apple: 'App Store' };
const STATE_NAME = { PUBLISHED: 'Published', PENDING_PUBLISH: 'Waiting for Apple to publish it' };
const USE_NAME = { happy: '5 stars', mixed: '4 stars', unhappy: '1 to 3 stars', any: 'Any review' };
const rkey = (r) => `${r.store}:${r.id}`;
const arabic = (t) => /[\u0600-\u06FF]/.test(t || '');

async function checkReviews() {
  if (fetchingReviews) return fetchingReviews;
  fetchingReviews = (async () => {
    try { reviews = await api({ action: 'reviews' }); } catch (e) {
      if (e.status === 401) return leave(e.why || 'Please sign in again.');
      if (!reviews && view === 'reviews') $('view-reviews').replaceChildren(el('h1', {}, 'Reviews'), el('p', { class: 'empty' }, 'Reviews could not be loaded. Press Refresh to try again.'));
      return;
    } finally { fetchingReviews = null; }
    badges();
    if (view === 'reviews') drawReviews($('view-reviews'));
  })();
  clearInterval(reviewTimer); reviewTimer = setInterval(() => { if (!document.hidden && token) checkReviews(); }, 10 * 60000);
  return fetchingReviews;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && token && reviews) checkReviews(); });

const unread = (store) => (reviews?.reviews || []).filter((r) => r.fresh && (!store || r.store === store)).length;
function badges() {
  const n = unread(), due = dueTasks().length;
  for (const [id, count, what] of [['reviews', n, 'new'], ['tasks', due, 'to do now']]) {
    const nav = document.querySelector(`[data-go="${id}"]`);
    nav.querySelector('.badge')?.remove();
    if (count) nav.append(el('b', { class: 'badge', 'aria-label': `${count} ${what}` }, count > 99 ? '99+' : String(count)));
  }
  $('menu').classList.toggle('dot', n + due > 0);
  $('menu').setAttribute('aria-label', ['Menu', n && `${n} new reviews`, due && `${due} tasks to do now`].filter(Boolean).join(', '));
  document.title = `${n + due ? `(${n + due}) ` : ''}${VIEWS[view]} · DayHive control`;
}
// What is on screen now counts as read.
function markRead(list) {
  const now = list.filter((r) => r.fresh);
  if (!now.length) return;
  for (const r of now) { shownNew.add(rkey(r)); r.fresh = false; }
  badges();
  api({ action: 'reviews-seen', seen: now.map((r) => ({ store: r.store, id: r.id, date: r.date })) })
    .catch(() => { for (const r of now) r.fresh = true; badges(); });
}

function matches(r, skip) {
  if (skip !== 'store' && rf.store !== 'all' && r.store !== rf.store) return false;
  if (skip !== 'status') {
    const isNew = r.fresh || shownNew.has(rkey(r));
    if (rf.status === 'new' && !isNew) return false;
    if (rf.status === 'open' && (r.reply || !r.canReply)) return false;
    if (rf.status === 'replied' && !r.reply) return false;
  }
  if (rf.stars && String(r.rating) !== rf.stars) return false;
  if (rf.q) {
    const q = rf.q.toLowerCase();
    if (![r.title, r.text, r.author, r.reply?.text, r.where, r.version, r.device].some((v) => (v || '').toLowerCase().includes(q))) return false;
  }
  return true;
}
const ORDER = {
  new: (a, b) => stamp(b.date) - stamp(a.date), old: (a, b) => stamp(a.date) - stamp(b.date),
  low: (a, b) => a.rating - b.rating || stamp(b.date) - stamp(a.date), high: (a, b) => b.rating - a.rating || stamp(b.date) - stamp(a.date),
};
const isNewR = (r) => r.fresh || shownNew.has(rkey(r));

/* Little pictures for the stores. */
function storeMark(store) {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.classList.add('smark', store);
  svg.innerHTML = store === 'play'
    ? '<path fill="#00d7fe" d="M4.2 2.6 13.6 12l-9.4 9.4c-.3-.2-.5-.6-.5-1.1V3.7c0-.5.2-.9.5-1.1Z"/><path fill="#ffce00" d="m16.8 15.2-3.2-3.2 3.2-3.2 3.6 2.1c1 .6 1 1.6 0 2.2Z"/><path fill="#ff3a44" d="M16.8 15.2 13.6 12l-9.4 9.4c.4.4 1 .4 1.6.1Z"/><path fill="#00f076" d="M16.8 8.8 5.8 2.5c-.6-.3-1.2-.3-1.6.1l9.4 9.4Z"/>'
    : '<path fill="currentColor" d="M16.5 12.7c0-2.5 2.1-3.7 2.2-3.8-1.2-1.7-3-2-3.7-2-1.6-.2-3 .9-3.8.9s-2-.9-3.3-.9c-1.7 0-3.2 1-4.1 2.5-1.8 3-.5 7.5 1.2 10 .8 1.2 1.8 2.6 3.1 2.5 1.2 0 1.7-.8 3.2-.8s1.9.8 3.2.8c1.3 0 2.2-1.2 3-2.4.9-1.4 1.3-2.7 1.3-2.8 0 0-2.6-1-2.6-4ZM14 5.3c.7-.8 1.1-2 1-3.1-1 0-2.2.7-2.9 1.5-.6.7-1.2 1.9-1 3 1.1.1 2.2-.6 2.9-1.4Z"/>';
  return svg;
}
const LANG = (() => { try { return new Intl.DisplayNames(['en'], { type: 'language' }); } catch { return null; } })();
const COUNTRY = { ARE: 'UAE', SAU: 'Saudi Arabia', KWT: 'Kuwait', QAT: 'Qatar', BHR: 'Bahrain', OMN: 'Oman', EGY: 'Egypt', JOR: 'Jordan', USA: 'United States', GBR: 'United Kingdom', CAN: 'Canada', DEU: 'Germany', FRA: 'France', IND: 'India', PAK: 'Pakistan', TUR: 'Türkiye', MAR: 'Morocco', DZA: 'Algeria', TUN: 'Tunisia', IRQ: 'Iraq', LBN: 'Lebanon', SYR: 'Syria', YEM: 'Yemen', SDN: 'Sudan', AUS: 'Australia', MYS: 'Malaysia', IDN: 'Indonesia' };
function place(r) {
  if (!r.where) return '';
  if (r.store === 'apple') return COUNTRY[r.where] || r.where;
  try { return LANG?.of(r.where.replace('_', '-')) || r.where; } catch { return r.where; }
}
// "m3q (Galaxy S26 Ultra)" -> "Galaxy S26 Ultra"
const deviceName = (d) => (/\(([^)]+)\)/.exec(d || '')?.[1] || d || '');
const starText = (n) => '★'.repeat(n) + '☆'.repeat(Math.max(0, 5 - n));
function stars(n, cls = 'stars') { return el('span', { class: cls, role: 'img', 'aria-label': `${n} of 5 stars` }, starText(n)); }
const hueOf = (text) => [...(text || '?')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
function avatar(r) {
  const generic = /^(A Google Play user|An App Store user)$/.test(r.author);
  const letter = generic ? '' : [...r.author.trim()][0]?.toUpperCase() || '';
  return el('span', { class: 'avatar', 'aria-hidden': 'true', style: `--h:${hueOf(r.author)}` }, letter || storeMark(r.store));
}

function drawReviews(box) {
  if (!reviews) {
    if (!box.childElementCount) box.replaceChildren(el('h1', {}, 'Reviews'), ...[1, 2, 3].map(() => el('div', { class: 'ghostrow' })));
    checkReviews();
    return;
  }
  if (view !== 'reviews') return;
  const all = reviews.reviews;
  const written = all.filter((r) => !r.rateOnly), bare = all.filter((r) => r.rateOnly);

  // Scores: one card per store (every rating counts), and what waits for you.
  const score = (store) => {
    const list = all.filter((r) => r.store === store && r.rating);
    const avg = list.length ? list.reduce((a, r) => a + r.rating, 0) / list.length : 0;
    const most = Math.max(1, ...[1, 2, 3, 4, 5].map((s) => list.filter((r) => r.rating === s).length));
    return el('button', {
      class: `score${rf.store === store ? ' on' : ''}`, 'aria-pressed': String(rf.store === store),
      onclick: () => { rf.store = rf.store === store ? 'all' : store; writing = ''; drawReviews(box); },
    },
      el('div', { class: 'score-top' }, storeMark(store), el('span', {}, STORE_NAME[store]),
        (() => { const n = all.filter((r) => r.store === store && isNewR(r)).length; return n ? el('b', { class: 'badge' }, `${n} new`) : null; })()),
      el('div', { class: 'score-mid' }, el('strong', {}, list.length ? avg.toFixed(1) : '–'),
        el('div', {}, stars(Math.round(avg), 'stars big'), el('small', { class: 'soft' }, list.length === 1 ? '1 rating' : `${list.length} ratings`))),
      el('div', { class: 'dist', role: 'img', 'aria-label': [5, 4, 3, 2, 1].map((s) => `${s} stars: ${list.filter((r) => r.rating === s).length}`).join(', ') },
        ...[5, 4, 3, 2, 1].map((s) => { const k = list.filter((r) => r.rating === s).length; return el('div', { class: 'drow' }, el('span', {}, `${s}`), el('i', {}, el('b', { style: `width:${(k / most) * 100}%` })), el('span', {}, `${k}`)); })));
  };
  const waiting = written.filter((r) => !r.reply && r.canReply).length;
  const scores = el('section', { class: 'scores' }, score('play'), score('apple'),
    el('button', { class: `score todo${rf.status === 'open' ? ' on' : ''}`, onclick: () => { rf.status = rf.status === 'open' ? 'all' : 'open'; writing = ''; drawReviews(box); } },
      el('div', { class: 'score-top' }, el('span', {}, 'Waiting for your reply')),
      el('strong', {}, String(waiting)),
      el('small', { class: 'soft' }, waiting ? 'Tap to see them' : 'All answered. Nice work.')));

  // Filters: store and status for the written reviews; stars, sort and search.
  const seg = (group, items) => el('div', { class: `seg ${group}`, role: 'group' }, ...items.map(([id, label, count, extra]) =>
    el('button', { 'aria-pressed': String(rf[group] === id), onclick: () => { rf[group] = id; writing = ''; drawReviews(box); } },
      extra || null, el('span', {}, label), el('small', {}, String(count)))));
  const inStore = written.filter((r) => matches(r, 'store')), inStatus = written.filter((r) => matches(r, 'status'));
  const stores = seg('store', [['all', 'All', inStore.length], ['play', 'Google Play', inStore.filter((r) => r.store === 'play').length, storeMark('play')],
    ['apple', 'App Store', inStore.filter((r) => r.store === 'apple').length, storeMark('apple')]]);
  const statuses = seg('status', [['all', 'All', inStatus.length], ['new', 'New', inStatus.filter(isNewR).length],
    ['open', 'To reply', inStatus.filter((r) => !r.reply && r.canReply).length], ['replied', 'Replied', inStatus.filter((r) => r.reply).length]]);
  const starSel = el('select', { 'aria-label': 'Stars', onchange: (e) => { rf.stars = e.target.value; drawReviews(box); } },
    ...[['', 'Any stars'], ...[5, 4, 3, 2, 1].map((n) => [String(n), `${n} star${n > 1 ? 's' : ''}`])].map(([v, t]) => el('option', { value: v, selected: rf.stars === v }, t)));
  const sort = el('select', { 'aria-label': 'Sort', onchange: (e) => { rf.sort = e.target.value; drawReviews(box); } },
    ...[['new', 'Newest'], ['old', 'Oldest'], ['low', 'Lowest stars'], ['high', 'Highest stars']].map(([v, t]) => el('option', { value: v, selected: rf.sort === v }, t)));
  const search = el('input', { type: 'search', placeholder: 'Search words, names, replies', value: rf.q, 'aria-label': 'Search reviews' });
  search.addEventListener('input', () => { rf.q = search.value.trim(); drawList(); });

  const listBox = el('div', { class: 'rv-list' });
  function drawList() {
    const list = written.filter((r) => matches(r)).sort(ORDER[rf.sort]);
    fill(listBox, list.length ? el('ul', { class: 'reviews' }, ...list.map((r) => reviewCard(r, box)))
      : el('div', { class: 'rv-empty' }, el('span', { class: 'big' }, rf.status === 'open' && !rf.q ? '🎉' : '🔍'),
        el('p', {}, rf.status === 'open' && !rf.q ? 'Every review has a reply.' : 'No reviews match these filters.')));
    markRead(list);
  }

  // Stars only: ratings without words float on the right.
  const floats = bare.filter((r) => (rf.store === 'all' || r.store === rf.store) && (!rf.stars || String(r.rating) === rf.stars)).sort(ORDER.new);
  const rail = el('aside', { class: 'rail', 'aria-label': 'Stars-only ratings' },
    el('div', { class: 'rail-head' }, el('h2', {}, 'Stars only'), el('span', { class: 'count-pill' }, String(floats.length))),
    el('p', { class: 'soft small' }, 'Ratings left without words. The stores take no replies to these.'),
    floats.length
      ? el('div', { class: 'floaters' }, ...floats.map((r, i) => el('div', {
        class: `floater s${r.rating}${isNewR(r) ? ' fresh' : ''}`, style: `--i:${i};--r:${i % 2 ? 1.6 : -1.4}deg`,
      },
        el('div', { class: 'f-top' }, storeMark(r.store), isNewR(r) ? el('b', { class: 'badge' }, 'New') : null),
        el('strong', {}, `${r.rating}`), stars(r.rating, 'stars'),
        el('small', {}, [r.date ? date(r.date) : '', place(r), deviceName(r.device)].filter(Boolean).join(' · ')))))
      : el('div', { class: 'floaters' }, el('div', { class: 'floater ghost', style: '--i:0;--r:-1deg' }, el('strong', {}, '☆'), el('small', {}, 'None yet'))));

  const trouble = Object.entries(reviews.problems || {}).map(([store, why]) =>
    store === 'playFiles' ? `Older Google Play reviews could not be read (${why}); this week's are shown.`
      : why === 'not connected' ? `${STORE_NAME[store]} is not connected yet.` : `${STORE_NAME[store]} could not be read (${why}).`);

  fill(box,
    el('div', { class: 'rv-top' },
      el('div', {}, el('h1', {}, 'Reviews'), el('p', { class: 'soft' }, 'Replies appear publicly under the review on the store.')),
      el('button', { class: 'ghost', onclick: () => editTemplates(box) }, icon('M5 5h14v10H9l-4 4zM9 9h6M9 12h4'), 'Reply templates')),
    trouble.length ? el('p', { class: 'note bad' }, trouble.join(' ')) : null,
    scores,
    el('div', { class: 'rv-grid' },
      el('div', { class: 'rv-main' },
        el('div', { class: 'rv-filters' }, stores, statuses),
        el('div', { class: 'rv-tools' }, el('label', { class: 'search' }, icon('M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13M16 16l4.5 4.5'), search), starSel, sort),
        listBox),
      rail));
  drawList();
  markRead(floats);
}

// {name}: the reviewer's first name, or nothing when the store gives none.
function fillTemplate(t, r) {
  const generic = /^(A Google Play user|An App Store user)$/.test(r.author);
  const name = generic ? '' : (r.author || '').trim().split(/\s+/)[0];
  return t.text.replace(/\s*\{name\}/g, name ? ` ${name}` : '').replace(/^\s+/, '');
}
function suggest(r) {
  const list = reviews.templates || [];
  // Play gives the reviewer's language (ar, ar_AE); the App Store gives a country, so only the words count there.
  const ar = arabic(r.text) || arabic(r.title) || (r.store === 'play' && /^ar([_-]|$)/i.test(r.where));
  const mood = r.rating >= 5 ? 'happy' : r.rating === 4 ? 'mixed' : 'unhappy';
  const same = list.filter((t) => arabic(t.text) === ar);
  return same.find((t) => t.use === mood) || same.find((t) => t.use === 'any') || same[0] || list.find((t) => t.use === mood) || list[0];
}


function reviewCard(r, box) {
  const key = rkey(r), fresh = isNewR(r);
  const meta = [r.date ? date(r.date) : '', place(r), r.version ? `v${r.version}` : '', deviceName(r.device)].filter(Boolean).join(' · ');
  let composer = null, replyBtn = null;
  if (writing === key) {
    const limit = LIMIT[r.store];
    const text = el('textarea', { dir: 'auto', 'aria-label': 'Your reply', value: draft, rows: 4 });
    const count = el('span', { class: 'count' });
    const send = el('button', {}, r.reply ? 'Update reply' : 'Post reply');
    const meter = el('i', { class: 'meter' }, el('b'));
    const tally = () => {
      draft = text.value; const n = text.value.trim().length;
      count.textContent = `${n} / ${limit}`; count.classList.toggle('over', n > limit); send.disabled = !n || n > limit;
      meter.firstChild.style.width = `${Math.min(100, (n / limit) * 100)}%`; meter.classList.toggle('over', n > limit);
    };
    text.addEventListener('input', tally); tally();
    const list = reviews.templates || [];
    const pick = el('select', { 'aria-label': 'Start from a template', onchange: (e) => {
      const t = list[Number(e.target.value)]; if (t) { text.value = fillTemplate(t, r); tally(); text.focus(); }
    } }, el('option', { value: '' }, 'Start from a template…'), ...list.map((t, i) => el('option', { value: String(i) }, t.title)));
    send.addEventListener('click', () => busy(async () => {
      const said = text.value.trim();
      await api({ action: 'review-reply', store: r.store, id: r.id, text: said });
      r.reply = { text: said, date: new Date().toISOString(), state: r.store === 'apple' ? 'PENDING_PUBLISH' : 'PUBLISHED' };
      writing = ''; draft = ''; drawReviews(box);
      toast(r.store === 'apple' ? 'Reply sent. Apple publishes it after a short check.' : 'Reply posted on Google Play');
    }));
    composer = el('div', { class: 'composer' },
      el('div', { class: 'c-top' }, el('b', {}, r.reply ? 'Edit your reply' : 'Your reply'), pick),
      text, meter,
      el('div', { class: 'c-foot' }, emojiButton(text, tally), count, el('span', { class: 'grow' }),
        el('button', { class: 'ghost', onclick: () => { writing = ''; draft = ''; drawReviews(box); } }, 'Cancel'), send));
    setTimeout(() => { text.focus(); text.setSelectionRange(text.value.length, text.value.length); }, 0);
  } else if (r.canReply) {
    const open = () => { writing = key; const t = suggest(r); draft = r.reply?.text || (t ? fillTemplate(t, r) : ''); drawReviews(box); };
    replyBtn = el('button', { class: r.reply ? 'link' : 'small', onclick: open }, r.reply ? 'Edit' : 'Reply');
  }
  const answer = r.reply && writing !== key ? el('div', { class: 'answer' },
    el('div', { class: 'a-head' }, el('img', { src: 'logo.svg', alt: '', width: 18, height: 18 }), el('b', {}, 'Your reply'),
      el('small', {}, `${STATE_NAME[r.reply.state] || 'Sent'}${r.reply.date ? ` · ${date(r.reply.date)}` : ''}`), el('span', { class: 'grow' }), replyBtn),
    el('p', { dir: 'auto' }, r.reply.text)) : null;
  return el('li', { class: `review${fresh ? ' fresh' : ''}` },
    el('div', { class: 'r-head' }, avatar(r),
      el('div', { class: 'who' }, el('b', { dir: 'auto' }, r.author), el('small', {}, meta)),
      el('span', { class: 'store-tag' }, storeMark(r.store), STORE_NAME[r.store])),
    el('div', { class: 'r-stars' }, stars(r.rating), fresh ? el('b', { class: 'badge' }, 'New') : null),
    r.title ? el('b', { class: 'r-title', dir: 'auto' }, r.title) : null,
    r.text ? el('p', { class: 'said', dir: 'auto' }, r.text) : null,
    answer,
    !r.reply && replyBtn ? el('div', { class: 'r-foot' }, replyBtn) : null,
    composer);
}

// Emoji picker for a text box: puts the emoji where the cursor is. The last ones used come first.
const EMOJI = [
  ['Smiles', '😊 😀 😄 😁 🙂 😉 😍 🥰 😇 🤗 😅 😂 🤩 😎 🥲 🙏'],
  ['Love and thanks', '❤️ 🧡 💛 💚 💙 💜 🤍 💖 💯 👍 👏 🙌 🤝 💪 👌 ✌️'],
  ['Celebrate', '🎉 🥳 ✨ 🌟 ⭐ 🔥 🚀 🏆 🎯 ✅ ☑️ 🎁 🎈 💡 📈 🆕'],
  ['Your day', '🤲 🕌 🌙 ☀️ 🌅 📿 📖 ⏰ 📅 📝 💰 💸 🏃 💧 🍃 🐝'],
  ['Sorry and help', '😔 🙇 😢 🛠️ 🔧 🐞 📩 💬 📲 ⚙️ 🔄 ⬆️ 👀 🤔 ⏳ 👋'],
];
const RECENT = 'dh-emoji-recent';
let emojiOpen = null;
function emojiButton(text, changed) {
  const wrap = el('span', { class: 'emoji' });
  const panel = el('div', { class: 'emoji-panel', role: 'dialog', 'aria-label': 'Emoji', hidden: true });
  const btn = el('button', { type: 'button', class: 'ghost emoji-btn', 'aria-label': 'Add an emoji', 'aria-expanded': 'false', title: 'Add an emoji' }, '😊');
  let at = [text.value.length, text.value.length];
  const remember = () => { at = [text.selectionStart, text.selectionEnd]; };
  text.addEventListener('keyup', remember); text.addEventListener('click', remember); text.addEventListener('input', remember);
  const put = (e) => {
    const [a, b] = at;
    text.value = text.value.slice(0, a) + e + text.value.slice(b);
    at = [a + e.length, a + e.length];
    text.focus(); text.setSelectionRange(at[0], at[0]);
    changed?.();
    const recent = [e, ...JSON.parse(localStorage.getItem(RECENT) || '[]').filter((x) => x !== e)].slice(0, 16);
    localStorage.setItem(RECENT, JSON.stringify(recent));
  };
  const draw = () => {
    const recent = JSON.parse(localStorage.getItem(RECENT) || '[]');
    fill(panel, ...[...(recent.length ? [['Recently used', recent.join(' ')]] : []), ...EMOJI].map(([name, list]) => el('div', { class: 'emoji-group' },
      el('small', {}, name),
      el('div', { class: 'emoji-grid' }, ...list.split(' ').map((e) => el('button', { type: 'button', 'aria-label': e, onclick: () => put(e) }, e))))));
  };
  const close = () => { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (emojiOpen === close) emojiOpen = null; };
  btn.addEventListener('click', () => {
    if (!panel.hidden) return close();
    emojiOpen?.(); draw(); panel.hidden = false; btn.setAttribute('aria-expanded', 'true'); emojiOpen = close;
  });
  wrap.append(btn, panel);
  return wrap;
}
document.addEventListener('click', (e) => { if (emojiOpen && !e.target.closest?.('.emoji')) emojiOpen(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && emojiOpen) emojiOpen(); });

// Reply templates: change, add, remove; saved on the server, so every device has the same ones.
function editTemplates(box) {
  let list = (reviews.templates || []).map((t) => ({ ...t }));
  const draw = () => fill($('pbody'),
    el('div', { class: 'line head' }, el('div', {}, el('h2', { id: 'pname' }, 'Reply templates'),
      el('small', {}, 'Tap one when replying; it fills the box and you can still change it. {name} becomes the reviewer\'s first name. Google allows 350 characters.')),
    el('button', { class: 'x', 'aria-label': 'Close', onclick: () => $('person').close() }, '✕')),
    ...list.map((t, i) => {
      const title = el('input', { value: t.title, maxLength: 60, 'aria-label': 'Name', oninput: (e) => (t.title = e.target.value) });
      const text = el('textarea', { dir: 'auto', value: t.text, 'aria-label': 'Text' });
      const n = el('small', { class: 'count' });
      const tally = () => { t.text = text.value; const k = text.value.replace(/\s*\{name\}/g, ' Sara').trim().length; n.textContent = `${k} characters${k > 350 ? ': too long for Google Play' : ''}`; n.classList.toggle('over', k > 350); };
      text.addEventListener('input', tally); tally();
      const use = el('select', { 'aria-label': 'Suggest for', onchange: (e) => (t.use = e.target.value) },
        ...Object.entries(USE_NAME).map(([v, label]) => el('option', { value: v, selected: t.use === v }, `Suggest for: ${label}`)));
      return el('div', { class: 'tpl' }, title, text, el('div', { class: 'acts' }, emojiButton(text, tally), n, use,
        el('button', { class: 'ghost', type: 'button', onclick: () => { list.splice(i, 1); draw(); } }, 'Remove')));
    }),
    el('button', { class: 'ghost', onclick: () => { list.push({ title: 'New template', text: 'Hi {name}, thank you for your review!', use: 'any' }); draw(); } }, 'Add a template'),
    el('button', { onclick: () => busy(async () => {
      const saved = await api({ action: 'review-templates', templates: list });
      reviews.templates = saved.templates; $('person').close(); toast('Templates saved'); drawReviews(box);
    }) }, 'Save templates'));
  draw();
  $('person').showModal(); $('person').scrollTop = 0;
}

/* ---------- the owner's tasks ---------- */
let tasks = null, noPost = [], postsLeft = [], fetchingTasks = null;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });
const dueTasks = () => (tasks || []).filter((t) => !t.doneAt && t.due && t.due <= today());
const dayName = (d) => {
  const away = Math.round((Date.parse(d) - Date.parse(today())) / DAY);
  if (away === 0) return 'Today';
  if (away === 1) return 'Tomorrow';
  return (away < 0 ? 'Since ' : '') + new Date(d + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
async function checkTasks() {
  if (fetchingTasks) return fetchingTasks;
  const box = $('view-tasks');
  if (!tasks && !box.childElementCount) box.replaceChildren(el('h1', {}, 'Tasks'), ...[1, 2, 3].map(() => el('div', { class: 'ghostrow' })));
  fetchingTasks = (async () => {
    try { ({ tasks, skipped: noPost } = await api({ action: 'tasks' })); } catch (e) {
      if (e.status === 401) return leave(e.why || 'Please sign in again.');
      if (!tasks) box.replaceChildren(el('h1', {}, 'Tasks'), el('p', { class: 'empty' }, 'Your tasks could not be loaded. Press Refresh to try again.'));
      return;
    } finally { fetchingTasks = null; }
    badges();
    if (view === 'tasks') drawTasks(box);
    // Films that are out on Instagram and Facebook but not yet marked as posted on TikTok (YouTube stopped on 31 December 2026).
    try {
      world ??= await api({ action: 'content' });
      postsLeft = (world.plan || []).filter((p) => p.state === 'posted' && since(stamp(p.at), 3) && !p.on.tiktok);
      if (view === 'tasks' && postsLeft.length) drawTasks(box);
    } catch { /* the list itself is what matters */ }
  })();
  return fetchingTasks;
}
async function changeTask(body) {
  try { ({ tasks, skipped: noPost } = await api({ action: 'task', ...body })); return true; } catch (e) {
    if (e.status === 401) leave(e.why || 'Please sign in again.'); else toast(e.message, true);
    return false;
  } finally { badges(); }
}
function copyButton(text) {
  const b = el('button', { type: 'button', class: 'ghost small' }, 'Copy');
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; setTimeout(() => (b.textContent = 'Copy'), 1500); } catch { toast('Copying did not work. Select the text instead.', true); }
  });
  return el('div', { class: 'copy' }, el('code', {}, text), b);
}
function taskRow(t, box) {
  const tick = el('input', { type: 'checkbox', checked: !!t.doneAt, 'aria-label': `Done: ${t.title}` });
  const late = !t.doneAt && t.due && t.due < today();
  const row = el('li', { class: t.doneAt ? 'task done' : 'task' }, tick, el('div', { class: 'what' },
    el('b', { dir: 'auto' }, t.title), t.note && !t.doneAt ? el('p', { class: 'soft' }, t.note) : null,
    t.copy && !t.doneAt ? copyButton(t.copy) : null,
    t.link && !t.doneAt ? el('a', { href: t.link, target: '_blank', rel: 'noopener noreferrer' }, `${t.linkText || 'Open'} ↗`) : null),
    t.doneAt ? el('small', {}, `Done ${date(t.doneAt)}`) : t.due ? el('span', { class: `pill ${late ? 'bad' : t.due === today() ? 'warn' : ''}` }, dayName(t.due)) : null,
    t.own ? el('button', { class: 'x', 'aria-label': `Remove ${t.title}`, onclick: async () => { if (await changeTask({ do: 'remove', id: t.id })) drawTasks(box); } }, '✕') : null);
  tick.addEventListener('change', async () => {
    const done = tick.checked;
    tick.disabled = true; row.classList.toggle('done', done); // crossed out at once, then it moves to Done
    const [saved] = await Promise.all([changeTask({ do: 'tick', id: t.id, done }), new Promise((r) => setTimeout(r, 650))]);
    if (!saved) { tick.disabled = false; tick.checked = !done; row.classList.toggle('done', !done); return; }
    if (view === 'tasks') drawTasks(box);
  });
  return row;
}
function drawTasks(box) {
  const open = tasks.filter((t) => !t.doneAt), done = tasks.filter((t) => t.doneAt).sort((a, b) => b.doneAt.localeCompare(a.doneAt));
  const dated = open.filter((t) => t.due).sort((a, b) => a.due.localeCompare(b.due)), now = dueTasks().length;
  const wasOpen = box.querySelector('details')?.open, typed = box.querySelector('#newtask')?.value || '';
  const name = el('input', { id: 'newtask', type: 'text', maxLength: 200, placeholder: 'Add a task', 'aria-label': 'New task', dir: 'auto', value: typed }), when = el('input', { type: 'date', 'aria-label': 'Day (optional)' });
  const add = el('form', { class: 'addtask' }, name, when, el('button', {}, 'Add'));
  add.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!name.value.trim()) return name.focus();
    const ok = await changeTask({ do: 'add', title: name.value, due: when.value });
    if (ok) { name.value = ''; drawTasks(box); $('newtask').focus(); }
  });
  const group = (label, list, extra = []) => (list.length || extra.length ? el('section', { class: 'tgroup' }, el('h2', {}, label), el('ul', {}, ...extra, ...list.map((t) => taskRow(t, box)))) : null);
  const posts = postsLeft.filter((p) => !noPost.includes(p.id)).map((p) => el('li', { class: 'task auto' }, icon('M5 6h14v14H5zM5 10h14M9 3v4M15 3v4'), el('div', { class: 'what' },
    el('b', { dir: 'auto' }, `Post "${p.name}" on TikTok`),
    el('p', { class: 'soft' }, 'Use the Telegram message. It leaves this list when you press the done button there, or ✕ if you will not post it.')), el('span', { class: 'pill warn' }, 'Now'),
    el('button', { class: 'x', 'aria-label': `I will not post ${p.name}`, title: 'I will not post this', onclick: async () => { if (await changeTask({ do: 'skip', id: p.id })) drawTasks(box); } }, '✕')));
  fill(box, el('h1', {}, 'Tasks'),
    el('p', { class: 'soft' }, open.length + posts.length ? `${now + posts.length} to do now, ${open.length + posts.length} in all.` : 'Everything is done.'),
    add,
    group('Now', dated.filter((t) => t.due <= today()), posts), group('Coming up', dated.filter((t) => t.due > today())), group('When you have time', open.filter((t) => !t.due)),
    done.length ? el('details', { class: 'tgroup', open: !!wasOpen }, el('summary', {}, `Done (${done.length})`), el('ul', {}, ...done.map((t) => taskRow(t, box)))) : null);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && token && tasks) checkTasks(); });

/* ---------- follow-up e-mails ---------- */
const firstDays = (p) => active(p) < stamp(p.joined) + 2 * DAY;
const free = (p) => !blocked(p) && !pays(p) && !gifted(p);
const MAILS = {
  confirm: ['Not confirmed', 'confirm', (p) => !p.confirmed && !blocked(p), 'They signed up but never pressed the link in the first e-mail, so the app does not open for them.'],
  once: ['Tried it once', 'comeback', (p) => p.confirmed && free(p) && firstDays(p) && !since(active(p), 7), 'They used DayHive in their first two days and have been away for a week or more.'],
  quiet: ['Stopped using it', 'comeback', (p) => p.confirmed && free(p) && !firstDays(p) && !since(active(p), 14), 'They used DayHive for a while and have been away for two weeks or more.'],
};
let mailTab = 'confirm', mailTexts = null;
const leftOut = new Set(); // people the owner unticked
const lastMail = (p, kind) => p.mails?.find((m) => m.kind === kind);
const canWrite = (p, kind) => !p.noMail && !(lastMail(p, kind) && since(stamp(lastMail(p, kind).at), 7));
function drawMail(box) {
  const [, kind, test, about] = MAILS[mailTab];
  const list = people.filter(test).sort((a, b) => stamp(b.joined) - stamp(a.joined));
  const to = () => list.filter((p) => canWrite(p, kind) && !leftOut.has(p.id)).slice(0, 50);
  const write = el('button', { onclick: () => writeMail(kind, to()) });
  const count = () => { const k = to().length; write.textContent = k ? `Write to ${many(k)}` : 'Nobody to write to'; write.disabled = !k || !mailReady; };
  count();
  const words = kind === 'confirm' ? 7 : 14;
  const test1 = el('button', { class: 'ghost', disabled: !mailReady, onclick: () => busy(async () => {
    const r = await api({ action: 'mail-test', kind, lang: 'both', days: words }); toast(`Test sent to ${r.to}`);
  }) }, 'Send me a test');
  const written = people.filter((p) => p.mails?.length);
  const back = written.filter((p) => p.mails.some((m) => (m.kind === 'confirm' ? p.confirmed : active(p) > stamp(m.at)))).length;
  fill(box, el('h1', {}, 'Follow up'),
    el('p', { class: 'soft' }, written.length ? `You have written to ${many(written.length)}. ${back} confirmed or came back.` : 'Remind people to confirm, or invite them back with free days.'),
    mailReady ? null : el('p', { class: 'note bad' }, 'Sending is not switched on yet. The first task on your Tasks page does that.'),
    el('div', { class: 'tabs' }, ...Object.entries(MAILS).map(([id, [label, , t]]) => el('button', { 'aria-pressed': String(mailTab === id), onclick: () => { mailTab = id; drawMail(box); } }, `${label} (${people.filter(t).length})`))),
    el('div', { class: 'mailhead' }, el('p', { class: 'soft' }, about), el('div', { class: 'acts2' }, test1, write)),
    el('ul', { class: 'mails' }, ...list.map((p) => {
      const last = lastMail(p, kind), can = canWrite(p, kind);
      const tick = el('input', { type: 'checkbox', checked: can && !leftOut.has(p.id), disabled: !can, 'aria-label': `Write to ${title(p)}`, onchange: () => { if (tick.checked) leftOut.delete(p.id); else leftOut.add(p.id); count(); } });
      return el('li', { class: 'row' }, tick, el('button', { class: 'open', onclick: () => { openId = p.id; drawPerson(); $('person').showModal(); $('person').scrollTop = 0; } }, face(p),
        el('span', { class: 'who' }, el('b', { dir: 'auto' }, title(p)), el('small', {}, p.email)),
        el('span', { class: 'seen' }, kind === 'confirm' ? `Joined ${date(p.joined)}` : `Last active ${date(active(p))}`),
        el('span', { class: 'pill' }, p.noMail ? 'Wants no e-mails' : last ? `Written ${date(last.at)}` : 'Not written yet'), icon('m9 6 6 6-6 6')));
    })),
    list.length ? null : el('p', { class: 'empty' }, 'Nobody here right now.'),
    kind === 'comeback' ? el('p', { class: 'soft note' }, 'People who switched cloud sync off can look away when they are not: their devices do not report to you.') : null);
}
async function writeMail(kind, to) {
  if (!to.length) return;
  try { mailTexts ??= (await api({ action: 'mail-texts' })); } catch (e) { return e.status === 401 ? leave(e.why || 'Please sign in again.') : toast(e.message, true); }
  const saved = mailTexts.texts[kind];
  let lang = 'both', days = kind === 'confirm' ? 7 : 14;
  const chips = (options, get, set) => {
    const line = el('div', { class: 'chips' }), mark = () => [...line.children].forEach((b, i) => (b.className = options[i][0] === get() ? 'sel' : ''));
    line.append(...options.map(([v, label]) => el('button', { type: 'button', onclick: () => { set(v); mark(); show(); } }, label)));
    mark(); return line;
  };
  const field = (l) => {
    const subject = el('input', { value: saved[l].subject, maxLength: 120, dir: 'auto' }), body = el('textarea', { value: saved[l].body, maxLength: 3000, dir: 'auto', rows: 11 });
    return { subject, body, box: el('div', { class: 'tpl' }, el('b', {}, l === 'en' ? 'English' : 'Arabic'), el('label', {}, 'Subject', subject), el('label', {}, 'Message', body)) };
  };
  const en = field('en'), ar = field('ar');
  const show = () => { en.box.hidden = lang === 'ar'; ar.box.hidden = lang === 'en'; };
  const read = () => ({ kind, lang, days, texts: { en: { subject: en.subject.value, body: en.body.value }, ar: { subject: ar.subject.value, body: ar.body.value } } });
  const languages = chips([['both', 'Both'], ['en', 'English'], ['ar', 'Arabic']], () => lang, (v) => (lang = v));
  languages.classList.add('three');
  fill($('pbody'),
    el('div', { class: 'line head' }, el('div', {}, el('h2', { id: 'pname' }, `Write to ${many(to.length)}`),
      el('small', {}, kind === 'confirm' ? 'The button in the e-mail confirms their address.' : 'The button in the e-mail opens DayHive in their store.')),
    el('button', { class: 'x', 'aria-label': 'Close', onclick: () => $('person').close() }, '✕')),
    el('div', { class: 'box' }, el('b', {}, kind === 'confirm' ? 'Free days from the moment they confirm' : 'Free days from today'),
      chips([[0, 'None'], [7, '7'], [14, '14'], [30, '30']], () => days, (v) => (days = v)),
      el('small', {}, 'Nobody loses days: someone who already has more keeps them.')),
    el('div', { class: 'box' }, el('b', {}, 'Language'), languages),
    en.box, ar.box,
    el('small', {}, '{name} becomes the first name, {days} the free days, {until} the last free day. Lines about free days are left out when you give none.'),
    el('button', { class: 'ghost', onclick: () => busy(async () => { const r = await api({ action: 'mail-test', ...read() }); toast(`Test sent to ${r.to}`); }) }, 'Send me a test first'),
    el('button', { onclick: () => ask({
      heading: `Send to ${many(to.length)}?`, yes: 'Send now', text: `${days ? `Each gets ${inDays(days)} free. ` : ''}E-mails cannot be taken back.`,
      check() {
        busy(async () => {
          const body = read(), r = await api({ action: 'mail-send', ids: to.map((p) => p.id), ...body });
          mailTexts.texts[kind] = body.texts;
          $('person').close(); await load();
          const not = Object.entries(r.skipped).map(([why, k]) => `${k} ${why}`).join(', ');
          toast(`Sent to ${many(r.sent)}${not ? `. Left out: ${not}` : ''}`, !r.sent);
        });
      },
    }) }, `Send to ${many(to.length)}`));
  show(); openId = '';
  $('person').showModal(); $('person').scrollTop = 0;
}

sessionStorage.removeItem('dh-admin');
menu(!small.matches);
openView();
{
  const before = kept();
  if (before) { use(before); show('app'); busy(load); } else show('signin');
}
