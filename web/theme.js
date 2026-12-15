// Setzt das Farbschema vor dem ersten Zeichnen (hell, dunkel oder System).
(function () {
  try {
    var t = localStorage.getItem('kb_theme');
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  } catch (e) { /* Speicher nicht verfügbar */ }
})();
