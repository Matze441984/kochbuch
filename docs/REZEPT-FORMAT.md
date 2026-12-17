# Rezeptformat

Rezepte sind Markdown-Dateien (`data/recipes/<name>.md`) oder werden in der App unter Rezepte → Neu hochgeladen.

```markdown
---
titel: Tortelloni-Auflauf
untertitel: mit Schinken-Tomaten-Sahne-Sauce
portionen: 3
zeit: 40
aufwaermbar: ja
geraete: Thermomix, AutoCook
haltbar: 2–3 Tage im Kühlschrank
tags: aufwärmbar, nudeln, auflauf
---

## Zutaten
- 1 Packung Tortelloni
- 125 g Schinkenwürfel
- ½ TL Salz

## Schritte
1. Schinken anbraten.
2. Sauce köcheln lassen. [Timer: 5 Min]

## Vorbereiten
- Was sich vorher erledigen lässt.

## Aufwärmen
- Mikrowelle: 2–3 Minuten bei 600 W.

## Hinweise
- Tipps und Abwandlungen.
```

- Pflicht: `titel`, `## Zutaten`, `## Schritte`. Alles andere ist optional.
- Mengen (`250 g`, `1,5 l`, `½`, `1/2`) werden beim Ändern der Portionen umgerechnet; Zeilen ohne Menge bleiben unverändert.
- Timer: `[Timer: 90 Sek]`, `[Timer: 5 Min]` oder `[Timer: 1 Std]` im Schritt. Im Kochmodus erscheint dafür ein Knopf.
- Zutaten pro Schritt: Im Kochmodus zeigt jeder Schritt die Mengen der Zutaten, die er braucht. Ohne Angabe erkennt die App sie automatisch am Schritttext. Genauer geht es mit einem Tag am Ende des Schritts: `[Zutaten: Champignons, Zwiebel]`. Mit Anteil: `[Zutaten: Feta (⅓), Olivenöl]` (erlaubt sind ½, ⅓, ¼, ⅔, ¾, `1/3`, `50%`). `[Zutaten: keine]` schaltet die Anzeige für den Schritt aus. Als Name genügt der Kurzname der Zutat (ohne Menge, Klammern und alles nach einem Komma). Timer und Tag dürfen in beliebiger Reihenfolge am Zeilenende stehen.
