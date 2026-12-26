# Duo Chat

Private Web-App für einen Nutzer. Du gibst eine Aufgabe ein, ein OpenAI-Modell und ein Claude-Modell besprechen sie und liefern eine gemeinsame Antwort.

**Stand:** Der ganze Ablauf ist mit simulierten Anbietern getestet. Mit echten Konten hat noch kein Aufruf stattgefunden. Siehe [Testbericht](docs/TESTBERICHT.md) und [Zugangsprüfung](docs/ZUGANG.md).

## Erster Dialog in der Simulation

Du brauchst Node.js ab Version 22.18, aber keine Konten und keine Schlüssel.

```bash
cd duo-chat
npm install
npm run demo
```

1. Öffne http://127.0.0.1:4317.
2. Schreibe eine Aufgabe und tippe auf „Senden“.
3. Bestätige einmalig, dass beide Anbieter mitlesen.
4. Sieh dem Dialog zu. Du kannst ihn pausieren, ergänzen, stoppen oder vorzeitig zusammenfassen.

Mit `[ausfall]` oder `[limit]` im Aufgabentext spielst du einen Ausfall oder ein erreichtes Limit durch.

## Simulation ohne Server

`npm run build:browser-demo` baut die Simulation als eine einzelne Datei: `dist-browser/index.html`. Sie läuft ganz im Browser, auch auf dem Handy. Chats bleiben nur in diesem Browser gespeichert. Echte Konten lassen sich dort nicht verbinden.

## Live-Betrieb einrichten

Lies vorher die [Zugangsprüfung](docs/ZUGANG.md). Dort steht, was die Anbieter erlauben und was offen ist.

```bash
npm install
npm run setup      # legt .env mit einem Verschlüsselungsschlüssel an
npm run build
```

Setze in `.env` den Wert `DUO_MODE=live` und starte mit `npm start`. Simulation und Live-Betrieb nutzen getrennte Datenbanken.

### Claude verbinden

```bash
npm run claude:login
```

Der Befehl startet das offizielle Claude-Programm. Die App sieht weder Passwort noch Token. Tippe danach unter „Einstellungen“ bei Claude auf „Prüfen“.

Schalte in deinen Claude-Einstellungen die Zusatznutzung aus. Die App bricht zwar ab, sobald Claude sie meldet, aber diese Meldung kommt erst mit einer laufenden Anfrage.

### ChatGPT verbinden

Die Anmeldung springt auf `127.0.0.1:1455` zurück. Der Browser muss also diesen Port auf dem Server erreichen. Von einem Laptop aus geht das über einen SSH-Tunnel, vom iPhone aus nicht:

```bash
ssh -L 1455:127.0.0.1:1455 -L 4317:127.0.0.1:4317 dein-server
```

Öffne auf dem Laptop http://127.0.0.1:4317, dann „Einstellungen“, ChatGPT, „Verbinden“. Den Tunnel brauchst du nur zum Verbinden und Erneuern. OpenAI beschreibt für eigene Server einen anderen Weg, nämlich lokal anmelden und die Zugangsdaten sicher übertragen. Der Tunnel ist nicht dokumentiert.

### Modelle freischalten

1. Bestätige je Konto, dass du die Bedingungen geprüft hast.
2. Tippe oben auf einen Modellwähler und bei einem Modell auf „Prüfen“. Das schickt eine kurze Testanfrage über deinen Tarif.
3. Erst danach ist das Modell wählbar.

## Zugriff vom iPhone

Der Server hört nur auf `127.0.0.1`. Für das iPhone eignet sich ein privates Netz wie Tailscale. Es liefert HTTPS, ohne die App ins öffentliche Internet zu stellen.

1. Installiere Tailscale auf Server und iPhone und melde beide im selben Netz an.
2. Führe `npm run password` aus und trage die ausgegebene Zeile in `.env` ein.
3. Trage den Tailscale-Namen des Servers ein, zum Beispiel `DUO_ALLOWED_HOST=server.dein-netz.ts.net`.
4. Starte die App neu und führe `tailscale serve --bg 4317` aus.
5. Öffne `https://server.dein-netz.ts.net` auf dem iPhone, melde dich an und lege die Seite über „Teilen“ auf den Home-Bildschirm.

Nutze nicht `tailscale funnel`. Das würde die App öffentlich machen.

## So läuft ein Dialog

| Schritt | Aufrufe |
|---|---|
| A und B schreiben gleichzeitig ihren Einstieg | 2 |
| Je Runde antwortet zuerst B, dann A (Standard: 2 Runden) | 4 |
| Das gewählte Modell schreibt den Abschluss | 1 |

Bei der nächsten Aufgabe tauschen die Modelle die Rollen A und B.

- **Ergänzung:** Sie pausiert den Dialog nach dem laufenden Beitrag. „Weiter“ gibt sie beiden mit. Kommt sie erst während des letzten Gesprächsbeitrags, erhält sie nur noch das Abschlussmodell.
- **Rückfrage:** Mitgeschickt werden deine Nachrichten und frühere Ergebnisse, nicht der alte Dialog. Einzelne Nachrichten kannst du ausschließen. Passt nicht alles hinein, siehst du das vor dem Senden.
- **Ausfall oder Neustart:** Fertige Beiträge bleiben. Die App wiederholt nichts von selbst.
- **Ausgabelänge:** Sie ist eine Vorgabe im Auftrag. OpenAI unterstützt über diesen Zugang keine feste Grenze.

## Daten

- `data/live.db`: Chats, Aufträge und verschlüsselte ChatGPT-Zugangsdaten. Schema: [`server/schema.sql`](server/schema.sql)
- `data/claude/`: Anmeldung des offiziellen Claude-Programms, nur für diese App
- `.env`: Verschlüsselungsschlüssel. Sichere ihn getrennt von der Datenbank.

Chats liegen unverschlüsselt in der Datenbank. „Löschen“ entfernt sie auf deinem Server, nicht bei den Anbietern.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run demo` | Simulation bauen und starten |
| `npm start` | Starten nach `.env` |
| `npm test` | Tests ohne Netz und ohne Konten |
| `npm run typecheck` | Typen prüfen |
| `npm run build:browser-demo` | Simulation als einzelne Datei bauen |
| `npm run e2e:browser-demo` | Diese Datei im Browser testen |
| `npm run e2e` | Browser-Test, braucht `npm run build` und Playwright mit Chromium |
