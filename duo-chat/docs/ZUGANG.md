# Zugangsprüfung für beide Abos

Stand: 26. Dezember 2026. Diese Prüfung liest nur die Dokumentation. Kein Konto war verbunden, der genaue Tarif ist nicht bekannt.

## Ergebnis

| | OpenAI | Anthropic |
|---|---|---|
| Offizieller Weg | „Sign in with ChatGPT“ mit PKCE | Claude Agent SDK mit Anmeldung im offiziellen Programm |
| Nutzung über den Tarif | Eigene Berechtigung `chatgpt.tokens.use.direct` | Zählt auf die Limits des Tarifs |
| Privates Projekt | Genannt: „personal projects that run locally“ | Nicht ausdrücklich geregelt |
| **Was fehlt** | Deine Anmeldung mit dieser Berechtigung. Klärung, ob ein privater Server als „locally“ gilt | Deine Anmeldung. Klärung, ob eine selbst gebaute App für dich allein erlaubt ist |

Die App startet deshalb keinen Live-Dialog, bevor du je Konto bestätigst, dass du die Bedingungen geprüft hast.

## OpenAI

Die Seiten unter developers.openai.com waren aus der Entwicklungsumgebung nicht direkt erreichbar. Die Angaben stammen aus Suchauszügen dieser Seiten. Lies sie vor dem Verbinden selbst nach.

- Das [Cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt) nennt zum Start drei Gruppen: Open-Source-Projekte, „personal projects that run locally“ und ausgewählte private Apps. Den Code musst du dafür nicht veröffentlichen.
- Der [Quickstart](https://developers.openai.com/siwc/quickstart) nennt nur „all open-source partners and selected private clients“. Die Seiten widersprechen sich also teilweise.
- Für [eigene Server](https://developers.openai.com/siwc/token-sharing-open-source/self-hosted-vms) gibt es eine eigene Anleitung.
- Eine Anmeldung allein erlaubt keine Modellanfragen. Die App prüft die erteilte Berechtigung.
- Die Modellliste ist kein Nachweis für den Zugang. Erst eine abgeschlossene Antwort zählt, daher der Testaufruf je Modell.
- Nicht unterstützt werden laut [Einschränkungen](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) unter anderem `max_output_tokens` und `temperature`.

## Anthropic

- [Artikel 15036540](https://support.claude.com/en/articles/15036540): Mit Tarifanmeldung zählt das Agent SDK auf die Limits des Abos.
- [Rechtliche Hinweise](https://code.claude.com/docs/en/legal-and-compliance): Die Tarifanmeldung ist für Claude Code und eigene Anthropic-Anwendungen gedacht. Wer Produkte oder Dienste baut, soll API-Schlüssel verwenden. Fremde Apps dürfen keine Claude-Anmeldung anbieten und keine Anmeldedaten einsammeln oder speichern.
- Ob eine App für genau einen Nutzer auf eigenem Server ein solches Produkt ist, steht dort nicht. Im Zweifel frag den Support von Anthropic.
- Der Knopf „Mit Claude anmelden“ startet nur das unveränderte offizielle Programm. Anmeldung und Zugangsdaten bleiben bei ihm.
- In der Seite auf claude.ai läuft Claude über die dafür vorgesehene Funktion der Plattform, mit Zustimmung des Betrachters.
- Gib die App nicht an andere weiter. Dann gelten die Verbote für fremde Apps.

**Abweichung vom Auftrag:** Die Claude-Zugangsdaten liegen nicht verschlüsselt in der App-Datenbank, weil Anthropic das Speichern durch fremde Apps untersagt. Das offizielle Programm verwahrt sie selbst unter `data/claude`, auf Linux in einer Datei mit Rechten nur für deinen Benutzer. Lege den Ordner auf eine verschlüsselte Festplatte.

## Keine Zusatzkosten

- Die App entfernt beim Start alle Variablen, die eine bezahlte API aktivieren könnten, und meldet sie.
- Das Claude-Programm bekommt nur eine feste Liste harmloser Variablen. Meldet es trotzdem einen Schlüssel oder Zusatznutzung, bricht die App ab.
- [Modellseite von Claude Code](https://code.claude.com/docs/en/model-config): Fable kann je nach Tarif über Zusatznutzung laufen, in Apps ohne Rückfrage. Deshalb verlangt Duo Chat dafür vorher deine Zustimmung und sperrt Fable, sobald Claude Zusatznutzung meldet. Im Link auf claude.ai kommt eine solche Meldung nicht an, dort bleibt nur die Zustimmung.
- An OpenAI geht nur das Token der Tarifanmeldung.
- Guthaben oder Zusatznutzung in deinen Konten kann die App nicht abschalten. Prüfe beides in den Einstellungen der Anbieter.
