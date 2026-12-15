import { h, icon, stars, clear } from './dom.js';
import { get, put, del, post } from './api.js';
import { toast } from './state.js';
import { ago } from './util.js';

/** Sterne zum Antippen. target: { type: 'recipe'|'variant', id } */
export function ratingWidget(target, info, { label = 'Deine Bewertung' } = {}) {
  const box = h('div', { class: 'rating' });
  const render = (r) => {
    clear(box);
    const row = h('div', { class: 'rating-row' });
    for (let i = 1; i <= 5; i += 1) {
      const on = r.mine && i <= r.mine;
      row.append(h('button', {
        class: `star-btn${on ? ' on' : ''}`, type: 'button', 'aria-label': `${i} ${i === 1 ? 'Stern' : 'Sterne'}`, 'aria-pressed': r.mine === i,
        onclick: async () => {
          try {
            const next = r.mine === i ? await del(`/ratings?type=${target.type}&id=${encodeURIComponent(target.id)}`)
              : await put('/ratings', { type: target.type, id: target.id, stars: i });
            render(next);
          } catch (e) { toast(e.message, 'error'); }
        },
      }, starSvg()));
    }
    box.append(
      h('div', { class: 'small' }, label),
      row,
      h('div', { class: 'small' }, r.count ? `Ø ${String(r.avg).replace('.', ',')} · ${r.count} ${r.count === 1 ? 'Bewertung' : 'Bewertungen'}` : 'Noch keine Bewertung'),
    );
  };
  render(info);
  return box;
}

function starSvg() {
  const s = stars(1, { size: 30 }).firstChild.cloneNode(true);
  s.setAttribute('width', '30');
  s.setAttribute('height', '30');
  return s;
}

export function commentsWidget(target) {
  const box = h('section', { class: 'card comments' });
  const list = h('div', { class: 'comment-list' });
  const input = h('textarea', { class: 'input', rows: '2', maxlength: '1000', placeholder: 'Kommentar schreiben, z. B. „Mit etwas Ketchup in der Sauce perfekt“', 'aria-label': 'Kommentar' });
  const send = h('button', { class: 'btn small-btn', type: 'button' }, 'Senden');

  async function load() {
    try {
      const { comments } = await get(`/comments?type=${target.type}&id=${encodeURIComponent(target.id)}`);
      clear(list);
      if (!comments.length) list.append(h('p', { class: 'small' }, 'Noch keine Kommentare.'));
      for (const c of comments) {
        list.append(h('div', { class: 'comment' },
          h('div', { class: 'comment-head' },
            h('strong', null, c.author), h('span', { class: 'small' }, ` · ${ago(c.createdAt)}`),
            c.canDelete && h('button', {
              class: 'icon-btn tiny', type: 'button', 'aria-label': 'Kommentar löschen',
              onclick: async () => { try { await del(`/comments/${c.id}`); load(); } catch (e) { toast(e.message, 'error'); } },
            }, icon('trash', 16))),
          h('p', null, c.body)));
      }
    } catch (e) {
      clear(list).append(h('p', { class: 'small' }, e.offline ? 'Kommentare sind offline nicht verfügbar.' : e.message));
    }
  }

  send.addEventListener('click', async () => {
    const body = input.value.trim();
    if (!body) return;
    send.disabled = true;
    try { await post('/comments', { type: target.type, id: target.id, body }); input.value = ''; await load(); }
    catch (e) { toast(e.message, 'error'); }
    send.disabled = false;
  });

  box.append(h('h3', null, 'Kommentare'), list, h('div', { class: 'comment-form' }, input, send));
  load();
  return box;
}

/** Einfacher Dialog: gibt ein Promise zurück. */
export function dialog({ title, body, actions }) {
  return new Promise((resolve) => {
    const backdrop = h('div', { class: 'backdrop', role: 'presentation' });
    const panel = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title });
    const close = (value) => { backdrop.remove(); document.removeEventListener('keydown', onKey); resolve(value); };
    const onKey = (ev) => { if (ev.key === 'Escape') close(null); };
    panel.append(h('h2', null, title), typeof body === 'function' ? body(close) : body, h('div', { class: 'dialog-actions' },
      ...actions.map((a) => h('button', {
        class: `btn ${a.kind === 'ghost' ? 'ghost' : ''} ${a.kind === 'danger' ? 'danger' : ''}`, type: 'button',
        onclick: () => close(a.value),
      }, a.label))));
    backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) close(null); });
    document.addEventListener('keydown', onKey);
    backdrop.append(panel);
    document.body.append(backdrop);
    panel.querySelector('input, textarea, select, button')?.focus();
  });
}

export const confirmDialog = (title, text, okLabel = 'Ja', kind = 'danger') => dialog({
  title, body: h('p', null, text),
  actions: [{ label: 'Abbrechen', kind: 'ghost', value: false }, { label: okLabel, kind, value: true }],
});

export function emptyState(title, text, action) {
  return h('div', { class: 'empty' }, icon('bowl', 40), h('h3', null, title), text && h('p', null, text), action);
}
