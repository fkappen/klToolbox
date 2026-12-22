# dev/ – Prüf-Harness

Werkzeuge für die Entwicklung. Nichts hiervon landet im Paket (`Build-All.ps1`
verpackt nur `chromium/` bzw. `firefox/`).

## Build-Icons.ps1

Erzeugt `chromium/icons.js` (Lucide-Icons als Inline-SVG, ISC-Lizenz) aus
`lucide-static` in fester Version. Neue Icons in der Liste im Script ergänzen
und neu erzeugen – `icons.js` nicht von Hand ändern.

## Render-Popup.ps1

Rendert `chromium/popup.html` ohne installierte Erweiterung als Screenshot,
je einmal hell, dunkel und „Automatisch“:

```powershell
.\dev\Render-Popup.ps1
# Ausgabe: dev\out\popup-light.png, popup-dark.png, popup-auto.png
```

Grundlage sind die neutralen Beispieldaten in `sample-settings.json`. Eigene
Einstellungen (etwa der Firmen-Export aus Optionen → Sicherung) kommen nach
`dev/local-settings.json` – die Datei bleibt per `.gitignore` lokal und
überlagert die Beispieldaten. Alternativ `-Settings <datei.json>`.

Der Harness ersetzt die Erweiterungs-API durch `fake-chrome.js` (Attrappe:
Storage liefert die Beispieldaten, alles andere sind Leerfunktionen). Er
braucht einen Chromium-Browser (Edge, Chrome oder Brave werden gesucht,
sonst `-Browser <pfad>`).

Hell und dunkel werden über die Einstellung `theme` der Erweiterung erzwungen,
nicht über Browser-Schalter – die greifen im Headless-Modus nicht zuverlässig.

## Test-Module.js, Test-Slots.js

Logikprüfungen ohne Browser: `node dev/Test-Module.js` (Sicherung, Export und
Import ohne Tokens, Gleichstand der Ausschlusslisten in `background.js` und
`options.js`, Anrede, Auslastung, Absagen, Chat-Verlauf) und
`node dev/Test-Slots.js` (Terminslots). Vor jeder Fassung laufen lassen.

## testseite/ – Ticket-Module ohne Ticketsystem

`testseite/ticket.html` baut ein Ticketfenster nach (nur die Stellen, an denen
die Module ansetzen) und lädt die Ticket-Module direkt aus `chromium/` – in
derselben Reihenfolge wie die Erweiterung. `testseite/fake-chrome-ticket.js`
spielt den Hintergrund-Dienst nach. Alle Daten sind erfunden (Muster GmbH,
`*.example`), nichts geht ins Netz. Damit lassen sich Termin-Fenster,
Mail-Fenster (Vorlagen, Anrede), Ticket-Leiste und „Zuweisen“ prüfen, bevor
eine Fassung an die Kollegen geht.

```powershell
# im Ordner klToolbox
python -m http.server 8765 --bind 127.0.0.1
# dann im Browser: http://127.0.0.1:8765/dev/testseite/ticket.html
```

Über einen lokalen Webserver öffnen, nicht als Datei (die Vornamensliste wird
nachgeladen). Die installierte Erweiterung stört nicht – sie ist nur für das
Ticketsystem registriert.

Steuerung über die Adresse (beliebig kombinierbar):

