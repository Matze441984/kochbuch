/** Zeilenvergleich (LCS). Gibt [{ type: 'same' | 'add' | 'del', text }] zurück. */
export function diffLines(oldText, newText) {
  const norm = (t) => String(t).replace(/\r\n?/g, '\n').trim().split('\n').map((l) => l.replace(/\s+$/, ''));
  const a = norm(oldText);
  const b = norm(newText);
  const n = a.length;
  const m = b.length;
  const t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ type: 'same', text: a[i] }); i += 1; j += 1; }
    else if (t[i + 1][j] >= t[i][j + 1]) { out.push({ type: 'del', text: a[i] }); i += 1; }
    else { out.push({ type: 'add', text: b[j] }); j += 1; }
  }
  while (i < n) { out.push({ type: 'del', text: a[i] }); i += 1; }
  while (j < m) { out.push({ type: 'add', text: b[j] }); j += 1; }
  return out;
}

export const hasChanges = (diff) => diff.some((d) => d.type !== 'same');
