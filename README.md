# Kochbuch

Selbst gehostete Koch-App (PWA) für Handy und Tablet: Rezepte, Kochmodus mit Timern, Einkaufslisten (offline), Haushalte, Varianten mit Bewertung und Kommentaren, Dunkelmodus. Die ganze App ist nur nach Anmeldung sichtbar.

## Funktionen

- **Anmeldung überall**: Ohne Login gibt es nur die Anmeldeseite. Benutzer legt der Administrator an.
- **Rezepte für alle**: Originale sind für alle sichtbar und bleiben unverändert. Neue Rezepte kann jeder hochladen.
- **Unsere Fassung**: Änderungen gelten nur für den eigenen Haushalt. Ein Benutzer kann mehreren Haushalten angehören.
- **Sammlung**: Eine Fassung lässt sich freigeben. Alle sehen sie, bewerten (Sterne), kommentieren und übernehmen sie.
- **Einkauf**: Listen pro Haushalt oder privat. Funktioniert offline und gleicht sich später ab (neueste Änderung pro Artikel gewinnt).
- **Kochmodus**: Schritt für Schritt, Timer, Bildschirm bleibt an, Tablet-Ansicht mit Zutaten daneben.
- **Heute kochen** auf der Startseite.

## Technik

Node (LTS, mindestens 22.13) mit Hono, SQLite (`node:sqlite`) und Markdown-Dateien für Originalrezepte. Kein Build-Schritt. Schriften (Inter, Space Grotesk, OFL) liegen im Repo, es werden keine fremden Server kontaktiert.

Daten liegen in `data/`:

- `recipes/*.md` – Originalrezepte (Format: `docs/REZEPT-FORMAT.md`)
- `kochbuch.sqlite` – Benutzer, Haushalte, Fassungen, Bewertungen, Listen
- `backups/` – tägliche Sicherung der Datenbank (die letzten 14)

## Installation auf dem Strato-Server mit Plesk

1. **Subdomain** `kochbuch.example.de` in Plesk anlegen und SSL-Zertifikat (Let's Encrypt) aktivieren. „Auf HTTPS umleiten“ einschalten.
2. **Per SSH** auf den Server, Repo holen:
   ```bash
   git clone https://github.com/Matze441984/kochbuch.git /opt/kochbuch
   cd /opt/kochbuch
   cp .env.example .env
   # Einrichtungscode eintragen:
   sed -i "s/^SETUP_TOKEN=.*/SETUP_TOKEN=$(openssl rand -hex 16)/" .env
   mkdir -p data && chown 1000:1000 data
   docker compose up -d --build
   ```
   Der Container lauscht nur auf `127.0.0.1:3100`.
3. **Proxy in Plesk**: Bei der Subdomain unter „Apache & nginx“ bei „Zusätzliche nginx-Anweisungen“ eintragen, die Apache-Felder bleiben leer. Plesk legt im Proxymodus selbst ein `location /` an, ein zweites `location /` scheitert mit „duplicate location“. Ein Regex-Block (`~ ^/`) kollidiert nicht.
   ```nginx
   location ~ ^/ {
     proxy_pass http://127.0.0.1:3100;
     proxy_http_version 1.1;
     proxy_set_header Host $host;
     proxy_set_header X-Real-IP $remote_addr;
     proxy_set_header X-Forwarded-For $remote_addr;
     proxy_set_header X-Forwarded-Proto $scheme;
     proxy_read_timeout 180s;
   }
   ```
4. **Ersten Administrator anlegen**: `https://kochbuch.example.de` öffnen, der Einrichtungscode steht in `/opt/kochbuch/.env` (`SETUP_TOKEN`). Danach unter Profil → Verwaltung weitere Benutzer und Haushalte anlegen.
5. **App installieren**: Auf dem Handy/Tablet die Seite öffnen und „Zum Startbildschirm hinzufügen“ wählen.

`TRUST_PROXY=true` darf nur gesetzt sein, wenn wirklich ein Proxy davorsteht (sonst ließe sich die Anmeldesperre pro IP umgehen).

### Update

```bash
cd /opt/kochbuch && git pull && docker compose up -d --build
```

### Sicherung

Den Ordner `data/` sichern (Plesk-Backup oder `rsync`). Die Datei `backups/` enthält zusätzlich tägliche Datenbank-Kopien.

## Entwicklung

```bash
npm install
COOKIE_SECURE=false SETUP_TOKEN=test npm start   # http://localhost:3000
npm test
```

## Sicherheit in Kürze

- Passwörter mit scrypt, Sitzungen als gehashte Token in der Datenbank, Cookie HttpOnly + SameSite + Secure
- Anmeldesperre (5 Fehlversuche pro Benutzer / 20 pro IP in 15 Minuten)
- Schutz vor Fremdseiten-Anfragen (Pflicht-Header + Herkunftsprüfung)
- Strenge Content-Security-Policy (keine Inline-Skripte oder -Stile)
- Beim Abmelden werden lokal gespeicherte Rezepte und Listen vom Gerät entfernt

## Setup und Updates mit `setup.sh`

```bash
./setup.sh            # Erstinstallation: .env, SETUP_TOKEN, data/, Container, nginx-Text
./setup.sh update     # neueste Version holen, neu bauen, Healthcheck
./setup.sh status     # Version und Zustand
./setup.sh logs       # Container-Logs
```

Updates laufen nur manuell auf dem Server (`./setup.sh update`), es gibt keinen automatischen Deploy.

## Sammelimport (Admin)

Unter Rezepte → Import lassen sich mehrere Rezepte auf einmal anlegen: mehrere `.md`-Dateien wählen oder einen Text mit mehreren Rezepten einfügen (jedes beginnt mit seinem `---`-Kopf). Es gibt eine Vorschau. Bei vorhandenen Titeln lassen sich die Unterschiede anzeigen und pro Rezept wählen: überspringen (Standard), überschreiben oder unter neuem Titel anlegen. Beim Überschreiben bleibt die alte Fassung als `data/recipes/<name>.md.bak` liegen (nur die letzte).

## Export

Einzelne Rezepte lädt jeder Angemeldete über Rezeptseite → Bearbeiten → „Original als .md herunterladen“ (ebenso die eigene Fassung). Admins exportieren unter Rezepte → Export alle Originale in einer Datei im Format des Sammelimports. Fotos sind nicht enthalten, sie liegen in `data/images`. Beim Löschen eines Rezepts bleibt der Text als `data/recipes/<name>.md.bak` liegen.
