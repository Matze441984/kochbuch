import { h, icon, clear } from './dom.js';
import { get, post, put, del } from './api.js';
import { toast } from './state.js';
import { dialog, confirmDialog } from './widgets.js';

export const imgUrl = (id, kind = 'thumb') => `/api/images/${id}/${kind}`;

const readBase64 = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(new Error('Das Foto konnte nicht gelesen werden.'));
  r.readAsDataURL(blob);
});

async function decode(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Ältere Browser: über ein Bildelement laden
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 10_000); }
  }
}

async function toJpeg(source, max, quality) {
  const w0 = source.width;
  const h0 = source.height;
  const scale = Math.min(1, max / Math.max(w0, h0));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w0 * scale));
  canvas.height = Math.max(1, Math.round(h0 * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Das Foto konnte nicht umgewandelt werden.'))), 'image/jpeg', quality));
}

/** Verkleinert ein Foto im Browser (Datenschutz: Metadaten wie der Standort verschwinden dabei). */
export async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('Das ist kein Bild.');
  const src = await decode(file);
  let full = await toJpeg(src, 1600, 0.82);
  if (full.size > 2.2 * 1024 * 1024) full = await toJpeg(src, 1400, 0.65);
  const thumb = await toJpeg(src, 480, 0.74);
  src.close?.();
  return { full: await readBase64(full), thumb: await readBase64(thumb) };
}

const dateText = (ts) => new Date(ts).toLocaleDateString('de-DE');

/**
 * Fotos eines Rezepts: gibt das Titelbild (hero) und die Galerie (gallery) zurück.
 * Beide füllen sich, sobald die Liste geladen ist.
 */
export function recipePhotos(recipeId) {
  const hero = h('div', { class: 'hero-wrap', hidden: true });
  const gallery = h('section', { class: 'card photos' });
  const grid = h('div', { class: 'photo-grid' });
  const fileInput = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const addBtn = h('button', { class: 'btn ghost small-btn', type: 'button', onclick: () => fileInput.click() }, icon('plus', 18), 'Foto hinzufügen');
  let data = { images: [], canSetCover: false };

  async function open(img) {
    const actions = [{ label: 'Schließen', kind: 'ghost', value: null }];
    if (data.canSetCover && !img.isCover) actions.unshift({ label: 'Als Titelbild', value: 'cover' });
    if (img.canDelete) actions.unshift({ label: 'Löschen', kind: 'danger', value: 'delete' });
    const choice = await dialog({
      title: 'Foto',
      body: h('figure', { class: 'lightbox' },
        h('img', { src: imgUrl(img.id, 'file'), alt: `Foto von ${img.author}` }),
        h('figcaption', null, `Bild von ${img.author} · ${dateText(img.createdAt)}${img.isCover ? ' · Titelbild' : ''}`)),
      actions,
    });
    try {
      if (choice === 'cover') { await put(`/images/${img.id}/cover`); toast('Titelbild geändert.', 'ok'); await load(); }
      else if (choice === 'delete' && await confirmDialog('Foto löschen?', 'Das Foto wird entfernt.', 'Löschen')) { await del(`/images/${img.id}`); await load(); }
    } catch (e) { toast(e.message, 'error'); }
  }

  function render() {
    clear(grid);
    const cover = data.images.find((i) => i.isCover);
    clear(hero);
    hero.hidden = !cover;
    if (cover) {
      hero.append(h('button', { class: 'hero-btn', type: 'button', 'aria-label': 'Foto groß ansehen', onclick: () => open(cover) },
        h('img', { class: 'recipe-hero', src: imgUrl(cover.id, 'file'), alt: 'Titelbild des Rezepts' })),
      h('div', { class: 'small hero-credit' }, `Bild von ${cover.author}`));
    }
    for (const img of data.images) {
      grid.append(h('button', { class: `photo-tile${img.isCover ? ' is-cover' : ''}`, type: 'button', 'aria-label': `Foto von ${img.author}`, onclick: () => open(img) },
        h('img', { src: imgUrl(img.id, 'thumb'), alt: '', loading: 'lazy' }),
        h('span', { class: 'photo-credit' }, `Bild von ${img.author}`)));
    }
    if (!data.images.length) grid.append(h('p', { class: 'small' }, 'Noch keine Fotos. Hast du das Gericht gekocht? Zeig, wie es geworden ist.'));
  }

  async function load() {
    try { data = await get(`/recipes/${encodeURIComponent(recipeId)}/images`); render(); } catch { /* offline: ohne Fotos */ }
  }

  fileInput.addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    addBtn.disabled = true;
    try {
      toast('Foto wird vorbereitet …');
      const body = await prepareImage(file);
      await post(`/recipes/${encodeURIComponent(recipeId)}/images`, body);
      toast('Foto hochgeladen.', 'ok');
      await load();
    } catch (e) { toast(e.offline ? 'Zum Hochladen brauchst du eine Verbindung.' : e.message, 'error'); }
    addBtn.disabled = false;
  });

  gallery.append(h('div', { class: 'card-head' }, h('h3', null, 'Fotos'), addBtn), fileInput, grid);
  load();
  return { hero, gallery };
}
