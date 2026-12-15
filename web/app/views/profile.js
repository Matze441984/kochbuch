import { h, icon, clear } from '../dom.js';
import { post, get, patch, put, del } from '../api.js';
import { state, setHousehold, getTheme, setTheme, toast, wipeLocal, loadMe } from '../state.js';
import { dialog, confirmDialog } from '../widgets.js';

export async function profileView() {
  const root = h('div', { class: 'page' }, h('h1', null, 'Profil'));
  root.append(h('section', { class: 'card' },
    h('div', { class: 'profile-head' }, h('div', { class: 'avatar', 'aria-hidden': 'true' }, state.user.displayName.slice(0, 1).toUpperCase()),
      h('div', null, h('strong', null, state.user.displayName), h('div', { class: 'small' }, `@${state.user.username}${state.user.isAdmin ? ' · Administrator' : ''}`)))));

  // Haushalt
  if (state.households.length) {
    const sel = h('select', { class: 'input', 'aria-label': 'Aktiver Haushalt', onchange: (ev) => { setHousehold(Number(ev.target.value)); toast('Haushalt gewechselt.', 'ok'); } },
      ...state.households.map((x) => h('option', { value: String(x.id), selected: x.id === state.householdId }, x.name)));
    root.append(h('section', { class: 'card' }, h('h3', null, 'Aktiver Haushalt'), h('p', { class: 'small' }, 'Rezeptfassungen, „Heute kochen“ und neue Einkaufslisten gehören zu diesem Haushalt.'), sel));
  } else {
    root.append(h('section', { class: 'card' }, h('h3', null, 'Kein Haushalt'), h('p', { class: 'small' }, 'Du gehörst noch keinem Haushalt an. Ein Administrator kann dich einem zuordnen – bis dahin kannst du Rezepte ansehen und private Listen führen.')));
  }

  // Darstellung
  const themes = [['system', 'System'], ['light', 'Hell'], ['dark', 'Dunkel']];
  const seg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': 'Darstellung' });
  const renderTheme = () => {
    clear(seg);
    for (const [v, label] of themes) seg.append(h('button', { type: 'button', role: 'radio', 'aria-checked': getTheme() === v, class: getTheme() === v ? 'active' : '', onclick: () => { setTheme(v); renderTheme(); } }, label));
  };
  renderTheme();
  root.append(h('section', { class: 'card' }, h('h3', null, 'Darstellung'), seg));

  // Passwort
  root.append(h('section', { class: 'card' }, h('h3', null, 'Passwort'),
    h('button', { class: 'btn ghost', type: 'button', onclick: changePassword }, 'Passwort ändern')));

  if (state.user.isAdmin) {
    root.append(h('section', { class: 'card' }, h('h3', null, 'Verwaltung'), h('p', { class: 'small' }, 'Benutzer, Haushalte und Zugänge.'),
      h('a', { class: 'btn ghost', href: '#/profil/verwaltung' }, icon('users', 18), 'Benutzer & Haushalte')));
  }

  root.append(h('section', { class: 'card' }, h('h3', null, 'Dieses Gerät'),
    h('p', { class: 'small' }, 'Beim Abmelden werden gespeicherte Rezepte und Einkaufslisten von diesem Gerät entfernt. Nicht abgeglichene Änderungen gehen dabei verloren.'),
    h('button', { class: 'btn danger', type: 'button', onclick: logout }, icon('out', 18), 'Abmelden')));
  return root;
}