| Parameter | Werte | Wirkung |
|---|---|---|
| `m365` | `bereit` (Standard), `abgemeldet`, `abgelaufen`, `uneingerichtet`, `keinzugriff`, `ohneidentity`, `stumm` | Zustand der Microsoft-Anmeldung; `stumm` = der Hintergrund-Dienst antwortet nicht |
| `info` | `ansprechpartner` (Standard), `kunde`, `ohne`, `reauth`, `fehler`, `wackelt`, `stumm`, `aus` | Antwort der Monitoring-API; `kunde` = kein Gerät zum Ansprechpartner, nur Arbeitsplätze des Kunden; `ohne` = Kunde in keinem System angelegt (Chips „fehlt“); `wackelt` = die ersten zwei Anfragen scheitern (Klick auf den Hinweis fragt erneut); `stumm` = der Hintergrund-Dienst antwortet gar nicht (nach 20 s Hinweis und Diagnose-Eintrag „Monitoring (Seite)") |
| `mail` | `neu`, `antwort`, `ohnean`, `ohneleiste` | öffnet das Mail-Fenster; `antwort` mit zitiertem Mailkopf („An:“ im Text); die letzten beiden lösen die Selbstprüfung aus |
| `ticket` | `ok` (Standard), `ohneleiste`, `ohnenr`, `ohnejoin`, `nurtitel`, `geparkt` | Aufbau des Ticketfensters; `ohneleiste` und `ohnenr` lösen die Selbstprüfung aus (nach etwa 7 s); `ohnejoin` = Knopf „Zusammenführen“ fehlt (Nummer über den Kopier-Knopf), `nurtitel` = Nummer nur im Fenstertitel – beide liefern die Nummer und einen Diagnose-Hinweis |
| `eintrag` | `1`, `ohnestatus` | Eintragsformular unten im Ticket; gespeicherte Einträge stehen in `KLT_TEST.eintraege`. `ohnestatus` = der Status lässt sich nicht wählen |
| `mailnr` | Zahl | Ticketnummer hinter dem Betreff im Mail-Fenster (Standard 123456); eine andere prüft die Sperre in „Terminslots“ |
| `kalender` | `leer` (Standard), `belegt`, `fehler` | eigener Kalender; `fehler` = die zweite Terminanlage scheitert (Terminslots müssen die erste zurücknehmen) |
| `buchung` | `0` (Standard), `1`, `2` | Anzahl der hinterlegten Buchungslinks (Fenster „Terminslots“, unten) |
| `klick` | `termin`, `m365`, `anrede`, `vorlagen`, `slots`, `slotsuche`, `zuweisen`, `ninja`, `fern` (kommagetrennt, der Reihe nach) | klickt nach dem Aufbau die genannten Knöpfe |
| `w` | Zahl | Breite des Ticketfensters in Pixeln |

Beispiele: `?m365=abgemeldet&klick=termin,m365` · `?mail=antwort&klick=anrede` ·
`?info=kunde&klick=ninja` · `?ticket=ohneleiste`

Unten auf der Seite steht ein Protokoll: gefundene Knöpfe, Inhalt der
Monitoring-Zeile, erste Zeile des Mail-Editors, Meldungen der Selbstprüfung
(„Diagnose“) und Fehler aus der Konsole. „Fehler: keine“ ist das Ziel.

Grenzen: Die Seite prüft die Module gegen den NACHBAU. Ändert das echte
Ticketsystem seinen Aufbau, merkt das die Testseite nicht – dafür gibt es die
Selbstprüfung in den Modulen („Diagnose kopieren“ im Popup). Der
Hintergrund-Dienst selbst (Anmeldung, Graph, Monitoring-API) läuft hier nicht.

## Test-Slots.js

Prüft die Rechenlogik von „Terminslots“ (`chromium/slots-modell.js`) ohne
Browser: `node dev/Test-Slots.js` – am Ende muss „ALLE OK“ stehen.

## Vor einer Auslieferung

Mehrere kleine Fassungen am selben Tag kosten die Kollegen jedes Mal einen
Neustart des Browsers und ein „Was ist neu?“. Besser sammeln und einmal
ausliefern:

1. Testseite mit den Fällen oben durchgehen (Protokoll ohne Fehler).
2. `Render-Popup.ps1` – Popup hell und dunkel ansehen.
3. `Build-All.ps1`, die Fassung im eigenen Browser laden und ein echtes Ticket
   öffnen: Leiste, Termin, „Zuweisen“, Mail mit „Anrede“.
4. Erst dann `neu.json` abschließen und verteilen.
