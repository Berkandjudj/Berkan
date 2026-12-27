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

`npm run build:browser-demo` baut die Simulation als eine einzelne Datei: `dist-browser/index.html`. Sie läuft ganz im Browser, auch auf dem Handy. Chats bleiben nur in diesem Browser gespeichert.

Als private Seite auf claude.ai mit der Berechtigung `sample` antwortet nach „Mit Claude anmelden“ das echte Claude über das Konto des Betrachters. Claude fragt vorher um Erlaubnis. ChatGPT gibt es dort nicht. Die Modelle im Menü kommen aus `DUO_CLAUDE_MODELS` in `.env`, siehe [Modelle](#modelle). Ohne Angabe wählt Claude selbst.

## Live-Betrieb einrichten

Lies vorher die [Zugangsprüfung](docs/ZUGANG.md). Dort steht, was die Anbieter erlauben und was offen ist.

```bash
npm install
npm run setup      # legt .env mit Schlüssel und aktueller Claude-Modellliste an
npm run build
```

Setze in `.env` den Wert `DUO_MODE=live` und starte mit `npm start`. Simulation und Live-Betrieb nutzen getrennte Datenbanken.

### Claude verknüpfen

Öffne http://127.0.0.1:4317 auf dem Rechner, auf dem die App läuft. Tippe auf „Konten verknüpfen“, bestätige bei Claude die Bedingungen und tippe auf „Mit Claude anmelden“. Das offizielle Claude-Programm öffnet dann die Anmeldung im Browser. Die App sieht weder Passwort noch Token.

Geht kein Fenster auf oder hat der Rechner keinen Bildschirm, nutze `npm run claude:login` und danach „Prüfen“.

Schalte in deinen Claude-Einstellungen die Zusatznutzung aus. Die App bricht zwar ab, sobald Claude sie meldet, aber diese Meldung kommt erst mit einer laufenden Anfrage.

### ChatGPT verknüpfen

Tippe unter „Konten“ bei ChatGPT auf „Mit ChatGPT anmelden“. Die Anmeldung springt auf `127.0.0.1:1455` zurück. Der Browser muss also diesen Port auf dem Server erreichen. Von einem Laptop aus geht das über einen SSH-Tunnel, vom iPhone aus nicht:

```bash
ssh -L 1455:127.0.0.1:1455 -L 4317:127.0.0.1:4317 dein-server
```

Öffne danach auf dem Laptop http://127.0.0.1:4317. Den Tunnel brauchst du nur zum Anmelden und Erneuern. OpenAI beschreibt für eigene Server einen anderen Weg, nämlich lokal anmelden und die Zugangsdaten sicher übertragen. Der Tunnel ist nicht dokumentiert.

### Modelle

Tippe in der Eingabeleiste auf den Modellknopf. Dort wählst du, wer antwortet, das Modell und die Denkstufe. Der erste Tipp auf ein Modell schickt eine kurze Testanfrage über deinen Tarif. Klappt sie, ist das Modell gewählt.

- **Claude:** `npm run setup` liest alle aktiven Modelle aus [Anthropics Statusliste](https://platform.claude.com/docs/en/about-claude/model-deprecations). Ältere Versionen stehen unter „Weitere Modelle“. `npm run models` holt die Liste neu.
- **ChatGPT:** Die Liste meldet dein Konto.
- **Fable:** Kann je nach Abo über bezahlte Zusatznutzung laufen. Die App fragt deshalb vor der ersten Anfrage.
- Ob dein Abo eine ältere Version zulässt, zeigt erst die Testanfrage. Scheitert sie, bleibt das Modell gesperrt.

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
