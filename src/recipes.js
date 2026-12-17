import fs from 'node:fs';
import path from 'node:path';
import { parseRecipe, slugify } from './recipe-md.js';

const ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function isValidRecipeId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

/** Originalrezepte liegen als Markdown-Dateien in einem Ordner (id = Dateiname ohne .md). */
export class RecipeStore {
  constructor(dir, seedDir) {
    this.dir = dir;
    this.cache = new Map(); // id -> { mtimeMs, md, parsed }
    fs.mkdirSync(dir, { recursive: true });
    if (seedDir && fs.existsSync(seedDir) && fs.readdirSync(dir).filter((f) => f.endsWith('.md')).length === 0) {
      for (const f of fs.readdirSync(seedDir)) {
        if (f.endsWith('.md')) fs.copyFileSync(path.join(seedDir, f), path.join(dir, f));
      }
    }
  }

  file(id) {
    return path.join(this.dir, `${id}.md`);
  }

  read(id) {
    if (!isValidRecipeId(id)) return null;
    const file = this.file(id);
    let stat;
    try { stat = fs.statSync(file); } catch { return null; }
    const hit = this.cache.get(id);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit;
    const md = fs.readFileSync(file, 'utf8');
    let parsed = null;
    let error = null;
    try { parsed = parseRecipe(md); } catch (e) { error = e.message; }
    const entry = { id, mtimeMs: stat.mtimeMs, md, parsed, error };
    this.cache.set(id, entry);
    return entry;
  }

  list() {
    const out = [];
    for (const f of fs.readdirSync(this.dir)) {
      if (!f.endsWith('.md')) continue;
      const entry = this.read(f.slice(0, -3));
      if (entry?.parsed) out.push(entry);
    }
    return out.sort((a, b) => a.parsed.meta.titel.localeCompare(b.parsed.meta.titel, 'de'));
  }

  create(markdown) {
    const parsed = parseRecipe(markdown);
    const base = slugify(parsed.meta.titel);
    let id = base;
    for (let n = 2; fs.existsSync(this.file(id)); n += 1) id = `${base}-${n}`;
    fs.writeFileSync(this.file(id), markdown, { flag: 'wx' });
    return this.read(id);
  }

  update(id, markdown, { backup = false } = {}) {
    parseRecipe(markdown);
    const old = this.read(id);
    if (!old) return null;
    if (backup) fs.writeFileSync(`${this.file(id)}.bak`, old.md); // nur die letzte Fassung bleibt erhalten
    const tmp = `${this.file(id)}.tmp`;
    fs.writeFileSync(tmp, markdown);
    fs.renameSync(tmp, this.file(id));
    this.cache.delete(id);
    return this.read(id);
  }

  remove(id) {
    if (!this.read(id)) return false;
    fs.writeFileSync(`${this.file(id)}.bak`, this.read(id).md); // letzte Textfassung bleibt als Sicherung liegen
    fs.rmSync(this.file(id));
    this.cache.delete(id);
    return true;
  }
}
