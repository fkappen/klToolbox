// Version
// version = "1.22.0"
// datum   = "2026-12-22"
// autor   = "FK"
//
// Content-Script: Vorlagen-Button im Mail-Fenster des Ticketsystems
// (Host wird zur Laufzeit registriert, siehe background.js).
// Fuegt die gewaehlte Vorlage vor der Signatur bzw. am Cursor ein.

// ------------------------------------------------- Aktives Ticketfenster
// Gemeinsam fuer alle Ticket-Module (dieses Script laedt als erstes Modul).
// Das Ticketsystem haelt mehrere Ticketfenster gleichzeitig im Dokument:
// geparkte (minimierte) Fenster bleiben erhalten und stehen VOR dem aktiven.
// Wer im ganzen Dokument sucht, liest deshalb Kunde, Ticketnummer und
// Ansprechpartner des geparkten Tickets (Fehlermeldung 2026-11-26: Termin
// im Ticket A zeigte die Daten von Ticket B). Alle Auslese-Stellen suchen
// darum nur im aktiven Ticketfenster:
//   - DHTMLX-Fenster (.dhtmlx_window_active/_inactive) mit Ticket-Toolbar,
//   - nicht geparkt (geparkt = nur die Titelzeile, ca. 30 px hoch),
//   - das aktive, sonst das mit dem hoechsten z-index (z. B. wenn gerade
//     das Mail-Fenster aktiv ist).
// Ohne passendes Fenster gilt das ganze Dokument (bisheriges Verhalten).
var klTicketRootCache = null;
var klTicketRootAt = 0;
function klTicketRoot() {
    var jetzt = Date.now();
    if (klTicketRootCache && jetzt - klTicketRootAt < 200 &&
        (klTicketRootCache === document || klTicketRootCache.isConnected)) {
        return klTicketRootCache;
    }
    var best = null;
    var bestZ = -Infinity;
    var toolbars = document.querySelectorAll(".ap-toolbar--fullscreen-at-top");
    for (var i = 0; i < toolbars.length; i++) {
        var win = toolbars[i].closest(".dhtmlx_window_active, .dhtmlx_window_inactive");
        if (!win || win.getBoundingClientRect().height < 80) {
            continue;
        }
        var z = Number(getComputedStyle(win).zIndex) || 0;
        if (win.classList.contains("dhtmlx_window_active")) {
            z += 1000000;
        }
        if (z >= bestZ) {
            bestZ = z;
            best = win;
        }
    }
    klTicketRootCache = best || document;
    klTicketRootAt = jetzt;
    return klTicketRootCache;
}