async function changePassword() {
  const cur = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Aktuelles Passwort' });
  const n1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Neues Passwort' });
  const n2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Neues Passwort wiederholen' });
  const ok = await dialog({ title: 'Passwort ändern', body: h('div', null,
    h('label', { class: 'field' }, h('span', null, 'Aktuelles Passwort'), cur), h('label', { class: 'field' }, h('span', null, 'Neues Passwort (mind. 8 Zeichen)'), n1), h('label', { class: 'field' }, h('span', null, 'Wiederholen'), n2),
    h('p', { class: 'small' }, 'Andere Geräte werden dabei abgemeldet.')),
  actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Ändern', value: true }] });
  if (!ok) return;
  if (n1.value !== n2.value) { toast('Die neuen Passwörter stimmen nicht überein.', 'error'); return; }
  try { await post('/me/password', { current: cur.value, password: n1.value }); toast('Passwort geändert.', 'ok'); } catch (e) { toast(e.message, 'error'); }
}

async function logout() {
  try { await post('/logout'); } catch (e) { if (!e.offline) { toast(e.message, 'error'); return; } }
  await wipeLocal();
  location.replace('/');
}

// ---------- Verwaltung ----------
export async function adminView() {
  if (!state.user.isAdmin) return h('div', { class: 'page' }, h('p', null, 'Nur für Administratoren.'));
  const root = h('div', { class: 'page' }, h('a', { class: 'back', href: '#/profil' }, icon('back', 20), 'Profil'), h('h1', null, 'Verwaltung'));
  const usersBox = h('section', { class: 'card' });
  const hhBox = h('section', { class: 'card' });
  root.append(usersBox, hhBox);
  let users = [];
  let households = [];

  async function reload() {
    [users, households] = await Promise.all([get('/admin/users').then((r) => r.users), get('/admin/households').then((r) => r.households)]);
    renderUsers(); renderHouseholds();
    loadMe().catch(() => {});
  }

  function renderUsers() {
    clear(usersBox).append(h('div', { class: 'card-head' }, h('h3', null, 'Benutzer'), h('button', { class: 'btn small-btn', type: 'button', onclick: addUser }, icon('plus', 18), 'Neu')));
    for (const u of users) {
      const hh = households.filter((x) => u.householdIds.includes(x.id)).map((x) => x.name).join(', ') || 'kein Haushalt';
      usersBox.append(h('div', { class: 'list-row' }, icon('user', 20), h('div', null, h('strong', null, u.displayName), h('div', { class: 'small' }, `@${u.username}${u.isAdmin ? ' · Admin' : ''} · ${hh}`)),
        h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => editUser(u) }, 'Ändern')));
    }
  }

  function renderHouseholds() {
    clear(hhBox).append(h('div', { class: 'card-head' }, h('h3', null, 'Haushalte'), h('button', { class: 'btn small-btn', type: 'button', onclick: () => editHousehold(null) }, icon('plus', 18), 'Neu')));
    for (const x of households) {
      hhBox.append(h('div', { class: 'list-row' }, icon('home', 20), h('div', null, h('strong', null, x.name), h('div', { class: 'small' }, x.members.map((m) => m.displayName).join(', ') || 'keine Mitglieder')),
        h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => editHousehold(x) }, 'Ändern')));
    }
  }

  async function addUser() {
    const f = {
      username: h('input', { class: 'input', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Benutzername' }),
      displayName: h('input', { class: 'input', autocomplete: 'off', 'aria-label': 'Anzeigename' }),
      password: h('input', { class: 'input', type: 'text', autocomplete: 'off', 'aria-label': 'Startpasswort' }),
      admin: h('input', { type: 'checkbox' }),
    };
    const hhChecks = households.map((x) => ({ x, box: h('input', { type: 'checkbox', checked: x.id === state.householdId }) }));
    const ok = await dialog({ title: 'Neuer Benutzer', body: h('div', null,
      h('label', { class: 'field' }, h('span', null, 'Benutzername (Buchstaben, Ziffern, . _ -)'), f.username),
      h('label', { class: 'field' }, h('span', null, 'Anzeigename'), f.displayName),
      h('label', { class: 'field' }, h('span', null, 'Startpasswort (mind. 8 Zeichen)'), f.password),
      h('p', { class: 'small' }, 'Haushalte'), ...hhChecks.map(({ x, box }) => h('label', { class: 'check-row' }, box, h('span', null, x.name))),
      h('label', { class: 'check-row' }, f.admin, h('span', null, 'Administrator'))),
    actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: 'Anlegen', value: true }] });
    if (!ok) return;
    try {
      await post('/admin/users', { username: f.username.value.trim(), displayName: f.displayName.value.trim(), password: f.password.value, isAdmin: f.admin.checked, householdIds: hhChecks.filter((c) => c.box.checked).map((c) => c.x.id) });
      toast('Benutzer angelegt. Gib ihm das Startpasswort weiter.', 'ok'); await reload();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function editUser(u) {
    const name = h('input', { class: 'input', value: u.displayName, 'aria-label': 'Anzeigename' });
    const admin = h('input', { type: 'checkbox', checked: u.isAdmin });
    const pw = h('input', { class: 'input', type: 'text', autocomplete: 'off', placeholder: 'leer lassen = unverändert', 'aria-label': 'Neues Passwort' });
    const c = await dialog({ title: `@${u.username}`, body: h('div', null,
      h('label', { class: 'field' }, h('span', null, 'Anzeigename'), name),
      h('label', { class: 'field' }, h('span', null, 'Passwort zurücksetzen (meldet das Konto überall ab)'), pw),
      h('label', { class: 'check-row' }, admin, h('span', null, 'Administrator'))),
    actions: [{ label: 'Abbrechen', kind: 'ghost', value: null }, ...(u.id !== state.user.id ? [{ label: 'Löschen', kind: 'danger', value: 'delete' }] : []), { label: 'Speichern', value: 'save' }] });
    try {
      if (c === 'save') {
        const body = { displayName: name.value, isAdmin: admin.checked };
        if (pw.value) body.password = pw.value;
        await patch(`/admin/users/${u.id}`, body); toast('Gespeichert.', 'ok'); await reload();
      } else if (c === 'delete' && await confirmDialog(`@${u.username} löschen?`, 'Das Konto, seine Bewertungen und privaten Listen werden entfernt. Haushaltslisten bleiben erhalten.', 'Löschen')) {
        await del(`/admin/users/${u.id}`); toast('Benutzer gelöscht.', 'ok'); await reload();
      }
    } catch (e) { toast(e.message, 'error'); }
  }

  async function editHousehold(x) {
    const name = h('input', { class: 'input', value: x?.name ?? '', maxlength: '60', 'aria-label': 'Name des Haushalts' });
    const checks = users.map((u) => ({ u, box: h('input', { type: 'checkbox', checked: x ? x.members.some((m) => m.id === u.id) : false }) }));
    const c = await dialog({ title: x ? 'Haushalt ändern' : 'Neuer Haushalt', body: h('div', null,
      h('label', { class: 'field' }, h('span', null, 'Name'), name), h('p', { class: 'small' }, 'Mitglieder'),
      ...checks.map(({ u, box }) => h('label', { class: 'check-row' }, box, h('span', null, `${u.displayName} (@${u.username})`)))),
    actions: [{ label: 'Abbrechen', kind: 'ghost', value: null }, ...(x ? [{ label: 'Löschen', kind: 'danger', value: 'delete' }] : []), { label: 'Speichern', value: 'save' }] });
    try {
      const memberIds = checks.filter((k) => k.box.checked).map((k) => k.u.id);
      if (c === 'save') {
        if (x) await put(`/admin/households/${x.id}`, { name: name.value, memberIds }); else await post('/admin/households', { name: name.value, memberIds });
        toast('Gespeichert.', 'ok'); await reload();
      } else if (c === 'delete' && await confirmDialog(`Haushalt „${x.name}“ löschen?`, 'Fassungen, freigegebene Varianten und Einkaufslisten dieses Haushalts werden mit entfernt.', 'Löschen')) {
        await del(`/admin/households/${x.id}`); toast('Haushalt gelöscht.', 'ok'); await reload();
      }
    } catch (e) { toast(e.message, 'error'); }
  }

  await reload();
  return root;
}
