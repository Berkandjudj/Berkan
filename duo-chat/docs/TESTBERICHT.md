# Testbericht

Stand: 27. Dezember 2026, Node.js 22.24, Linux, Chromium über Playwright.

## Ergebnis

| Prüfung | Ergebnis |
|---|---|
| `npm test` | 54 von 54 bestanden |
| `npm run e2e`, 390 Pixel hell und Desktop dunkel | 14 von 14 Abläufen bestanden |
| `npm run e2e:browser-demo`, Link ohne Server, 390 Pixel | 4 von 4 Abläufen bestanden, Claude dabei nachgebaut |
| `npm run typecheck` | ohne Fehler |
| `npm run models` mit Anthropics echter Liste | 15 Modelle gelesen, keines davon aufgerufen |
| `npm audit` | keine bekannten Schwachstellen |
| Installation nach README in einer frischen Kopie | Simulation startet |
| Live-Start ohne Konten, mit absichtlich gesetzten API-Schlüsseln | Schlüssel ignoriert, Dialog gesperrt, nur `127.0.0.1` offen |
| Alle 15 Claude-Modelle durch das echte Claude-Programm, Anbieterseite lokal nachgebaut | jede Anfrage trug genau die gewählte Kennung und keine Werkzeuge |
| **Echter Aufruf bei OpenAI** | **nicht getestet** |
| **Echter Aufruf bei Anthropic** | **nicht getestet** |

## Geforderte Fälle

| Fall | Geprüft mit | Ergebnis |
|---|---|---|
| Beide Einstiege starten parallel | Simulation | bestanden |
| B erhält die Frage von A | Simulation | bestanden |
| B nennt eine neue Bedingung, A sieht sie im nächsten Zug | Simulation | bestanden |
| Ergänzungen erreichen beide Modelle | Simulation, Browser | bestanden |
| Sieben Aufrufe im Standardfall | Simulation, Browser | bestanden |
| Stopp ohne Abschluss | Simulation, Browser | bestanden |
| Vorzeitiger Abschluss | Simulation, Browser | bestanden |
| Zeitüberschreitung | Simulation | bestanden |
| Export als Markdown | Simulation, Browser | bestanden |
| Getrennter Widerruf | Simulation, Browser | bestanden |
| Neustart mitten im Dialog | Simulation, Browser | bestanden |
| Sperre gegen API-Umschaltung | Adapter und Live-Start | bestanden |
| Ohne Freigabe startet kein Dialog | Simulation, Browser, Live-Start | bestanden |
| Gewähltes Modell steht in der Anfrage, fremde oder fehlende Modellangabe bricht ab | Claude-Programm und OpenAI-Client gegen Nachbau, Browser | bestanden |
| Beim Senden gilt die angezeigte Auswahl | Simulation | bestanden |
| Doppeltipp und Neuladen | Simulation, Browser | bestanden |

Der ChatGPT-Anmeldefluss mit PKCE, Erneuerung und Widerruf lief gegen einen nachgebauten Anbieter. Beim offiziellen Claude-Programm wurden nur der Anmeldestatus und das Öffnen der Anmeldeseite geprüft, unter Linux. Der Anmelde-Knopf selbst lief gegen ein Ersatzprogramm.

Gegenprobe: Vier absichtlich eingebaute Fehler, drei haben die Tests erkannt. Unerkannt blieb eine Änderung am Abbruch vor dem ersten Zeichen, weil eine zweite Prüfung denselben Fall abfängt.

## Offene Punkte

Die Modellprüfung stützt sich auf die Kennung, die der Anbieter in seiner Antwort meldet. Im Link bestätigt claude.ai nur, ob das gewählte Modell geantwortet hat. Bei „Automatisch“ bleibt offen, welches es war.

1. **Echte Konten:** Anmeldung, Modellliste, Streaming und Fehlermeldungen beider Anbieter müssen mit deinen Konten geprüft werden. Dabei können Anpassungen nötig werden.
2. **Bedingungen:** Ob beide Anbieter den Betrieb auf deinem privaten Server erlauben, ist nicht abschließend geklärt. Siehe [Zugangsprüfung](ZUGANG.md).
3. **OpenAI-Dokumentation:** Sie lag nur in Suchauszügen vor.
4. **Claude-Zugangsdaten:** Sie liegen beim offiziellen Programm und nicht verschlüsselt in der App. Einen Widerruf beim Anbieter bestätigt das Programm nicht.
5. **iPhone:** Getestet wurde die Größe eines iPhones in Chromium, kein echtes Gerät. Prüfe besonders die Eingabe über der Tastatur in Safari.
6. **Tailscale und SSH-Tunnel:** Beide Anleitungen sind nicht praktisch getestet.