// Ticketnummer des aktiven Ticketfensters, "" wenn keine lesbar ist. Global
// fuer alle Ticket-Module. Drei Wege, der sicherste zuerst:
//  1) <li>123456 ... <i class="ap-icon-arrow-join"></i></li> (Knopf
//     "Tickets zusammenfuehren" neben der Nummer)
//  2) derselbe <li> ohne diesen Knopf, erkannt am Kopier-Knopf
//     (ap-icon-page-copy) - der eigene Text ist dann genau die Nummer
//  3) der Fenstertitel "Ticket #123456 - ..."
// Weg 2 und 3 seit 2026-12-15: der Zusammenfuehren-Knopf fehlte in einem
// Ticket, Termin und Bestaetigung blieben dadurch ohne Nummer.
function klTicketNr() {
    var root = klTicketRoot();
    var lis = root.querySelectorAll("li");
    var i, m;
    for (i = 0; i < lis.length; i++) {
        if (lis[i].querySelector("i.ap-icon-arrow-join")) {
            m = (lis[i].textContent || "").trim().match(/^(\d{4,10})/);
            if (m) {
                return m[1];
            }
        }
    }
    for (i = 0; i < lis.length; i++) {
        if (lis[i].querySelector("i.ap-icon-page-copy")) {
            m = (lis[i].textContent || "").trim().match(/^(\d{4,10})$/);
            if (m) {
                klDiag("Ticketsystem", "Ticketnummer ohne den Knopf „Zusammenführen“ gelesen (Kopier-Knopf als Anker).");
                return m[1];
            }
        }
    }
    if (root !== document) {
        var titel = root.querySelector(".dhtmlx_wins_title");
        m = titel ? (titel.textContent || "").trim().match(/^Ticket #(\d{4,10})(?!\d)/) : null;
        if (m) {
            klDiag("Ticketsystem", "Ticketnummer nur über den Fenstertitel gelesen (Anker neben der Nummer fehlt).");
            return m[1];
        }
    }
    return "";
}

// ------------------------------------------------------------- Diagnose
// Global fuer alle Ticket-Module: meldet eine Auffaelligkeit an den
// Hintergrund-Dienst (Ringpuffer, im Popup ueber "Diagnose kopieren"
// abrufbar). Je Seite und Text nur einmal. Der Text darf keine Namen,
// Adressen oder Ticketinhalte enthalten.
var klDiagGemeldet = {};
function klDiag(quelle, text) {
    var k = quelle + "|" + text;
    if (klDiagGemeldet[k]) {
        return;
    }
    klDiagGemeldet[k] = true;
    console.warn("klToolbox Diagnose (" + quelle + "): " + text);
    try {
        chrome.runtime.sendMessage({ type: "diagMeld", quelle: quelle, text: text }, function () {
            void chrome.runtime.lastError;
        });
    } catch (err) {
        console.info("klToolbox: Diagnose nicht meldbar:", err);
    }
}

// ------------------------------------------------------- "per Du"-Merkliste
// Global wie klTicketRoot(), damit content-extras.js (Knopf im Ticket) und
// die Anrede unten dieselbe Liste nutzen. Die Liste ist persoenlich und
// liegt nur lokal im Browser (storage.local, Schluessel duKontakte); sie
// wird weder exportiert noch importiert.
// Eintrag: { k: "armin mueller", name: "Armin Müller", kunde: "12345", seit: "2026-11-30" }
var klDuListe = [];

// "Müller, Armin" / "Armin Müller (WB)" / "\"Kunz, Carina\"" ->
// { key: "armin mueller", vorname: "Armin", name: "Armin Müller" }.
// Ohne erkennbaren Vor- UND Nachnamen bleibt key leer (kein Merken moeglich).
function klDuNorm(raw) {
    var leer = { key: "", vorname: "", name: "" };
    var name = String(raw || "")
        .replace(/<[^<>]*>/g, " ")
        .replace(/["'„“”]/g, " ")
        .replace(/\([^)]*\)?/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    var komma = /^([^,]+),\s*(.+)$/.exec(name);
    if (komma) {
        name = komma[2].trim() + " " + komma[1].trim();
    }
    var tokens = name.split(/\s+/).filter(function (t) {
        return t && !/^(herr|frau|dr|prof|dipl|mag|med)\.?$/i.test(t);
    });
    if (tokens.length < 2) {
        return leer;
    }
    var key = tokens.join(" ").toLowerCase()
        .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
    try {
        key = key.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    } catch (err) {
        // aeltere Engines ohne normalize(): Umlaute sind oben schon abgedeckt
    }
    return { key: key, vorname: tokens[0], name: tokens.join(" ") };
}

// Kundennummer des aktiven Tickets (<strong>12345 - Muster GmbH</strong>)
function klDuKunde() {
    var strongs = klTicketRoot().querySelectorAll("strong");
    for (var i = 0; i < strongs.length; i++) {
        var m = /^(\d{3,8})\s*-\s*.{2,}$/.exec((strongs[i].textContent || "").trim());
        if (m) {
            return m[1];
        }
    }
    return "";
}

// Gleicher Name zaehlt nur beim selben Kunden (zwei "Stefan Müller" bei
// verschiedenen Kunden sind verschiedene Personen); ist die Kundennummer
// auf einer Seite unbekannt, entscheidet der Name allein.
function klDuTreffer(e, key, kunde) {
    return e && e.k === key && (!e.kunde || !kunde || e.kunde === kunde);
}

function klDuIst(raw, kunde) {
    var d = klDuNorm(raw);
    if (!d.key) {
        return false;
    }
    for (var i = 0; i < klDuListe.length; i++) {
        if (klDuTreffer(klDuListe[i], d.key, kunde)) {
            return true;
        }
    }
    return false;
}

function klDuSetze(raw, kunde, an, fertig) {
    var d = klDuNorm(raw);
    if (!d.key) {
        return;
    }
    // frisch lesen: ein zweiter Tab kann die Liste inzwischen geaendert haben
    chrome.storage.local.get({ duKontakte: [] }, function (items) {
        var liste = Array.isArray(items.duKontakte) ? items.duKontakte : [];
        liste = liste.filter(function (e) { return !klDuTreffer(e, d.key, kunde); });
        if (an) {
            liste.push({ k: d.key, name: d.name, kunde: kunde || "", seit: new Date().toISOString().slice(0, 10) });
        }
        klDuListe = liste;
        chrome.storage.local.set({ duKontakte: liste }, function () {
            if (chrome.runtime.lastError) {
                console.warn("klToolbox: Du-Liste nicht gespeichert:", chrome.runtime.lastError.message);
            }
            if (fertig) {
                fertig();
            }
        });
    });
}

chrome.storage.local.get({ duKontakte: [] }, function (items) {
    klDuListe = Array.isArray(items.duKontakte) ? items.duKontakte : [];
});
chrome.storage.onChanged.addListener(function (ch, area) {
    if (area === "local" && ch.duKontakte) {
        klDuListe = Array.isArray(ch.duKontakte.newValue) ? ch.duKontakte.newValue : [];
    }
});

(function () {
    "use strict";

    // ------------------------------------------------- Branding (CSS-Variablen)
    // content.css nutzt var(--klt-brand-*) mit neutralen Fallbacks;
    // Firmenfarben kommen erst per Settings-Import (brandPrimary/brandAccent).
    function kltShade(hex, pct) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
        if (!m) {
            return hex;
        }
        const n = parseInt(m[1], 16);
        const f = (v) => Math.max(0, Math.min(255, Math.round(v * (1 + pct))));
        const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
        return "#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
    }

    // Aufhellen Richtung Weiss (0..1) - helle Stufen der Primaerfarbe
    function kltTint(hex, pct) {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
        if (!m) {
            return hex;
        }
        const n = parseInt(m[1], 16);
        const f = (v) => Math.max(0, Math.min(255, Math.round(v + (255 - v) * pct)));
        const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
        return "#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
    }

    // Wie im Popup: nur die Basisfarben setzen (--klt-brand-*, eigener
    // Namensraum auf <html>), die Rollen leitet content.css daraus ab.
    // Farbschema: html[data-klt-theme] = light|dark, ohne Attribut = System.
    function kltApplyBrand(items) {
        const root = document.documentElement;
        if (items.brandPrimary) {
            root.style.setProperty("--klt-brand-p", items.brandPrimary);
            root.style.setProperty("--klt-brand-p-100", kltTint(items.brandPrimary, 0.9));
            root.style.setProperty("--klt-brand-p-300", kltTint(items.brandPrimary, 0.4));
            root.style.setProperty("--klt-brand-p-600", kltShade(items.brandPrimary, -0.15));
            root.style.setProperty("--klt-brand-p-700", kltShade(items.brandPrimary, -0.3));
        }
        if (items.brandAccent) {
            root.style.setProperty("--klt-brand-a", items.brandAccent);
        }
        if (items.theme === "light" || items.theme === "dark") {
            root.setAttribute("data-klt-theme", items.theme);
        } else {
            root.removeAttribute("data-klt-theme");
        }
    }

    const KLT_BRAND_KEYS = { brandPrimary: "", brandAccent: "", theme: "auto" };
    chrome.storage.local.get(KLT_BRAND_KEYS, kltApplyBrand);
    chrome.storage.onChanged.addListener((ch, area) => {
        if (area === "local" && (ch.brandPrimary || ch.brandAccent || ch.theme)) {
            chrome.storage.local.get(KLT_BRAND_KEYS, kltApplyBrand);
        }
    });

    // Hinweis: Die Vorlagen enthalten bewusst KEINE Grussformel am Ende,
    // da die Signatur im Ticketsystem bereits im Textfeld steht.
    const DEFAULT_TEMPLATES = [
        {
            name: "Eingangsbestätigung",
            text: "{gruss} {anrede},\n\nvielen Dank für Ihre Nachricht. Ihr Anliegen ist bei uns eingegangen und wurde als Ticket aufgenommen.\n\nWir kümmern uns schnellstmöglich darum und melden uns, sobald es Neuigkeiten gibt."
        },
        {
            name: "Rückfrage – Informationen benötigt",
            text: "{gruss} {anrede},\n\nvielen Dank für Ihre Meldung. Um das Anliegen zielgerichtet bearbeiten zu können, benötigen wir noch folgende Informationen:\n\n- Betroffener Benutzer / Rechnername:\n- Seit wann tritt das Verhalten auf?\n- Tritt das Problem dauerhaft oder nur sporadisch auf?\n- Gibt es eine Fehlermeldung (gerne als Screenshot)?\n\nVielen Dank vorab für Ihre Rückmeldung."
        },
        {
            name: "Performance – Rückfragen zur Analyse",
            text: "{gruss} {anrede},\n\nvielen Dank für Ihre Meldung. Damit wir die Ursache der Verlangsamung gezielt eingrenzen können, benötigen wir noch einige Angaben:\n\n- Wen betrifft es? (einzelner Benutzer, mehrere oder alle)\n- Wann tritt es auf? (dauerhaft, zu bestimmten Uhrzeiten, seit wann)\n- In welchen Anwendungen macht es sich bemerkbar? (z. B. DATEV, Outlook, Browser – oder generell)\n- Wie äußert es sich: startet die Anwendung langsam oder reagieren Eingaben verzögert?\n\nJe genauer die Angaben, desto schneller finden wir die Ursache. Vielen Dank vorab für Ihre Rückmeldung."
        },
        {
            name: "Fernwartung anbieten",
            text: "{gruss} {anrede},\n\nzur weiteren Analyse würden wir uns gerne per Fernwartung auf das betroffene System aufschalten.\n\nBitte teilen Sie uns kurz mit, wann es Ihnen passt und unter welcher Rufnummer wir Sie am besten erreichen. Alternativ können Sie uns auch direkt anrufen – wir schalten uns dann gemeinsam auf."
        },
        {
            name: "Zwischenbescheid",
            text: "{gruss} {anrede},\n\nein kurzer Zwischenstand zu Ihrem Ticket: Das Thema ist bei uns in Bearbeitung.\n\n[Aktueller Stand / nächste Schritte]\n\nWir melden uns, sobald es Neuigkeiten gibt. Vielen Dank für Ihre Geduld."
        },
        {
            name: "Homeoffice / VPN – instabile Verbindung",
            text: "{gruss} {anrede},\n\nnach Ihrer Beschreibung spricht vieles dafür, dass die Ursache in einer instabilen Internet- bzw. WLAN-Verbindung liegt.\n\nFalls möglich, testen Sie die Verbindung bitte einmal über ein Netzwerkkabel, um das WLAN als Fehlerquelle auszuschließen.\n\nDass normales Surfen funktioniert, ist dabei leider kein aussagekräftiges Kriterium: Webanwendungen gleichen kurze Verbindungsunterbrechungen oder Paketverluste in der Regel unbemerkt durch erneute Übertragungen aus. Eine VPN-Verbindung im Homeoffice reagiert darauf deutlich empfindlicher – bereits kurze Abbrüche können dazu führen, dass der Tunnel getrennt und neu aufgebaut werden muss.\n\nSollte das Problem auch mit Netzwerkkabel weiterhin auftreten, prüfen wir die Ursache gerne gemeinsam weiter."
        },
        {
            name: "Gelöst / Ticket schließen",
            text: "{gruss} {anrede},\n\ndas Anliegen ist aus unserer Sicht gelöst, daher schließen wir das Ticket.\n\nSollte das Problem erneut auftreten oder noch etwas offen sein, melden Sie sich gerne jederzeit – wir öffnen das Ticket dann wieder.\n\nVielen Dank für die gute Zusammenarbeit."
        },
        {
            name: "Erinnerung – keine Rückmeldung",
            text: "{gruss} {anrede},\n\nzu Ihrem Ticket hatten wir Ihnen eine Rückfrage gestellt, bisher jedoch keine Rückmeldung erhalten. Gerne möchten wir das Anliegen für Sie weiterbearbeiten – eine kurze Rückinfo genügt.\n\nSollten wir in den nächsten Tagen nichts von Ihnen hören, schließen wir das Ticket vorsorglich. Sie können es jederzeit durch eine Antwort wieder öffnen."
        }
    ];

    // Eintrags-Vorlagen: eigene, kuerzere Liste fuer interne Ticket-Eintraege
    const DEFAULT_ENTRY_TEMPLATES = [
        { name: "Nicht erreicht", text: "Kunde telefonisch nicht erreicht ({datum}, {zeit})." },
        { name: "Rückruf erledigt", text: "Rückruf mit dem Kunden erfolgt ({datum}, {zeit}). Ergebnis:\n- " },
        { name: "Arbeiten abgeschlossen", text: "Arbeiten abgeschlossen und mit dem Kunden abgestimmt ({datum})." },
        { name: "Warte auf Rückmeldung", text: "Warte auf Rückmeldung des Kunden (angefragt am {datum})." }
    ];

    // Eigene Vornamen (Optionen -> Anrede-Erkennung): ergaenzen die
    // eingebauten Listen und haben VORRANG - so lassen sich Fehltreffer
    // sofort korrigieren, ohne auf eine neue Version zu warten.
    let eigenW = new Set();
    let eigenM = new Set();
    let eigenN = new Set();

    const EIGENE_NAMEN_KEYS = {
        eigeneVornamenW: "",
        eigeneVornamenM: "",
        eigeneVornamenNeutral: ""
    };

    function parseVornamenListe(text) {
        return new Set(String(text || "")
            .split(/[\s,;]+/)
            .map((s) => normalizeVorname(s.trim()))
            .filter((s) => s.length > 0));
    }

    function applyEigeneVornamen(items) {
        eigenW = parseVornamenListe(items.eigeneVornamenW);
        eigenM = parseVornamenListe(items.eigeneVornamenM);
        eigenN = parseVornamenListe(items.eigeneVornamenNeutral);
    }

    chrome.storage.local.get(EIGENE_NAMEN_KEYS, applyEigeneVornamen);
    chrome.storage.onChanged.addListener((ch, area) => {
        if (area !== "local") {
            return;
        }
        if (ch.eigeneVornamenW || ch.eigeneVornamenM || ch.eigeneVornamenNeutral) {
            chrome.storage.local.get(EIGENE_NAMEN_KEYS, applyEigeneVornamen);
        }
    });

    // Nur im Frame mit sichtbaren Eingabefeldern oder im Top-Frame Button anzeigen -
    // der Panel-Code laeuft aber in jedem Frame, damit das Einfuegen dort klappt,
    // wo der Editor tatsaechlich liegt.
    let lastTarget = null;      // Element (input/textarea/contenteditable)
    let lastRange = null;       // Range fuer contenteditable
    let panelOpen = false;
    let panelEditor = null;     // Editor des Mail-Fensters, aus dem das Panel geoeffnet wurde
    let panelKind = "mail";     // "mail" = Mail-Vorlagen, "entry" = Eintrags-Vorlagen

    // ---------------------------------------------------------- Fokus-Tracking

    document.addEventListener("focusin", (e) => {
        const el = e.target;
        if (isEditable(el)) {
            lastTarget = el;
        }
    });

    document.addEventListener("selectionchange", () => {
        if (lastTarget && isContentEditable(lastTarget)) {
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                const range = sel.getRangeAt(0);
                if (lastTarget.contains(range.startContainer)) {
                    lastRange = range.cloneRange();
                }
            }
        }
    });

    function isEditable(el) {
        if (!el || el.closest && el.closest("#__vorlagen_panel, #__vorlagen_btn")) {
            return false;
        }
        if (el.tagName === "TEXTAREA") {
            return true;
        }
        if (el.tagName === "INPUT" && /^(text|search)$/i.test(el.type)) {
            return true;
        }
        return isContentEditable(el);
    }

    function isContentEditable(el) {
        return !!(el && el.isContentEditable);
    }

    // ---------------------------------------------------------- Einfuegen

    // Tageszeitabhaengiger Gruss: bis 11 Uhr Morgen, bis 18 Uhr Tag, danach Abend
    function tagesGruss() {
        const h = new Date().getHours();
        if (h < 11) {
            return "Guten Morgen";
        }
        if (h < 18) {
            return "Guten Tag";
        }
        return "Guten Abend";
    }

    function applyPlaceholders(text, editor) {
        const now = new Date();
        const datum = now.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
        const zeit = now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
        // per Du: "Hallo Armin," statt "Guten Tag Herr Müller,"
        const du = duAlle(editor);
        let out = text
            .replace(/\{gruss\}/gi, du ? "Hallo" : tagesGruss())
            .replace(/\{datum\}/gi, datum)
            .replace(/\{zeit\}/gi, zeit + " Uhr");
        if (/\{anrede\}/i.test(out)) {
            const anrede = mehrereEmpfaenger(editor) ? "zusammen" : buildAnrede(editor);
            // Ohne Empfaenger faellt der Platzhalter samt fuehrendem
            // Leerzeichen weg: "{gruss} {anrede}," -> "Guten Tag,"
            out = out.replace(/ ?\{anrede\}/gi, anrede ? " " + anrede : "");
        }
        return out;
    }

    // ---------------------------------------------------------- Anrede

    // Vornamen fuer die Anrede-Erkennung (vornamen.json im Paket, generiert
    // aus amtlichen Statistiken, ~10.000 Namen in Normalform). Die Liste
    // wird ERST BEI BEDARF ueber den Hintergrund-Dienst geladen - beim
    // Oeffnen des Vorlagen-Panels - statt auf jeder Ticketseite als 77-KB-
    // Script zu laufen. Bewusst konservativ: Ist der Vorname nicht eindeutig
    // zuzuordnen, wird NICHT geraten, sondern neutral der volle Name
    // verwendet ("Guten Tag Jasmin Schneiss,").
    let VORNAMEN_W = new Set();
    let VORNAMEN_M = new Set();
    // Geschlechtsneutral gebrauchte Vornamen: hier wird BEWUSST nicht geraten,
    // sondern der volle Name verwendet ("Guten Tag Kim Berger,"). Eine falsche
    // Anrede ist deutlich unangenehmer als eine neutrale.
    let VORNAMEN_UNISEX = new Set();
    let vornamenGeladen = false;
    let vornamenPromise = null;

    function ladeVornamen() {
        if (vornamenPromise) {
            return vornamenPromise;
        }
        vornamenPromise = new Promise((resolve) => {
            const fertig = (d) => {
                if (!d || !d.w) {
                    console.warn("klToolbox: Vornamenliste nicht geladen - Anrede bleibt neutral (voller Name).");
                    d = {};
                }
                VORNAMEN_W = new Set(String(d.w || "").split(" ").filter(Boolean));
                VORNAMEN_M = new Set(String(d.m || "").split(" ").filter(Boolean));
                VORNAMEN_UNISEX = new Set(String(d.n || "").split(" ").filter(Boolean));
                vornamenGeladen = true;
                resolve();
            };
            try {
                chrome.runtime.sendMessage({ type: "vornamen" }, (res) => {
                    fertig((!chrome.runtime.lastError && res && res.ok) ? res.daten : null);
                });
            } catch (err) {
                console.warn("klToolbox: Vornamenliste nicht abrufbar:", err);
                fertig(null);
            }
        });
        return vornamenPromise;
    }

    // Ersten Empfaenger aus dem An-Feld des Mail-Fensters lesen. Die
    // Empfaenger-Chips tragen den Text "Name <mail@domain>"; gesucht wird
    // im Fenster-Container oberhalb des Editors (Text enthaelt "An:").
    function extractRecipient(editor) {
        return extractRecipients(editor)[0] || "";
    }

    // Alle Empfaenger der An-Zeile in Reihenfolge. Der Name darf selbst kein
    // "<" oder ">" enthalten: sonst passte auch der Behaelter mit ZWEI Chips
    // ("Kristina Roch <a@b>Moritz Henn <c@d>") und lieferte einen Mischnamen
    // -> "Frau Henn" fuer die erste Empfaengerin (Fehler 2026-12-03).
    function extractRecipients(editor) {
        let root = null;
        let node = editor ? editor.parentElement : null;
        let depth = 0;
        // Das Mail-Fenster ist der naechste Vorfahre mit der Beschriftung "An:"
        // AUSSERHALB des Editors (gemessen 2026-12-07: DIV ohne Kinder, Text
        // "An:"). Vorher genuegte "An:" irgendwo im Text - beim Antworten
        // steht das im zitierten Mailkopf ("Gesendet: ... An: ..."), die Suche
        // endete dann schon am Editor selbst und fand keinen Empfaenger
        // ("Guten Tag," ohne Namen, Meldungen 2026-12-03 und 2026-12-07).
        const hatAnZeile = (n) => {
            for (const el of n.querySelectorAll("label, span, div, td")) {
                if (el.childElementCount === 0 && (el.textContent || "").trim() === "An:" &&
                    !(editor && editor.contains(el))) {
                    return true;
                }
            }
            return false;
        };
        while (node && node !== document.body && depth < 10) {
            if (hatAnZeile(node)) {
                root = node;
                break;
            }
            node = node.parentElement;
            depth++;
        }
        if (!root) {
            root = document.body;
            // Selbstpruefung: im Mail-Fenster muss es die Beschriftung geben
            if (editor && panelKind === "mail" && mailWindowOpen()) {
                klDiag("Mail-Fenster", "Beschriftung „An:“ nicht gefunden – Empfänger für die Anrede werden im ganzen Dokument gesucht (Aufbau des Mail-Fensters geändert?)");
            }
        }
        const re = /^([^<>]{2,60}?)\s*<[^<>\s]+@[^<>\s]+>$/;
        let hits = [];
        for (const el of root.querySelectorAll("span, div")) {
            if (el.childElementCount > 1) {
                continue;
            }
            // Text im Editor (zitierte Mail) ist nie ein Empfaenger-Chip
            if (editor && editor.contains(el)) {
                continue;
            }
            const m = re.exec((el.textContent || "").trim());
            if (m) {
                hits.push({ el: el, name: m[1].trim() });
            }
        }
        // Huelle und inneres Element desselben Chips passen beide: nur das innerste zaehlt
        hits = hits.filter((h) => !hits.some((x) => x !== h && h.el.contains(x.el)));
        // Nur die An-Zeile: Chips, die nicht oberhalb der Beschriftung "Cc:"
        // liegen, gehoeren zu Cc/Bcc und werden nicht angeredet.
        let ccTop = null;
        for (const el of root.querySelectorAll("label, span, div, td")) {
            if (el.childElementCount === 0 && (el.textContent || "").trim() === "Cc:") {
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0) {
                    ccTop = r.top;
                    break;
                }
            }
        }
        const alle = hits.length;
        if (ccTop !== null) {
            const oben = hits.filter((h) => {
                const r = h.el.getBoundingClientRect();
                return r.height === 0 || r.bottom <= ccTop + 4;
            });
            // Die Abgrenzung darf nie ALLE Empfaenger verwerfen (Meldung
            // 2026-12-03: Anrede blieb trotz Empfaenger leer, nicht nachstellbar):
            // bleibt nichts uebrig, gelten alle gefundenen Empfaenger.
            if (oben.length > 0) {
                hits = oben;
            }
        }
        // Diagnose ohne Namen/Adressen: nur Zaehler und Lage
        console.info("klToolbox Anrede: Empfaenger gefunden " + alle + ", verwendet " + hits.length +
            ", Cc-Zeile " + (ccTop === null ? "nicht gefunden" : "bei " + Math.round(ccTop)) +
            ", Bereich " + (root === document.body ? "ganze Seite" : "Mail-Fenster"));
        return hits.map((h) => h.name);
    }

    // "Jasmin Schneiss" -> "Frau Schneiss"; unbekannter Vorname -> voller Name.
    // Klammer-Zusaetze wie "(WB)" oder "(WB ASP)" werden entfernt - sonst
    // wuerde "(WB)" als Nachname enden ("Frau (WB)").
    // Umlaute vereinheitlichen - die Listen stehen in ae/oe/ue-Schreibweise,
    // damit "Jörg" und "Joerg" gleich erkannt werden.
    // MUSS der Funktion norm() in Build-Vornamen.py entsprechen (gleiche
    // Ersetzungen in gleicher Reihenfolge, dann Akzente per NFD entfernen):
    // "José" -> jose, "Łukasz" -> lukasz, "Zoë" -> zoe, "Jörg"/"Joerg" -> joerg.
    function normalizeVorname(s) {
        let out = String(s).toLowerCase()
            .replace(/ä/g, "ae")
            .replace(/ö/g, "oe")
            .replace(/ü/g, "ue")
            .replace(/ß/g, "ss")
            .replace(/æ/g, "ae")
            .replace(/ø/g, "oe")
            .replace(/œ/g, "oe")
            .replace(/ı/g, "i")
            .replace(/ł/g, "l")
            .replace(/đ/g, "d")
            .replace(/þ/g, "th")
            .replace(/ð/g, "d");
        try {
            // Kombinierende Zeichen (U+0300-U+036F) nach NFD entfernen - als
            // Escape geschrieben, damit die Quelle nicht an der Zeichenkodierung
            // des Lesers haengt
            out = out.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        } catch (err) {
            // aeltere Engines ohne normalize(): Umlaute sind oben schon abgedeckt
        }
        return out;
    }

    // Vorname des ersten Empfaengers, wenn er in der "per Du"-Merkliste steht
    // (Knopf neben dem Ansprechpartner im Ticket); sonst leer.
    function duVorname(editor) {
        return editor ? duVonRaw(extractRecipient(editor)) : "";
    }

    // Mehrere Empfaenger: "zusammen" statt nur den ersten anzureden; per Du nur,
    // wenn es fuer alle gilt
    function mehrereEmpfaenger(editor) {
        return !!editor && extractRecipients(editor).length > 1;
    }

    function duAlle(editor) {
        const alle = editor ? extractRecipients(editor) : [];
        return alle.length > 0 && alle.every((raw) => !!duVonRaw(raw));
    }

    function duVonRaw(raw) {
        if (ft.ftDu === false || !raw || !klDuIst(raw, klDuKunde())) {
            return "";
        }
        return klDuNorm(raw).vorname;
    }

    const TITEL = /^(dr|prof|dipl|mag|med)\.?$/i;
    const NAMENSZUSATZ = /^(von|van|vom|zu|zum|zur|de|del|della|den|der|di|da|dos|ten|ter|el|al|le|la)$/i;

    // Nachname samt Namenszusatz: "Anna von Berg" -> "von Berg"
    function nachnameAus(teile) {
        for (let i = 1; i < teile.length - 1; i++) {
            if (NAMENSZUSATZ.test(teile[i])) {
                return teile.slice(i).join(" ");
            }
        }
        return teile[teile.length - 1];
    }

    function buildAnrede(editor) {
        return anredeInfo(editor).text;
    }

    // Anrede samt Angabe, ob sie sicher erkannt wurde:
    //   { text: "Herr Stephani", sicher: true, wahl: [] }
    // Bei unbekanntem oder geschlechtsneutralem Vornamen bzw. nur einem
    // Namensteil ist sicher = false; wahl nennt dann die moeglichen Anreden
    // fuer die Auswahl am Anrede-Knopf (text bleibt der neutrale volle Name).
    function anredeInfo(editor, rawFest) {
        const fest = (text) => ({ text: text, sicher: true, wahl: [] });
        const offen = (text, wahl) => ({
            text: text,
            sicher: false,
            wahl: wahl.filter((w, i) => w && wahl.indexOf(w) === i)
        });
        const raw = rawFest || extractRecipient(editor);
        if (!raw) {
            return fest("");
        }
        const du = duVonRaw(raw);
        if (du) {
            return fest(du);
        }
        // Das An-Feld setzt Namen mit Komma in Anfuehrungszeichen
        // ("Stephani, Daniel" <mail>). Ohne Entfernen wanderten sie beim
        // Umdrehen mit: "Guten Tag Daniel" "Stephani," (Fehler 2026-12-01).
        // Einfache Hochkommas nur am Wortrand, damit "O'Brien" ganz bleibt.
        let name = raw
            .replace(/["\u201e\u201c\u201d\u00ab\u00bb]/g, " ")
            .replace(/(^|\s)'+|'+(?=\s|,|$)/g, "$1")
            .replace(/\s*\([^)]*\)\s*/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        if (!name) {
            return fest("");
        }
        // Manche Empfaenger stehen als "Nachname, Vorname" im An-Feld
        // ("Lagemann, Alexa"). Ohne Umdrehen waere "Lagemann," der Vorname -
        // es griffe keine Liste und die neutrale Anrede stuende verkehrt herum.
        const komma = /^([^,]+),\s*(.+)$/.exec(name);
        if (komma) {
            name = komma[2].trim() + " " + komma[1].trim();
        }
        // Zusatz hinter einem Trennzeichen ("Anna Schmidt | Kanzlei Meier",
        // "Thomas Müller - Muster GmbH") oder eine Firma statt einer Person:
        // das letzte Wort ist dann nicht der Nachname -> auswaehlen lassen
        const firma = /(^|\s)(gmbh|ag|kg|ohg|ug|gbr|mbh|mbb|partg|e\.\s?v\.|e\.\s?k\.|kanzlei|steuerberat\S*|rechtsanw\S*|support|team|buchhaltung|info|zentrale)(?=\s|$)/i;
        const stuecke = name.split(/\s*\|\s*|\s+[\/\u2013\u2014-]\s+/).map((t) => t.trim()).filter(Boolean);
        if (stuecke.length > 1 || firma.test(name)) {
            const personen = stuecke.filter((t) => !firma.test(t));
            const vorschlaege = [];
            for (const p of personen) {
                const teile = p.split(/\s+/).filter((t) => !TITEL.test(t));
                if (teile.length > 1) {
                    vorschlaege.push("Herr " + nachnameAus(teile), "Frau " + nachnameAus(teile), p);
                }
            }
            return offen(personen[0] || name, vorschlaege.concat(name));
        }
        const tokens = name.split(/\s+/).filter((t) => !TITEL.test(t));
        if (tokens.length < 2) {
            // nur ein Namensteil: Vor- oder Nachname? -> auswaehlen lassen
            const einer = tokens[0] || name;
            return offen(name, ["Herr " + einer, "Frau " + einer, name]);
        }
        const vorname = normalizeVorname(tokens[0]);
        // Doppelnamen richten sich nach dem ersten Bestandteil:
        // "Karl-Heinz" -> karl, "Anna-Lena" -> anna
        const kandidaten = vorname.indexOf("-") > 0
            ? [vorname, vorname.split("-")[0]]
            : [vorname];
        const nachname = nachnameAus(tokens);
        const wahl = ["Herr " + nachname, "Frau " + nachname, name];
        // Ohne Komma ist bei zwei Namensteilen auch die Reihenfolge offen
        // ("Stephani Daniel"): den ersten Teil zusaetzlich als Nachnamen anbieten
        if (!komma && tokens.length === 2) {
            wahl.push("Herr " + tokens[0], "Frau " + tokens[0]);
        }
        // Eigene Einträge zuerst - sie sollen die eingebauten Listen schlagen.
        // Selbst als neutral eingetragen = bewusste Entscheidung, keine Auswahl.
        if (kandidaten.some((k) => eigenN.has(k))) {
            return fest(name);
        }
        for (const k of kandidaten) {
            if (eigenW.has(k)) {
                return fest("Frau " + nachname);
            }
            if (eigenM.has(k)) {
                return fest("Herr " + nachname);
            }
        }
        if (kandidaten.some((k) => VORNAMEN_UNISEX.has(k))) {
            return offen(name, wahl);
        }
        for (const k of kandidaten) {
            if (VORNAMEN_W.has(k)) {
                return fest("Frau " + nachname);
            }
            if (VORNAMEN_M.has(k)) {
                return fest("Herr " + nachname);
            }
        }
        return offen(name, wahl);
    }

    // Grusszeilen bei mehreren Empfaengern: alle zusammen, jede(r) einzeln,
    // "zusammen". Per-Du-Kontakte bekommen "Hallo Vorname".
    function anredeZeilenMehrere(alle) {
        const gruss = tagesGruss();
        const teile = alle.map((raw) => {
            const du = duVonRaw(raw);
            return du ? "Hallo " + du : gruss + " " + anredeInfo(null, raw).text;
        });
        const zeilen = [];
        if (teile.length <= 3) {
            zeilen.push(teile.map((t, i) => (i === 0 ? t : t.charAt(0).toLowerCase() + t.slice(1))).join(", ") + ",");
        }
        zeilen.push(gruss + " zusammen,");
        for (const t of teile) {
            zeilen.push(t + ",");
        }
        return zeilen.filter((z, i) => zeilen.indexOf(z) === i);
    }

    // Kleine Auswahl am Anrede-Knopf, wenn die Anrede nicht sicher erkannt
    // wurde oder mehrere Empfaenger im An-Feld stehen. zeilen = fertige
    // Grusszeilen. Nutzt das Vorlagen-Panel (Aussehen, Position, closePanel).
    function openAnredeWahl(anchor, zeilen) {
        closePanel();
        panelOpen = true;

        const panel = document.createElement("div");
        panel.id = "__vorlagen_panel";
        panel.className = "anrede";

        const head = document.createElement("div");
        head.className = "vp-head";
        head.textContent = "Anrede wählen";

        const list = document.createElement("div");
        list.className = "vp-list";
        for (const w of zeilen) {
            const item = document.createElement("div");
            item.className = "vp-item";
            const zeile = document.createElement("div");
            zeile.className = "vp-item-name";
            zeile.textContent = w;
            item.appendChild(zeile);
            // mousedown statt click, damit der Editor-Fokus/die Selektion erhalten bleibt
            item.addEventListener("mousedown", (e) => {
                e.preventDefault();
                closePanel();
                insertTemplate(w + "\n\n");
            });
            list.appendChild(item);
        }

        panel.appendChild(head);
        panel.appendChild(list);
        document.documentElement.appendChild(panel);
        positionPanel(panel, anchor);

        const onKey = (e) => {
            if (e.key === "Escape") {
                document.removeEventListener("keydown", onKey, true);
                if (panel.isConnected) {
                    // Esc soll nur die Auswahl schliessen, nicht das Mail-Fenster
                    e.preventDefault();
                    e.stopPropagation();
                    closePanel();
                }
            }
        };
        document.addEventListener("keydown", onKey, true);

        setTimeout(() => {
            const onDocClick = (e) => {
                const t = e.target;
                const onButton = t && t.closest && t.closest(".__vorlagen_tbtn");
                if (!panel.isConnected) {
                    document.removeEventListener("mousedown", onDocClick, true);
                } else if (!panel.contains(t) && !onButton) {
                    closePanel();
                    document.removeEventListener("mousedown", onDocClick, true);
                }
            };
            document.addEventListener("mousedown", onDocClick, true);
        }, 0);
    }

    function insertTemplate(rawText) {
        // Vornamen noch unterwegs (erster Klick direkt nach dem Oeffnen):
        // kurz warten, dann mit korrekter Anrede einfuegen
        if (!vornamenGeladen) {
            ladeVornamen().then(() => insertTemplate(rawText));
            return;
        }
        const isVisibleEl = (e) => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };

        // Ziel ist IMMER der Mail-Editor (Zuordnung ueber das Panel), NICHT das
        // zuletzt fokussierte Element: Stand der Fokus in An/Cc/Betreff oder war
        // der Editor geblurrt, landete die Vorlage sonst im falschen Feld bzw.
        // an einer veralteten Cursor-Position (Bug 2026-08-14).
        let target = null;
        if (panelEditor && panelEditor.isConnected && isVisibleEl(panelEditor)) {
            target = panelEditor;
        } else {
            target = Array.from(document.querySelectorAll(".ck-editor__editable")).find(isVisibleEl) || null;
        }

        if (!target) {
            // Kein CKEditor vorhanden: letztes fokussiertes Eingabefeld nutzen
            const text0 = applyPlaceholders(rawText, null);
            if (lastTarget && lastTarget.isConnected &&
                (lastTarget.tagName === "TEXTAREA" || lastTarget.tagName === "INPUT")) {
                const el = lastTarget;
                el.focus();
                const start = (typeof el.selectionStart === "number") ? el.selectionStart : el.value.length;
                const end = (typeof el.selectionEnd === "number") ? el.selectionEnd : el.value.length;
                el.setRangeText(text0, start, end, "end");
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
                return;
            }
            showHint("Bitte zuerst in das Textfeld klicken, dann Vorlage wählen.");
            return;
        }

        const text = applyPlaceholders(rawText, target);
        lastTarget = target;
        // Gemerkte Cursor-Position nur verwenden, wenn sie IM Ziel-Editor liegt -
        // sonst am ANFANG einfuegen (vor der Signatur, die bereits im Feld steht).
        if (!(lastRange && lastRange.startContainer.isConnected && target.contains(lastRange.startContainer))) {
            const startRange = document.createRange();
            startRange.selectNodeContents(target);
            startRange.collapse(true);
            lastRange = startRange;
        }

        // Fall 2: contenteditable
        // Mehrstufig, jede Stufe wird VERIFIZIERT (execCommand kann "true"
        // melden, obwohl der Editor die synthetische Eingabe verworfen hat):
        //   1. execCommand("insertText")           - normale Editier-Pipeline
        //   2. synthetisches Paste-Event           - viele Editoren verarbeiten paste selbst
        //   3. zeilenweise insertText/LineBreak
        //   4. rohe DOM-Manipulation
        //   5. Zwischenablage + Hinweis "Strg+V"   - funktioniert immer
        if (isContentEditable(lastTarget)) {
            try {
                const el = lastTarget;
                el.focus();
                const before = contentLength(el);

                // Ist Text markiert, ersetzt ihn die Vorlage - der Inhalt kann
                // dabei kuerzer werden. Dann zaehlt jede Aenderung als Erfolg,
                // sonst wuerde mehrfach eingefuegt.
                const auswahl = restoreSelection(el);
                const ersetzt = !!auswahl && auswahl.toString().length > 0;
                const vorher = el.innerText || el.textContent || "";
                const drin = () => (ersetzt
                    ? (el.innerText || el.textContent || "") !== vorher
                    : contentLength(el) > before);
                let stage = "";

                // CKEditor 5 (Ticketsystem): verwirft insertText grundsaetzlich,
                // verarbeitet aber Paste-Events sauber -> direkt Stufe 2.
                const isCkEditor = !!el.closest(".ck-editor__editable");

                if (!isCkEditor) {
                    try {
                        document.execCommand("insertText", false, text);
                    } catch (err) {
                        console.warn("Ticket-Vorlagen: insertText-Fehler:", err);
                    }
                    if (drin()) {
                        stage = "insertText";
                    }
                }

                if (!stage) {
                    restoreSelection(el);
                    tryPasteEvent(el, text);
                    if (drin()) {
                        stage = "paste-event";
                    }
                }

                if (!stage) {
                    restoreSelection(el);
                    insertLineByLine(text);
                    if (drin()) {
                        stage = "zeilenweise";
                    }
                }

                if (!stage) {
                    const range = restoreSelection(el);
                    insertViaDom(range, window.getSelection(), text);
                    if (drin()) {
                        stage = "dom";
                    }
                }

                if (!stage) {
                    copyToClipboard(text);
                    return;
                }

                logTargetInfo(el, stage);

                // Cursor-Position fuer weitere Einfuegungen aktualisieren
                const selNow = window.getSelection();
                if (selNow && selNow.rangeCount > 0) {
                    lastRange = selNow.getRangeAt(0).cloneRange();
                }

                // Nachpruefung: React-basierte Editoren verwerfen fremde DOM-/
                // Pipeline-Eingaben teils beim naechsten Rendern wieder.
                scheduleWipeCheck(el, drin, text);
            } catch (err) {
                console.error("Ticket-Vorlagen: Einfügen fehlgeschlagen:", err);
                copyToClipboard(text);
            }
            return;
        }

        showHint("Kein Eingabefeld erkannt - bitte in das Textfeld klicken.");
    }

    // Fuer andere Ticket-Module (content-slots.js): Text an der letzten
    // Cursor-Position dieses Mail-Editors einfuegen, sonst am Anfang. Eine
    // Markierung wird NICHT ersetzt. bau(du) liefert den Text, du = true bei
    // einem Per-Du-Empfaenger. link = Adresse, die als Link eingefuegt wird,
    // wenn sie allein in einer Zeile steht. false = der Editor ist nicht mehr da.
    let klickbarerLink = "";
    window.klMailEinfuegen = function (editor, bau, link) {
        if (!editor || !editor.isConnected) {
            return false;
        }
        klickbarerLink = link || "";
        panelEditor = editor;
        if (lastRange && editor.contains(lastRange.startContainer)) {
            lastRange.collapse(false);
        }
        insertTemplate(bau(duAlle(editor)));
        return true;
    };

    // Sichtbarer Textinhalt als Laengen-Messwert fuer die Einfuege-Verifikation
    function contentLength(el) {
        return (el.innerText || el.textContent || "").length;
    }

    // Diagnose: welches Element wurde beschrieben, ist es sichtbar, welcher Frame?
    function logTargetInfo(el, stage) {
        const r = el.getBoundingClientRect();
        console.info(
            "Ticket-Vorlagen: eingefügt via " + stage,
            "| Ziel:", el.tagName + (el.id ? "#" + el.id : "") + (el.className ? "." + String(el.className).split(" ").join(".") : ""),
            "| sichtbar:", (r.width > 0 && r.height > 0),
            "| Inhalt jetzt:", contentLength(el), "Zeichen",
            "| Frame:", location.href
        );
    }

    // Nachpruefung nach ~0,7s: Hat der Editor den Text wieder verworfen?
    // Falls ja: Paste-Event nachschieben, sonst Zwischenablage als Rettung.
    function scheduleWipeCheck(el, drin, text) {
        setTimeout(() => {
            if (drin()) {
                return; // Text ist noch da - alles gut
            }
            console.warn("Ticket-Vorlagen: Editor hat den eingefügten Text wieder verworfen (vermutlich React-State). Versuche Paste-Event…");
            el.focus();
            restoreSelection(el);
            tryPasteEvent(el, text);
            setTimeout(() => {
                if (drin()) {
                    console.info("Ticket-Vorlagen: eingefügt via paste-event (2. Versuch nach Verwerfen)");
                } else {
                    copyToClipboard(text);
                }
            }, 700);
        }, 700);
    }

    // Selektion auf die gemerkte Cursor-Position setzen (robust gegen
    // zwischenzeitliche DOM-Aenderungen); gibt die aktive Range zurueck.
    function restoreSelection(el) {
        const sel = window.getSelection();
        let range = null;
        if (lastRange && lastRange.startContainer.isConnected && el.contains(lastRange.startContainer)) {
            range = lastRange;
        } else if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).startContainer)) {
            range = sel.getRangeAt(0);
        } else {
            range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
        }
        try {
            sel.removeAllRanges();
            sel.addRange(range);
        } catch (err) {
            console.warn("Ticket-Vorlagen: Selektion konnte nicht gesetzt werden:", err);
        }
        return range;
    }

    // Vorlagentext -> HTML mit expliziten Absaetzen.
    // Leere Zeilen werden zu <p>&nbsp;</p>, damit CKEditor sie nicht kollabiert.
    function textToHtml(text) {
        const esc = (s) => s
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;");
        const zeile = (line) => (klickbarerLink && line === klickbarerLink)
            ? "<a href=\"" + esc(line).replace(/"/g, "&quot;") + "\">" + esc(line) + "</a>"
            : esc(line);
        return text
            .split("\n")
            .map((line) => line.trim().length === 0 ? "<p>&nbsp;</p>" : "<p>" + zeile(line) + "</p>")
            .join("");
    }

    // Synthetisches Paste-Event - Editoren mit eigenem Paste-Handler (z. B.
    // CKEditor 5) uebernehmen den Inhalt ueber ihre Clipboard-Pipeline.
    // text/html mit expliziten Absaetzen erhaelt die Leerzeilen; text/plain
    // liegt als Fallback fuer einfache Editoren bei.
    function tryPasteEvent(el, text) {
        try {
            const dt = new DataTransfer();
            dt.setData("text/html", textToHtml(text));
            dt.setData("text/plain", text);
            const ev = new ClipboardEvent("paste", {
                clipboardData: dt,
                bubbles: true,
                cancelable: true
            });
            el.dispatchEvent(ev);
        } catch (err) {
            console.warn("Ticket-Vorlagen: Paste-Event fehlgeschlagen:", err);
        }
    }

    // Letzte Rettung: Vorlage in die Zwischenablage, Nutzer fuegt per Strg+V ein
    // (echtes Paste ist "trusted" und wird von jedem Editor korrekt verarbeitet).
    function copyToClipboard(text) {
        navigator.clipboard.writeText(text).then(() => {
            showHint("Direktes Einfügen nicht möglich - Vorlage wurde in die Zwischenablage kopiert. Bitte mit Strg+V einfügen.");
        }).catch(() => {
            showHint("Einfügen fehlgeschlagen. Bitte Vorlage in den Optionen kopieren.");
        });
    }

    // Zeilenweise ueber die Editier-Pipeline einfuegen:
    // Text via insertText, Umbrueche via insertLineBreak.
    function insertLineByLine(text) {
        const lines = text.split("\n");
        try {
            for (let i = 0; i < lines.length; i++) {
                if (i > 0) {
                    if (!document.execCommand("insertLineBreak")) {
                        return false;
                    }
                }
                if (lines[i].length > 0) {
                    if (!document.execCommand("insertText", false, lines[i])) {
                        return false;
                    }
                }
            }
            return true;
        } catch (err) {
            console.warn("Ticket-Vorlagen: zeilenweises Einfuegen fehlgeschlagen:", err);
            return false;
        }
    }

    // Letzter Fallback: rohe DOM-Manipulation (Textknoten + <br>).
    function insertViaDom(range, sel, text) {
        range.deleteContents();
        const lines = text.split("\n");
        const frag = document.createDocumentFragment();
        let lastNode = null;
        lines.forEach((line, i) => {
            if (i > 0) {
                lastNode = document.createElement("br");
                frag.appendChild(lastNode);
            }
            if (line.length > 0) {
                lastNode = document.createTextNode(line);
                frag.appendChild(lastNode);
            }
        });
        range.insertNode(frag);

        if (lastNode && sel) {
            const after = document.createRange();
            after.setStartAfter(lastNode);
            after.collapse(true);
            sel.removeAllRanges();
            sel.addRange(after);
        }
        if (lastTarget) {
            lastTarget.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }
    }

    // ---------------------------------------------------------- UI

    // Die Leiste des "Email senden"-Fensters finden: sie enthaelt die Aktionen
    // Senden / Anhang hinzufuegen / Verwerfen / Kopie an mich. Es gibt dort
    // KEINE ap-toolbar - deshalb Suche ueber die stabilen Beschriftungen:
    // vom "Verwerfen"-Element aufwaerts bis zum Container, der auch "Senden"
    // enthaelt (= die Toolbar-Zeile). Liefert [{bar, editor}].
    function findMailToolbars() {
        const results = [];
        const seen = new Set();
        const leaves = Array.from(document.querySelectorAll("button, a, span, div")).filter((el) =>
            el.childElementCount <= 1 && /^\s*Verwerfen\s*$/.test(el.textContent || "")
        );
        for (const leaf of leaves) {
            let bar = leaf.parentElement;
            let depth = 0;
            while (bar && depth < 6) {
                const txt = bar.textContent || "";
                if (txt.includes("Senden") && (txt.includes("Anhang") || txt.includes("Kopie an mich"))) {
                    break;
                }
                bar = bar.parentElement;
                depth++;
            }
            if (!bar || depth >= 6 || seen.has(bar)) {
                continue;
            }
            seen.add(bar);
            // Zugehoerigen Editor im selben Fenster suchen (aufwaerts)
            let node = bar;
            let editor = null;
            let d2 = 0;
            while (node && d2 < 8) {
                editor = node.querySelector(".ck-editor__editable");
                if (editor) {
                    break;
                }
                node = node.parentElement;
                d2++;
            }
            results.push({ bar: bar, editor: editor });
        }
        return results;
    }

    // Ist irgendwo ein "Email senden"-Fenster offen? (Titelzeile)
    function mailWindowOpen() {
        return Array.from(document.querySelectorAll("div, span")).some((el) =>
            el.childElementCount === 0 && /^\s*Email senden\s*$/.test(el.textContent || "")
        );
    }

    // Selbstpruefung: Aendert das Ticketsystem den Aufbau des Mail-Fensters,
    // fehlen "Vorlagen" und "Anrede" ohne jede Fehlermeldung. Steht das
    // Fenster "Email senden" laenger als 6 s ohne erkannte Leiste, geht das
    // in die Diagnose. Die Suche nach dem Fenstertitel laeuft hoechstens alle
    // 3 s (sie geht ueber das ganze Dokument).
    let mailAnkerSeit = 0;
    let mailAnkerGeprueft = 0;
    function pruefeMailAnker(toolbars) {
        const jetzt = Date.now();
        if (toolbars.length > 0) {
            mailAnkerSeit = 0;
            return;
        }
        if (jetzt - mailAnkerGeprueft < 3000) {
            return;
        }
        mailAnkerGeprueft = jetzt;
        if (!mailWindowOpen()) {
            mailAnkerSeit = 0;
            return;
        }
        if (!mailAnkerSeit) {
            mailAnkerSeit = jetzt;
            setTimeout(() => {
                if (moduleEnabled) {
                    ensureButtons();
                }
            }, 6500);
            return;
        }
        if (jetzt - mailAnkerSeit >= 6000) {
            klDiag("Mail-Fenster", "Fenster „Email senden“ ist offen, aber die Leiste mit Senden und Verwerfen wurde nicht gefunden – „Vorlagen“ und „Anrede“ fehlen (Aufbau des Mail-Fensters geändert?)");
        }
    }

    function ensureButtons() {
        const toolbars = findMailToolbars();
        try {
            pruefeMailAnker(toolbars);
        } catch (err) {
            console.warn("klToolbox: Selbstprüfung Mail-Fenster fehlgeschlagen:", err);
        }

        // Buttons in nicht (mehr) zustaendigen Mail-Leisten entfernen
        // (Eintrags-Buttons __vorlagen_ebtn haben eigene Aufraeum-Logik)
        for (const b of document.querySelectorAll(".__vorlagen_tbtn, .__ki_draft_tbtn")) {
            if (b.classList.contains("__vorlagen_ebtn")) {
                continue;
            }
            if (!toolbars.some((t) => t.bar.contains(b))) {
                b.remove();
            }
        }

        for (const t of toolbars) {
            const mailBtn = Array.from(t.bar.querySelectorAll(".__vorlagen_tbtn"))
                .find((b) => !b.classList.contains("__ki_draft_tbtn") &&
                    !b.classList.contains("__anrede_tbtn") &&
                    !b.classList.contains("__slots_tbtn"));
            if (ft.ftVorlagenMail !== false && !mailBtn) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "__vorlagen_tbtn";
                btn.title = "Textvorlagen einfügen";
                klIconText(btn, "clipboard-list", "Vorlagen");
                btn.__editor = t.editor || null;
                btn.addEventListener("mousedown", (e) => e.preventDefault()); // Fokus im Editor lassen
                btn.addEventListener("click", () => togglePanel(btn));
                t.bar.appendChild(btn);
            } else if (ft.ftVorlagenMail === false && mailBtn) {
                mailBtn.remove();
            }
            // "Anrede": nur die Grussformel ("Guten Morgen Frau Muster,")
            const anrBtn = t.bar.querySelector(".__anrede_tbtn");
            if (ft.ftAnrede !== false && !anrBtn) {
                const aBtn = document.createElement("button");
                aBtn.type = "button";
                aBtn.className = "__vorlagen_tbtn __anrede_tbtn";
                aBtn.title = "Nur die Anrede einfügen – Tageszeit und Empfänger werden automatisch eingesetzt; bei mehreren Empfängern oder nicht eindeutigem Namen erscheint eine Auswahl";
                klIconText(aBtn, "hand", "Anrede");
                aBtn.__editor = t.editor || null;
                aBtn.addEventListener("mousedown", (e) => e.preventDefault()); // Fokus im Editor lassen
                aBtn.addEventListener("click", () => {
                    // zweiter Klick schliesst die Auswahl wieder
                    const auswahlOffen = !!document.querySelector("#__vorlagen_panel.anrede");
                    closePanel();
                    if (auswahlOffen) {
                        return;
                    }
                    panelEditor = aBtn.__editor || panelEditor;
                    ladeVornamen().then(() => {
                        const alle = extractRecipients(panelEditor);
                        if (alle.length > 1) {
                            openAnredeWahl(aBtn, anredeZeilenMehrere(alle));
                            return;
                        }
                        const info = anredeInfo(panelEditor);
                        if (info.sicher || info.wahl.length < 2) {
                            insertTemplate("{gruss} {anrede},\n\n");
                        } else {
                            const gruss = tagesGruss();
                            openAnredeWahl(aBtn, info.wahl.map((w) => gruss + " " + w + ","));
                        }
                    });
                });
                t.bar.appendChild(aBtn);
            } else if (ft.ftAnrede === false && anrBtn) {
                anrBtn.remove();
            }

            // "Terminslots": freie Zeiten suchen, vormerken, einfuegen
            // (content-slots.js)
            const slBtn = t.bar.querySelector(".__slots_tbtn");
            if (ft.ftTerminSlots !== false && !slBtn) {
                const sBtn = document.createElement("button");
                sBtn.type = "button";
                sBtn.className = "__vorlagen_tbtn __slots_tbtn";
                sBtn.title = "Freie Zeiten im eigenen Kalender suchen, als vorläufig vormerken und als Auswahl in die E-Mail einfügen – oder einen Buchungslink einfügen";
                klIconText(sBtn, "calendar-plus", "Terminslots");
                sBtn.__editor = t.editor || null;
                sBtn.addEventListener("mousedown", (e) => e.preventDefault()); // Fokus im Editor lassen
                sBtn.addEventListener("click", () => {
                    closePanel();
                    if (typeof window.klSlotsOeffnen === "function") {
                        window.klSlotsOeffnen(sBtn, sBtn.__editor);
                    } else {
                        showHint("Terminslots sind noch nicht geladen - bitte die Seite neu laden (F5).");
                    }
                });
                t.bar.appendChild(sBtn);
            } else if (ft.ftTerminSlots === false && slBtn) {
                slBtn.remove();
            }

            const kiBtn = t.bar.querySelector(".__ki_draft_tbtn");
            if (ft.ftKiAntwort !== false && !kiBtn) {
                const kBtn = document.createElement("button");
                kBtn.type = "button";
                kBtn.className = "__vorlagen_tbtn __ki_draft_tbtn";
                kBtn.title = "KI liest den sichtbaren Ticketverlauf und entwirft eine Antwort (mit Anrede, vor der Signatur eingefügt)";
                klIconText(kBtn, "sparkles", "KI-Antwort");
                kBtn.__editor = t.editor || null;
                kBtn.addEventListener("mousedown", (e) => e.preventDefault());
                kBtn.addEventListener("click", () => draftReply(kBtn));
                t.bar.appendChild(kBtn);
            } else if (ft.ftKiAntwort === false && kiBtn) {
                kiBtn.remove();
            }
        }

        ensureEntryButtons();

        const floating = document.getElementById("__vorlagen_btn");
        if (toolbars.length > 0) {
            if (floating) {
                floating.remove();
            }
        } else if (mailWindowOpen()) {
            // Mail-Fenster offen, aber Leiste nicht erkannt -> Fallback
            buildFloatingButton();
        } else if (floating) {
            floating.remove();
        }
    }

    // ------------------------------------------- Vorlagen im Eintrags-Editor
    // Eintragsformular = sichtbarer CKEditor mit "Speichern"-Button im Umfeld
    // (Mail-Fenster: Senden/Verwerfen OHNE Speichern -> ausgeschlossen).
    // Der Vorlagen-Button wird direkt vor den Speichern-Button gesetzt.
    function ensureEntryButtons() {
        if (ft.ftVorlagenEintrag === false) {
            document.querySelectorAll(".__vorlagen_ebtn").forEach((b) => b.remove());
            return;
        }
        const isVis = (e) => {
            const r = e.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        };
        // Verwaiste Eintrags-Buttons entfernen (Editor weg/neu gerendert)
        for (const b of document.querySelectorAll(".__vorlagen_ebtn")) {
            if (!b.__editor || !b.__editor.isConnected) {
                b.remove();
            }
        }
        for (const ed of document.querySelectorAll(".ck-editor__editable")) {
            if (!isVis(ed)) {
                continue;
            }
            let node = ed.parentElement;
            let saveBtn = null;
            let depth = 0;
            while (node && node !== document.body && depth < 10) {
                const t = node.textContent || "";
                if (t.includes("Verwerfen") && t.includes("Senden") && !t.includes("Speichern")) {
                    break; // Mail-Fenster
                }
                saveBtn = Array.from(node.querySelectorAll("button")).find((b) =>
                    (b.textContent || "").trim() === "Speichern" && isVis(b)
                ) || null;
                if (saveBtn) {
                    break;
                }
                node = node.parentElement;
                depth++;
            }
            if (!saveBtn || !saveBtn.parentElement) {
                continue;
            }
            if (saveBtn.parentElement.querySelector(".__vorlagen_ebtn")) {
                continue;
            }
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "__vorlagen_tbtn __vorlagen_ebtn";
            btn.title = "Eintrags-Vorlagen einfügen (eigene Liste, Optionen → Eintrags-Vorlagen)";
            klIconText(btn, "clipboard-list", "Vorlagen");
            btn.__editor = ed;
            btn.__kind = "entry";
            btn.addEventListener("mousedown", (e) => e.preventDefault());
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                togglePanel(btn);
            });
            saveBtn.parentElement.insertBefore(btn, saveBtn);
        }
    }

    // ------------------------------------------- KI-Antwortentwurf

    // Sichtbaren Ticketverlauf einsammeln: Eintrags-Header ("... aktualisiert
    // am <strong>Fr. 14.08.2026</strong> ...") -> umgebender Eintrags-Container.
    // Heuristisch, aber failsafe: schlimmstenfalls fehlt Kontext.
    function collectTicketHistory() {
        const dateRe = /^(?:Mo|Di|Mi|Do|Fr|Sa|So)\.\s*\d{1,2}\.\d{1,2}\.\d{4}$/;
        const blocks = [];
        const used = [];
        for (const s of klTicketRoot().querySelectorAll("strong")) {
            if (!dateRe.test((s.textContent || "").trim())) {
                continue;
            }
            const header = s.parentElement;
            if (!header || !(header.textContent || "").includes("aktualisiert am")) {
                continue;
            }
            // Container: aufwaerts, bis deutlich mehr Text als der Header allein
            let container = header;
            let depth = 0;
            while (container.parentElement && depth < 4) {
                const parent = container.parentElement;
                if ((parent.innerText || "").length > (header.innerText || "").length + 60) {
                    container = parent;
                    break;
                }
                container = parent;
                depth++;
            }
            if (used.some((u) => u === container || u.contains(container) || container.contains(u))) {
                continue;
            }
            used.push(container);
            let txt = (container.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
            if (txt.length > 1500) {
                txt = txt.slice(0, 1500) + " […]";
            }
            blocks.push(txt);
        }
        let history = blocks.join("\n\n--- naechster Eintrag ---\n\n");
        if (history.length > 12000) {
            history = history.slice(0, 12000) + " […]";
        }
        return history;
    }

    function draftReply(btn) {
        if (btn.__busy) {
            return;
        }
        const history = collectTicketHistory();
        if (!history) {
            showHint("Kein Ticketverlauf gefunden - KI-Antwort braucht sichtbare Ticket-Einträge.");
            return;
        }
        btn.__busy = true;
        const old = btn.__kltIcon;
        klIconText(btn, "sparkles", "entwirft…");
        // Der Editor von JETZT ist das Ziel - auch wenn waehrend der Wartezeit
        // ein anderes Mail-Fenster aufgeht
        const editor = btn.__editor || null;
        const du = duAlle(editor);
        const fertig = () => {
            btn.__busy = false;
            klIconRestore(btn, old);
        };
        try {
            chrome.runtime.sendMessage({ type: "kiDraft", history: history, du: du }, (resp) => {
                const weg = chrome.runtime.lastError;
                fertig();
                if (weg || !resp || !resp.ok) {
                    showHint("KI-Antwort fehlgeschlagen: " + (weg ? weg.message : (resp && resp.error ? resp.error : "keine Antwort")));
                    return;
                }
                const text = String(resp.text).trim();
                if (editor && !editor.isConnected) {
                    navigator.clipboard.writeText(text).then(
                        () => showHint("Das Mail-Fenster ist nicht mehr offen - der KI-Entwurf liegt in der Zwischenablage (Strg+V)."),
                        () => showHint("Das Mail-Fenster ist nicht mehr offen - der KI-Entwurf wurde nicht eingefügt."));
                    return;
                }
                // Anrede deterministisch selbst voranstellen (kein KI-Raten)
                ladeVornamen().then(() => {
                    const anrede = mehrereEmpfaenger(editor) ? "zusammen" : buildAnrede(editor);
                    const greeting = (du ? "Hallo" : "Guten Tag") + (anrede ? " " + anrede : "") + ",";
                    panelEditor = editor;
                    insertTemplate(greeting + "\n\n" + text);
                });
            });
        } catch (err) {
            console.warn("klToolbox: KI-Antwort nicht abrufbar:", err);
            fertig();
            showHint("Die Erweiterung wurde aktualisiert - bitte die Seite neu laden (F5).");
        }
    }

    function buildFloatingButton() {
        if (document.getElementById("__vorlagen_btn")) {
            return;
        }
        const btn = document.createElement("button");
        btn.id = "__vorlagen_btn";
        btn.type = "button";
        btn.title = "Textvorlagen einfügen";
        klIconText(btn, "clipboard-list", "Vorlagen");
        btn.addEventListener("mousedown", (e) => e.preventDefault()); // Fokus im Editor lassen
        btn.addEventListener("click", () => togglePanel(null));
        document.documentElement.appendChild(btn);
    }

    function togglePanel(anchor) {
        if (panelOpen) {
            closePanel();
        } else {
            panelEditor = (anchor && anchor.__editor) ? anchor.__editor : null;
            panelKind = (anchor && anchor.__kind) ? anchor.__kind : "mail";
            openPanel(anchor);
        }
    }

    // Panel am Toolbar-Button ausrichten; ohne Anker gilt die CSS-Position
    // (unten rechts, schwebender Button).
    function positionPanel(panel, anchor) {
        if (!anchor || !anchor.isConnected) {
            return;
        }
        const r = anchor.getBoundingClientRect();
        // Rechte Kante am Anker ausrichten, aber im Viewport halten: bei
        // Ankern weit links (z. B. Eintrags-Editor) lief das Panel sonst
        // links aus dem sichtbaren Bereich.
        const panelW = panel.offsetWidth || 340;
        if (r.left < window.innerWidth / 2) {
            // Anker in der linken Haelfte (Eintrags-Editor): linke Kanten
            // buendig - vorher klebte das Panel am linken Fensterrand
            panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - panelW - 8)) + "px";
            panel.style.right = "auto";
        } else {
            const maxRight = Math.max(8, window.innerWidth - panelW - 8);
            panel.style.right = Math.min(Math.max(8, window.innerWidth - r.right), maxRight) + "px";
        }
        if (r.top < window.innerHeight / 2) {
            panel.style.top = Math.min(r.bottom + 8, window.innerHeight - 120) + "px";
            panel.style.bottom = "auto";
        } else {
            panel.style.bottom = (window.innerHeight - r.top + 8) + "px";
            panel.style.top = "auto";
        }
    }

    function closePanel() {
        const panel = document.getElementById("__vorlagen_panel");
        if (panel) {
            panel.remove();
        }
        panelOpen = false;
    }

    function openPanel(anchor) {
        closePanel();
        panelOpen = true;
        ladeVornamen();

        const panel = document.createElement("div");
        panel.id = "__vorlagen_panel";

        const head = document.createElement("div");
        head.className = "vp-head";
        head.textContent = "Vorlagen";

        const gear = document.createElement("span");
        gear.className = "vp-gear";
        gear.title = "Vorlagen verwalten (Extension-Optionen)";
        klIconText(gear, "settings", "", 15);
        gear.addEventListener("click", () => {
            try {
                chrome.runtime.sendMessage({ type: "m365OpenOptions" });
            } catch (err) {
                console.warn("klToolbox: Optionen nicht aufrufbar:", err);
                showHint("Die Erweiterung wurde aktualisiert - bitte die Seite neu laden (F5).");
            }
        });
        head.appendChild(gear);

        const search = document.createElement("input");
        search.className = "vp-search";
        search.type = "text";
        search.placeholder = "Suchen…";
        // Suchfeld darf den Editor-Fokus nicht ueberschreiben -> lastTarget nicht anfassen
        search.addEventListener("focusin", (e) => e.stopPropagation());

        const list = document.createElement("div");
        list.className = "vp-list";

        panel.appendChild(head);
        panel.appendChild(search);
        panel.appendChild(list);
        document.documentElement.appendChild(panel);
        positionPanel(panel, anchor);

        loadTemplates((templates) => {
            renderList(list, templates, "");
            search.addEventListener("input", () => renderList(list, templates, search.value));
        });

        // Schliessen per Escape oder Klick ausserhalb
        const onKey = (e) => {
            if (!panel.isConnected) {
                document.removeEventListener("keydown", onKey, true);
            } else if (e.key === "Escape") {
                closePanel();
                document.removeEventListener("keydown", onKey, true);
            }
        };
        document.addEventListener("keydown", onKey, true);

        setTimeout(() => {
            const onDocClick = (e) => {
                const t = e.target;
                const onButton = t && t.closest && t.closest("#__vorlagen_btn, .__vorlagen_tbtn");
                if (!panel.isConnected) {
                    // schon anders geschlossen: nicht das naechste Panel zumachen
                    document.removeEventListener("mousedown", onDocClick, true);
                } else if (!panel.contains(t) && !onButton) {
                    closePanel();
                    document.removeEventListener("mousedown", onDocClick, true);
                }
            };
            document.addEventListener("mousedown", onDocClick, true);
        }, 0);
    }

    function renderList(list, templates, filter) {
        list.textContent = "";
        const f = filter.trim().toLowerCase();
        const filtered = templates.filter((t) =>
            !f || t.name.toLowerCase().includes(f) || t.text.toLowerCase().includes(f)
        );

        if (filtered.length === 0) {
            const empty = document.createElement("div");
            empty.className = "vp-empty";
            empty.textContent = "Keine Vorlagen gefunden.";
            list.appendChild(empty);
            return;
        }

        for (const t of filtered) {
            const item = document.createElement("div");
            item.className = "vp-item";

            const name = document.createElement("div");
            name.className = "vp-item-name";
            name.textContent = t.name;

            const preview = document.createElement("div");
            preview.className = "vp-item-preview";
            preview.textContent = t.text.replace(/\s+/g, " ").slice(0, 80);

            item.appendChild(name);
            item.appendChild(preview);
            // mousedown statt click, damit der Editor-Fokus/die Selektion erhalten bleibt
            item.addEventListener("mousedown", (e) => {
                e.preventDefault();
                closePanel();
                insertTemplate(t.text);
            });
            list.appendChild(item);
        }
    }

    function showHint(msg) {
        let hint = document.getElementById("__vorlagen_hint");
        if (!hint) {
            hint = document.createElement("div");
            hint.id = "__vorlagen_hint";
            document.documentElement.appendChild(hint);
        }
        hint.textContent = msg;
        hint.classList.add("visible");
        clearTimeout(hint.__timer);
        hint.__timer = setTimeout(() => hint.classList.remove("visible"), 4000);
    }

    // ---------------------------------------------------------- Storage

    function loadTemplates(cb) {
        // Eintrags-Editor hat eine EIGENE Vorlagenliste (entryTemplates),
        // das Mail-Fenster die klassische (templates).
        if (panelKind === "entry") {
            chrome.storage.local.get({ entryTemplates: null }, (items) => {
                if (!items.entryTemplates || !Array.isArray(items.entryTemplates) || items.entryTemplates.length === 0) {
                    chrome.storage.local.set({ entryTemplates: DEFAULT_ENTRY_TEMPLATES });
                    cb(DEFAULT_ENTRY_TEMPLATES);
                } else {
                    cb(items.entryTemplates);
                }
            });
            return;
        }
        chrome.storage.local.get({ templates: null }, (items) => {
            if (!items.templates || !Array.isArray(items.templates) || items.templates.length === 0) {
                chrome.storage.local.set({ templates: DEFAULT_TEMPLATES });
                cb(DEFAULT_TEMPLATES);
            } else {
                cb(items.templates);
            }
        });
    }

    // ---------------------------------------------------------- Init
    // Button in jedem Frame anzeigen, in dem es Eingabefelder gibt (oder Top-Frame).
    // Das Ticketsystem oeffnet Compose-Dialoge teils in iframes.

    // Modul-Schalter (Optionen -> "Module"): live zu-/abschaltbar
    let moduleEnabled = true;

    // Einzel-Schalter fuer die Inline-Funktionen (Optionen -> Ticketsystem-
    // Funktionen einzeln) - falls eine Erweiterung Probleme macht.
    let ft = { ftVorlagenMail: true, ftKiAntwort: true, ftVorlagenEintrag: true, ftAnrede: true, ftDu: true, ftTerminSlots: true };
    chrome.storage.local.get(ft, (items) => { ft = items; });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") {
            return;
        }
        let touched = false;
        for (const k of Object.keys(ft)) {
            if (changes[k]) {
                ft[k] = changes[k].newValue !== false;
                touched = true;
            }
        }
        if (touched && moduleEnabled) {
            ensureButtons();
        }
    });

    function removeVorlagenUi() {
        document.querySelectorAll(".__vorlagen_tbtn").forEach((el) => el.remove());
        ["__vorlagen_btn", "__vorlagen_panel", "__vorlagen_hint"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
                el.remove();
            }
        });
    }

    function init() {
        chrome.storage.local.get({ modTicket: true }, (items) => {
            moduleEnabled = items.modTicket !== false;
            if (moduleEnabled) {
                ensureButtons();
            } else {
                // Falls der Observer vor dem Storage-Read schon gerendert hat
                removeVorlagenUi();
            }
        });
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === "local" && changes.modTicket) {
                moduleEnabled = changes.modTicket.newValue !== false;
                if (moduleEnabled) {
                    ensureButtons();
                } else {
                    removeVorlagenUi();
                }
            }
        });
        // SPA: Mail-Fenster/Editor entstehen dynamisch -> Buttons nachruesten
        // Gebuendelt statt bei JEDER DOM-Aenderung: beim Aufbau eines Tickets
        // kommen Hunderte Aenderungen, ensureButtons misst dabei Elemente aus
        let buttonsTimer = null;
        const obs = new MutationObserver(() => {
            if (moduleEnabled && buttonsTimer === null) {
                buttonsTimer = setTimeout(() => {
                    buttonsTimer = null;
                    ensureButtons();
                }, 200);
            }
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
