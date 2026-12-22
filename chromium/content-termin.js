// Version
// version = "1.30.0"  (Modul Ticket-Termin, klToolbox)
// datum   = "2026-12-22"
// autor   = "FK"
//
// Content-Script: extrahiert Kunde, TicketNR, Bezeichnung und Ansprechpartner
// aus der Ticketansicht und erstellt daraus einen Outlook-Termin
// (ICS-Download fuer Outlook Desktop, Outlook-Web-Deeplink oder direkt per Microsoft Graph).
//
// Extraktion bewusst ueber stabile Merkmale (Label-Texte, Wertemuster) statt
// nur ueber generierte css-*-Klassen - siehe README.

(function () {
    "use strict";

    if (window !== window.top) {
        return; // Ticketansicht liegt im Top-Frame
    }

    const DEFAULTS = {
        subjectTemplate: "%KUNDE% - %TICKETNR% - %BEZEICHNUNG%",
        bodyTemplate: "Ansprechpartner: %ANSPRECHPARTNER%\nTelefon: %TELEFON%\nE-Mail: %EMAIL%\n\nTicket: %TICKETLINK%",
        // Kommt per Settings-Import - bewusst keine Firmen-URL im Store-Paket
        linkTemplate: "",
        selBezeichnung: "input.css-uzb1jv",
        selAnsprechpartner: "input.css-4utdaq",
        defaultDurationMin: 60,
        autoStatus: true,
        nichtErreichtText: "Nicht erreicht.",
        // Eintragstext beim Statuswechsel nach der Termin-Erstellung.
        // Platzhalter: %DATUM% %ZEIT% %ART% %DAUER%
        terminEintragText: "Termin vereinbart: %DATUM% um %ZEIT% Uhr (%ART%, %DAUER%)",
        firmenAdresse: "",
        defaultTerminart: "telefon",
        // Eigene Mail-Domain (ohne @): mailto-Fallback ignoriert diese
        // Adressen. Kommt per Settings-Import - neutral ausgeliefert.
        ownEmailDomain: "",
        // Aktions-Makros: [{name, eintrag, status, abonnieren, schliessen}]
        makros: [],
        // Einzel-Schalter fuer die Inline-Funktionen (Optionen ->
        // Ticketsystem-Funktionen einzeln) - falls etwas Probleme macht
        ftTermin: true,
        ftNichtErreicht: true,
        ftAbo: true,
        ftAnfahrt: true,
        ftMakros: true,
        ftWaitBadge: true,
        ftWaitList: true,
        ftFehlercodes: true,
        ftKiBewertung: true,
        // Autor der KI-Eintraege (z. B. "API HAL9000") - NUR wenn gesetzt,
        // erscheint der Bewerten-Knopf. Kommt per Settings-Import.
        kiBewertungAutor: "",
        // Optionale Tag-Gruppe, in der die Noten 1-3 liegen (z. B. "KI Bewertung")
        kiBewertungTagGruppe: "",
        // Microsoft 365: Outlook-Kategorie (leer = keine), Erinnerung in Minuten,
        // Kollegenliste "Name = mail" je Zeile fuer die Verfuegbarkeitsansicht
        m365Kategorie: "",
        m365ErinnerungMin: 15,
        m365Kollegen: "",
        terminVerschobenText: "Termin verschoben auf %DATUM% um %ZEIT% Uhr (%DAUER%)",
        terminAbgesagtText: "Termin abgesagt.",
        // Terminbestaetigung an den Ansprechpartner (ohne Kalendereinladung).
        // Platzhalter wie Betreff/Text + %DATUM% %ZEIT% %DAUER% %ART%
        // %TECHNIKER% %RUFNUMMER% %MELDUNG% (fertiger Satz) %TEAMSLINK%
        terminMailBetreff: "Terminbestätigung: Ticket %TICKETNR% - %KUNDE%",
        terminMailText: "Guten Tag %ANSPRECHPARTNER%,\n\nhiermit bestätigen wir Ihren Termin am %DATUM% um %ZEIT% Uhr (%ART%, %DAUER%).\n%MELDUNG%\n\nTicket %TICKETNR%: %BEZEICHNUNG%\n\nMit freundlichen Grüßen",
        // Versandweg: mailto (Outlook Desktop) | owa (Outlook Web) | graph (direkt, Mail.Send)
        terminMailWeg: "mailto",
        terminMailStandard: false,
        // eigene Rufnummer fuer %RUFNUMMER%, wenn kein Kollege gewaehlt ist
        m365Rufnummer: "",
        // Suchvorlage der DATEV Wissensplattform (fuer Fehlercode-Links)
        datevSearchTemplate: "",
        // Ampel-Schwellwerte (Optionen -> Wartezeit-Ampel). Vier Stufen:
        // gruen -> gelb -> rot -> lila. Bei Prioritaet "hoch" zaehlen
        // Minuten, sonst Tage.
        ampelHochGruenMin: 15,
        ampelHochGelbMin: 60,
        ampelHochRotMin: 240,
        ampelNormalGruenTage: 1,
        ampelNormalGelbTage: 3,
        ampelNormalRotTage: 10,
        ampelFarbeGruen: "#1a7f37",
        ampelFarbeGelb: "#9d6613",
        ampelFarbeRot: "#c0392b",
        ampelFarbeLila: "#7b2fbf",
        // Erledigte Tickets zaehlen nicht weiter: dann wird die BEARBEITUNGS-
        // DAUER (erstellt -> geaendert) neutral eingefaerbt angezeigt.
        erledigtStatus: "Erledigt",
        ampelFarbeErledigt: "#757575",
        // Status, bei denen die Uhr NICHT fuer uns laeuft: zaehlt weiter,
        // wird aber neutral eingefaerbt (kein falscher Handlungsbedarf).
        neutralStatus: "Warten auf",
        // Symbol je Status, eine Zuordnung pro Zeile: "Status = Symbol"
        // Bewusst KEIN Symbol fuer die Normalzustaende (Aufgenommen usw.):
        // steht es in fast jeder Zeile, traegt es nichts mehr, und die
        // Ausnahmen gehen darin unter.
        // Symbol = Schluesselwort (calendar, play, hourglass, dot oder ein
        // anderer Icon-Name aus icons.js); aeltere Emoji-Werte gelten weiter.
        statusSymbole: "Termin vereinbart = calendar\nIn Bearbeitung = play\nWarten auf = hourglass"
    };

    // Bekannte Zeichen -> Lucide-Icon (icons.js); Unbekanntes bleibt Text
    const SYMBOL_ICONS = {
        "📅": "calendar", "▶": "play", "⏳": "hourglass", "⏱": "clock",
        "✓": "check", "●": "dot"
    };

    // Knoten fuer ein Statussymbol: Inline-SVG, gefuellter Punkt oder Text
    function symbolNode(sym, size) {
        // Variantenwaehler (U+FE0F) hinter Emoji entfernen
        const key = String(sym || "").split(String.fromCharCode(0xFE0F)).join("").trim();
        if (!key) {
            return null;
        }
        const name = Object.prototype.hasOwnProperty.call(SYMBOL_ICONS, key) ? SYMBOL_ICONS[key] : key;
        if (name === "dot") {
            const dot = document.createElement("span");
            dot.className = "klt-dot";
            dot.style.cssText = "display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor;";
            return dot;
        }
        const svg = klIcon(name, size);
        if (svg) {
            svg.setAttribute("class", "klt-ico");
            return svg;
        }
        return document.createTextNode(key);
    }

    // Badge-Inhalt: Symbol + Text (nur aufrufen, wenn sich etwas aendert)
    function setBadgeContent(el, sym, text, size) {
        el.textContent = "";
        const node = symbolNode(sym, size);
        if (node) {
            el.appendChild(node);
        }
        el.appendChild(document.createTextNode(text));
    }

    // Klartext fuer den Tooltip der Wartezeit-Anzeigen
    function wartezeitTitel(ms, statusText, prio, erstelltText) {
        const teile = ["Wartet seit " + formatAge(ms)];
        const st = (statusText || "").replace(/\s+/g, " ").trim();
        if (st) {
            teile.push("Status: " + st);
        }
        teile.push("Priorität " + ((prio || "").trim() || "unbekannt"));
        if (erstelltText) {
            teile.push("erstellt " + erstelltText);
        }
        return teile.join(" · ");
    }

    const TERMINARTEN = [
        { value: "telefon", label: "Telefon" },
        { value: "fernwartung", label: "Fernwartung" },
        { value: "teams", label: "Teams" },
        { value: "vorort", label: "Vor Ort" }
    ];

    let settings = Object.assign({}, DEFAULTS);
    chrome.storage.local.get(DEFAULTS, (items) => { settings = items; });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local") {
            let relevant = false;
            for (const [k, v] of Object.entries(changes)) {
                settings[k] = v.newValue;
                if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
                    relevant = true;
                }
            }
            // Einzel-Schalter/Makros sollen sofort wirken, nicht erst bei
            // der naechsten DOM-Mutation
            if (relevant && moduleEnabled) {
                ensureButtons();
                scheduleWaitBadge();
            }
        }
    });

    // ---------------------------------------------------------- Extraktion
    // WICHTIG: immer in klTicketRoot() suchen (aktives Ticketfenster, siehe
    // content-vorlagen.js), nie im ganzen Dokument - geparkte Ticketfenster
    // stehen davor und liefern sonst die Daten eines anderen Tickets.

    // Kunde: <strong>12345 - Muster GmbH</strong>
    function extractKunde() {
        for (const s of klTicketRoot().querySelectorAll("strong")) {
            const m = (s.textContent || "").trim().match(/^(\d{3,8})\s*-\s*(.{2,})$/);
            if (m) {
                return { nr: m[1], name: m[2].trim() };
            }
        }
        return { nr: "", name: "" };
    }

    // TicketNR: <li>123456<button><i class="... ap-icon-arrow-join"></i></button></li>
    // Die Suche steht zentral in content-vorlagen.js (klTicketNr).
    function extractTicketNr() {
        return klTicketNr();
    }

    // Bezeichnung: Input-Feld (Selektor in den Optionen anpassbar)
    function extractBezeichnung() {
        const el = klTicketRoot().querySelector(settings.selBezeichnung);
        if (el && typeof el.value === "string" && el.value.trim()) {
            return el.value.trim();
        }
        return "";
    }

    // Input-Wert lesen: erst DOM-Eigenschaft, dann value-Attribut
    // (React-Inputs liefern die Eigenschaft je nach Rendering-Zustand leer).
    function inputValue(input) {
        if (typeof input.value === "string" && input.value.trim()) {
            return input.value.trim();
        }
        const attr = input.getAttribute("value");
        if (attr && attr.trim()) {
            return attr.trim();
        }
        return "";
    }

    // Ansprechpartner: direkter Selektor (Optionen), dann Label-Methode.
    // Wichtig: css-Hashes sind Style-Klassen und koennen auf MEHRERE Inputs
    // zutreffen - deshalb alle Treffer pruefen und den ersten mit Wert nehmen.
    function extractAnsprechpartner(leise) {
        const sel = settings.selAnsprechpartner || DEFAULTS.selAnsprechpartner;
        for (const el of klTicketRoot().querySelectorAll(sel)) {
            const v = inputValue(el);
            if (v) {
                return v;
            }
        }
        const viaLabel = labelValue(["Ansprechpartner:"]);
        if (viaLabel) {
            return viaLabel;
        }
        if (!leise) {
            logApDiagnose(sel);
        }
        return "";
    }

    // Zwei Schreibweisen derselben Person ("Muster, Anna" / "Frau Anna Muster")?
    // Im Zweifel ja: nur wenn kein Namensteil uebereinstimmt, sind es verschiedene.
    // genau = alle Teile des kuerzeren Namens muessen vorkommen (Nachschlagen).
    function gleichePerson(a, b, genau) {
        const teile = (s) => String(s || "").toLowerCase().split(/[^\p{L}]+/u)
            .filter((t) => t.length > 1 && !/^(herr|frau|dr|prof|dipl)$/.test(t));
        const x = teile(a);
        const y = teile(b);
        if (genau) {
            const [kurz, lang] = x.length <= y.length ? [x, y] : [y, x];
            return kurz.length > 0 && kurz.every((t) => lang.indexOf(t) !== -1);
        }
        return x.length === 0 || y.length === 0 || x.some((t) => y.indexOf(t) !== -1);
    }

    // Diagnose in die Konsole, wenn der Ansprechpartner nicht gefunden wurde -
    // zeigt alle Selektor-Treffer und alle "Ansprechpartner:"-Label-Zeilen.
    function logApDiagnose(sel) {
        try {
            const els = Array.from(klTicketRoot().querySelectorAll(sel));
            console.warn(
                "Ticket-Termin: Ansprechpartner leer. Selektor '" + sel + "' -> " + els.length + " Treffer:",
                els.map((e) => ({
                    prop: !!e.value,
                    attr: !!e.getAttribute("value"),
                    sichtbar: e.getBoundingClientRect().width > 0
                }))
            );
            const labels = Array.from(klTicketRoot().querySelectorAll("div")).filter((d) =>
                d.childElementCount === 0 && /^ansprechpartner:?$/i.test((d.textContent || "").trim())
            );
            console.warn(
                "Ticket-Termin: 'Ansprechpartner:'-Labels -> " + labels.length + " Treffer:",
                labels.map((d) => {
                    const vb = d.nextElementSibling;
                    const inp = vb ? vb.querySelector("input, select") : null;
                    return {
                        wertProp: !!(inp && inp.value),
                        wertAttr: !!(inp && inp.getAttribute("value")),
                        valueBox: vb ? vb.tagName + "." + String(vb.className) : "(kein Geschwister-Element)"
                    };
                })
            );
        } catch (err) {
            console.warn("Ticket-Termin: Diagnose fehlgeschlagen:", err);
        }
    }

    // Label-Zeilen: <div>Ansprechpartner:</div><div>WERT</div>
    // Sucht ein "Blatt-Div", dessen eigener Text exakt dem Label entspricht,
    // und liefert den Wert aus dem Geschwister-Container.
    function labelValue(labels) {
        for (const d of klTicketRoot().querySelectorAll("div")) {
            if (d.childElementCount !== 0) {
                continue;
            }
            const t = (d.textContent || "").trim().toLowerCase();
            if (!labels.some((l) => t === l.toLowerCase())) {
                continue;
            }
            const valBox = d.nextElementSibling;
            if (!valBox) {
                continue;
            }
            const input = valBox.querySelector("input");
            if (input) {
                const v = inputValue(input);
                if (v) {
                    return v;
                }
            }
            const select = valBox.querySelector("select");
            if (select && select.selectedOptions && select.selectedOptions.length > 0) {
                const v = (select.selectedOptions[0].textContent || "").trim();
                if (v) {
                    return v;
                }
            }
            const link = valBox.querySelector("a[href^='tel:'], a[href^='mailto:']");
            if (link && (link.textContent || "").trim()) {
                return link.textContent.trim();
            }
            const txt = (valBox.textContent || "").trim();
            if (txt && txt !== "-") {
                return txt;
            }
        }
        return "";
    }

    // Die Kontakt-E-Mail steht im Ticketsystem NUR als Text im Kontaktmenue
    // neben dem Ansprechpartner ("E-Mail an \"name@firma.de\"") - es gibt
    // weder ein Label-Feld noch einen mailto-Link. Das Menue ist nur im DOM,
    // solange es geoeffnet ist, deshalb merken wir uns die Adresse, sobald
    // sie einmal aufgetaucht ist (der MutationObserver laeuft ohnehin).
    // Pro Ticket getrennt, damit keine Adresse aus einem anderen Ticket
    // uebernommen wird.
    const MENU_MAIL_RE = /E-Mail an\s*["„«'‘]?\s*([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/;
    let seenContactMail = "";
    let seenContactMailTicket = "";

    function captureContactMail() {
        // Auch der Ansprechpartner zaehlt: wird er im Ticket geaendert, gilt die
        // gemerkte Adresse nicht mehr
        const nr = extractTicketNr();
        const ticket = nr ? nr + "|" + extractAnsprechpartner(true) : "";
        if (ticket && ticket !== seenContactMailTicket) {
            seenContactMail = "";
            seenContactMailTicket = ticket;
        }
        if (seenContactMail) {
            return seenContactMail;
        }
        // Nur Menue-Eintraege pruefen (kurze <a>-Texte mit @) - kein Scan
        // ueber den kompletten Seitentext.
        for (const a of klTicketRoot().querySelectorAll("a")) {
            const t = (a.textContent || "").trim();
            if (t.length > 150 || t.indexOf("@") === -1) {
                continue;
            }
            const m = MENU_MAIL_RE.exec(t);
            if (m) {
                seenContactMail = m[1];
                seenContactMailTicket = ticket;
                return seenContactMail;
            }
        }
        return "";
    }

    function extractEmail() {
        const viaLabel = labelValue(["E-Mail:", "Email:", "Mail:", "E-Mail-Adresse:"]);
        if (viaLabel) {
            return viaLabel;
        }
        // Kontaktmenue (siehe captureContactMail) - deckt den Normalfall ab
        const viaMenu = captureContactMail();
        if (viaMenu) {
            return viaMenu;
        }
        // Fallback: erster mailto-Link auf der Seite - Adressen der eigenen
        // Domain (Einstellung ownEmailDomain, z. B. Support-Postfach) ignorieren.
        const ownDomain = (settings.ownEmailDomain || "").trim().replace(/^@/, "").toLowerCase();
        for (const a of klTicketRoot().querySelectorAll("a[href^='mailto:']")) {
            const href = a.getAttribute("href") || "";
            const mail = href.replace(/^mailto:/i, "").split("?")[0].trim();
            if (!mail) {
                continue;
            }
            if (ownDomain && mail.toLowerCase().endsWith("@" + ownDomain)) {
                continue;
            }
            return mail;
        }
        return "";
    }

    // ---------------------------------------------------------- Ticket-Daten aus der API (passiv)
    // content-ticket-main.js (MAIN world) reicht die Antworten der
    // GraphQL-Operationen weiter, die die Seite beim Ticket-Oeffnen selbst
    // laedt. Hier: zentrale Ablage je Ticket-ID bzw. Kunden-ID, defensiv
    // gelesen (Feldnamen koennen sich mit Updates des Ticketsystems aendern -
    // fehlt etwas, bleibt der DOM-Weg).
    // REGEL (Handout 2026-09-08): Ein passiver Hook liefert nur die Felder,
    // die die App selbst abfragt. Vor jedem neuen Feature pruefen, ob das
    // Feld im Mitschnitt von GetTicketInfoData vorkommt - dann reicht der
    // Hook (z. B. dueDate/resubmissionDate); sonst braucht es einen eigenen
    // GraphQL-Request aus dem MAIN world (z. B. createdAt/updatedAt).
    // ticket.contactPerson traegt laut Mitschnitt denselben Feldsatz wie die
    // Kontaktliste (Fragment TicketInfoContactPersonFragment) - der Nachschlag
    // in der Personenliste ist nur Rueckfall, wenn contactPerson null ist.
    const apiTickets = {};    // ticketId -> { customerId, customerName, customerAddress, subject, due:{...}, contact:{id,name,phone,email}, at }
    const apiKontakte = {};   // customerId -> { persons:[{id,name,phone,email,important,roles}], at }
    let apiHookGesehen = false;

    function apiString(v) {
        return (v === null || v === undefined) ? "" : String(v).trim();
    }

    function apiPerson(p) {
        if (!p || typeof p !== "object") {
            return null;
        }
        const phone = apiString(p.phoneNumber) || apiString(p.phoneNumber2) || apiString(p.phoneNumber3) || apiString(p.phoneNumber4) || apiString(p.phone);
        return {
            id: apiString(p.id),
            name: apiString(p.name) || [apiString(p.firstName), apiString(p.lastName)].filter(Boolean).join(" "),
            phone: phone,
            email: apiString(p.email),
            important: p.important === true,
            roles: Array.isArray(p.addressContactPersonMappings) ? p.addressContactPersonMappings.map((m) => apiString(m && m.role)).filter(Boolean) : []
        };
    }

    function apiVerarbeiten(eintrag) {
        if (!eintrag || !eintrag.data) {
            if (eintrag && eintrag.errors) {
                console.debug("[klToolbox] " + eintrag.op + " mit Fehlern:", eintrag.errors);
            }
            return;
        }
        const d = eintrag.data;
        if (eintrag.op === "GetTicketInfoData" && d.ticket && typeof d.ticket === "object") {
            const t = d.ticket;
            const id = apiString(t.id) || apiString(eintrag.vars && eintrag.vars.ticketId);
            if (!id) {
                return;
            }
            const cust = (t.customer && typeof t.customer === "object") ? t.customer : {};
            apiTickets[id] = {
                customerId: apiString(cust.id),
                customerName: apiString(cust.fullName),
                customerAddress: apiString(cust.fullAddress),
                subject: apiString(t.subject),
                // im Mitschnitt enthalten (fuer ein spaeteres Faelligkeits-Badge)
                due: {
                    dueDate: apiString(t.dueDate),
                    dueTime: apiString(t.dueTime),
                    resubmissionDate: apiString(t.resubmissionDate),
                    resubmissionTime: apiString(t.resubmissionTime)
                },
                statusId: apiString(t.status && t.status.id),
                completesTicket: !!(t.status && t.status.completesTicket),
                priority: apiString(t.priority && t.priority.name),
                assignees: Array.isArray(t.assignees) ? t.assignees.map((a) => apiString(a && a.fullName)).filter(Boolean) : [],
                // NICHT im Mitschnitt (App fragt es nicht ab) - bleibt leer, bis
                // ein eigener Request ticket(id){createdAt updatedAt} gebaut ist
                createdAt: apiString(t.createdAt),
                updatedAt: apiString(t.updatedAt),
                contact: apiPerson(t.contactPerson),
                contactValue: apiString(t.contactPersonValue),
                at: Date.now()
            };
            console.info("[klToolbox] Ticketdaten aus API: " + id + (apiTickets[id].contact ? " (Ansprechpartner " + (apiTickets[id].contact.email ? "mit" : "ohne") + " E-Mail)" : " (kein Ansprechpartner)"));
        } else if (eintrag.op === "GetTicketInfoContactPersons" && Array.isArray(d.contactPersons)) {
            const addr = apiString(eintrag.vars && eintrag.vars.filter && eintrag.vars.filter.addressId);
            if (!addr) {
                return;
            }
            apiKontakte[addr] = { persons: d.contactPersons.map(apiPerson).filter(Boolean), at: Date.now() };
            console.info("[klToolbox] Ansprechpartner aus API: Kunde " + addr + ", " + apiKontakte[addr].persons.length + " Personen");
        }
    }

    window.addEventListener("message", (evt) => {
        if (evt.source !== window || evt.origin !== location.origin || !evt.data || evt.data.source !== "klToolbox-ticket") {
            return;
        }
        apiHookGesehen = true;
        for (const e of (Array.isArray(evt.data.eintraege) ? evt.data.eintraege : [])) {
            try {
                apiVerarbeiten(e);
            } catch (err) {
                console.debug("[klToolbox] API-Eintrag nicht verarbeitet", err);
            }
        }
    });

    // Kontakt des aktuellen Tickets aus der API: Ansprechpartner des Tickets,
    // ergaenzt um die Personenliste des Kunden (Mail/Telefon, falls der
    // Ticket-Ansprechpartner sie nicht traegt).
    function apiKontaktFuerTicket(ticketNr) {
        const t = apiTickets[apiString(ticketNr)];
        if (!t) {
            return null;
        }
        let c = t.contact ? Object.assign({}, t.contact) : null;
        const liste = t.customerId && apiKontakte[t.customerId] ? apiKontakte[t.customerId].persons : [];
        // Regelweg: contactPerson traegt Mail/Telefon selbst. Nachschlag nur,
        // wenn das Fragment sie (wider Erwarten) nicht liefert.
        if (c && (!c.email || !c.phone) && c.id) {
            const voll = liste.find((p) => p.id === c.id);
            if (voll) {
                c.email = c.email || voll.email;
                c.phone = c.phone || voll.phone;
                c.name = c.name || voll.name;
            }
        }
        if (!c && liste.length === 1) {
            c = Object.assign({}, liste[0]);
        }
        return { ticket: t, contact: c, persons: liste };
    }

    function extractAll() {
        const kunde = extractKunde();
        const ticketNr = extractTicketNr();
        const out = {
            // Kunde inkl. Kundennummer, wie im Ticketsystem angezeigt
            kunde: (kunde.nr ? kunde.nr + " - " : "") + kunde.name,
            kundeName: kunde.name,
            kundeNr: kunde.nr,
            ticketNr: ticketNr,
            bezeichnung: extractBezeichnung(),
            ansprechpartner: extractAnsprechpartner(),
            telefon: labelValue(["Telefon-Nr.:", "Telefon:", "Rufnummer:"]),
            email: extractEmail(),
            quelle: "dom"
        };
        // API-Daten (passiver Hook) fuellen die Luecken des DOM-Wegs - vor
        // allem die E-Mail, die im DOM nur im Kontaktmenue steht.
        const api = apiKontaktFuerTicket(ticketNr);
        if (api && api.contact && !gleichePerson(out.ansprechpartner, api.contact.name)) {
            // Ansprechpartner wurde seit dem Laden geaendert: die Daten der
            // frueheren Person nicht verwenden, sondern die neue nachschlagen
            const treffer = api.persons.filter((p) => p.name && gleichePerson(out.ansprechpartner, p.name, true));
            api.contact = treffer.length === 1 ? treffer[0] : null;
        }
        if (api && api.contact) {
            if (!out.email && api.contact.email) {
                out.email = api.contact.email;
                out.quelle = "api";
            }
            if (!out.telefon && api.contact.phone) {
                out.telefon = api.contact.phone;
            }
            if (!out.ansprechpartner && api.contact.name) {
                out.ansprechpartner = api.contact.name;
            }
        }
        if (api && !out.bezeichnung && api.ticket.subject) {
            out.bezeichnung = api.ticket.subject;
        }
        return out;
    }

    // ---------------------------------------------------------- Templates

    function fillTemplate(tpl, data) {
        const link = (settings.linkTemplate || "").replace(/%TICKETNR%/g, data.ticketNr);
        return tpl
            .replace(/%KUNDE%/g, data.kunde)
            .replace(/%KUNDENAME%/g, data.kundeName || data.kunde)
            .replace(/%KUNDENR%/g, data.kundeNr)
            .replace(/%TICKETNR%/g, data.ticketNr)
            .replace(/%BEZEICHNUNG%/g, data.bezeichnung)
            .replace(/%ANSPRECHPARTNER%/g, data.ansprechpartner)
            .replace(/%TELEFON%/g, data.telefon)
            .replace(/%EMAIL%/g, data.email)
            .replace(/%TICKETLINK%/g, link);
    }

    // ---------------------------------------------------------- Ticket-Status

    function sleep(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    // React-Steuerelemente brauchen eine echte Maus-Event-Sequenz
    function realClick(el) {
        for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
            el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
        }
    }

    function isVisible(el) {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    }

    // Schreibziel festhalten: Zwischen Klick und Schreiben kann ein anderes
    // Ticket nach vorn geholt werden. Vor jedem Schreiben zielPasst() fragen,
    // sonst landet der Eintrag im falschen Ticket.
    function zielMerken() {
        return { nr: klTicketNr(), root: klTicketRoot() };
    }
    function zielPasst(ziel) {
        klTicketRootAt = 0;   // Zwischenspeicher (200 ms) uebergehen
        return !ziel || (ziel.nr ? klTicketNr() === ziel.nr : klTicketRoot() === ziel.root);
    }
    function zielFehlt(ziel) {
        return "Ticket " + (ziel.nr || "") + " ist nicht mehr im Vordergrund";
    }

    // Eintragsformular unten finden (CKEditor + Speichern-Button im Umfeld);
    // das Mail-Fenster (Senden/Verwerfen ohne Speichern) wird uebersprungen.
    function findEntryForm() {
        const editors = Array.from(klTicketRoot().querySelectorAll(".ck-editor__editable")).filter(isVisible);
        for (const ed of editors) {
            let node = ed.parentElement;
            let depth = 0;
            while (node && node !== document.body && depth < 10) {
                const t = node.textContent || "";
                if (t.includes("Verwerfen") && t.includes("Senden") && !t.includes("Speichern")) {
                    break;
                }
                const btn = Array.from(node.querySelectorAll("button")).find((b) =>
                    (b.textContent || "").trim() === "Speichern" && isVisible(b)
                );
                if (btn) {
                    return { container: node, editor: ed, saveBtn: btn };
                }
                node = node.parentElement;
                depth++;
            }
        }
        return null;
    }

    // Nach dem Erstellen des Termins den Ticket-Status auf "Termin vereinbart"
    // setzen - ueber das Status-Feld im EINTRAGSFORMULAR unten (+ Speichern).
    // Der Statuswechsel wird so als Ticket-Eintrag dokumentiert.
    // WICHTIG: Filter-Panels (Checkbox-Listen, z. B. Eintragsfilter) werden
    // ausgeschlossen - ein frueherer Ansatz hatte dort faelschlich geklickt.
    // Status im Eintragsformular auswaehlen (OHNE zu speichern) - Baustein
    // fuer die Termin-Automatik und die Aktions-Makros. Liefert true/false.
    async function selectStatusInForm(form, statusText) {
        const norm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
        const wanted = norm(statusText);

        // 1. Status-Label im Formular -> zugehoeriges ap-select
        const label = Array.from(form.container.querySelectorAll("div, label, span")).find((d) =>
            d.childElementCount === 0 &&
            /^status:?$/i.test((d.textContent || "").trim()) && isVisible(d)
        );
        let select = null;
        if (label) {
            if (label.nextElementSibling && label.nextElementSibling.classList.contains("ap-select")) {
                select = label.nextElementSibling;
            } else if (label.nextElementSibling) {
                select = label.nextElementSibling.querySelector(".ap-select");
            }
            if (!select && label.parentElement) {
                select = label.parentElement.querySelector(".ap-select");
            }
        }
        if (!select || !isVisible(select)) {
            console.warn("Ticket-Termin: Status-Feld im Eintragsformular nicht gefunden. " +
                "ap-select-Typen im Formular: " + JSON.stringify(
                    Array.from(form.container.querySelectorAll(".ap-select")).map((e) => e.getAttribute("type"))
                ));
            return false;
        }

        // 2. Dropdown oeffnen
        realClick(select);
        await sleep(400);

        // 3. Gewuenschten Eintrag suchen - Checkbox-Listen (Filter!)
        //    ausschliessen, nur echte Auswahl-Eintraege
        const pick = () => {
            const treffer = Array.from(document.querySelectorAll(".one-liner, li, [role='option']"))
                .filter(isVisible)
                .filter((el) => !el.querySelector("input[type='checkbox']"))
                .filter((el) => !el.closest("[class*='filter']"))
                .filter((el) => norm(el.textContent) === wanted);
            // Der Anzeigewert eines ANDEREN Auswahlfelds sieht genauso aus
            return treffer.find((el) => {
                const feld = el.closest(".ap-select");
                return !feld || feld === select;
            }) || treffer[0];
        };
        let item = pick();
        if (!item) {
            await sleep(500);
            item = pick();
        }
        if (!item) {
            console.warn("Ticket-Termin: Status '" + statusText + "' nicht gefunden. Sichtbare Einträge: " +
                JSON.stringify(Array.from(document.querySelectorAll(".one-liner")).filter(isVisible)
                    .map((e) => norm(e.textContent)).slice(0, 30)));
            realClick(select); // Dropdown wieder schliessen
            return false;
        }

        // 4. Auswaehlen und pruefen, ob das Feld die Auswahl uebernommen hat
        realClick(item);
        await sleep(300);
        if (!norm(select.textContent).includes(wanted)) {
            console.warn("Ticket-Termin: Auswahl wurde nicht übernommen (Feld zeigt: " +
                JSON.stringify((select.textContent || "").trim()) + ").");
            return false;
        }
        return true;
    }

    // Statuswechsel nach dem Anlegen des Termins - zusaetzlich wird der
    // vereinbarte Zeitpunkt als Eintragstext dokumentiert, damit im Ticket
    // steht, WANN der Termin ist (Vorlage: terminEintragText).
    // teamsLink (optional, nur Microsoft 365): Platzhalter %TEAMSLINK% in der
    // Vorlage, sonst als eigene Zeile angehaengt.
    // Liefert "" oder den Grund, warum im Ticket etwas fehlt.
    async function setStatusTerminVereinbart(ziel, startDt, artLabel, durMin, teamsLink, techniker) {
        try {
            if (!zielPasst(ziel)) {
                return "Ticket-Eintrag NICHT angelegt: " + zielFehlt(ziel);
            }
            const form = findEntryForm();
            if (!form) {
                console.warn("Ticket-Termin: Eintragsformular nicht gefunden - Status bleibt unverändert.");
                return "Ticket-Eintrag NICHT angelegt: Eintragsformular nicht gefunden";
            }
            const statusOk = await selectStatusInForm(form, "Termin vereinbart");

            let textOk = false;
            if (startDt) {
                const datum = startDt.toLocaleDateString("de-DE", {
                    weekday: "short", day: "2-digit", month: "2-digit", year: "numeric"
                });
                const zeit = pad(startDt.getHours()) + ":" + pad(startDt.getMinutes());
                const dauer = durMin
                    ? (durMin % 60 === 0 ? (durMin / 60) + " Std" : durMin + " Min")
                    : "";
                const tpl = settings.terminEintragText || DEFAULTS.terminEintragText;
                const link = String(teamsLink || "").trim();
                const tech = String(techniker || "").trim();
                let text = tpl
                    .replace(/%DATUM%/g, datum)
                    .replace(/%ZEIT%/g, zeit)
                    .replace(/%ART%/g, artLabel || "")
                    .replace(/%DAUER%/g, dauer)
                    .replace(/%TEAMSLINK%/g, link)
                    .replace(/%TECHNIKER%/g, tech)
                    .replace(/\s*\(\s*\)/g, "")     // leere Klammern, falls Art/Dauer fehlen
                    .replace(/[ \t]{2,}/g, " ")
                    .trim();
                if (tech && !/%TECHNIKER%/.test(tpl) && text) {
                    text += "\nTechniker: " + tech;
                }
                if (link && !/%TEAMSLINK%/.test(tpl) && text) {
                    text += "\nTeams-Link: " + link;
                }
                if (text) {
                    await pasteIntoEntryForm(form, text);
                    textOk = true;
                }
            }

            if (statusOk || textOk) {
                // EIN Speichern - Statuswechsel und Text landen gemeinsam im Ticket
                realClick(form.saveBtn);
                console.info("Ticket-Termin: Eintrag gespeichert (Status: " + statusOk + ", Text: " + textOk + ").");
            }
            if (!statusOk) {
                return textOk ? "Ticket-Status NICHT geändert (Eintrag angelegt)" : "Ticket-Eintrag NICHT angelegt";
            }
            return "";
        } catch (err) {
            console.warn("Ticket-Termin: Status setzen fehlgeschlagen:", err);
            return "Ticket-Eintrag NICHT angelegt: " + (err && err.message || err);
        }
    }

    // ---------------------------------------------------------- Wartezeit-Badge
    // Zeigt links in der Ticket-Toolbar die Zeit seit Ticketerstellung an.
    // Quelle: aeltester sichtbarer Eintrags-Zeitstempel im DOM (bewusst KEIN
    // API-Zugriff - die REST-API des Ticketsystems verlangt einen API-Token, und der
    // gehoert nicht in ein oeffentlich verteiltes Addin).
    // Ampel: Prio Hoch  -> gruen <15 Min, gelb <1 Std, rot ab 1 Std
    //        sonst      -> gruen <1 Tag,  gelb <3 Tage, rot ab 3 Tagen

    let badgeTicketNr = "";
    let badgeCreatedAt = null;
    // true = Alter stammt aus der Ticketliste (Spalte "Erstellt am"), weil
    // das Ticket keinen sichtbaren Eintrag hat (Meldung 2026-12-11)
    let badgeAusListe = false;
    // Ticketnummer -> Erstelldatum, gefuellt beim Durchlauf der Ticketliste
    const listeErstellt = new Map();
    let badgeNachfassTimer = null;
    let badgeNachfassRest = 40;

    function getPrioText() {
        const el = klTicketRoot().querySelector(".ap-select[type='apTicketPriority'] .one-liner");
        return el ? (el.textContent || "").trim() : "";
    }

    function formatAge(ms) {
        const min = ms / 60000;
        if (min < 60) {
            return Math.floor(min) + " Min";
        }
        const h = min / 60;
        if (h < 48) {
            return h.toFixed(1).replace(".", ",") + " Std";
        }
        return (h / 24).toFixed(1).replace(".", ",") + " Tage";
    }

    // Ist der Ticketstatus als "erledigt" konfiguriert? (Liste in den Optionen,
    // kommagetrennt - Vergleich case-insensitiv und ohne Rand-Leerzeichen.)
    function istErledigt(statusText) {
        const s = (statusText || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!s) {
            return false;
        }
        return (settings.erledigtStatus || DEFAULTS.erledigtStatus)
            .split(",")
            .map((x) => x.trim().toLowerCase())
            .filter((x) => x.length > 0)
            .some((x) => s === x || s.indexOf(x) !== -1);
    }

    // Status, bei denen die Wartezeit zwar weiterlaeuft, aber neutral
    // dargestellt wird - z. B. "Warten auf Kunde": der Ball liegt nicht bei uns.
    function istNeutralerStatus(statusText) {
        const s = (statusText || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!s) {
            return false;
        }
        return (settings.neutralStatus || "")
            .split(",")
            .map((x) => x.trim().toLowerCase())
            .filter((x) => x.length > 0)
            .some((x) => s.indexOf(x) !== -1);
    }

    // Symbol zum Status aus der Zuordnungsliste ("Status = Symbol" je Zeile).
    // Bei mehreren Treffern gewinnt der laengste Schluessel, damit
    // "Warten auf Kunde" vor einem allgemeineren "Warten" greift.
    function statusSymbol(statusText) {
        const s = (statusText || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!s) {
            return "";
        }
        let best = "";
        let bestLen = 0;
        for (const zeile of String(settings.statusSymbole || "").split(/\r?\n/)) {
            const m = /^([^=]+)=(.*)$/.exec(zeile);
            if (!m) {
                continue;
            }
            const key = m[1].trim().toLowerCase();
            const sym = m[2].trim();
            if (key && sym && s.indexOf(key) !== -1 && key.length > bestLen) {
                best = sym;
                bestLen = key.length;
            }
        }
        return best;
    }

    // Datum aus einer Grid-Zelle lesen (Uhrzeit optional, 2- oder 4-stelliges
    // Jahr) - wird fuer "Erstellt am" und "Geändert am" gebraucht.
    function parseGridDate(text) {
        const m = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:,?\s*(\d{1,2}):(\d{2}))?/.exec(text || "");
        if (!m) {
            return null;
        }
        let jahr = Number(m[3]);
        if (jahr < 100) {
            jahr += 2000;
        }
        const d = new Date(jahr, +m[2] - 1, +m[1], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, 0);
        return isNaN(d.getTime()) ? null : d;
    }

    // Vier Ampelstufen; Schwellwerte UND Farben kommen aus den Optionen.
    // Bei Prioritaet "hoch" zaehlen Minuten, sonst Tage.
    function badgeColor(ms, prio) {
        const gruen = settings.ampelFarbeGruen || DEFAULTS.ampelFarbeGruen;
        const gelb = settings.ampelFarbeGelb || DEFAULTS.ampelFarbeGelb;
        const rot = settings.ampelFarbeRot || DEFAULTS.ampelFarbeRot;
        const lila = settings.ampelFarbeLila || DEFAULTS.ampelFarbeLila;
        const min = ms / 60000;
        if (/hoch|high/i.test(prio)) {
            if (min < (Number(settings.ampelHochGruenMin) || DEFAULTS.ampelHochGruenMin)) { return gruen; }
            if (min < (Number(settings.ampelHochGelbMin) || DEFAULTS.ampelHochGelbMin)) { return gelb; }
            if (min < (Number(settings.ampelHochRotMin) || DEFAULTS.ampelHochRotMin)) { return rot; }
            return lila;
        }
        const tage = min / 1440;
        if (tage < (Number(settings.ampelNormalGruenTage) || DEFAULTS.ampelNormalGruenTage)) { return gruen; }
        if (tage < (Number(settings.ampelNormalGelbTage) || DEFAULTS.ampelNormalGelbTage)) { return gelb; }
        if (tage < (Number(settings.ampelNormalRotTage) || DEFAULTS.ampelNormalRotTage)) { return rot; }
        return lila;
    }

    // Ampelstufe 1-4 als Zeichen (fuer Filter) - gleiche Logik wie badgeColor
    function ampelStufe(ms, prio) {
        const farbe = badgeColor(ms, prio);
        const reihe = [
            settings.ampelFarbeGruen || DEFAULTS.ampelFarbeGruen,
            settings.ampelFarbeGelb || DEFAULTS.ampelFarbeGelb,
            settings.ampelFarbeRot || DEFAULTS.ampelFarbeRot
        ];
        const i = reihe.indexOf(farbe);
        return String(i === -1 ? 4 : i + 1);
    }

    // ------------------------------------------- DATEV-Fehlercode-Links
    // Erkennt DATEV-Meldungs-IDs (Praefix aus 2-4 Grossbuchstaben + 4-6
    // Ziffern, optional angehaengter Buchstabe: DB60012, ZK01052, INI07257,
    // SE9717F, ...) in den Ticket-Eintraegen und verlinkt sie auf die
    // Wissensplattform-Suche. Bewusst NUR die Eintrags-Container - keine
    // Editoren, Eingabefelder oder die Ticketliste.
    const CODE_RE = /\b[A-Z]{2,4}\d{4,6}[A-Z]?\b/g;
    const DATEV_SEARCH_FALLBACK = "https://wissensplattform.apps.datev.de/help/search/helpcenter?q=%SUCHE%";

    function codeSearchUrl(code) {
        const tpl = (settings.datevSearchTemplate || "").trim() || DATEV_SEARCH_FALLBACK;
        return tpl.replace(/%SUCHE%/g, encodeURIComponent(code));
    }

    function linkifyFehlercodes() {
        if (settings.ftFehlercodes === false) {
            document.querySelectorAll("a.__tt_code_link").forEach((a) => {
                a.replaceWith(document.createTextNode(a.textContent));
            });
            // Fingerabdruecke loeschen, damit ein Wiedereinschalten neu verlinkt
            document.querySelectorAll("[data-tt-link-len]").forEach((e) => {
                delete e.dataset.ttLinkLen;
            });
            return;
        }
        // Autorennamen, die eine frühere Version faelschlich verlinkt hat,
        // wieder in reinen Text zurueckwandeln (kein DOM-Schreibzugriff,
        // wenn nichts zu tun ist - sonst Observer-Schleife)
        document.querySelectorAll("ap-chat-starter a.__tt_code_link").forEach((a) => {
            a.replaceWith(document.createTextNode(a.textContent));
        });
        const dateRe = /^(?:Mo|Di|Mi|Do|Fr|Sa|So)\.\s*\d{1,2}\.\d{1,2}\.\d{4}$/;
        for (const s of document.querySelectorAll("strong")) {
            if (!dateRe.test((s.textContent || "").trim())) {
                continue;
            }
            const header = s.parentElement;
            if (!header || !(header.textContent || "").includes("aktualisiert am")) {
                continue;
            }
            let container = header;
            let depth = 0;
            while (container.parentElement && depth < 4) {
                const parent = container.parentElement;
                // textContent statt innerText: innerText erzwingt eine
                // Layout-Berechnung - pro Eintrag, jede Sekunde.
                if ((parent.textContent || "").length > (header.textContent || "").length + 60) {
                    container = parent;
                    break;
                }
                container = parent;
                depth++;
            }
            // Nur EINMAL pro Eintrag verlinken. Erneut nur, wenn sich der Text
            // geaendert hat - die Laenge dient als guenstiger Fingerabdruck.
            // Vorher lief der TreeWalker jede Sekunde ueber alle Textknoten.
            const fingerabdruck = String((container.textContent || "").length);
            if (container.dataset && container.dataset.ttLinkLen === fingerabdruck) {
                continue;
            }
            linkifyIn(container);
            if (container.dataset) {
                container.dataset.ttLinkLen = String((container.textContent || "").length);
            }
        }
    }

    function linkifyIn(root) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const targets = [];
        let node = walker.nextNode();
        while (node) {
            const p = node.parentElement;
            // Autoren-Widget im Eintragskopf ausnehmen: Namen wie "API HAL9000"
            // passen sonst auf das Fehlercode-Muster (3 Buchstaben + 4 Ziffern)
            // und wurden faelschlich zum Wissensplattform-Link.
            if (p && !p.closest("a, button, input, textarea, select, script, style, ap-chat-starter") &&
                !p.isContentEditable && CODE_RE.test(node.nodeValue || "")) {
                targets.push(node);
            }
            CODE_RE.lastIndex = 0;
            node = walker.nextNode();
        }
        for (const textNode of targets) {
            const text = textNode.nodeValue;
            const frag = document.createDocumentFragment();
            let last = 0;
            let m;
            CODE_RE.lastIndex = 0;
            while ((m = CODE_RE.exec(text)) !== null) {
                if (m.index > last) {
                    frag.appendChild(document.createTextNode(text.slice(last, m.index)));
                }
                const a = document.createElement("a");
                a.className = "__tt_code_link";
                a.textContent = m[0];
                a.href = codeSearchUrl(m[0]);
                a.target = "_blank";
                a.rel = "noopener";
                a.title = "„" + m[0] + "“ in der DATEV Wissensplattform suchen";
                frag.appendChild(a);
                last = m.index + m[0].length;
            }
            if (last < text.length) {
                frag.appendChild(document.createTextNode(text.slice(last)));
            }
            textNode.replaceWith(frag);
        }
    }

    // Pill-Optik der Wartezeit-Anzeigen. Bewusst INLINE statt nur ueber
    // content.css: greift das injizierte Stylesheet auf der Seite nicht,
    // blieb sonst nur die Hintergrundfarbe uebrig - ein nacktes <span> in
    // einem Flex-Spalten-Container wurde dann zum vollbreiten Farbbalken.
    const BADGE_STYLE_BASE =
        "position:absolute;left:12px;top:10px;z-index:5;display:inline-flex;" +
        "align-items:center;gap:5px;padding:3px 10px;border-radius:999px;color:#fff;" +
        "font:700 12px/1.4 system-ui,sans-serif;font-variant-numeric:tabular-nums;" +
        "white-space:nowrap;vertical-align:middle;";

    // Gleiche Optik in der Ticketliste, nur kompakter (schmale Spalte).
    // Synchron halten mit .__tt_list_age in content.css!
    const LIST_BADGE_STYLE_BASE =
        "display:inline-flex;align-items:center;justify-content:flex-end;gap:3px;min-width:38px;" +
        "box-sizing:border-box;margin-right:5px;padding:1px 7px;border-radius:999px;color:#fff;" +
        "font:700 10px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;" +
        "white-space:nowrap;vertical-align:middle;";

    function renderWaitBadge() {
        if (settings.ftWaitBadge === false) {
            const off = document.querySelector(".__tt_wait_badge");
            if (off) {
                off.remove();
            }
            return;
        }
        // Badge gehoert zum aktiven Ticketfenster (nicht zum ersten im Dokument)
        const wurzel = klTicketRoot();
        const tb = wurzel.querySelector(".ap-toolbar--fullscreen-at-top");
        if (!tb) {
            return;
        }
        // Die Toolbar selbst ist rechtsbuendig - fuer "ganz links" haengen
        // wir das Badge in ihren Eltern-Container (graues Band ueber die
        // volle Breite) und positionieren es absolut an dessen linker Kante.
        const host = tb.parentElement || tb;
        let badge = wurzel.querySelector(".__tt_wait_badge");
        // Neue Ticket-Leiste (content-extras.js, ftTicketLeisteV2): das Alter
        // gehoert dort an den Anfang der Leiste. Das Ticketsystem baut die
        // Leiste bei jedem Ticketwechsel neu auf (gemessen 2026-12-07) -
        // die neue Leiste deshalb hier sofort anlegen lassen.
        klLeisteSync();
        const leisteV2 = tb.querySelector(".__klt_tb");
        if (!badgeCreatedAt) {
            // Eintraege noch nicht geladen (Ticketwechsel) oder kein Ticket
            if (leisteV2 && badgeTicketNr) {
                // Platzhalter: haelt die Breite frei, damit die Leiste nicht
                // verrutscht, wenn das Alter kurz danach erscheint
                if (!badge) {
                    badge = document.createElement("span");
                    badge.className = "__tt_wait_badge";
                    leisteV2.insertBefore(badge, leisteV2.firstChild);
                }
                if (badge.dataset.t !== "leer") {
                    badge.dataset.t = "leer";
                    badge.dataset.c = "";
                    badge.dataset.i = "";
                    badge.title = "";
                    setBadgeContent(badge, "clock", "–", 12);
                    badge.style.cssText = BADGE_STYLE_BASE + "background:transparent;visibility:hidden;";
                }
            } else if (badge) {
                badge.remove();
            }
            return;
        }
        if (!badge) {
            badge = document.createElement("span");
            badge.className = "__tt_wait_badge";
            if (leisteV2) {
                leisteV2.insertBefore(badge, leisteV2.firstChild);
            } else {
                if (getComputedStyle(host).position === "static") {
                    host.style.position = "relative";
                }
                host.insertBefore(badge, host.firstChild);
            }
        }
        const prio = getPrioText();
        // Erledigte Tickets zaehlen nicht weiter - gemessen wird bis zum
        // juengsten Eintrag, angezeigt wird die Bearbeitungsdauer.
        const statusText = labelValue(["Status:", "Status"]);
        const erledigt = istErledigt(statusText);
        const neutral = !erledigt && istNeutralerStatus(statusText);
        const ende = erledigt ? findNewestEntryDate() : null;
        const ms = (ende ? ende.getTime() : Date.now()) - badgeCreatedAt.getTime();
        const symbol = erledigt ? "check" : (statusSymbol(statusText) || "clock");
        const text = formatAge(ms);
        const color = (erledigt || neutral)
            ? (settings.ampelFarbeErledigt || DEFAULTS.ampelFarbeErledigt)
            : badgeColor(ms, prio);
        const title = erledigt
            ? "Bearbeitungsdauer: " + formatAge(ms) + " (erstellt " +
              badgeCreatedAt.toLocaleString("de-DE") +
              (ende ? ", erledigt " + ende.toLocaleString("de-DE") : "") + ")"
            : wartezeitTitel(ms, statusText, prio, badgeCreatedAt.toLocaleString("de-DE")) +
              (badgeAusListe ? " (Basis: Spalte „Erstellt am“ der Ticketliste – das Ticket hat keinen sichtbaren Eintrag)"
                  : " (Basis: ältester sichtbarer Eintrag)");
        // NUR bei tatsaechlicher Aenderung schreiben! Jede DOM-Aenderung feuert
        // den MutationObserver - bedingungsloses Schreiben erzeugt eine
        // Endlosschleife (Badge -> Observer -> Badge -> ...), die den Tab
        // eingefroren hat (Bug in 2.15.3).
        if (badge.dataset.t !== symbol + " " + text) {
            badge.dataset.t = symbol + " " + text;
            setBadgeContent(badge, symbol, text, 12);
        }
        if (badge.dataset.c !== color) {
            badge.dataset.c = color;
            badge.style.cssText = BADGE_STYLE_BASE + "background:" + color + ";";
        }
        if (badge.style.visibility === "hidden") {
            badge.style.visibility = "";
        }
        if (badge.dataset.i !== title) {
            badge.dataset.i = title;
            badge.title = title;
        }
    }

    // ------------------------------------------- Wartezeit-Ampeln Ticketliste
    // Die Listenansicht ist ein DHTMLX-Grid. Spalten werden ueber die
    // Header-IDs (rsGridHeader..._createdAt/_priority/_id) ermittelt -
    // robust gegen umsortierte Spalten. Vor die Ticketnummer kommt ein
    // farbiger Punkt (gleiche Ampel-Logik wie das Ticket-Badge).
    // Schreibzugriffe nur bei Aenderung (dataset-Guards, Observer-Schleife!).
    // Kompakte Alters-Angabe fuer die schmale Spalte ("45m", "26h", "9,1T")
    function formatAgeCompact(ms) {
        const min = ms / 60000;
        if (min < 60) {
            return Math.floor(min) + " m";
        }
        const h = min / 60;
        if (h < 48) {
            return (h < 10 ? h.toFixed(1).replace(".", ",") : String(Math.round(h))) + " h";
        }
        // ab 48 h in Tagen; Dezimalstelle nur unter 10 Tagen
        const d = h / 24;
        return (d < 10 ? d.toFixed(1).replace(".", ",") : String(Math.round(d))) + " T";
    }

    // Diagnose: nicht lesbare "Erstellt am"-Werte EINMAL pro Variante in die
    // Konsole schreiben. Ohne das bleibt eine fehlende Wartezeit in der Liste
    // unsichtbar - der Scan laeuft im Sekundentakt, deshalb der Dedup-Filter.
    const unparsedDates = new Set();

    function warnUnparsedDate(text) {
        const t = (text || "").trim();
        if (!t || unparsedDates.has(t) || unparsedDates.size > 20) {
            return;
        }
        unparsedDates.add(t);
        console.warn("klToolbox: Datum in der Spalte 'Erstellt am' nicht lesbar: " + JSON.stringify(t));
    }

    function ensureListDots() {
        if (settings.ftWaitList === false) {
            document.querySelectorAll(".__tt_list_dot, .__tt_list_badge, .__tt_list_age").forEach((d) => d.remove());
            return;
        }
        for (const grid of document.querySelectorAll(".gridbox")) {
            const hdrRow = Array.from(grid.querySelectorAll(".xhdr table.hdr tr"))
                .find((r) => r.querySelector("td"));
            if (!hdrRow) {
                continue;
            }
            let colCreated = -1;
            let colPrio = -1;
            let colId = -1;
            let colStatus = -1;
            let colChanged = -1;
            const hdrText = (td) => (td.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
            Array.from(hdrRow.children).forEach((td, i) => {
                if (td.querySelector("[id$='_createdAt']")) { colCreated = i; }
                if (td.querySelector("[id$='_priority']")) { colPrio = i; }
                if (td.querySelector("[id$='_id']")) { colId = i; }
                // Status und Aenderungsdatum: Spalten-IDs sind hier nicht
                // bekannt, deshalb zusaetzlich ueber die sichtbare
                // Ueberschrift erkennen (beides eindeutige Begriffe).
                if (td.querySelector("[id$='_status']") || hdrText(td) === "status") {
                    colStatus = i;
                }
                if (td.querySelector("[id$='_changedAt']") || td.querySelector("[id$='_modifiedAt']") ||
                    td.querySelector("[id$='_updatedAt']") ||
                    /^(geändert am|geaendert am|letzte änderung|zuletzt geändert)$/.test(hdrText(td))) {
                    colChanged = i;
                }
            });
            if (colCreated < 0 || colId < 0) {
                continue; // kein Ticket-Grid (oder Spalte ausgeblendet)
            }
            for (const tr of grid.querySelectorAll(".objbox table.obj tbody tr")) {
                const tds = tr.children;
                if (tds.length <= Math.max(colCreated, colId) || tds[0].tagName !== "TD") {
                    continue;
                }
                // Uhrzeit ist OPTIONAL: aeltere Eintraege zeigen in der Liste
                // teils nur das Datum - mit Pflicht-Uhrzeit schlug das Parsen
                // fehl und die Wartezeit fiel ganz weg. Zweistellige Jahre
                // werden ebenfalls akzeptiert.
                const zellText = tds[colCreated].textContent || "";
                const m = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})(?:,?\s*(\d{1,2}):(\d{2}))?/
                    .exec(zellText);
                if (!m) {
                    warnUnparsedDate(zellText);
                    continue;
                }
                let jahr = Number(m[3]);
                if (jahr < 100) {
                    jahr += 2000;
                }
                const created = new Date(jahr, +m[2] - 1, +m[1],
                    m[4] ? +m[4] : 0, m[5] ? +m[5] : 0, 0);
                if (isNaN(created.getTime())) {
                    warnUnparsedDate(zellText);
                    continue;
                }
                // fuer das Alter im Ticket merken (Tickets ohne Eintrag)
                const nrListe = /(\d{4,10})\s*$/.exec(tds[colId].textContent || "");
                if (nrListe) {
                    if (listeErstellt.size > 3000) {
                        listeErstellt.clear();
                    }
                    listeErstellt.set(nrListe[1], created);
                }
                const prio = colPrio >= 0 ? (tds[colPrio].textContent || "") : "";
                const statusText = colStatus >= 0 ? (tds[colStatus].textContent || "") : "";
                const erledigt = istErledigt(statusText);
                // Erledigte Tickets zaehlen NICHT weiter: gemessen wird bis
                // zur letzten Aenderung, angezeigt wird die Bearbeitungsdauer.
                const ende = (erledigt && colChanged >= 0)
                    ? parseGridDate(tds[colChanged].textContent)
                    : null;
                const ms = (ende ? ende.getTime() : Date.now()) - created.getTime();
                const neutral = !erledigt && istNeutralerStatus(statusText);
                const color = (erledigt || neutral)
                    ? (settings.ampelFarbeErledigt || DEFAULTS.ampelFarbeErledigt)
                    : badgeColor(ms, prio);
                const symbol = erledigt ? "check" : statusSymbol(statusText);
                const title = erledigt
                    ? (ende
                        ? "Bearbeitungsdauer: " + formatAge(ms) + " (erstellt " + m[0] +
                          ", erledigt " + (tds[colChanged].textContent || "").trim() + ")"
                        : "Erledigt - Laufzeit seit " + m[0] + " (Spalte „Geändert am“ nicht eingeblendet)")
                    : wartezeitTitel(ms, statusText, prio, m[0]);

                // Kurzschreibweise ("26h") in Ampelfarbe VOR der Ticketnummer
                let age = tds[colId].querySelector(".__tt_list_age");
                if (!age) {
                    // Reste aelterer Varianten (Punkt/Pill) aufraeumen
                    const old = tr.querySelector(".__tt_list_dot, .__tt_list_badge");
                    if (old) {
                        old.remove();
                    }
                    age = document.createElement("span");
                    age.className = "__tt_list_age";
                    tds[colId].insertBefore(age, tds[colId].firstChild);
                }
                const text = formatAgeCompact(ms);
                if (age.dataset.x !== symbol + " " + text) {
                    age.dataset.x = symbol + " " + text;
                    setBadgeContent(age, symbol, text, 9);
                }
                // Daten fuer die Filter-Chips (content-extras.js): Alter in
                // Minuten, Ampelstufe, Prioritaet hoch
                const stufe = (erledigt || neutral) ? "n" : ampelStufe(ms, prio);
                const minuten = String(Math.floor(ms / 60000));
                if (age.dataset.s !== stufe) {
                    age.dataset.s = stufe;
                }
                if (age.dataset.m !== minuten) {
                    age.dataset.m = minuten;
                }
                if (age.dataset.c !== color) {
                    age.dataset.c = color;
                    age.style.cssText = LIST_BADGE_STYLE_BASE + "background:" + color + ";";
                }
                if (age.dataset.t !== title) {
                    age.dataset.t = title;
                    age.title = title;
                }
            }
        }
    }

    // Gedrosselter Einstieg fuer den MutationObserver: die DOM-Scans
    // (Badge + Listen-Ampeln) laufen maximal einmal pro Sekunde.
    let badgeLastRun = 0;
    let badgeQueued = false;

    // Selbstmessung: dauert ein Durchlauf laenger als 80 ms, steht EINMAL pro
    // Seite in der Konsole, welcher Teil die Zeit frisst - so laesst sich
    // eine "wird langsam"-Meldung ohne Profiler zuordnen.
    let tickGewarnt = false;

    function waitTick() {
        const zeiten = {};
        const t0 = performance.now();
        const mess = (name, fn) => {
            const s = performance.now();
            fn();
            zeiten[name] = Math.round(performance.now() - s);
        };
        mess("badge", ensureWaitBadge);
        mess("liste", ensureListDots);
        mess("fehlercodes", linkifyFehlercodes);
        // Kontakt-E-Mail mitschneiden, falls das Kontaktmenue gerade offen
        // ist - sie ist sonst nirgends im DOM zu finden.
        mess("kontakt", captureContactMail);
        mess("bewerten", ensureBewertenButtons);
        const gesamt = performance.now() - t0;
        if (gesamt > 80 && !tickGewarnt) {
            tickGewarnt = true;
            console.warn("klToolbox: Seitenscan brauchte " + Math.round(gesamt) + " ms: " + JSON.stringify(zeiten));
        }
    }

    function scheduleWaitBadge() {
        const now = Date.now();
        if (now - badgeLastRun > 1000) {
            badgeLastRun = now;
            waitTick();
        } else if (!badgeQueued) {
            badgeQueued = true;
            setTimeout(() => {
                badgeQueued = false;
                badgeLastRun = Date.now();
                waitTick();
            }, 1200);
        }
    }

    function ensureWaitBadge() {
        const nr = extractTicketNr();
        if (!nr) {
            badgeTicketNr = "";
            badgeCreatedAt = null;
            renderWaitBadge();
            return;
        }
        badgeTicketNr = nr;
        // Bei jedem Aufruf neu aus dem DOM lesen - Eintraege koennen nachladen,
        // wodurch ein noch aelterer Zeitstempel sichtbar werden kann.
        badgeCreatedAt = findOldestEntryDate();
        // Ticket ohne sichtbaren Eintrag (z. B. ohne Text angelegt): das
        // Erstelldatum aus der Ticketliste nehmen, wenn die Zeile dort steht
        badgeAusListe = false;
        if (!badgeCreatedAt && listeErstellt.has(nr)) {
            badgeCreatedAt = listeErstellt.get(nr);
            badgeAusListe = true;
        }
        renderWaitBadge();
        // Nach einem Ticketwechsel laden die Eintraege nach. Der allgemeine
        // Seitenscan laeuft hoechstens alle 1,2 s - das Alter kam dadurch als
        // Letztes. Solange es fehlt, alle 250 ms nur das Alter nachsehen
        // (hoechstens 10 s lang).
        if (!badgeCreatedAt && badgeNachfassTimer === null && badgeNachfassRest > 0) {
            badgeNachfassRest--;
            badgeNachfassTimer = setTimeout(() => {
                badgeNachfassTimer = null;
                if (moduleEnabled) {
                    ensureWaitBadge();
                }
            }, 250);
        } else if (badgeCreatedAt) {
            badgeNachfassRest = 40;
        }
    }

    // Neue Ticket-Leiste (content-extras.js) sofort nachziehen lassen, statt
    // auf deren naechsten Durchlauf zu warten - sonst stehen die Knoepfe nach
    // jedem Ticketwechsel erst lose im Block und springen dann in die Leiste.
    function klLeisteSync() {
        if (typeof window.klLeisteV2Sync === "function") {
            try {
                window.klLeisteV2Sync();
            } catch (err) {
                console.warn("klToolbox: Ticket-Leiste nicht nachziehbar:", err);
            }
        }
    }

    // Aeltester Eintrags-Zeitstempel aus dem DOM (kein API-Token noetig).
    // Jeder Eintragskopf enthaelt: aktualisiert am <strong>Fr. 14.08.2026</strong>
    // um <strong>7:53 Uhr</strong> - der aelteste sichtbare Eintrag entspricht
    // der Ticketerstellung (sofern die Historie vollstaendig geladen/gefiltert ist).
    // Neuester sichtbarer Eintrag = letzte Aenderung am Ticket. Basis fuer
    // die Bearbeitungsdauer erledigter Tickets.
    function findNewestEntryDate() {
        const dateRe = /^(?:Mo|Di|Mi|Do|Fr|Sa|So)\.\s*(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
        const timeRe = /^(\d{1,2}):(\d{2})\s*Uhr$/;
        let newest = null;
        for (const s of klTicketRoot().querySelectorAll("strong")) {
            const m = dateRe.exec((s.textContent || "").trim());
            if (!m) {
                continue;
            }
            const parent = s.parentElement;
            if (!parent || !(parent.textContent || "").includes("aktualisiert am")) {
                continue;
            }
            let hh = 0;
            let mi = 0;
            for (const t of parent.querySelectorAll("strong")) {
                const tm = timeRe.exec((t.textContent || "").trim());
                if (tm) {
                    hh = parseInt(tm[1], 10);
                    mi = parseInt(tm[2], 10);
                    break;
                }
            }
            const d = new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10), hh, mi, 0);
            if (!isNaN(d.getTime()) && (newest === null || d > newest)) {
                newest = d;
            }
        }
        return newest;
    }

    function findOldestEntryDate() {
        const dateRe = /^(?:Mo|Di|Mi|Do|Fr|Sa|So)\.\s*(\d{1,2})\.(\d{1,2})\.(\d{4})$/;
        const timeRe = /^(\d{1,2}):(\d{2})\s*Uhr$/;
        let oldest = null;

        for (const s of klTicketRoot().querySelectorAll("strong")) {
            const m = dateRe.exec((s.textContent || "").trim());
            if (!m) {
                continue;
            }
            const parent = s.parentElement;
            if (!parent || !(parent.textContent || "").includes("aktualisiert am")) {
                continue;
            }
            // Uhrzeit-<strong> im selben Eintragskopf suchen
            let hh = 0;
            let mi = 0;
            for (const t of parent.querySelectorAll("strong")) {
                const tm = timeRe.exec((t.textContent || "").trim());
                if (tm) {
                    hh = parseInt(tm[1], 10);
                    mi = parseInt(tm[2], 10);
                    break;
                }
            }
            const d = new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10), hh, mi, 0);
            if (!isNaN(d.getTime()) && (oldest === null || d < oldest)) {
                oldest = d;
            }
        }
        return oldest;
    }

    // ---------------------------------------------------------- KI-Bewertung
    // Eintraege der Ticket-KI (Autor aus den Optionen, z. B. "API HAL9000")
    // bekommen im Kopf einen Knopf "Bewerten". Ergebnis: Note als Tag PLUS
    // interner Eintrag mit Note und Kommentar - beides in EINEM Speichern-
    // Vorgang, wie bei den Aktions-Makros.

    const BEWERTUNG_NOTEN = [
        { note: "1", text: "sehr gut" },
        { note: "2", text: "in Ordnung" },
        { note: "3", text: "sehr schlecht" }
    ];

    const BEW_BTN_STYLE =
        "margin-left:10px;padding:1px 8px;border:1px solid #c3ced5;border-radius:10px;" +
        "background:#fff;color:#46626F;font:600 11px/1.6 system-ui,sans-serif;cursor:pointer;" +
        "vertical-align:middle;";

    // Autor aus einem Eintragskopf lesen. Der Kopf lautet immer
    // "von <Autor> aktualisiert am <Datum> um <Zeit>" - die Verankerung am
    // Zeilenanfang trifft damit genau den Kopf und keine Eltern-Container.
    function headerAuthor(el) {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        const m = /^von\s+(.+?)\s+aktualisiert am\b/i.exec(t);
        return m ? m[1].trim() : "";
    }

    let bewDiagDone = false;

    function warnKiAutor(autor, gesehen) {
        if (bewDiagDone || gesehen.length === 0) {
            return;
        }
        bewDiagDone = true;
        if (!autor) {
            console.info("klToolbox: Bewerten-Knopf inaktiv - es ist kein KI-Autor hinterlegt " +
                "(Optionen -> KI-Bewertung von Ticket-Einträgen). Autoren in diesem Ticket: " +
                JSON.stringify(gesehen));
        } else {
            console.warn("klToolbox: Kein Eintrag mit dem Autor " + JSON.stringify(autor) +
                " gefunden. Autoren in diesem Ticket: " + JSON.stringify(gesehen));
        }
    }

    // PERFORMANCE: Frueher lief das ueber ALLE div/span/p/td der Seite und las
    // von jedem den textContent - jede Sekunde. Auf grossen Tickets machte das
    // das Ticketsystem spuerbar langsam. Jetzt wird ueber die Datums-<strong>
    // der Eintragskoepfe gegangen (gleiches Muster wie findOldestEntryDate):
    // Aufwand = Anzahl Eintraege statt Anzahl Elemente.
    function findKiEntryHeaders() {
        const autor = (settings.kiBewertungAutor || "").replace(/\s+/g, " ").trim().toLowerCase();
        const dateRe = /^(?:Mo|Di|Mi|Do|Fr|Sa|So)\.\s*\d{1,2}\.\d{1,2}\.\d{4}$/;
        const cands = [];
        const gesehen = [];
        for (const s of document.querySelectorAll("strong")) {
            if (!dateRe.test((s.textContent || "").trim())) {
                continue;
            }
            const head = s.parentElement;
            if (!head || cands.indexOf(head) !== -1) {
                continue;
            }
            const a = headerAuthor(head);
            if (!a) {
                continue;
            }
            if (gesehen.indexOf(a) === -1) {
                gesehen.push(a);
            }
            if (autor && a.toLowerCase() === autor && isVisible(head)) {
                cands.push(head);
            }
        }
        if (cands.length === 0) {
            warnKiAutor(autor, gesehen);
        }
        return cands;
    }

    function ensureBewertenButtons() {
        if (settings.ftKiBewertung === false || !(settings.kiBewertungAutor || "").trim()) {
            document.querySelectorAll(".__tt_bew_btn").forEach((b) => b.remove());
            return;
        }
        for (const head of findKiEntryHeaders()) {
            if (head.querySelector(".__tt_bew_btn")) {
                continue;
            }
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "__tt_bew_btn";
            klIconText(btn, "star", "Bewerten", 12);
            btn.title = "Diese KI-Zusammenfassung bewerten (Note als Tag + interner Eintrag)";
            btn.style.cssText = BEW_BTN_STYLE;
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                openBewertenPanel(btn);
            });
            // Links neben die vorhandenen Symbole setzen (die liegen in einem
            // eigenen Container am Zeilenende)
            const iconBox = Array.from(head.children).reverse()
                .find((c) => c.tagName === "DIV" && c.querySelector("button"));
            if (iconBox) {
                head.insertBefore(btn, iconBox);
            } else {
                head.appendChild(btn);
            }
        }
    }

    function closeBewertenPanel() {
        const p = document.getElementById("__tt_bew_panel");
        if (p) {
            p.remove();
        }
    }

    function openBewertenPanel(anchor) {
        closeBewertenPanel();
        const ziel = zielMerken();
        const panel = document.createElement("div");
        panel.id = "__tt_bew_panel";
        panel.style.cssText =
            "position:fixed;z-index:2147483647;width:300px;background:#fff;color:#26323a;" +
            "border:1px solid #d5dde2;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.22);" +
            "padding:12px;font:13px/1.4 system-ui,sans-serif;";

        const head = document.createElement("div");
        head.textContent = "KI-Zusammenfassung bewerten";
        head.style.cssText = "font-weight:700;margin-bottom:8px;color:#35505C;";
        panel.appendChild(head);

        let gewaehlt = "1";
        const row = document.createElement("div");
        row.style.cssText = "display:flex;gap:6px;margin-bottom:10px;";
        const noteBtns = [];
        for (const n of BEWERTUNG_NOTEN) {
            const b = document.createElement("button");
            b.type = "button";
            b.textContent = n.note;
            b.title = n.text;
            b.dataset.note = n.note;
            b.style.cssText = "flex:1;padding:7px 0;border-radius:8px;cursor:pointer;font:700 14px/1 system-ui,sans-serif;";
            b.addEventListener("click", () => {
                gewaehlt = n.note;
                markiere();
            });
            noteBtns.push(b);
            row.appendChild(b);
        }
        const markiere = () => {
            for (const b of noteBtns) {
                const aktiv = b.dataset.note === gewaehlt;
                b.style.border = aktiv ? "2px solid #46626F" : "1px solid #c3ced5";
                b.style.background = aktiv ? "#46626F" : "#fff";
                b.style.color = aktiv ? "#fff" : "#56646d";
            }
        };
        markiere();
        panel.appendChild(row);

        // Skala: macht ohne Hovern klar, in welche Richtung die Noten laufen
        const skala = document.createElement("div");
        skala.style.cssText = "height:4px;border-radius:2px;margin:0 2px 3px;" +
            "background:linear-gradient(90deg,#1a7f37 0%,#b58900 50%,#b3261e 100%);";
        panel.appendChild(skala);
        const skalaTxt = document.createElement("div");
        skalaTxt.style.cssText = "display:flex;justify-content:space-between;margin:0 2px 10px;" +
            "font-size:11px;color:#7a8791;";
        const links = document.createElement("span");
        links.textContent = "sehr gut";
        const rechts = document.createElement("span");
        rechts.textContent = "sehr schlecht";
        skalaTxt.appendChild(links);
        skalaTxt.appendChild(rechts);
        panel.appendChild(skalaTxt);

        const lbl = document.createElement("div");
        lbl.textContent = "Begründung (optional)";
        lbl.style.cssText = "font-size:12px;color:#7a8791;margin-bottom:4px;";
        panel.appendChild(lbl);

        const ta = document.createElement("textarea");
        ta.style.cssText =
            "width:100%;box-sizing:border-box;min-height:70px;padding:7px 9px;border:1px solid #d5dde2;" +
            "border-radius:8px;font:inherit;resize:vertical;";
        ta.placeholder = "Was war gut bzw. was hat gefehlt?";
        panel.appendChild(ta);

        const bar = document.createElement("div");
        bar.style.cssText = "display:flex;gap:8px;margin-top:10px;";
        const ok = document.createElement("button");
        ok.type = "button";
        ok.textContent = "Speichern";
        ok.style.cssText = "flex:1;border:0;border-radius:8px;padding:8px 12px;cursor:pointer;font:600 13px/1 system-ui,sans-serif;background:#46626F;color:#fff;";
        ok.addEventListener("click", () => {
            ok.disabled = true;
            ok.textContent = "Speichere…";
            runBewertung(gewaehlt, ta.value.trim(), ok, ziel);
        });
        const abbr = document.createElement("button");
        abbr.type = "button";
        abbr.textContent = "Abbrechen";
        abbr.style.cssText = "border:1px solid #c3ced5;background:transparent;border-radius:8px;padding:8px 12px;cursor:pointer;font:600 13px/1 system-ui,sans-serif;color:#56646d;";
        abbr.addEventListener("click", closeBewertenPanel);
        bar.appendChild(ok);
        bar.appendChild(abbr);
        panel.appendChild(bar);

        document.documentElement.appendChild(panel);
        const r = anchor.getBoundingClientRect();
        panel.style.top = Math.min(r.bottom + 6, window.innerHeight - 250) + "px";
        panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 312)) + "px";
        ta.focus();
    }

    // Note als Tag im Eintragsformular setzen. Das Tag-Feld ist ein ap-select,
    // sein Auswahlfeld ist aber ein Baum aus ".ap-tree-select-item"-Zeilen mit
    // je einer Checkbox - deshalb eine eigene Routine statt selectStatusInForm.
    // Aufbau einer Zeile (verifiziert):
    //   <div class="ap-tree-select-item">
    //     <div ... style="margin-left:16px">   <- Einrueckung = Ebene
    //     <div ...><input type="checkbox"></div>
    //     <div class="inline"><span> 1 </span></div>
    async function setTagInForm(form, tagText) {
        const norm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();

        // WICHTIG: Das Tags-Feld ist KEIN ap-select. Im Formular liegen nur
        // apTicketPriority, apTicketStatus, apTicketType, apEmployee und
        // apDepartment - Tags ist ein Baum-Auswahlfeld (passend zu den
        // ".ap-tree-select-item"-Zeilen im geoeffneten Zustand).
        const istFeld = (e) => !!e && isVisible(e) && !e.classList.contains("ap-tree-select-item");
        const FELD_SEL = "[class*='tree-select'], [class*='treeSelect'], .ap-select";

        const label = Array.from(form.container.querySelectorAll("div, label, span")).find((d) =>
            d.childElementCount === 0 && /^tags:?$/i.test((d.textContent || "").trim()) && isVisible(d)
        );
        let select = null;
        if (label) {
            const kandidaten = [];
            if (label.nextElementSibling) {
                kandidaten.push(label.nextElementSibling.querySelector(FELD_SEL));
                kandidaten.push(label.nextElementSibling);
            }
            if (label.parentElement) {
                kandidaten.push(label.parentElement.querySelector(FELD_SEL));
            }
            select = kandidaten.find(istFeld) || null;
        }
        // Fallback: einziges Baum-Auswahlfeld im Formular
        if (!select) {
            select = Array.from(form.container.querySelectorAll("[class*='tree-select'], [class*='treeSelect']"))
                .filter(istFeld)[0] || null;
        }
        if (!select) {
            console.warn("klToolbox: Tags-Feld im Eintragsformular nicht gefunden - Note wurde nicht als Tag gesetzt." +
                "\n  Beschriftung 'Tags:' gefunden: " + (label ? "ja" : "nein") +
                "\n  Nachbar der Beschriftung: " + JSON.stringify(
                    label && label.nextElementSibling ? (label.nextElementSibling.className || label.nextElementSibling.tagName) : "-") +
                "\n  tree-select-Elemente im Formular: " + JSON.stringify(
                    Array.from(form.container.querySelectorAll("[class*='tree-select'], [class*='treeSelect']"))
                        .map((e) => e.className).slice(0, 10)) +
                "\n  ap-select-Typen im Formular: " + JSON.stringify(
                    Array.from(form.container.querySelectorAll(".ap-select")).map((e) => e.getAttribute("type"))));
            return false;
        }

        // Auswahlfeld oeffnen. Dahinter steckt eine VUE-Komponente in React
        // (tag-select-input.tsx -> ap-tree-select-resource-input.ts), die ihre
        // Eintraege per HTTP nachlaedt. Ein einzelner Klick auf den aeusseren
        // Container reicht dafuer nicht zuverlaessig - deshalb mehrere
        // Klickziele nacheinander und grosszuegiger warten.
        const feldInfo = String(select.className || select.tagName);
        const zeilenImDom = () => Array.from(document.querySelectorAll(".ap-tree-select-item"));
        const warteAufZeilen = async (runden) => {
            for (let i = 0; i < runden; i++) {
                await sleep(180);
                const alle = zeilenImDom();
                const sichtbar = alle.filter(isVisible);
                if (sichtbar.length > 0) {
                    return sichtbar;
                }
                if (alle.length > 0) {
                    // Vorhanden, aber die Sichtbarkeitspruefung greift nicht
                    // (z. B. Popup mit eigener Groessenberechnung)
                    return alle;
                }
            }
            return [];
        };

        const ziele = [select];
        const innenInput = select.querySelector("input");
        if (innenInput) {
            ziele.push(innenInput);
        }
        const innenLine = select.querySelector(".one-liner");
        if (innenLine) {
            ziele.push(innenLine);
        }
        let rows = [];
        for (const z of ziele) {
            try {
                if (typeof z.focus === "function") {
                    z.focus();
                }
            } catch (err) {
                // Fokus ist optional - manche Elemente lassen ihn nicht zu
            }
            realClick(z);
            rows = await warteAufZeilen(8);
            if (rows.length > 0) {
                break;
            }
        }
        if (rows.length === 0) {
            console.warn("klToolbox: Tag-Auswahlfeld liess sich nicht oeffnen." +
                "\n  Feld: " + JSON.stringify(feldInfo) +
                "\n  Klickziele probiert: " + ziele.length +
                " (Feld" + (innenInput ? " + input" : "") + (innenLine ? " + one-liner" : "") + ")" +
                "\n  .ap-tree-select-item im DOM: " + zeilenImDom().length);
            return false;
        }

        const rowLabel = (r) => {
            const box = r.querySelector("input[type='checkbox']");
            if (box) {
                // Nur den Beschriftungsteil lesen, nicht die Checkbox-Spalte
                const texte = Array.from(r.querySelectorAll("span"))
                    .map((s) => norm(s.textContent))
                    .filter((t) => t.length > 0);
                if (texte.length > 0) {
                    return texte[texte.length - 1];
                }
            }
            return norm(r.textContent);
        };

        const gruppe = norm(settings.kiBewertungTagGruppe || "");
        const wanted = norm(tagText);

        // Ziel suchen: bei konfigurierter Gruppe ab deren Zeile, weil die
        // Kind-Eintraege im Dokument direkt darauf folgen.
        const findeZiel = (liste) => {
            let start = 0;
            if (gruppe) {
                const gi = liste.findIndex((r) => rowLabel(r) === gruppe);
                if (gi >= 0) {
                    start = gi + 1;
                }
            }
            for (let i = start; i < liste.length; i++) {
                if (rowLabel(liste[i]) === wanted) {
                    return liste[i];
                }
            }
            return start > 0 ? (liste.find((r) => rowLabel(r) === wanted) || null) : null;
        };

        // Erste Zelle einer Zeile = Aufklapp-Bereich. Bei Blaettern steht dort
        // nur ein leerer Kommentar, bei Ordnern ein Pfeil-Element.
        const aufklappZelle = (r) => {
            const zelle = r.querySelector("div");
            return (zelle && zelle.children.length > 0) ? zelle : null;
        };

        let ziel = findeZiel(rows);
        if (!ziel) {
            // Ordner sind standardmaessig ZUGEKLAPPT - die Noten existieren
            // dann noch gar nicht im DOM. Erst den konfigurierten Ordner
            // aufklappen, notfalls alle.
            const ordner = [];
            const g = gruppe ? rows.find((r) => rowLabel(r) === gruppe) : null;
            if (g && aufklappZelle(g)) {
                ordner.push(g);
            }
            for (const r of rows) {
                if (r !== g && aufklappZelle(r)) {
                    ordner.push(r);
                }
            }
            for (const o of ordner.slice(0, 20)) {
                const zelle = aufklappZelle(o);
                realClick(zelle.children[0] || zelle);
                for (let i = 0; i < 8; i++) {
                    await sleep(150);
                    let neu = zeilenImDom().filter(isVisible);
                    if (neu.length === 0) {
                        neu = zeilenImDom();
                    }
                    if (neu.length !== rows.length) {
                        rows = neu;
                        break;
                    }
                }
                ziel = findeZiel(rows);
                if (ziel) {
                    break;
                }
            }
        }
        if (!ziel) {
            console.warn("klToolbox: Tag " + JSON.stringify(tagText) + " nicht gefunden." +
                "\n  Gruppe " + JSON.stringify(gruppe || "-") + " im Baum: " +
                (gruppe && rows.some((r) => rowLabel(r) === gruppe) ? "ja" : "nein") +
                "\n  Sichtbare Eintraege: " + JSON.stringify(rows.map(rowLabel).slice(0, 40)));
            realClick(select);
            return false;
        }

        const box = ziel.querySelector("input[type='checkbox']");
        if (!box) {
            console.warn("klToolbox: Zur Zeile " + JSON.stringify(tagText) + " gehoert keine Checkbox.");
            realClick(select);
            return false;
        }
        // Erfolg zaehlt auch, wenn das Feld selbst die Note anzeigt - manche
        // Baeume spiegeln den Zustand nicht in input.checked wider.
        const zeigtTag = () => {
            const anzeige = norm(select.textContent);
            return anzeige.split(/[\s,;]+/).indexOf(wanted) !== -1;
        };
        if (!box.checked && !zeigtTag()) {
            realClick(box);
            await sleep(300);
        }
        if (!box.checked && !zeigtTag()) {
            // Manche Baeume haengen den Handler an die Zeile statt an die Box
            realClick(ziel);
            await sleep(300);
        }
        if (!box.checked && !zeigtTag()) {
            // Letzter Versuch: Zustand direkt setzen und die App benachrichtigen
            box.checked = true;
            box.dispatchEvent(new Event("input", { bubbles: true }));
            box.dispatchEvent(new Event("change", { bubbles: true }));
            await sleep(300);
        }
        const gesetzt = box.checked === true || zeigtTag();
        if (!gesetzt) {
            console.warn("klToolbox: Tag " + JSON.stringify(tagText) + " liess sich nicht aktivieren. " +
                "Feldanzeige: " + JSON.stringify((select.textContent || "").trim().slice(0, 120)));
        }
        // Kurzprotokoll: zeigt in einer Zeile, wo es haengt
        console.info("klToolbox: Tag-Setzen — Feld=" +
            JSON.stringify(select.getAttribute("type") || select.className || "?") +
            ", Zeilen=" + rows.length + ", Gruppe=" + JSON.stringify(gruppe || "-") +
            ", Ziel gefunden=ja, Checkbox=" + box.checked + ", Ergebnis=" + gesetzt);
        realClick(select);   // Auswahlfeld wieder schliessen
        await sleep(250);
        return gesetzt;
    }

    // Eintrag als "intern" markieren. Das ist eine Element-UI-Checkbox
    // (<label class="el-checkbox"> mit <span class="el-checkbox__inner">);
    // das eigentliche <input> ist versteckt, deshalb wird das sichtbare
    // Kaestchen geklickt. Zustand steckt in der Klasse "is-checked".
    async function setInternInForm(form) {
        const norm = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
        const boxen = Array.from(form.container.querySelectorAll(".el-checkbox")).filter(isVisible);
        const istGesetzt = (b) =>
            b.classList.contains("is-checked") ||
            !!b.querySelector(".el-checkbox__input.is-checked") ||
            !!(b.querySelector("input[type='checkbox']") || {}).checked;

        let ziel = boxen.find((b) => norm(b.textContent) === "intern");
        if (!ziel) {
            ziel = boxen.find((b) => /\bintern\b/i.test(b.textContent || ""));
        }
        if (!ziel) {
            console.warn("klToolbox: Checkbox 'intern' im Eintragsformular nicht gefunden. " +
                "Gefundene Checkboxen: " + JSON.stringify(boxen.map((b) => norm(b.textContent)).slice(0, 20)));
            return false;
        }
        if (istGesetzt(ziel)) {
            return true;
        }

        const kaestchen = ziel.querySelector(".el-checkbox__inner") || ziel;
        realClick(kaestchen);
        await sleep(250);
        if (!istGesetzt(ziel)) {
            realClick(ziel);
            await sleep(250);
        }
        const ok = istGesetzt(ziel);
        if (!ok) {
            console.warn("klToolbox: Checkbox 'intern' liess sich nicht setzen.");
        }
        return ok;
    }

    async function runBewertung(note, kommentar, statusBtn, ziel) {
        const zurueck = () => {
            if (statusBtn) {
                statusBtn.disabled = false;
                statusBtn.textContent = "Speichern";
            }
        };
        try {
            if (!zielPasst(ziel)) {
                zurueck();
                alert("Die Bewertung wurde nicht gespeichert: " + zielFehlt(ziel) + ". Bitte das Ticket nach vorn holen und erneut speichern.");
                return;
            }
            const form = findEntryForm();
            if (!form) {
                alert("Das Eintragsformular unten wurde nicht gefunden - bitte einmal in das Textfeld klicken und erneut versuchen.");
                closeBewertenPanel();
                return;
            }
            const noteObj = BEWERTUNG_NOTEN.find((n) => n.note === note) || BEWERTUNG_NOTEN[0];
            let text = "KI-Bewertung: Note " + noteObj.note + " (" + noteObj.text + ")";
            if (kommentar) {
                text += "\n" + kommentar;
            }
            // Reihenfolge: erst der Tag, dann der Text. Andersherum haelt der
            // Editor den Fokus und der Klick auf das Auswahlfeld geht ins Leere.
            const tagOk = await setTagInForm(form, note);
            const internOk = await setInternInForm(form);
            if (!internOk) {
                // Ohne "intern" waere die Bewertung ein normaler Ticket-Eintrag
                zurueck();
                alert("Die Bewertung wurde NICHT gespeichert: Der Haken „intern“ ließ sich nicht setzen. Bitte „intern“ im Eintragsformular selbst anhaken und erneut speichern.");
                return;
            }
            await pasteIntoEntryForm(form, text);
            realClick(form.saveBtn);
            closeBewertenPanel();
            if (!tagOk) {
                console.warn("klToolbox: Eintrag gespeichert, der Tag musste aber manuell gesetzt werden.");
            }
        } catch (err) {
            console.error("klToolbox: Bewertung fehlgeschlagen:", err);
            zurueck();
            alert("Die Bewertung konnte nicht gespeichert werden - Details stehen in der Konsole (F12).");
        }
    }

    // ---------------------------------------------------------- Anfahrt planen

    let routePanelOpen = false;

    // Kundenadresse: Text NACH dem <strong>NR - Name</strong> in der Kunde-Zeile,
    // z. B. ", Rennweg 60, 56626 Andernach" (Icons/Buttons haben keinen Text)
    function extractKundenAdresse() {
        for (const s of klTicketRoot().querySelectorAll("strong")) {
            const m = (s.textContent || "").trim().match(/^(\d{3,8})\s*-\s*(.{2,})$/);
            if (m && s.parentElement) {
                let txt = (s.parentElement.textContent || "").replace(s.textContent, "");
                txt = txt.replace(/\s+/g, " ").trim().replace(/^[,\s]+/, "").replace(/[,\s]+$/, "");
                return txt;
            }
        }
        return "";
    }

    function toggleRoutePanel(anchor) {
        if (routePanelOpen) {
            closeRoutePanel();
        } else {
            openRoutePanel(anchor);
        }
    }

    function closeRoutePanel() {
        const p = document.getElementById("__tt_route_panel");
        if (p) {
            p.remove();
        }
        routePanelOpen = false;
    }

    function openRoutePanel(anchor) {
        closeRoutePanel();
        routePanelOpen = true;

        const panel = document.createElement("div");
        panel.id = "__tt_route_panel";

        const head = document.createElement("div");
        head.className = "ttr-head";
        head.textContent = "Anfahrt planen";
        panel.appendChild(head);

        const addr = extractKundenAdresse();
        if (!addr) {
            const w = document.createElement("div");
            w.className = "ttr-warn";
            w.textContent = "Adresse nicht erkannt - bitte manuell eintragen.";
            panel.appendChild(w);
        }

        const input = document.createElement("input");
        input.type = "text";
        input.id = "ttr_addr";
        input.placeholder = "Zieladresse";
        input.value = addr;
        panel.appendChild(input);

        const bar = document.createElement("div");
        bar.className = "ttr-bar";

        const hereBtn = document.createElement("button");
        hereBtn.type = "button";
        hereBtn.className = "ttr-primary";
        klIconText(hereBtn, "map-pin", "Vom aktuellen Standort");
        hereBtn.addEventListener("click", () => startRoute(""));

        const firmaBtn = document.createElement("button");
        firmaBtn.type = "button";
        firmaBtn.className = "ttr-primary";
        klIconText(firmaBtn, "building-2", "Von der Firma");
        firmaBtn.addEventListener("click", () => {
            const firma = (settings.firmenAdresse || "").trim();
            if (!firma) {
                alert("Keine Firmenadresse hinterlegt - bitte in den Optionen (Ticket-Termin) eintragen oder Einstellungen importieren.");
                return;
            }
            startRoute(firma);
        });

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "ttr-secondary";
        closeBtn.textContent = "Abbrechen";
        closeBtn.addEventListener("click", closeRoutePanel);

        bar.appendChild(hereBtn);
        bar.appendChild(firmaBtn);
        bar.appendChild(closeBtn);
        panel.appendChild(bar);

        document.documentElement.appendChild(panel);
        positionPanel(panel, anchor);

        function startRoute(origin) {
            const dest = document.getElementById("ttr_addr").value.trim();
            if (!dest) {
                alert("Bitte eine Zieladresse angeben.");
                return;
            }
            let url = "https://www.google.com/maps/dir/?api=1&travelmode=driving" +
                "&destination=" + encodeURIComponent(dest);
            if (origin) {
                url += "&origin=" + encodeURIComponent(origin);
            }
            window.open(url, "_blank");
            closeRoutePanel();
        }
    }

    // ---------------------------------------------------------- "Nicht erreicht"

    function escapeHtml(s) {
        return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    // Legt unten im Eintrags-Editor einen Eintrag "Nicht erreicht" an und
    // speichert ihn. Der Eintrags-Editor ist der sichtbare CKEditor, in dessen
    // Umfeld ein "Speichern"-Button liegt (das Mail-Fenster hat "Senden").
    // Text in den Eintrags-Editor einfuegen (OHNE zu speichern) - Baustein
    // fuer "Nicht erreicht" und die Aktions-Makros. CKEditor-sichere
    // Paste-Pipeline; mehrzeilige Texte als <p>-Absaetze.
    async function pasteIntoEntryForm(form, text) {
        const target = form.editor;
        target.focus();
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(target);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);

        const html = text.split("\n")
            .map((line) => line.trim().length === 0 ? "<p>&nbsp;</p>" : "<p>" + escapeHtml(line) + "</p>")
            .join("");
        const dt = new DataTransfer();
        dt.setData("text/html", html);
        dt.setData("text/plain", text);
        target.dispatchEvent(new ClipboardEvent("paste", {
            clipboardData: dt,
            bubbles: true,
            cancelable: true
        }));
        await sleep(300);
    }

    let nichtErreichtLaeuft = false;   // Doppelklick: sonst zwei Eintraege
    async function createNichtErreichtEintrag() {
        if (nichtErreichtLaeuft) {
            return;
        }
        nichtErreichtLaeuft = true;
        try {
            const text = settings.nichtErreichtText || DEFAULTS.nichtErreichtText;
            const form = findEntryForm();
            if (!form) {
                console.warn("Ticket-Termin: Eintrags-Editor oder Speichern-Button nicht gefunden.");
                alert("Eintrags-Editor nicht gefunden - bitte Eintrag manuell anlegen.");
                return;
            }
            await pasteIntoEntryForm(form, text);
            realClick(form.saveBtn);
            console.info("Ticket-Termin: Eintrag 'Nicht erreicht' angelegt und gespeichert.");
        } catch (err) {
            console.warn("Ticket-Termin: 'Nicht erreicht' fehlgeschlagen:", err);
        } finally {
            // das Ticketsystem braucht einen Moment, bis das Formular leer ist
            setTimeout(() => { nichtErreichtLaeuft = false; }, 1500);
        }
    }

    // ---------------------------------------------------------- Aktions-Makros
    // Konfigurierbare Ketten (Optionen -> Aktions-Makros): Eintrag anlegen
    // und/oder Status setzen (EIN gemeinsames Speichern) und/oder abonnieren.

    function makroPlaceholders(text) {
        const now = new Date();
        return text
            .replace(/\{datum\}/gi, now.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" }))
            .replace(/\{zeit\}/gi, now.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) + " Uhr");
    }

    async function runMakro(mk, btn) {
        if (btn.__kltLaeuft) {
            return;
        }
        btn.__kltLaeuft = true;
        const ziel = zielMerken();
        const old = btn.__kltIcon;
        klIconText(btn, "zap", "läuft…");
        let ok = true;
        try {
            const eintrag = (mk.eintrag || "").trim();
            const status = (mk.status || "").trim();
            if (eintrag || status) {
                const form = findEntryForm();
                if (!form) {
                    alert("Eintragsformular nicht gefunden - Makro abgebrochen.");
                    ok = false;
                } else {
                    if (eintrag) {
                        await pasteIntoEntryForm(form, makroPlaceholders(eintrag));
                    }
                    if (status) {
                        ok = await selectStatusInForm(form, status);
                        if (!ok) {
                            alert("Status \"" + status + "\" nicht gefunden - Eintrag wurde NICHT gespeichert.");
                        }
                    }
                    if (ok) {
                        await sleep(200);
                        realClick(form.saveBtn);
                    }
                }
            }
            if (ok && (mk.abonnieren || mk.schliessen) && !zielPasst(ziel)) {
                alert("Makro abgebrochen: " + zielFehlt(ziel) + ". Abonnieren und Schließen wurden nicht ausgeführt.");
                ok = false;
            }
            if (ok && mk.abonnieren) {
                await subscribeTicket(null);
            }
            if (ok && mk.schliessen) {
                // Speichern/Abo-Aktionen kurz wirken lassen, dann Fenster zu
                await sleep(800);
                if (zielPasst(ziel)) {
                    await closeTicketWindow();
                } else {
                    console.warn("Ticket-Termin: Makro schließt nicht - " + zielFehlt(ziel) + ".");
                    ok = false;
                }
            }
        } catch (err) {
            console.warn("Ticket-Termin: Makro '" + mk.name + "' fehlgeschlagen:", err);
            ok = false;
        }
        klIconText(btn, ok ? "check" : "x", ok ? "erledigt" : "Fehler");
        setTimeout(() => {
            klIconRestore(btn, old);
            btn.__kltLaeuft = false;
        }, 2500);
    }

    // Ticket-Fenster schliessen: Titelzeile "Ticket #<nr> - ..." suchen und
    // das Schliessen-Symbol klicken. Heuristik: bevorzugt ein Element mit
    // "schliessen/close" in title/aria/Klasse, sonst das am weitesten rechts
    // stehende Symbol der Titelleiste (dort sitzt das X).
    async function closeTicketWindow() {
        let titleLeaf = null;
        for (const el of klTicketRoot().querySelectorAll("div, span")) {
            if (el.childElementCount === 0 && /^Ticket #\d+/.test((el.textContent || "").trim()) && isVisible(el)) {
                titleLeaf = el;
                break;
            }
        }
        if (!titleLeaf) {
            console.warn("Ticket-Termin: Ticket-Fenster-Titelzeile nicht gefunden - Schliessen uebersprungen.");
            return false;
        }
        let barEl = titleLeaf.parentElement;
        let depth = 0;
        let candidates = [];
        while (barEl && depth < 5) {
            candidates = Array.from(barEl.querySelectorAll("i, button, a, span"))
                .filter(isVisible)
                .filter((c) => !c.contains(titleLeaf) && (c.textContent || "").trim().length <= 2);
            if (candidates.length >= 2) {
                break;
            }
            barEl = barEl.parentElement;
            depth++;
        }
        let closeEl = candidates.find((c) =>
            /schlie|close/i.test((c.getAttribute("title") || "") + " " +
                (c.getAttribute("aria-label") || "") + " " + String(c.className || "")));
        if (!closeEl && candidates.length > 0) {
            closeEl = candidates.reduce((a, b) =>
                a.getBoundingClientRect().right >= b.getBoundingClientRect().right ? a : b);
        }
        if (!closeEl) {
            console.warn("Ticket-Termin: Schliessen-Symbol nicht gefunden.");
            return false;
        }
        realClick(closeEl);
        return true;
    }

    function closeMakroPanel() {
        const p = document.getElementById("__tt_makro_panel");
        if (p) {
            p.remove();
        }
    }

    function toggleMakroPanel(anchor) {
        if (document.getElementById("__tt_makro_panel")) {
            closeMakroPanel();
            return;
        }
        const makros = (Array.isArray(settings.makros) ? settings.makros : []).filter((m) => m && m.name);
        if (makros.length === 0) {
            return;
        }
        const panel = document.createElement("div");
        panel.id = "__tt_makro_panel";
        for (const mk of makros) {
            const b = document.createElement("button");
            b.type = "button";
            klIconText(b, "zap", mk.name);
            const parts = [];
            if ((mk.eintrag || "").trim()) { parts.push("Eintrag"); }
            if ((mk.status || "").trim()) { parts.push("Status: " + mk.status.trim()); }
            if (mk.abonnieren) { parts.push("Abonnieren"); }
            if (mk.schliessen) { parts.push("Fenster schließen"); }
            b.title = parts.join(" + ") || "Keine Aktionen konfiguriert";
            b.addEventListener("click", () => {
                closeMakroPanel();
                runMakro(mk, anchor);
            });
            panel.appendChild(b);
        }
        document.documentElement.appendChild(panel);
        // Unter dem Anker ausrichten
        const r = anchor.getBoundingClientRect();
        panel.style.top = Math.min(r.bottom + 6, window.innerHeight - 60) + "px";
        panel.style.right = Math.max(8, window.innerWidth - r.right) + "px";
    }

    // ---------------------------------------------------------- Termin-Ausgabe

    function pad(n) {
        return String(n).padStart(2, "0");
    }

    function toIcsLocal(d) {
        return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) +
            "T" + pad(d.getHours()) + pad(d.getMinutes()) + "00";
    }

    function toIsoLocal(d) {
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) +
            "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":00";
    }

    function icsEscape(s) {
        return s
            .replace(/\\/g, "\\\\")
            .replace(/;/g, "\\;")
            .replace(/,/g, "\\,")
            .replace(/\r?\n/g, "\\n");
    }

    // ICS-Zeilen gemaess RFC 5545 auf max. 74 Zeichen falten
    function foldIcsLine(line) {
        if (line.length <= 74) {
            return line;
        }
        const parts = [];
        let rest = line;
        parts.push(rest.slice(0, 74));
        rest = rest.slice(74);
        while (rest.length > 0) {
            parts.push(" " + rest.slice(0, 73));
            rest = rest.slice(73);
        }
        return parts.join("\r\n");
    }

    // tentative: Frei/Gebucht = "Mit Vorbehalt" (Outlook liest
    // X-MICROSOFT-CDO-BUSYSTATUS). filePrefix z. B. "Anfahrt".
    function downloadIcs(subject, body, start, end, ticketNr, ort, tentative, filePrefix) {
        const dtstamp = new Date();
        const dtstampUtc = dtstamp.getUTCFullYear() + pad(dtstamp.getUTCMonth() + 1) + pad(dtstamp.getUTCDate()) +
            "T" + pad(dtstamp.getUTCHours()) + pad(dtstamp.getUTCMinutes()) + pad(dtstamp.getUTCSeconds()) + "Z";
        const uid = "ticket-" + (ticketNr || "termin") + "-" + Date.now() + "@kltoolbox.local";
        const lines = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//klToolbox//TicketTermin//DE",
            "METHOD:PUBLISH",
            "BEGIN:VEVENT",
            "UID:" + uid,
            "DTSTAMP:" + dtstampUtc,
            "DTSTART:" + toIcsLocal(start),
            "DTEND:" + toIcsLocal(end),
            "SUMMARY:" + icsEscape(subject),
            "LOCATION:" + icsEscape(ort || ""),
            "DESCRIPTION:" + icsEscape(body)
        ];
        if (tentative === true) {
            lines.push("STATUS:TENTATIVE");
            lines.push("X-MICROSOFT-CDO-BUSYSTATUS:TENTATIVE");
        }
        lines.push("END:VEVENT");
        lines.push("END:VCALENDAR");
        const blob = new Blob([lines.map(foldIcsLine).join("\r\n")], { type: "text/calendar;charset=utf-8" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (filePrefix || "Termin") + "_" + (ticketNr || "Ticket") + ".ics";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    // Terminbestaetigung: Vorlage fuellen. techniker = {name, phone} oder null
    function baueBestaetigung(d, startDt, durMin, artText, techniker, teamsLink) {
        const name = techniker && techniker.name ? techniker.name : "";
        const phone = techniker && techniker.phone ? techniker.phone : "";
        const meldung = name
            ? (name + " meldet sich bei Ihnen" + (phone ? " unter " + phone : "") + ".")
            : (phone ? "Sie erreichen uns unter " + phone + "." : "");
        const fuellen = (tpl) => fillTemplate(String(tpl || ""), d)
            .replace(/%DATUM%/g, startDt.toLocaleDateString("de-DE", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" }))
            .replace(/%ZEIT%/g, pad(startDt.getHours()) + ":" + pad(startDt.getMinutes()))
            .replace(/%DAUER%/g, fmtDauer(durMin))
            .replace(/%ART%/g, artText || "")
            .replace(/%TECHNIKER%/g, name)
            .replace(/%RUFNUMMER%/g, phone)
            .replace(/%MELDUNG%/g, meldung)
            .replace(/%TEAMSLINK%/g, teamsLink || "")
            .replace(/\s*\(\s*\)/g, "")
            .replace(/[ \t]{2,}/g, " ");
        let text = fuellen(settings.terminMailText || DEFAULTS.terminMailText).replace(/\n{3,}/g, "\n\n").trim();
        if (teamsLink && !/%TEAMSLINK%/.test(settings.terminMailText || DEFAULTS.terminMailText)) {
            text += "\n\nTeams-Besprechung: " + teamsLink;
        }
        return { subject: fuellen(settings.terminMailBetreff || DEFAULTS.terminMailBetreff).trim(), text: text };
    }

    // Versand je Weg. cb(fehlerText|"") - bei mailto/owa gibt es keine
    // Rueckmeldung, dort gilt "uebergeben" als Erfolg.
    function sendeBestaetigung(weg, to, name, mail, cb) {
        if (weg === "graph") {
            chrome.runtime.sendMessage({ type: "m365SendMail", to: to, name: name, subject: mail.subject, text: mail.text }, (res) => {
                cb(chrome.runtime.lastError ? chrome.runtime.lastError.message : (res && res.ok ? "" : ((res && res.error) || "keine Antwort")));
            });
            return;
        }
        if (weg === "owa") {
            const url = "https://outlook.office.com/mail/deeplink/compose?to=" + encodeURIComponent(to) +
                "&subject=" + encodeURIComponent(mail.subject) + "&body=" + encodeURIComponent(mail.text.replace(/\r?\n/g, "\r\n"));
            const w = window.open(url, "_blank");
            cb(w ? "" : "Outlook Web wurde vom Popup-Blocker verhindert.");
            return;
        }
        // mailto: oeffnet das Standard-Mailprogramm (Outlook Desktop), ohne die Seite zu verlassen
        const href = "mailto:" + encodeURIComponent(to) + "?subject=" + encodeURIComponent(mail.subject) +
            "&body=" + encodeURIComponent(mail.text.replace(/\r?\n/g, "\r\n"));
        const a = document.createElement("a");
        a.href = href;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        setTimeout(() => a.remove(), 1000);
        cb(href.length > 1900 ? "Hinweis: Der Text ist lang - manche Mailprogramme kürzen mailto-Inhalte." : "");
    }

    // Graph erwartet lokale Zeit ohne Offset; die Zeitzone geht separat mit.
    function toGraphLocal(dt) {
        return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate()) +
            "T" + pad(dt.getHours()) + ":" + pad(dt.getMinutes()) + ":00";
    }

    function openOutlookWeb(subject, body, start, end, ort) {
        // OWA verschluckt \n im body-Parameter - CRLF bleibt (meist) erhalten
        const bodyCrlf = body.replace(/\r?\n/g, "\r\n");
        let url = "https://outlook.office.com/calendar/action/compose" +
            "?rru=addevent" +
            "&subject=" + encodeURIComponent(subject) +
            "&body=" + encodeURIComponent(bodyCrlf) +
            "&startdt=" + encodeURIComponent(toIsoLocal(start)) +
            "&enddt=" + encodeURIComponent(toIsoLocal(end));
        if (ort) {
            url += "&location=" + encodeURIComponent(ort);
        }
        window.open(url, "_blank");
    }

    // ---------------------------------------------------------- UI

    let panelOpen = false;

    // ---------------------------------------------------------- Abonnieren

    // Nativer "Abonnieren"-Button: <button class="ap-button light">
    // <i class="... ap-icon-add ..."></i>Abonnieren</button>.
    // Eigene Toolbar-Buttons (__tt_tbtn) sind ausgeschlossen.
    function findAbonnierenButton() {
        for (const b of klTicketRoot().querySelectorAll("button")) {
            if (b.classList.contains("__tt_tbtn")) {
                continue;
            }
            if ((b.textContent || "").trim() === "Abonnieren" && isVisible(b)) {
                return b;
            }
        }
        return null;
    }

    // Reiter (z. B. "Abonnenten (3)", "Ticket") ueber den Text finden;
    // moeglichst tiefes Element nehmen (Eltern-Container matchen auch).
    function findTab(re) {
        let best = null;
        for (const el of klTicketRoot().querySelectorAll("li, [role='tab'], a, button, div, span")) {
            const t = (el.textContent || "").trim();
            if (t.length > 30 || !re.test(t) || !isVisible(el)) {
                continue;
            }
            if (!best || best.contains(el)) {
                best = el;
            }
        }
        if (!best) {
            return null;
        }
        return best.closest("li, [role='tab']") || best;
    }

    // Klickt den nativen Abonnieren-Button. Der ist teils erst im DOM,
    // wenn der Tab "Abonnenten" geoeffnet wurde - dann Tab oeffnen,
    // abonnieren und zurueck zum Ticket-Tab wechseln.
    async function subscribeTicket(btn) {
        try {
            let native = findAbonnierenButton();
            let switchedTab = false;
            let aboTab = null;
            if (!native) {
                aboTab = findTab(/^Abonnenten( \(\d+\))?$/);
                if (!aboTab) {
                    alert("Abonnenten-Bereich nicht gefunden - bitte manuell abonnieren.");
                    return;
                }
                realClick(aboTab);
                switchedTab = true;
                for (let i = 0; i < 10 && !native; i++) {
                    await sleep(200);
                    native = findAbonnierenButton();
                }
            }
            if (native) {
                realClick(native);
                await sleep(400);
                if (btn) {
                    const old = btn.__kltIcon;
                    klIconText(btn, "check", "Abonniert");
                    setTimeout(() => { klIconRestore(btn, old); }, 2500);
                }
            } else {
                console.warn("Ticket-Termin: 'Abonnieren'-Button nicht gefunden (schon abonniert?).");
                alert("'Abonnieren'-Button nicht gefunden - vermutlich ist das Ticket bereits abonniert.");
            }
            if (switchedTab) {
                // Zurueck zum "Ticket"-Tab: als GESCHWISTER des Abonnenten-
                // Tabs suchen - die globale Suche traf sonst die "Ticket"-
                // Spaltenueberschrift der Liste dahinter (klickte = sortierte).
                await sleep(300);
                let ticketTab = null;
                if (aboTab && aboTab.parentElement) {
                    ticketTab = Array.from(aboTab.parentElement.children).find((c) =>
                        c !== aboTab && /^Ticket(\s*\(\d+\))?$/.test((c.textContent || "").trim()));
                }
                if (!ticketTab) {
                    ticketTab = findTab(/^Ticket$/);
                }
                if (ticketTab) {
                    realClick(ticketTab);
                }
            }
        } catch (err) {
            console.warn("Ticket-Termin: Abonnieren fehlgeschlagen:", err);
        }
    }

    // Bevorzugt: Button in der Ticketsystem-Toolbar (stabile Klasse
    // ap-toolbar--fullscreen-at-top), im nativen Look (ap-button light).
    // Fallback: schwebender Button unten rechts.
    function ensureButtons() {
        // Die ap-toolbar--fullscreen-at-top ist die Ticket-Toolbar; das
        // Mail-Fenster hat keine solche Toolbar (dort sitzt das Vorlagen-Addin
        // in der Senden/Verwerfen-Leiste).
        const toolbars = document.querySelectorAll(".ap-toolbar--fullscreen-at-top");
        let attached = false;
        // Einzel-Schalter: Button anlegen, wenn aktiv - entfernen, wenn nicht
        const ensureOne = (tb, host, cls, enabled, build) => {
            const existing = tb.querySelector("." + cls);
            if (enabled && !existing) {
                host.appendChild(build());
            } else if (!enabled && existing) {
                existing.remove();
            }
        };
        for (const tb of toolbars) {
            attached = true;
            const host = tb.firstElementChild || tb;
            ensureOne(tb, host, "__tt_termin_tbtn", settings.ftTermin !== false, () => {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "ap-button light __tt_tbtn __tt_termin_tbtn";
                btn.title = "Aus diesem Ticket einen Outlook-Termin erstellen";
                klIconText(btn, "calendar-plus", "Termin");
                btn.addEventListener("click", () => togglePanel(btn));
                return btn;
            });
            ensureOne(tb, host, "__tt_ne_tbtn", settings.ftNichtErreicht !== false, () => {
                const neBtn = document.createElement("button");
                neBtn.type = "button";
                neBtn.className = "ap-button light __tt_tbtn __tt_ne_tbtn";
                neBtn.title = "Ticket-Eintrag 'Nicht erreicht' anlegen und speichern";
                klIconText(neBtn, "phone-off", "Nicht erreicht");
                neBtn.addEventListener("click", () => createNichtErreichtEintrag());
                return neBtn;
            });
            ensureOne(tb, host, "__tt_abo_tbtn", settings.ftAbo !== false, () => {
                const aboBtn = document.createElement("button");
                aboBtn.type = "button";
                aboBtn.className = "ap-button light __tt_tbtn __tt_abo_tbtn";
                aboBtn.title = "Dieses Ticket abonnieren (klickt den nativen Abonnieren-Button, bei Bedarf über den Abonnenten-Tab)";
                klIconText(aboBtn, "bell", "Abo");
                aboBtn.addEventListener("click", (e) => subscribeTicket(e.currentTarget));
                return aboBtn;
            });
            ensureOne(tb, host, "__tt_route_tbtn", settings.ftAnfahrt !== false, () => {
                const rBtn = document.createElement("button");
                rBtn.type = "button";
                rBtn.className = "ap-button light __tt_tbtn __tt_route_tbtn";
                rBtn.title = "Anfahrt zur Kundenadresse planen (Google Maps)";
                klIconText(rBtn, "car", "Anfahrt");
                rBtn.addEventListener("click", () => toggleRoutePanel(rBtn));
                return rBtn;
            });
            const hasMakros = Array.isArray(settings.makros) && settings.makros.some((m) => m && m.name);
            ensureOne(tb, host, "__tt_makro_tbtn", settings.ftMakros !== false && hasMakros, () => {
                const mBtn = document.createElement("button");
                mBtn.type = "button";
                mBtn.className = "ap-button light __tt_tbtn __tt_makro_tbtn";
                mBtn.title = "Aktions-Makros ausführen (konfigurierbar in den Optionen)";
                klIconText(mBtn, "zap", "Makros");
                mBtn.addEventListener("click", () => toggleMakroPanel(mBtn));
                return mBtn;
            });
        }
        if (attached) {
            // neue Leiste im selben Zug aufbauen (kein Zwischenzustand) und
            // das Ticketalter bzw. dessen Platzhalter gleich mit anlegen
            klLeisteSync();
            if (!klTicketRoot().querySelector(".__tt_wait_badge")) {
                ensureWaitBadge();
            }
        }
        // Kein schwebender Fallback mehr: ohne Ticket-Toolbar (Startseite,
        // Ticketliste) gibt es keinen Termin-Button.
        const floating = document.getElementById("__tt_btn");
        if (floating) {
            floating.remove();
        }
        if (!attached && panelOpen) {
            closePanel();
        }
    }

    function togglePanel(anchor) {
        if (panelOpen) {
            closePanel();
        } else {
            openPanel(anchor);
        }
    }

    // Panel am Toolbar-Button ausrichten; ohne Anker gilt die CSS-Position.
    function positionPanel(panel, anchor) {
        if (!anchor || !anchor.isConnected) {
            return;
        }
        const r = anchor.getBoundingClientRect();
        panel.style.right = Math.max(8, window.innerWidth - r.right) + "px";
        if (r.top < window.innerHeight / 2) {
            panel.style.top = Math.min(r.bottom + 8, window.innerHeight - 160) + "px";
            panel.style.bottom = "auto";
        } else {
            panel.style.bottom = (window.innerHeight - r.top + 8) + "px";
            panel.style.top = "auto";
        }
    }

    function closePanel() {
        const p = document.getElementById("__tt_panel");
        if (p) {
            p.remove();
        }
        panelOpen = false;
    }

    function fieldRow(labelText, id, value) {
        const row = document.createElement("div");
        row.className = "tt-row";
        const label = document.createElement("label");
        label.textContent = labelText;
        label.setAttribute("for", id);
        const input = document.createElement("input");
        input.type = "text";
        input.id = id;
        input.value = value;
        row.appendChild(label);
        row.appendChild(input);
        return row;
    }


    // ---------------------------------------------------------- Kalenderansicht (Microsoft 365)
    // Wochenspalte Mo-Fr neben dem Termin-Formular: eigene Termine aus
    // /me/calendarView als graue Bloecke, gewaehlter Termin farbig, Klick
    // in eine freie Stelle setzt Datum + Uhrzeit. Nur aktiv, wenn die
    // M365-Verbindung steht - sonst bleibt das Fenster wie bisher.
    const CAL_START_H = 6;
    const CAL_END_H = 22;
    const CAL_HOUR_PX = 28;   // 7 px je 15-Minuten-Schritt
    const CAL_TAGE = ["Mo", "Di", "Mi", "Do", "Fr"];

    function localTz() {
        try {
            return Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin";
        } catch (err) {
            return "Europe/Berlin";
        }
    }

    // Graph liefert (mit Prefer: outlook.timezone) lokale Wandzeit ohne Offset
    function parseGraphLocal(s) {
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(s || ""));
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0) : null;
    }

    // "Name = mail" je Zeile (auch nur "mail") -> [{name, mail}]
    function parseKollegen(text) {
        const out = [];
        for (const line of String(text || "").split(/\r?\n/)) {
            const t = line.trim();
            if (!t) {
                continue;
            }
            const m = /^(.*?)\s*=\s*([^\s@=]+@[^\s@=]+)(?:\s*=\s*(.+))?$/.exec(t);
            if (m) {
                out.push({ name: m[1].trim() || m[2], mail: m[2], phone: (m[3] || "").trim() });
            } else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) {
                out.push({ name: t, mail: t, phone: "" });
            }
        }
        return out;
    }

    // Angelegte Outlook-Termine je Ticket (nur in diesem Browser) - Basis
    // fuer "Verschieben"/"Absagen" aus dem Ticket heraus.
    function loadTermin(ticketNr, cb) {
        if (!ticketNr) {
            cb(null);
            return;
        }
        try {
            chrome.storage.local.get({ m365Termine: {} }, (s) => {
                const all = (s && s.m365Termine && typeof s.m365Termine === "object") ? s.m365Termine : {};
                cb(all[ticketNr] || null);
            });
        } catch (err) {
            // Erweiterung aktualisiert, Seite noch die alte: das Fenster soll
            // trotzdem aufgehen und den F5-Hinweis zeigen
            console.warn("Ticket-Termin: Merkliste nicht lesbar:", err);
        }
    }

    function saveTermin(ticketNr, rec) {
        if (!ticketNr) {
            return;
        }
        chrome.storage.local.get({ m365Termine: {} }, (s) => {
            const all = (s && s.m365Termine && typeof s.m365Termine === "object") ? s.m365Termine : {};
            const grenze = Date.now() - 120 * 86400000;
            for (const k of Object.keys(all)) {
                // zaehlt ab dem Termin selbst - weit im Voraus angelegte bleiben
                const start = all[k] ? parseGraphLocal(all[k].start) : null;
                if (!all[k] || Math.max(Number(all[k].created) || 0, start ? start.getTime() : 0) < grenze) {
                    delete all[k];
                }
            }
            if (rec) {
                all[ticketNr] = rec;
            } else {
                delete all[ticketNr];
            }
            chrome.storage.local.set({ m365Termine: all }, () => {
                if (chrome.runtime.lastError) {
                    console.error("Ticket-Termin: Termin nicht gemerkt:", chrome.runtime.lastError.message);
                }
            });
        });
    }

    // Fuer content-slots.js ("Terminslots" im Mail-Fenster): dieselben
    // Ticketdaten, Vorlagen und Vorgaben wie im Termin-Fenster
    window.klTerminHelfer = {
        daten: extractAll,
        betreff: (d) => fillTemplate(settings.subjectTemplate || DEFAULTS.subjectTemplate, d),
        text: (d) => fillTemplate(settings.bodyTemplate || DEFAULTS.bodyTemplate, d),
        vorgaben: () => {
            const kategorie = String(settings.m365Kategorie || "").trim();
            const erinnerung = Number(settings.m365ErinnerungMin);
            return {
                categories: kategorie ? [kategorie] : [],
                reminderMin: Number.isFinite(erinnerung) && erinnerung >= 0 ? erinnerung : 15
            };
        },
        zone: localTz,
        lokal: toGraphLocal,
        parse: parseGraphLocal,
        laden: loadTermin,
        speichern: saveTermin
    };

    // Reinen Eintragstext im Ticket speichern (ohne Statuswechsel); liefert ""
    // oder den Grund, warum er fehlt
    async function addEntryText(ziel, text) {
        try {
            if (!zielPasst(ziel)) {
                return "Ticket-Eintrag NICHT angelegt: " + zielFehlt(ziel);
            }
            const form = findEntryForm();
            if (!form) {
                console.warn("Ticket-Termin: Eintragsformular nicht gefunden - kein Ticket-Eintrag.");
                return "Ticket-Eintrag NICHT angelegt: Eintragsformular nicht gefunden";
            }
            await pasteIntoEntryForm(form, text);
            realClick(form.saveBtn);
            return "";
        } catch (err) {
            console.warn("Ticket-Termin: Eintrag speichern fehlgeschlagen:", err);
            return "Ticket-Eintrag NICHT angelegt: " + (err && err.message || err);
        }
    }

    function fmtDauer(durMin) {
        return durMin ? (durMin % 60 === 0 ? (durMin / 60) + " Std" : durMin + " Min") : "";
    }

    function fmtTerminKurz(dt, durMin) {
        return dt.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }) +
            " " + pad(dt.getHours()) + ":" + pad(dt.getMinutes()) + (durMin ? " (" + fmtDauer(durMin) + ")" : "");
    }

    function fillTerminTpl(tpl, dt, durMin) {
        return String(tpl || "")
            .replace(/%DATUM%/g, dt.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }))
            .replace(/%ZEIT%/g, pad(dt.getHours()) + ":" + pad(dt.getMinutes()))
            .replace(/%DAUER%/g, fmtDauer(durMin))
            .replace(/\s*\(\s*\)/g, "")
            .replace(/[ \t]{2,}/g, " ")
            .trim();
    }

    // cb: { onPick(dt), onDuration(min), onKollege(kol|null) }
    function createCalendarWidget(container, cb) {
        let weekMonday = null;
        const cache = {};
        let enabled = false;
        let kollege = null;          // null = eigener Kalender
        let ownIds = [];             // IDs des zu diesem Ticket angelegten Termins (+ Anfahrt)
        // Kollegen: aus der Pflegeliste (Optionen) UND dynamisch aus den
        // freigegebenen Kalendern (/me/calendars). canEdit = Termin darf direkt
        // dort angelegt werden, readable = Betreffs sichtbar (Kalenderansicht),
        // sonst nur Frei/Belegt per getSchedule.
        let kollegen = parseKollegen(settings.m365Kollegen)
            .map((k) => Object.assign({ canEdit: false, readable: false, quelle: "liste" }, k));
        let kollegenGeladen = false;
        let pendingSelect = "";
        let mePhone = "";

        container.className = "tt-cal";
        container.style.display = "none";

        const head = document.createElement("div");
        head.className = "tt-cal-head";
        const prev = document.createElement("button");
        prev.type = "button";
        prev.className = "tt-cal-ibtn";
        klIconText(prev, "chevron-left", "");
        prev.title = "Vorwoche";
        const label = document.createElement("span");
        const kolSelect = document.createElement("select");
        kolSelect.className = "tt-cal-kol";
        kolSelect.title = "Wessen Kalender wird angezeigt? Bei einem Kollegen: Frei/Belegt aus dessen Kalender, der Termin kann ihm als Einladung zugestellt werden.";
        const neuBtn = document.createElement("button");
        neuBtn.type = "button";
        neuBtn.className = "tt-cal-ibtn";
        klIconText(neuBtn, "refresh-cw", "");
        neuBtn.title = "Kollegenliste neu ermitteln (Freigaben und Berechtigungen erneut prüfen)";
        neuBtn.style.display = "none";
        neuBtn.addEventListener("click", () => {
            neuBtn.disabled = true;
            ladeKollegen(true);
            setTimeout(() => { neuBtn.disabled = false; }, 3000);
        });
        function fillKolSelect() {
            const aktuell = kolSelect.value;
            kolSelect.textContent = "";
            const optMe = document.createElement("option");
            optMe.value = "";
            optMe.textContent = "Mein Kalender";
            kolSelect.appendChild(optMe);
            const sortiert = kollegen.slice().sort((a, b) => a.name.localeCompare(b.name, "de"));
            for (const k of sortiert) {
                const o = document.createElement("option");
                o.value = k.mail;
                o.textContent = k.name + (k.canEdit ? " (Schreiben)" : (k.readable ? " (Lesen)" : " (Frei/Belegt)"));
                o.title = k.canEdit
                    ? "Kalender freigegeben mit Schreibrecht - Termin kann direkt dort angelegt werden"
                    : (k.readable ? "Kalender freigegeben (nur lesen) - Termin bei mir, Kollege wird eingeladen"
                        : "Keine Kalenderfreigabe - nur Frei/Belegt sichtbar, Kollege wird eingeladen");
                kolSelect.appendChild(o);
            }
            kolSelect.value = kollegen.some((k) => k.mail === aktuell) ? aktuell : "";
            kolSelect.style.display = kollegen.length > 0 ? "" : "none";
            neuBtn.style.display = "";
        }
        fillKolSelect();

        function waehleKollege(mail) {
            kollege = kollegen.find((k) => k.mail === mail) || null;
            kolSelect.value = kollege ? kollege.mail : "";
            cb.onKollege(kollege);
            if (enabled) {
                load();
            }
        }
        kolSelect.addEventListener("change", () => waehleKollege(kolSelect.value));

        // Freigegebene Kalender abrufen und mit der Pflegeliste zusammenfuehren;
        // Listeneintraege ohne sichtbare Freigabe werden einzeln auf Zugriff
        // geprueft (Admin-Freigaben tauchen in /me/calendars nicht auf).
        // Kollegenliste kommt aus dem Hintergrund-Dienst (m365Kollegen: Pflege-
        // liste + Freigaben + gegenseitige Kalenderrechte, einzeln geprueft,
        // 12 h gecacht). In den Optionen ausgeblendete Kollegen bleiben weg.
        function ladeKollegen(erzwingen) {
            if (kollegenGeladen && !erzwingen) {
                return;
            }
            kollegenGeladen = true;
            const hinweis = "Kollegen werden ermittelt…";
            if (!info.textContent) {
                info.textContent = hinweis;
            }
            chrome.storage.local.get({ m365KollegenAusgeblendet: [] }, (st) => {
                const hidden = new Set((Array.isArray(st.m365KollegenAusgeblendet) ? st.m365KollegenAusgeblendet : [])
                    .map((m) => String(m).toLowerCase()));
                try {
                    chrome.runtime.sendMessage({ type: "m365Kollegen", erzwingen: erzwingen === true }, (res) => {
                        if (!chrome.runtime.lastError && res && res.ok) {
                            kollegen = (res.items || [])
                                .filter((k) => k && k.mail && !hidden.has(String(k.mail).toLowerCase()))
                                .map((k) => Object.assign({}, k));
                            mePhone = String(res.mePhone || "");
                        } else {
                            console.warn("Ticket-Termin: Kollegenliste nicht abrufbar:",
                                chrome.runtime.lastError ? chrome.runtime.lastError.message : (res && res.error));
                        }
                        fillKolSelect();
                        if (info.textContent === hinweis) {
                            info.textContent = "";
                        }
                        if (pendingSelect && !kollege) {
                            const m = pendingSelect;
                            pendingSelect = "";
                            waehleKollege(m);
                        } else if (kollege) {
                            kollege = kollegen.find((k) => k.mail.toLowerCase() === kollege.mail.toLowerCase()) || kollege;
                            cb.onKollege(kollege, true);
                        }
                    });
                } catch (err) {
                    console.warn("Ticket-Termin: Kollegenliste nicht abrufbar:", err);
                    fillKolSelect();
                }
            });
        }
        const todayBtn = document.createElement("button");
        todayBtn.type = "button";
        todayBtn.textContent = "Heute";
        todayBtn.title = "Zur aktuellen Woche";
        const next = document.createElement("button");
        next.type = "button";
        next.className = "tt-cal-ibtn";
        klIconText(next, "chevron-right", "");
        next.title = "Folgewoche";
        head.appendChild(prev);
        head.appendChild(label);
        head.appendChild(kolSelect);
        head.appendChild(neuBtn);
        head.appendChild(todayBtn);
        head.appendChild(next);
        container.appendChild(head);

        const info = document.createElement("div");
        info.className = "tt-cal-info";
        container.appendChild(info);

        const grid = document.createElement("div");
        grid.className = "tt-cal-grid";
        container.appendChild(grid);

        function mondayOf(d) {
            const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
            const wd = (x.getDay() + 6) % 7; // Mo = 0
            x.setDate(x.getDate() - wd);
            return x;
        }

        function dateKey(d) {
            return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
        }

        function cacheKey() {
            return (kollege ? kollege.mail : "me") + "|" + dateKey(weekMonday);
        }

        function selectedStart() {
            const dv = (document.getElementById("tt_date") || {}).value;
            const tv = (document.getElementById("tt_time") || {}).value;
            if (!dv || !tv) {
                return null;
            }
            const [y, mo, da] = dv.split("-").map(Number);
            const [h, mi] = tv.split(":").map(Number);
            return new Date(y, mo - 1, da, h, mi, 0);
        }

        function selectedDurMin() {
            const sel = document.getElementById("tt_dur");
            if (!sel) {
                return 60;
            }
            if (sel.value === "__custom") {
                return Number((document.getElementById("tt_dur_frei") || {}).value) || 60;
            }
            return Number(sel.value) || 60;
        }

        // Anfahrt-Vorschau: nur bei "Vor Ort" mit Haken und Fahrzeit
        function anfahrtMin() {
            const art = document.getElementById("tt_art");
            const anf = document.getElementById("tt_anf");
            const dur = document.getElementById("tt_anf_dur");
            if (!art || !anf || !dur || art.value !== "vorort" || !anf.checked) {
                return 0;
            }
            return Number(dur.value) || 0;
        }

        function minutesToTop(min) {
            return (min - CAL_START_H * 60) / 60 * CAL_HOUR_PX;
        }

        function minOfDay(d) {
            return d.getHours() * 60 + d.getMinutes();
        }

        function block(cls, fromMin, toMin, text, title) {
            const s = Math.max(fromMin, CAL_START_H * 60);
            const e = Math.min(toMin || CAL_END_H * 60, CAL_END_H * 60);
            if (e <= s) {
                return null;
            }
            const b = document.createElement("div");
            const hoehe = Math.max(6, (e - s) / 60 * CAL_HOUR_PX - 1);
            // ab 26 px passt der Betreff zweizeilig
            b.className = cls + (hoehe >= 26 ? " tt-cal-hoch" : "");
            b.style.top = minutesToTop(s) + "px";
            b.style.height = hoehe + "px";
            if (text) {
                b.textContent = text;
            }
            if (title) {
                b.title = title;
            }
            return b;
        }

        function fmtMin(min) {
            return pad(Math.floor(min / 60)) + ":" + pad(min % 60);
        }

        function fmtSpan(fromMin, toMin) {
            return fmtMin(fromMin) + "–" + fmtMin(toMin);
        }

        function isoWeek(d) {
            const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
            const dayNum = x.getUTCDay() || 7;
            x.setUTCDate(x.getUTCDate() + 4 - dayNum);
            const yearStart = new Date(Date.UTC(x.getUTCFullYear(), 0, 1));
            return Math.ceil(((x - yearStart) / 86400000 + 1) / 7);
        }

        // Ziehen im Tagesraster (15-Minuten-Raster):
        //  - Mausdruck auf freier Flaeche + Ziehen nach unten ODER oben zieht
        //    einen neuen Termin auf (Zellen-Logik: die Zelle unter der Maus
        //    zaehlt mit), ein Klick setzt nur den Beginn
        //  - Mausdruck auf dem geplanten Block (oder seiner Anfahrt) verschiebt
        //    ihn mit gleicher Dauer, auch in eine andere Tagesspalte
        //  - Esc bricht ab; im Block laeuft die Uhrzeit mit
        let drag = null;
        let dayBodies = [];
        function minutesRaw(body, clientY) {
            const rect = body.getBoundingClientRect();
            return CAL_START_H * 60 + (clientY - rect.top) / CAL_HOUR_PX * 60;
        }

        function clampMin(min) {
            return Math.max(CAL_START_H * 60, Math.min(CAL_END_H * 60, min));
        }

        // Zelle (Viertelstunde), in der die Maus steht: 14:07 -> 14:00
        function cellAt(body, clientY) {
            return clampMin(Math.floor(minutesRaw(body, clientY) / 15) * 15);
        }

        function bodyAtX(clientX) {
            for (const e of dayBodies) {
                const r = e.body.getBoundingClientRect();
                if (clientX >= r.left && clientX <= r.right) {
                    return e;
                }
            }
            return null;
        }

        function ghostSetzen(d, body, startMin, endMin) {
            if (d.ghost.parentNode !== body) {
                body.appendChild(d.ghost);
            }
            d.ghost.style.top = minutesToTop(startMin) + "px";
            d.ghost.style.height = Math.max(6, (endMin - startMin) / 60 * CAL_HOUR_PX - 1) + "px";
            d.ghost.textContent = fmtSpan(startMin, endMin);
        }

        function render() {
            grid.textContent = "";
            dayBodies = [];
            if (!weekMonday) {
                return;
            }
            const friday = new Date(weekMonday.getTime() + 4 * 86400000);
            label.textContent = "KW " + isoWeek(weekMonday) + " · " + pad(weekMonday.getDate()) + "." + pad(weekMonday.getMonth() + 1) +
                ". – " + pad(friday.getDate()) + "." + pad(friday.getMonth() + 1) + "." + friday.getFullYear();

            const bodyH = (CAL_END_H - CAL_START_H) * CAL_HOUR_PX;
            const axis = document.createElement("div");
            axis.className = "tt-cal-axis";
            const axisHead = document.createElement("div");
            axisHead.className = "tt-cal-dayhead";
            axis.appendChild(axisHead);
            const axisBody = document.createElement("div");
            axisBody.className = "tt-cal-axisbody";
            axisBody.style.height = bodyH + "px";
            for (let h = CAL_START_H; h < CAL_END_H; h++) {
                const t = document.createElement("div");
                t.textContent = h + ":00";
                t.style.top = minutesToTop(h * 60) + "px";
                axisBody.appendChild(t);
            }
            axis.appendChild(axisBody);
            grid.appendChild(axis);

            const events = cache[cacheKey()] || [];
            const sel = selectedStart();
            const dur = selectedDurMin();
            const selEnd = sel ? new Date(sel.getTime() + dur * 60000) : null;
            const anf = anfahrtMin();
            const anfStart = (sel && anf > 0) ? new Date(sel.getTime() - anf * 60000) : null;
            const now = new Date();
            const today = dateKey(now);

            // Ueberschneidung des geplanten Termins (inkl. Anfahrt) - eigene,
            // zu diesem Ticket gehoerende Termine zaehlen nicht
            const pruefStart = anfStart || sel;
            const konflikte = (pruefStart && selEnd)
                ? events.filter((ev) => ownIds.indexOf(ev.id) === -1 && ev.start < selEnd && ev.end > pruefStart)
                    .map((ev) => ev.subject || "Belegt")
                : [];
            const panelEl = container.closest("#__tt_panel");
            if (konflikte.length > 0) {
                klIconText(info, "triangle-alert", "Überschneidung" + (kollege ? " bei " + kollege.name : "") + ": " +
                    konflikte.slice(0, 3).join(", ") + (konflikte.length > 3 ? " …" : ""));
                info.classList.add("tt-cal-conflict");
            } else if (info.classList.contains("tt-cal-conflict")) {
                info.textContent = "";
                info.classList.remove("tt-cal-conflict");
            }
            // Uhrzeit-Feld rot, solange die Ueberschneidung besteht
            if (panelEl) {
                panelEl.classList.toggle("tt-konflikt", konflikte.length > 0);
            }

            for (let i = 0; i < 5; i++) {
                const day = new Date(weekMonday.getTime() + i * 86400000);
                const tagEnde = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
                const dk = dateKey(day);
                const col = document.createElement("div");
                col.className = "tt-cal-day";
                const dh = document.createElement("div");
                dh.className = "tt-cal-dayhead";
                dh.textContent = CAL_TAGE[i] + " " + pad(day.getDate()) + "." + pad(day.getMonth() + 1) + ".";
                if (dk === today) {
                    dh.classList.add("tt-cal-today");
                }
                if (sel && dk === dateKey(sel)) {
                    dh.classList.add("tt-cal-selday");
                }
                col.appendChild(dh);
                const body = document.createElement("div");
                body.className = "tt-cal-daybody";
                body.style.height = bodyH + "px";
                for (let m = CAL_START_H * 60 + 30; m < CAL_END_H * 60; m += 30) {
                    const line = document.createElement("div");
                    line.className = "tt-cal-hline" + (m % 60 ? " tt-cal-half" : "");
                    line.style.top = minutesToTop(m) + "px";
                    body.appendChild(line);
                }
                for (const ev of events) {
                    // Mehrtaegige Eintraege je Tag auf den Tagesausschnitt kuerzen
                    if (!ev.start || !ev.end || ev.end <= day || ev.start >= tagEnde) {
                        continue;
                    }
                    const mehrtaegig = dateKey(ev.start) !== dateKey(ev.end) && ev.end.getTime() !== tagEnde.getTime();
                    const own = ownIds.indexOf(ev.id) !== -1;
                    const cls = "tt-cal-ev" + (ev.showAs === "tentative" ? " tt-cal-tent" : "") + (own ? " tt-cal-own" : "");
                    const b = block(cls, ev.start < day ? 0 : minOfDay(ev.start), ev.end >= tagEnde ? 1440 : minOfDay(ev.end), ev.subject || (kollege ? "Belegt" : ""),
                        (mehrtaegig ? pad(ev.start.getDate()) + "." + pad(ev.start.getMonth() + 1) + ". bis " +
                            pad(ev.end.getDate()) + "." + pad(ev.end.getMonth() + 1) + "., " : "") +
                        pad(ev.start.getHours()) + ":" + pad(ev.start.getMinutes()) + "–" +
                        pad(ev.end.getHours()) + ":" + pad(ev.end.getMinutes()) + " " +
                        (ev.subject || (kollege ? "Belegt" : "(ohne Betreff)")) + (own ? " · dieses Ticket" : ""));
                    if (b) {
                        body.appendChild(b);
                    }
                }
                if (anfStart && dateKey(anfStart) === dk) {
                    const b = block("tt-cal-anf", minOfDay(anfStart), minOfDay(sel) || CAL_END_H * 60, "", "Anfahrt (" + anf + " Min)");
                    if (b) {
                        body.appendChild(b);
                    }
                }
                if (sel && dk === dateKey(sel)) {
                    const b = block("tt-cal-sel", minOfDay(sel), minOfDay(selEnd) || CAL_END_H * 60,
                        fmtSpan(minOfDay(sel), minOfDay(selEnd) || CAL_END_H * 60),
                        "Geplanter Termin (" + fmtDauer(dur) + ") – zum Verschieben ziehen");
                    if (b) {
                        body.appendChild(b);
                    }
                }
                if (dk === today) {
                    const nowMin = minOfDay(now);
                    if (nowMin >= CAL_START_H * 60 && nowMin <= CAL_END_H * 60) {
                        const line = document.createElement("div");
                        line.className = "tt-cal-now";
                        line.style.top = minutesToTop(nowMin) + "px";
                        body.appendChild(line);
                    }
                }
                // Klick = Start setzen, Ziehen = Start + Dauer, Ziehen am
                // geplanten Block = Verschieben
                body.addEventListener("mousedown", (evt) => {
                    if (evt.button !== 0 || evt.target.classList.contains("tt-cal-ev")) {
                        return;
                    }
                    evt.preventDefault();
                    const ghost = document.createElement("div");
                    ghost.className = "tt-cal-drag";
                    const amBlock = evt.target.classList.contains("tt-cal-sel") || evt.target.classList.contains("tt-cal-anf");
                    if (amBlock && sel && selEnd && dk === dateKey(sel)) {
                        const s = minOfDay(sel);
                        const e = Math.min(minOfDay(selEnd) || CAL_END_H * 60, CAL_END_H * 60);
                        drag = { mode: "move", day: day, body: body, startMin: s, endMin: e, dauer: e - s,
                            griff: minutesRaw(body, evt.clientY) - s, ghost: ghost, moved: false };
                        evt.target.classList.add("tt-cal-moving");
                        drag.orig = evt.target;
                    } else {
                        const a = Math.min(cellAt(body, evt.clientY), CAL_END_H * 60 - 15);
                        drag = { mode: "neu", day: day, body: body, anker: a, startMin: a, endMin: a + 15, ghost: ghost, moved: false };
                    }
                    grid.classList.add("tt-cal-dragging");
                    ghostSetzen(drag, body, drag.startMin, drag.endMin);
                });
                col.appendChild(body);
                grid.appendChild(col);
                dayBodies.push({ day: day, body: body });
            }
        }

        container.addEventListener("mousemove", (evt) => {
            if (!drag) {
                return;
            }
            const d = drag;
            if (d.mode === "move") {
                const ziel = bodyAtX(evt.clientX) || { day: d.day, body: d.body };
                let s = Math.round((minutesRaw(ziel.body, evt.clientY) - d.griff) / 15) * 15;
                s = Math.max(CAL_START_H * 60, Math.min(CAL_END_H * 60 - d.dauer, s));
                if (s !== d.startMin || ziel.body !== d.body) {
                    d.moved = true;
                }
                d.day = ziel.day;
                d.body = ziel.body;
                d.startMin = s;
                d.endMin = s + d.dauer;
            } else {
                const c = Math.min(cellAt(d.body, evt.clientY), CAL_END_H * 60 - 15);
                const s = Math.min(d.anker, c);
                const e = Math.max(d.anker, c) + 15;
                if (s !== d.startMin || e !== d.endMin) {
                    d.moved = true;
                }
                d.startMin = s;
                d.endMin = e;
            }
            ghostSetzen(d, d.body, d.startMin, d.endMin);
        });

        function dragAufraeumen(d) {
            drag = null;
            grid.classList.remove("tt-cal-dragging");
            if (d.orig) {
                d.orig.classList.remove("tt-cal-moving");
            }
            if (d.ghost.parentNode) {
                d.ghost.parentNode.removeChild(d.ghost);
            }
        }

        function endDrag() {
            if (!drag) {
                return;
            }
            const d = drag;
            dragAufraeumen(d);
            if (d.mode === "move" && !d.moved) {
                return;
            }
            const startMin = Math.min(d.startMin, CAL_END_H * 60 - 15);
            cb.onPick(new Date(d.day.getFullYear(), d.day.getMonth(), d.day.getDate(), Math.floor(startMin / 60), startMin % 60, 0));
            if (d.mode === "neu" && d.moved && d.endMin - d.startMin >= 15) {
                cb.onDuration(d.endMin - d.startMin);
            }
            render();
        }
        container.addEventListener("mouseup", endDrag);
        container.addEventListener("mouseleave", endDrag);
        const aufEsc = (evt) => {
            if (!container.isConnected) {
                document.removeEventListener("keydown", aufEsc, true);   // Fenster ist zu
                return;
            }
            if (drag && evt.key === "Escape") {
                evt.preventDefault();
                evt.stopPropagation();
                dragAufraeumen(drag);
            }
        };
        document.addEventListener("keydown", aufEsc, true);

        // Kalenderfehler anzeigen. Bei abgelaufener Anmeldung (Microsoft
        // gibt SPA-Anwendungen nur 24 h lange Erneuerungs-Tokens) gleich hier
        // eine Schaltflaeche anbieten - der Umweg ueber die Optionen war
        // taeglich faellig und damit die haeufigste Klickstrecke.
        function zeigeKalenderFehler(text, reauth) {
            info.textContent = "";
            info.classList.add("tt-cal-conflict");
            info.appendChild(document.createTextNode("Kalender nicht abrufbar: " + text + " "));
            if (!reauth) {
                return;
            }
            const b = document.createElement("button");
            b.type = "button";
            b.className = "tt-cal-relogin";
            b.textContent = "Jetzt anmelden";
            b.addEventListener("click", () => {
                b.disabled = true;
                b.textContent = "Anmeldung läuft…";
                chrome.runtime.sendMessage({ type: "m365Reauth" }, (res) => {
                    const fehler = chrome.runtime.lastError
                        ? chrome.runtime.lastError.message
                        : (res && res.ok ? "" : ((res && res.error) || "keine Antwort"));
                    if (fehler) {
                        zeigeKalenderFehler("Anmeldung fehlgeschlagen: " + fehler, false);
                        return;
                    }
                    info.classList.remove("tt-cal-conflict");
                    ladeM365Status(() => null);
                    load();
                });
            });
            info.appendChild(b);
        }

        function load() {
            const key = cacheKey();
            if (cache[key]) {
                info.textContent = "";
                info.classList.remove("tt-cal-conflict");
                render();
                return;
            }
            info.textContent = (kollege ? "Kalender von " + kollege.name : "Kalender") + " wird geladen…";
            info.classList.remove("tt-cal-conflict");
            render();
            const start = new Date(weekMonday.getTime());
            const end = new Date(weekMonday.getTime() + 5 * 86400000);
            const msg = (kollege && !kollege.readable)
                ? { type: "m365GetSchedule", mail: kollege.mail, start: toGraphLocal(start), end: toGraphLocal(end), timeZone: localTz() }
                : { type: "m365CalendarView", owner: kollege ? kollege.mail : "", start: start.toISOString(), end: end.toISOString(), timeZone: localTz() };
            try {
                chrome.runtime.sendMessage(msg, (res) => {
                    const err = chrome.runtime.lastError
                        ? chrome.runtime.lastError.message
                        : (res && res.ok ? "" : ((res && res.error) || "keine Antwort"));
                    if (err) {
                        zeigeKalenderFehler(err, !!(res && res.reauth));
                        return;
                    }
                    cache[key] = (res.events || [])
                        .filter((e) => e.isAllDay !== true && e.showAs !== "free")
                        .map((e) => ({ id: e.id || "", subject: e.subject, showAs: e.showAs, start: parseGraphLocal(e.start), end: parseGraphLocal(e.end) }))
                        .filter((e) => e.start && e.end);
                    if (cacheKey() === key) {
                        info.textContent = cache[key].length === 0
                            ? (kollege ? kollege.name + " hat keine Termine in dieser Woche." : "Keine eigenen Termine in dieser Woche.")
                            : "";
                        info.classList.remove("tt-cal-conflict");
                        render();
                    }
                });
            } catch (err) {
                zeigeKalenderFehler(String(err), false);
            }
        }

        function goto(d) {
            weekMonday = mondayOf(d);
            load();
        }

        // Kalendertage, nicht 24-Stunden-Schritte: sonst klemmt der Wechsel an
        // der Zeitumstellung
        const wocheWeiter = (tage) => goto(new Date(weekMonday.getFullYear(), weekMonday.getMonth(), weekMonday.getDate() + tage));
        prev.addEventListener("click", () => wocheWeiter(-7));
        todayBtn.addEventListener("click", () => goto(new Date()));
        next.addEventListener("click", () => wocheWeiter(7));

        function onFormChange() {
            if (!enabled) {
                return;
            }
            const sel = selectedStart();
            if (sel && dateKey(mondayOf(sel)) !== dateKey(weekMonday)) {
                goto(sel);
            } else {
                render();
            }
        }
        for (const id of ["tt_date", "tt_time", "tt_dur", "tt_dur_frei", "tt_art", "tt_anf", "tt_anf_dur"]) {
            const el = document.getElementById(id);
            if (el) {
                el.addEventListener("change", onFormChange);
                el.addEventListener("input", onFormChange);
            }
        }

        return {
            enable: function () {
                enabled = true;
                container.style.display = "";
                goto(selectedStart() || new Date());
                ladeKollegen();
            },
            selectKollege: function (mail) {
                if (!mail) {
                    return;
                }
                if (kollegen.some((k) => k.mail.toLowerCase() === String(mail).toLowerCase())) {
                    waehleKollege(kollegen.find((k) => k.mail.toLowerCase() === String(mail).toLowerCase()).mail);
                } else if (!kollegenGeladen || pendingSelect === "") {
                    pendingSelect = mail;
                    if (kollegenGeladen) {
                        // nicht in der Liste: als reinen Frei/Belegt-Eintrag aufnehmen
                        kollegen.push({ name: mail, mail: mail, canEdit: false, readable: false, quelle: "termin" });
                        fillKolSelect();
                        pendingSelect = "";
                        waehleKollege(mail);
                    }
                }
            },
            disable: function () {
                enabled = false;
                container.style.display = "none";
            },
            setOwnIds: function (ids) {
                ownIds = (ids || []).filter(Boolean);
                if (enabled) {
                    render();
                }
            },
            getKollege: function () {
                return kollege;
            },
            getMePhone: function () {
                return mePhone;
            },
            refresh: function () {
                if (enabled) {
                    render();
                }
            }
        };
    }

    // Zuletzt bekannter M365-Status: Damit baut sich das Termin-Panel sofort in
    // der richtigen Form auf (Kalenderspalte, Knoepfe), statt erst neutral und
    // nach dem Aufwachen des Hintergrund-Dienstes umzuspringen.
    let m365StatusCache = null;
    function ladeM365Status(cb) {
        try {
            chrome.runtime.sendMessage({ type: "m365Status" }, (st) => {
                if (!chrome.runtime.lastError && st && st.ok) {
                    m365StatusCache = st;
                }
                if (cb) {
                    cb(chrome.runtime.lastError ? null : st);
                }
            });
        } catch (err) {
            console.warn("Ticket-Termin: M365-Status nicht abrufbar:", err);
            if (cb) {
                cb(null);
            }
        }
    }

    function openPanel(anchor) {
        closePanel();
        panelOpen = true;

        const data = extractAll();
        const ziel = zielMerken();   // in dieses Ticket schreibt das Fenster

        const panel = document.createElement("div");
        panel.id = "__tt_panel";

        const head = document.createElement("div");
        head.className = "tt-head";
        head.textContent = "Outlook-Termin aus Ticket";
        panel.appendChild(head);

        const warn = [];
        if (!data.kunde) { warn.push("Kunde"); }
        if (!data.ticketNr) { warn.push("TicketNR"); }
        if (!data.bezeichnung) { warn.push("Bezeichnung"); }
        if (!data.ansprechpartner) { warn.push("Ansprechpartner"); }
        if (warn.length > 0) {
            const w = document.createElement("div");
            w.className = "tt-warn";
            w.textContent = "Nicht gefunden: " + warn.join(", ") + " - bitte manuell ergänzen.";
            panel.appendChild(w);
        }
        // Die E-Mail steht nur im Kontaktmenue - war es in diesem Ticket noch
        // nicht offen, kann die Erweiterung sie nicht kennen.
        if (!data.email) {
            const wm = document.createElement("div");
            wm.className = "tt-warn";
            wm.textContent = apiHookGesehen
                ? "E-Mail nicht gefunden - der Ansprechpartner hat im Ticketsystem keine E-Mail-Adresse hinterlegt (oder das Menü neben dem Ansprechpartner einmal öffnen)."
                : "E-Mail nicht gefunden - einmal das Menü neben dem Ansprechpartner öffnen, dann „Termin“ erneut aufrufen (oder die Ticketseite neu laden, damit die Daten automatisch ankommen).";
            panel.appendChild(wm);
        }

        // Zweispaltig: links das Formular, rechts (bei M365-Verbindung) der Kalender
        const body = document.createElement("div");
        body.className = "tt-body";
        const left = document.createElement("div");
        left.className = "tt-left";
        const calEl = document.createElement("div");
        body.appendChild(left);
        body.appendChild(calEl);
        panel.appendChild(body);

        // Bereits angelegter Outlook-Termin zu diesem Ticket (aus diesem
        // Browser): Verschieben / Absagen / Oeffnen statt Doppelanlage
        const bestehend = document.createElement("div");
        bestehend.className = "tt-warn tt-bestehend";
        bestehend.style.display = "none";
        left.appendChild(bestehend);
        let gespeichert = null;

        left.appendChild(fieldRow("Kunde", "tt_kunde", data.kunde));
        left.appendChild(fieldRow("TicketNR", "tt_ticketnr", data.ticketNr));
        left.appendChild(fieldRow("Bezeichnung", "tt_bezeichnung", data.bezeichnung));
        left.appendChild(fieldRow("Ansprechpartner", "tt_ap", data.ansprechpartner));
        left.appendChild(fieldRow("Telefon", "tt_tel", data.telefon));
        left.appendChild(fieldRow("E-Mail", "tt_mail", data.email));

        // Datum/Zeit: naechste volle Stunde, Dauer aus den Optionen
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1, 0, 0);

        const timeRow = document.createElement("div");
        timeRow.className = "tt-row tt-time";
        const dateInput = document.createElement("input");
        dateInput.type = "date";
        dateInput.id = "tt_date";
        dateInput.value = start.getFullYear() + "-" + pad(start.getMonth() + 1) + "-" + pad(start.getDate());
        const timeInput = document.createElement("input");
        timeInput.type = "time";
        timeInput.id = "tt_time";
        timeInput.value = pad(start.getHours()) + ":" + pad(start.getMinutes());
        // Dauer: Vorgaben bis 8 Stunden plus freie Eingabe in Minuten.
        // Ein eingestellter Standardwert wird ergaenzt, falls er fehlt.
        const durSelect = document.createElement("select");
        durSelect.id = "tt_dur";
        const durStd = Number(settings.defaultDurationMin) || 60;
        const durWerte = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480];
        if (durWerte.indexOf(durStd) === -1) {
            durWerte.push(durStd);
        }
        durWerte.sort((a, b) => a - b).forEach((min) => {
            const o = document.createElement("option");
            o.value = String(min);
            o.textContent = min < 60
                ? min + " Min"
                : (min % 60 === 0 ? (min / 60) + " Std" : Math.floor(min / 60) + " Std " + (min % 60) + " Min");
            if (min === durStd) {
                o.selected = true;
            }
            durSelect.appendChild(o);
        });
        const durFrei = document.createElement("option");
        durFrei.value = "__custom";
        durFrei.textContent = "Andere…";
        durSelect.appendChild(durFrei);

        // Freies Minutenfeld, nur bei "Andere…" sichtbar
        const durInput = document.createElement("input");
        durInput.type = "number";
        durInput.id = "tt_dur_frei";
        durInput.min = "1";
        durInput.step = "5";
        durInput.value = String(durStd);
        durInput.title = "Dauer in Minuten";
        durInput.style.cssText = "width:74px;display:none;";
        durSelect.addEventListener("change", () => {
            const frei = durSelect.value === "__custom";
            durInput.style.display = frei ? "" : "none";
            if (frei) {
                durInput.focus();
                durInput.select();
            }
        });
        const timeLabel = document.createElement("label");
        timeLabel.textContent = "Beginn / Dauer";
        timeRow.appendChild(timeLabel);
        const timeWrap = document.createElement("div");
        timeWrap.className = "tt-time-wrap";
        timeWrap.appendChild(dateInput);
        timeWrap.appendChild(timeInput);
        timeWrap.appendChild(durSelect);
        timeWrap.appendChild(durInput);
        timeRow.appendChild(timeWrap);
        left.appendChild(timeRow);

        // Terminart (Telefon/Teams/Vor Ort) - bei "Vor Ort" Adressfeld einblenden
        const artRow = document.createElement("div");
        artRow.className = "tt-row";
        const artLabel = document.createElement("label");
        artLabel.textContent = "Terminart";
        artLabel.setAttribute("for", "tt_art");
        const artSelect = document.createElement("select");
        artSelect.id = "tt_art";
        for (const art of TERMINARTEN) {
            const o = document.createElement("option");
            o.value = art.value;
            o.textContent = art.label;
            if (art.value === (settings.defaultTerminart || DEFAULTS.defaultTerminart)) {
                o.selected = true;
            }
            artSelect.appendChild(o);
        }
        artRow.appendChild(artLabel);
        artRow.appendChild(artSelect);
        left.appendChild(artRow);

        const apiT = apiKontaktFuerTicket(data.ticketNr);
        const addrRow = fieldRow("Adresse", "tt_addr", extractKundenAdresse() || (apiT && apiT.ticket.customerAddress) || "");
        left.appendChild(addrRow);

        // Anfahrt (nur bei "Vor Ort"): separater Termin direkt vor dem
        // Haupttermin, Startpunkt aktueller Ort oder Firmenadresse.
        const anfRow = document.createElement("div");
        anfRow.className = "tt-row tt-time";
        const anfLabel = document.createElement("label");
        anfLabel.textContent = "Anfahrt";
        anfLabel.setAttribute("for", "tt_anf");
        const anfWrap = document.createElement("div");
        anfWrap.className = "tt-time-wrap";
        const anfCheck = document.createElement("input");
        anfCheck.type = "checkbox";
        anfCheck.id = "tt_anf";
        anfCheck.checked = true;
        anfCheck.title = "Separaten Termin „Anfahrt…“ direkt vor dem Haupttermin anlegen";
        const anfDur = document.createElement("select");
        anfDur.id = "tt_anf_dur";
        [15, 30, 45, 60, 90].forEach((min) => {
            const o = document.createElement("option");
            o.value = String(min);
            o.textContent = min + " Min";
            if (min === 30) {
                o.selected = true;
            }
            anfDur.appendChild(o);
        });
        const anfVon = document.createElement("select");
        anfVon.id = "tt_anf_von";
        [["aktuell", "von aktuellem Ort"], ["firma", "von der Firma"]].forEach(([v, l]) => {
            const o = document.createElement("option");
            o.value = v;
            o.textContent = l;
            anfVon.appendChild(o);
        });
        const syncAnfEnabled = () => {
            anfDur.disabled = !anfCheck.checked;
            anfVon.disabled = !anfCheck.checked;
        };
        anfCheck.addEventListener("change", syncAnfEnabled);
        syncAnfEnabled();
        // Route in Google Maps oeffnen - Startpunkt richtet sich nach der
        // Auswahl daneben. Hinweis: die Google-Maps-URL-API kennt KEINEN
        // Parameter fuer eine geplante Abfahrtszeit (nur origin/destination/
        // travelmode/waypoints/avoid), die Fahrzeit gilt also fuer "jetzt".
        const routeBtn = document.createElement("button");
        routeBtn.type = "button";
        routeBtn.className = "tt-secondary";
        klIconText(routeBtn, "car", "Route");
        routeBtn.title = "Route in Google Maps öffnen (Fahrzeit gilt für die aktuelle Verkehrslage - eine geplante Uhrzeit lässt sich per Maps-Link nicht übergeben)";
        routeBtn.addEventListener("click", () => {
            const dest = document.getElementById("tt_addr").value.trim();
            if (!dest) {
                alert("Bitte zuerst eine Adresse eintragen.");
                return;
            }
            let origin = "";
            if (anfVon.value === "firma") {
                origin = (settings.firmenAdresse || "").trim();
                if (!origin) {
                    alert("Keine Firmenadresse hinterlegt - bitte in den Optionen (Ticket-Termin) eintragen oder Einstellungen importieren.");
                    return;
                }
            }
            let url = "https://www.google.com/maps/dir/?api=1&travelmode=driving" +
                "&destination=" + encodeURIComponent(dest);
            if (origin) {
                url += "&origin=" + encodeURIComponent(origin);
            }
            window.open(url, "_blank");
        });
        anfWrap.appendChild(anfCheck);
        anfWrap.appendChild(anfDur);
        anfWrap.appendChild(anfVon);
        anfWrap.appendChild(routeBtn);
        anfRow.appendChild(anfLabel);
        anfRow.appendChild(anfWrap);
        left.appendChild(anfRow);

        // Teams: Besprechungslink optional (nur Microsoft 365 erzeugt ihn)
        const teamsRow = document.createElement("div");
        teamsRow.className = "tt-row";
        const teamsLabel = document.createElement("label");
        teamsLabel.textContent = "Teams";
        teamsLabel.setAttribute("for", "tt_teams");
        const teamsWrap = document.createElement("div");
        teamsWrap.className = "tt-check";
        const teamsCheck = document.createElement("input");
        teamsCheck.type = "checkbox";
        teamsCheck.id = "tt_teams";
        teamsCheck.checked = true;
        const teamsText = document.createElement("span");
        teamsText.textContent = "Teams-Besprechung erzeugen";
        const teamsHint = document.createElement("span");
        teamsHint.className = "tt-hint";
        teamsHint.textContent = "mit Einwahllink, nur Microsoft 365";
        teamsWrap.appendChild(teamsCheck);
        teamsWrap.appendChild(teamsText);
        teamsWrap.appendChild(teamsHint);
        teamsRow.appendChild(teamsLabel);
        teamsRow.appendChild(teamsWrap);
        left.appendChild(teamsRow);

        const syncAddrRow = () => {
            const vorort = (artSelect.value === "vorort");
            addrRow.style.display = vorort ? "" : "none";
            anfRow.style.display = vorort ? "" : "none";
            teamsRow.style.display = (artSelect.value === "teams") ? "" : "none";
        };
        syncAddrRow();
        artSelect.addEventListener("change", syncAddrRow);

        // Frei/Gebucht "Mit Vorbehalt" (ICS und Microsoft 365 - der
        // Outlook-Web-Link unterstuetzt den Frei/Gebucht-Status nicht)
        const vbRow = document.createElement("div");
        vbRow.className = "tt-row";
        const vbLabel = document.createElement("label");
        vbLabel.textContent = "Vorbehalt";
        vbLabel.setAttribute("for", "tt_vb");
        const vbWrap = document.createElement("div");
        vbWrap.className = "tt-check";
        const vbCheck = document.createElement("input");
        vbCheck.type = "checkbox";
        vbCheck.id = "tt_vb";
        vbCheck.title = "Termin als „Mit Vorbehalt“ anlegen (wirkt bei ICS und Microsoft 365 - in Outlook Web bitte manuell setzen)";
        const vbText = document.createElement("span");
        vbText.textContent = "Mit Vorbehalt anlegen";
        const vbHint = document.createElement("span");
        vbHint.className = "tt-hint";
        vbHint.textContent = "ICS, Microsoft 365";
        vbWrap.appendChild(vbCheck);
        vbWrap.appendChild(vbText);
        vbWrap.appendChild(vbHint);
        vbRow.appendChild(vbLabel);
        vbRow.appendChild(vbWrap);
        left.appendChild(vbRow);

        // Kunden einladen (nur Microsoft 365): Outlook verschickt dann die
        // Einladung an den Ansprechpartner - bewusst standardmaessig AUS,
        // weil eine Einladung nach aussen geht.
        const invRow = document.createElement("div");
        invRow.className = "tt-row";
        invRow.style.display = "none";
        const invLabel = document.createElement("label");
        invLabel.textContent = "Einladung";
        invLabel.setAttribute("for", "tt_inv");
        const invWrap = document.createElement("div");
        invWrap.className = "tt-check";
        const invCheck = document.createElement("input");
        invCheck.type = "checkbox";
        invCheck.id = "tt_inv";
        invCheck.title = "Den Ansprechpartner als Teilnehmer eintragen - Outlook sendet ihm die Einladung (nur Microsoft 365)";
        const invText = document.createElement("span");
        invText.textContent = "Ansprechpartner einladen";
        const invHint = document.createElement("span");
        invHint.className = "tt-hint";
        invHint.textContent = "E-Mail aus dem Formular, nur Microsoft 365";
        invWrap.appendChild(invCheck);
        invWrap.appendChild(invText);
        invWrap.appendChild(invHint);
        invRow.appendChild(invLabel);
        invRow.appendChild(invWrap);
        left.appendChild(invRow);

        // Terminbestaetigung per E-Mail (ohne Kalendereinladung)
        const mailRow = document.createElement("div");
        mailRow.className = "tt-row";
        const mailLabel = document.createElement("label");
        mailLabel.textContent = "Bestätigung";
        mailLabel.setAttribute("for", "tt_mailbest");
        const mailWrap = document.createElement("div");
        mailWrap.className = "tt-check";
        const mailCheck = document.createElement("input");
        mailCheck.type = "checkbox";
        mailCheck.id = "tt_mailbest";
        // Standard: NICHT gesetzt (Mail nach aussen) - nur wenn in den Optionen
        // "standardmaessig gesetzt" aktiv ist
        mailCheck.checked = settings.terminMailStandard === true && !!data.email;
        mailCheck.disabled = !data.email;
        const mailText = document.createElement("span");
        mailText.textContent = data.email ? "Per E-Mail bestätigen" : "Nicht möglich – keine E-Mail-Adresse";
        mailText.title = data.email
            ? "Terminbestätigung an " + data.email + " - Vorlage unter Optionen → Ticket-Termin"
            : "Im Ticket ist keine E-Mail-Adresse des Ansprechpartners hinterlegt";
        const mailWeg = document.createElement("select");
        mailWeg.id = "tt_mailweg";
        mailWeg.style.cssText = "flex:0 0 auto; width:auto;";
        for (const [v, l] of [["mailto", "per Outlook"], ["owa", "per Outlook Web"], ["graph", "direkt senden"]]) {
            const o = document.createElement("option");
            o.value = v;
            o.textContent = l;
            mailWeg.appendChild(o);
        }
        mailWeg.value = settings.terminMailWeg || "mailto";
        mailWrap.appendChild(mailCheck);
        mailWrap.appendChild(mailText);
        mailWrap.appendChild(mailWeg);
        mailRow.appendChild(mailLabel);
        mailRow.appendChild(mailWrap);
        left.appendChild(mailRow);

        // Kopplung (Felix): Teams-Termin -> Ansprechpartner einladen (die
        // Einladung traegt den Teams-Link); Einladung gesetzt -> Bestaetigung
        // aus, sie waere doppelt. Beides bleibt von Hand aenderbar.
        const invCheckEl = invCheck;   // Panel haengt hier noch nicht im DOM - getElementById waere null
        function koppleEinladung() {
            if (invCheckEl.checked) {
                mailCheck.checked = false;
            }
        }
        // Automatisch gesetzt wird nur einmal beim Wechsel auf "Teams" und nur,
        // wenn die Einladung auch moeglich ist (Microsoft 365 verbunden); beim
        // Wechsel auf eine andere Terminart wird es wieder zurueckgenommen.
        let einladungMoeglich = false;
        let teamsGekoppelt = false;
        let einladungAuto = false;
        let mailVorher = false;
        invCheckEl.addEventListener("change", () => {
            einladungAuto = false;
            koppleEinladung();
        });
        function koppleTeams() {
            const soll = artSelect.value === "teams" && einladungMoeglich;
            if (soll && !teamsGekoppelt) {
                teamsGekoppelt = true;
                if (data.email && !invCheckEl.checked) {
                    mailVorher = mailCheck.checked;
                    invCheckEl.checked = true;
                    einladungAuto = true;
                    koppleEinladung();
                }
            } else if (!soll && teamsGekoppelt) {
                teamsGekoppelt = false;
                if (einladungAuto) {
                    einladungAuto = false;
                    invCheckEl.checked = false;
                    mailCheck.checked = mailCheck.checked || mailVorher;
                }
            }
        }
        artSelect.addEventListener("change", koppleTeams);

        // Bestaetigung nach dem Anlegen verschicken; cbText(zusatz) fuer die Abschlussmeldung
        function bestaetigungNachAnlage(d, startDt, durMin, artText, teamsLink, cbText) {
            if (!mailCheck.checked || !d.email) {
                cbText("");
                return;
            }
            let weg = mailWeg.value;
            if (weg === "graph" && !(m365 && m365.scopeMail)) {
                weg = "mailto";
            }
            const kol = calendar.getKollege();
            const techniker = kol
                ? { name: kol.name, phone: kol.phone || "" }
                : { name: (m365 && m365.account && m365.account.name) || "", phone: (settings.m365Rufnummer || "").trim() || calendar.getMePhone() };
            const mail = baueBestaetigung(d, startDt, durMin, artText, techniker, teamsLink);
            sendeBestaetigung(weg, d.email, d.ansprechpartner || d.email, mail, (err) => {
                if (err && weg === "graph") {
                    cbText(" · Bestätigung NICHT gesendet: " + err);
                } else if (err) {
                    cbText(" · Bestätigung: " + err);
                } else {
                    cbText(weg === "graph" ? " · Bestätigung an " + d.email + " gesendet" : " · Bestätigung im Mailprogramm geöffnet");
                }
            });
        }

        // Kollege aus der Kalenderansicht als Teilnehmer (Einladung in dessen
        // Kalender - der Termin selbst entsteht immer im eigenen)
        const kolRow = document.createElement("div");
        kolRow.className = "tt-row";
        kolRow.style.display = "none";
        const kolLabel = document.createElement("label");
        kolLabel.textContent = "Kollege";
        kolLabel.setAttribute("for", "tt_kol_inv");
        const kolWrap = document.createElement("div");
        kolWrap.className = "tt-time-wrap";
        const kolCheck = document.createElement("input");
        kolCheck.type = "checkbox";
        kolCheck.id = "tt_kol_inv";
        kolCheck.checked = true;
        const kolText = document.createElement("span");
        kolText.textContent = "als Teilnehmer einladen";
        kolWrap.appendChild(kolCheck);
        kolWrap.appendChild(kolText);
        kolRow.appendChild(kolLabel);
        kolRow.appendChild(kolWrap);

        // Zielkalender bei schreibbar freigegebenem Kollegenkalender
        const zielRow = document.createElement("div");
        zielRow.className = "tt-row";
        zielRow.style.display = "none";
        const zielLabel = document.createElement("label");
        zielLabel.textContent = "Anlegen in";
        zielLabel.setAttribute("for", "tt_ziel");
        const zielSelect = document.createElement("select");
        zielSelect.id = "tt_ziel";
        zielRow.appendChild(zielLabel);
        zielRow.appendChild(zielSelect);
        left.appendChild(zielRow);
        left.appendChild(kolRow);

        function syncKolRow(kol) {
            const beiKollege = !!(kol && kol.canEdit && zielSelect.value === "kol");
            if (beiKollege) {
                kolText.textContent = "mich selbst als Teilnehmer eintragen (Kopie in meinem Kalender)";
                kolCheck.checked = false;
            } else {
                kolText.textContent = kol ? kol.name + " als Teilnehmer einladen (Einladung in dessen Kalender)" : "als Teilnehmer einladen";
                kolCheck.checked = true;
            }
        }
        zielSelect.addEventListener("change", () => syncKolRow(calendar.getKollege()));

        // Hinweiszeile (Einrichtung/Anmeldung/Fehler) statt alert()
        const note = document.createElement("div");
        note.className = "tt-warn";
        note.style.display = "none";
        panel.appendChild(note);

        function showNote(text, btnLabel, onClick) {
            note.textContent = "";
            note.appendChild(document.createTextNode(text + " "));
            if (btnLabel) {
                const b = document.createElement("button");
                b.type = "button";
                b.className = "tt-secondary";
                b.textContent = btnLabel;
                b.addEventListener("click", () => onClick(b));
                note.appendChild(b);
            }
            note.style.display = "";
            // Der Hinweis macht das Fenster hoeher. Haengt es von oben herab
            // (Knopf "Termin" in der Ticket-Leiste), darf er samt Knopfzeile
            // nicht unter dem Bildrand verschwinden (Meldung 2026-12-08:
            // "passiert nichts") - dann das Fenster nach oben ruecken.
            const pr = panel.getBoundingClientRect();
            if (panel.isConnected && panel.style.top && panel.style.top !== "auto" && pr.bottom > window.innerHeight - 8) {
                panel.style.top = Math.max(8, window.innerHeight - 8 - pr.height) + "px";
            }
        }

        const bar = document.createElement("div");
        bar.className = "tt-bar";

        // Microsoft 365 direkt (Graph): Knopf ist immer da - je nach Stand
        // legt er den Termin an, meldet an oder fuehrt zur Einrichtung.
        const m365Btn = document.createElement("button");
        m365Btn.type = "button";
        m365Btn.className = "tt-primary";
        m365Btn.textContent = "Outlook (Microsoft 365)";
        m365Btn.title = "Termin direkt im eigenen Outlook-Kalender anlegen (ohne Datei, ohne neuen Tab)";
        m365Btn.addEventListener("click", onM365Click);

        const icsBtn = document.createElement("button");
        icsBtn.type = "button";
        icsBtn.className = "tt-secondary";
        icsBtn.textContent = "ICS (Outlook Desktop)";
        icsBtn.addEventListener("click", () => runCreate("ics"));

        const owaBtn = document.createElement("button");
        owaBtn.type = "button";
        owaBtn.className = "tt-secondary";
        owaBtn.textContent = "Outlook Web";
        owaBtn.addEventListener("click", () => runCreate("owa"));

        // Bei stehender M365-Verbindung sind ICS/Outlook Web eingeklappt -
        // als Rueckfall (kein Netz, Stoerung) aber jederzeit erreichbar
        const moreBtn = document.createElement("button");
        moreBtn.type = "button";
        moreBtn.className = "tt-secondary";
        klIconText(moreBtn, "chevron-down", "weitere", 14, true);
        moreBtn.style.display = "none";
        let altShown = true;
        moreBtn.addEventListener("click", () => showAlternatives(!altShown));

        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "tt-secondary";
        closeBtn.textContent = "Abbrechen";
        closeBtn.addEventListener("click", closePanel);

        bar.appendChild(closeBtn);
        bar.appendChild(moreBtn);
        bar.appendChild(icsBtn);
        bar.appendChild(owaBtn);
        bar.appendChild(m365Btn);
        panel.appendChild(bar);

        document.documentElement.appendChild(panel);
        positionPanel(panel, anchor);

        function showAlternatives(show) {
            altShown = show;
            icsBtn.style.display = show ? "" : "none";
            owaBtn.style.display = show ? "" : "none";
            klIconText(moreBtn, show ? "chevron-up" : "chevron-down", show ? "weniger" : "weitere", 14, true);
        }

        const calendar = createCalendarWidget(calEl, {
            onPick: (dt) => {
                document.getElementById("tt_date").value = dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate());
                document.getElementById("tt_time").value = pad(dt.getHours()) + ":" + pad(dt.getMinutes());
            },
            onDuration: (min) => {
                const sel = document.getElementById("tt_dur");
                const hat = Array.from(sel.options).some((o) => o.value === String(min));
                sel.value = hat ? String(min) : "__custom";
                if (!hat) {
                    document.getElementById("tt_dur_frei").value = String(min);
                }
                sel.dispatchEvent(new Event("change"));
            },
            // nachgeladen = die Kollegenliste kam erst nach der Auswahl: was
            // hier schon eingestellt ist, bleibt stehen
            onKollege: (kol, nachgeladen) => {
                const hatteZiel = zielSelect.options.length > 0;
                const kann = !!(kol && kol.canEdit);
                if (nachgeladen && kann === hatteZiel) {
                    return;
                }
                const eingeladen = kolCheck.checked;
                kolRow.style.display = kol ? "" : "none";
                zielSelect.textContent = "";
                if (kol && kol.canEdit) {
                    const o1 = document.createElement("option");
                    o1.value = "kol";
                    o1.textContent = "Kalender von " + kol.name;
                    const o2 = document.createElement("option");
                    o2.value = "me";
                    o2.textContent = "meinem Kalender (" + kol.name + " einladen)";
                    zielSelect.appendChild(o1);
                    zielSelect.appendChild(o2);
                    zielSelect.value = nachgeladen ? "me" : "kol";
                    zielRow.style.display = "";
                } else {
                    zielRow.style.display = "none";
                }
                syncKolRow(kol);
                if (nachgeladen && !hatteZiel) {
                    kolCheck.checked = eingeladen;
                }
            }
        });

        // Gespeicherten Termin zu diesem Ticket anzeigen (asynchron - das
        // Panel steht dann schon)
        loadTermin(data.ticketNr, (rec) => {
            if (!rec || !rec.id) {
                return;
            }
            gespeichert = rec;
            const startDt = parseGraphLocal(rec.start);
            bestehend.textContent = "";
            bestehend.appendChild(document.createTextNode("📅 Outlook-Termin zu diesem Ticket: " +
                (startDt ? fmtTerminKurz(startDt, rec.durMin) : "?") + (rec.owner ? " · im Kalender von " + (rec.techniker || rec.owner) : "") + (rec.attendees ? " · mit Einladung" : "") + " "));
            const mk = (label, title, fn) => {
                const b = document.createElement("button");
                b.type = "button";
                b.className = "tt-secondary";
                b.textContent = label;
                b.title = title;
                b.addEventListener("click", () => fn(b));
                bestehend.appendChild(b);
            };
            mk("Verschieben", "Termin auf die links gewählte Zeit verschieben", verschiebeTermin);
            mk("Absagen", "Termin in Outlook absagen bzw. löschen", sageTerminAb);
            if (rec.webLink) {
                mk("Im Kalender öffnen", "", () => window.open(rec.webLink, "_blank"));
            }
            bestehend.style.display = "";
            if (startDt) {
                document.getElementById("tt_date").value = startDt.getFullYear() + "-" + pad(startDt.getMonth() + 1) + "-" + pad(startDt.getDate());
                document.getElementById("tt_time").value = pad(startDt.getHours()) + ":" + pad(startDt.getMinutes());
                if (rec.durMin) {
                    const sel = document.getElementById("tt_dur");
                    const hat = Array.from(sel.options).some((o) => o.value === String(rec.durMin));
                    sel.value = hat ? String(rec.durMin) : "__custom";
                    if (!hat) {
                        document.getElementById("tt_dur_frei").value = String(rec.durMin);
                    }
                    sel.dispatchEvent(new Event("change"));
                }
            }
            calendar.setOwnIds([rec.id, rec.anfahrtId]);
            if (rec.owner) {
                calendar.selectKollege(rec.owner);
            }
        });

        // Datum/Zeit/Dauer aus dem Formular (null + Meldung bei Luecken)
        function leseZeit() {
            const dateVal = document.getElementById("tt_date").value;
            const timeVal = document.getElementById("tt_time").value;
            if (!dateVal || !timeVal) {
                showNote("Bitte Datum und Uhrzeit angeben.", "", null);
                return null;
            }
            const [y, mo, da] = dateVal.split("-").map(Number);
            const [h, mi] = timeVal.split(":").map(Number);
            const durWahl = document.getElementById("tt_dur").value;
            const durMin = durWahl === "__custom"
                ? (Number(document.getElementById("tt_dur_frei").value) || 60)
                : (Number(durWahl) || 60);
            return { startDt: new Date(y, mo - 1, da, h, mi, 0), durMin: durMin };
        }

        // Abschluss-Ansicht: Formular weg, Meldung + Kalenderlink + Schliessen
        function zeigeFertig(text, webLink) {
            body.style.display = "none";
            note.style.display = "none";
            bestehend.style.display = "none";
            bar.textContent = "";
            const ok = document.createElement("div");
            ok.className = "tt-ok";
            ok.textContent = text;
            panel.insertBefore(ok, bar);
            if (webLink) {
                const lb = document.createElement("button");
                lb.type = "button";
                lb.className = "tt-primary";
                lb.textContent = "Im Kalender öffnen";
                lb.addEventListener("click", () => window.open(webLink, "_blank"));
                bar.appendChild(lb);
            }
            const cb2 = document.createElement("button");
            cb2.type = "button";
            cb2.className = "tt-secondary";
            cb2.textContent = "Schließen";
            cb2.addEventListener("click", closePanel);
            bar.appendChild(cb2);
            positionPanel(panel, anchor);
        }

        function sendeM365(msg, cb3) {
            try {
                chrome.runtime.sendMessage(msg, (res) => {
                    const err = chrome.runtime.lastError
                        ? chrome.runtime.lastError.message
                        : (res && res.ok ? "" : ((res && res.error) || "keine Antwort"));
                    cb3(err, res || {});
                });
            } catch (err) {
                console.warn("Ticket-Termin: Erweiterung nicht erreichbar:", err);
                cb3("Die Erweiterung wurde aktualisiert - bitte die Seite neu laden (F5).", {});
            }
        }

        // Abschluss erst zeigen, wenn klar ist, ob der Ticket-Eintrag steht
        // (eintrag = Zusage von addEntryText/setStatusTerminVereinbart)
        function fertigNachEintrag(eintrag, text, webLink) {
            eintrag.then((fehlt) => {
                if (fehlt && !panel.isConnected) {
                    alert(text + "\n\n" + fehlt + ".");
                    return;
                }
                zeigeFertig(text + (fehlt ? " · " + fehlt + "." : ""), webLink);
            });
        }

        function verschiebeTermin(btn) {
            const z = leseZeit();
            if (!z || !gespeichert) {
                return;
            }
            const rec = gespeichert;
            const endDt = new Date(z.startDt.getTime() + z.durMin * 60000);
            const tz = localTz();
            btn.disabled = true;
            btn.textContent = "Wird verschoben…";
            sendeM365({ type: "m365UpdateEvent", owner: rec.owner || "", id: rec.id, start: toGraphLocal(z.startDt), end: toGraphLocal(endDt), timeZone: tz }, (err, res) => {
                if (err) {
                    btn.disabled = false;
                    btn.textContent = "Verschieben";
                    showNote("Verschieben fehlgeschlagen: " + err, "", null);
                    return;
                }
                const fertig = (zusatz) => {
                    rec.start = toGraphLocal(z.startDt);
                    rec.durMin = z.durMin;
                    rec.webLink = res.webLink || rec.webLink;
                    saveTermin(d0.ticketNr, rec);
                    const text = fillTerminTpl(settings.terminVerschobenText || DEFAULTS.terminVerschobenText, z.startDt, z.durMin);
                    fertigNachEintrag(text ? addEntryText(ziel, text) : Promise.resolve(""),
                        "Termin verschoben auf " + fmtTerminKurz(z.startDt, z.durMin) + "." + zusatz, rec.webLink);
                };
                if (rec.anfahrtId && rec.anfMin > 0) {
                    const aStart = new Date(z.startDt.getTime() - rec.anfMin * 60000);
                    sendeM365({ type: "m365UpdateEvent", owner: rec.owner || "", id: rec.anfahrtId, start: toGraphLocal(aStart), end: toGraphLocal(z.startDt), timeZone: tz }, (e2) => {
                        if (e2) {
                            console.warn("Ticket-Termin: Anfahrt-Termin nicht verschoben: " + e2);
                        }
                        fertig(e2 ? " Anfahrt-Termin NICHT verschoben: " + e2 : "");
                    });
                } else {
                    fertig("");
                }
            });
        }

        function sageTerminAb(btn) {
            if (!gespeichert) {
                return;
            }
            const rec = gespeichert;
            if (!confirm("Outlook-Termin zu Ticket " + (d0.ticketNr || "") + " absagen?" +
                (rec.attendees ? "\n\nEingeladene Teilnehmer erhalten eine Absage per E-Mail." : ""))) {
                return;
            }
            btn.disabled = true;
            btn.textContent = "Wird abgesagt…";
            const abbruch = (text) => {
                btn.disabled = false;
                btn.textContent = "Absagen";
                showNote("Absagen fehlgeschlagen: " + text, "", null);
            };
            const haupttermin = () => {
                sendeM365({ type: "m365DeleteEvent", owner: rec.owner || "", id: rec.id, cancel: rec.attendees === true, comment: "Termin abgesagt." }, (err) => {
                    if (err) {
                        abbruch(err);
                        return;
                    }
                    saveTermin(d0.ticketNr, null);
                    gespeichert = null;
                    const text = (settings.terminAbgesagtText || "").trim();
                    fertigNachEintrag(text ? addEntryText(ziel, text) : Promise.resolve(""), "Termin abgesagt.", "");
                });
            };
            if (!rec.anfahrtId) {
                haupttermin();
                return;
            }
            // Zuerst die Anfahrt: misslingt das, ist noch nichts abgesagt und
            // ein weiterer Versuch moeglich. Umgekehrt bliebe sie unbemerkt im
            // Kalender stehen.
            sendeM365({ type: "m365DeleteEvent", owner: rec.owner || "", id: rec.anfahrtId, cancel: false }, (err) => {
                if (err) {
                    abbruch("Der Anfahrt-Termin ließ sich nicht löschen (" + err + "). Der Termin besteht noch.");
                    return;
                }
                rec.anfahrtId = "";
                rec.anfMin = 0;
                saveTermin(d0.ticketNr, rec);
                haupttermin();
            });
        }
        const d0 = { ticketNr: data.ticketNr };

        let m365 = null;
        function applyM365State(st) {
            m365 = st;
            const ready = !!(st && st.ok && st.identity && st.configured && st.permission && st.connected);
            invRow.style.display = ready ? "" : "none";
            einladungMoeglich = ready;
            koppleTeams();
            m365Btn.title = ready && st.account && st.account.upn
                ? "Termin direkt im eigenen Kalender anlegen - Konto: " + st.account.upn
                : "Termin direkt im eigenen Outlook-Kalender anlegen (Microsoft 365)";
            moreBtn.style.display = ready ? "" : "none";
            showAlternatives(!ready);
            const graphOpt = Array.from(mailWeg.options).find((o) => o.value === "graph");
            if (graphOpt) {
                const direkt = !!(ready && st.scopeMail);
                graphOpt.disabled = !direkt;
                graphOpt.textContent = direkt ? "direkt senden" : "direkt senden (nicht freigegeben)";
                // Ist der direkte Versand moeglich, ist er auch vorbelegt -
                // Outlook/Outlook Web bleiben als bewusste Wahl im Dropdown
                if (direkt) {
                    mailWeg.value = "graph";
                } else if (mailWeg.value === "graph") {
                    mailWeg.value = (settings.terminMailWeg && settings.terminMailWeg !== "graph") ? settings.terminMailWeg : "mailto";
                }
            }
            if (ready) {
                panel.classList.add("tt-wide");
                calendar.enable();
            } else {
                panel.classList.remove("tt-wide");
                calendar.disable();
            }
            positionPanel(panel, anchor);
            // Nicht bereit: gleich beim Oeffnen sagen, was fehlt - nicht erst
            // nach dem Klick auf "Outlook (Microsoft 365)"
            if (!ready) {
                m365Hinweis();
            }
        }

        function statusKern(st) {
            return st && st.ok
                ? [st.identity, st.configured, st.permission, st.connected, st.account && st.account.upn].join("|")
                : "";
        }
        function refreshM365State(done) {
            const vorher = statusKern(m365);
            ladeM365Status((st) => {
                // Nur neu aufbauen, wenn sich etwas geaendert hat - sonst
                // wuerde der Kalender bei jedem Bestaetigen neu laden
                if (statusKern(st) !== vorher || !m365) {
                    applyM365State(st);
                }
                if (done) {
                    done();
                }
            });
        }
        if (m365StatusCache) {
            applyM365State(m365StatusCache);   // sofort, noch vor dem ersten Zeichnen
        }
        refreshM365State();

        function openOptionsM365() {
            chrome.runtime.sendMessage({ type: "m365OpenOptions", anchor: "m365" });
        }

        // Zeigt, was fuer "Outlook (Microsoft 365)" noch fehlt.
        // true = Hinweis steht, Anlegen geht so nicht.
        function m365Hinweis() {
            if (!m365 || !m365.ok) {
                // kein Stand vom Hintergrund-Dienst - meist wurde die
                // Erweiterung aktualisiert, waehrend diese Seite offen war
                showNote("Die Erweiterung antwortet gerade nicht (z. B. nach einem Update). Bitte die Seite neu laden (F5) - bis dahin ICS oder Outlook Web verwenden.", "", null);
                showAlternatives(true);
                return true;
            }
            if (!m365.identity) {
                showNote("Microsoft 365 direkt steht in diesem Browser nicht zur Verfügung. Bitte ICS oder Outlook Web verwenden.", "", null);
                showAlternatives(true);
                return true;
            }
            if (!m365.configured) {
                showNote("Microsoft 365 ist noch nicht eingerichtet: Bitte die aktuellen Einstellungen importieren (Optionen → Sicherung → Importieren) und danach unter „Microsoft 365“ auf „Verbinden“ klicken.",
                    "Optionen öffnen", openOptionsM365);
                return true;
            }
            if (!m365.permission) {
                showNote("Der Zugriff auf Microsoft 365 wurde noch nicht erteilt - das geht nur auf der Optionen-Seite: dort unter „Microsoft 365“ auf „Verbinden“ klicken.",
                    "Optionen öffnen", openOptionsM365);
                return true;
            }
            if (!m365.connected) {
                showNote("Noch nicht bei Microsoft 365 angemeldet - die Anmeldung nutzt das Firmenkonto aus dem Browser.", "Jetzt anmelden", (b) => {
                    b.disabled = true;
                    b.textContent = "Anmeldung läuft…";
                    chrome.runtime.sendMessage({ type: "m365Login" }, (res) => {
                        const err = chrome.runtime.lastError
                            ? chrome.runtime.lastError.message
                            : (res && res.ok ? "" : ((res && res.error) || "keine Antwort"));
                        if (err) {
                            showNote("Anmeldung fehlgeschlagen: " + err, "Optionen öffnen", openOptionsM365);
                            return;
                        }
                        refreshM365State(() => {
                            const upn = res.account && res.account.upn ? res.account.upn : "";
                            showNote("Angemeldet" + (upn ? " als " + upn : "") + " - der Kalender ist jetzt sichtbar, „Outlook (Microsoft 365)“ legt den Termin an.", "", null);
                        });
                    });
                });
                return true;
            }
            return false;
        }

        function onM365Click() {
            if (m365Hinweis()) {
                return;
            }
            note.style.display = "none";
            if (gespeichert && !confirm("Zu diesem Ticket gibt es bereits einen Outlook-Termin (" +
                (parseGraphLocal(gespeichert.start) ? fmtTerminKurz(parseGraphLocal(gespeichert.start), gespeichert.durMin) : "?") +
                "). Trotzdem einen weiteren anlegen?\n\nDas Ticket merkt sich nur den neuesten: Der bisherige bleibt im Kalender, lässt sich danach aber nur noch dort ändern oder absagen.\n\nZum Ändern stattdessen „Verschieben“ oder „Absagen“ oben im Fenster nutzen.")) {
                return;
            }
            runCreate("m365");
        }

        function runCreate(mode) {
            const d = {
                kunde: document.getElementById("tt_kunde").value.trim(),
                kundeName: data.kundeName,
                kundeNr: data.kundeNr,
                ticketNr: document.getElementById("tt_ticketnr").value.trim(),
                bezeichnung: document.getElementById("tt_bezeichnung").value.trim(),
                ansprechpartner: document.getElementById("tt_ap").value.trim(),
                telefon: document.getElementById("tt_tel").value.trim(),
                email: document.getElementById("tt_mail").value.trim()
            };
            const dateVal = document.getElementById("tt_date").value;
            const timeVal = document.getElementById("tt_time").value;
            if (!dateVal || !timeVal) {
                alert("Bitte Datum und Uhrzeit angeben.");
                return;
            }
            const [y, mo, da] = dateVal.split("-").map(Number);
            const [h, mi] = timeVal.split(":").map(Number);
            const startDt = new Date(y, mo - 1, da, h, mi, 0);
            const durWahl = document.getElementById("tt_dur").value;
            const durMin = durWahl === "__custom"
                ? (Number(document.getElementById("tt_dur_frei").value) || 60)
                : (Number(durWahl) || 60);
            if (durMin < 1) {
                alert("Bitte eine Dauer in Minuten angeben.");
                return;
            }
            const endDt = new Date(startDt.getTime() + durMin * 60000);

            const subject = fillTemplate(settings.subjectTemplate || DEFAULTS.subjectTemplate, d);
            const body = fillTemplate(settings.bodyTemplate || DEFAULTS.bodyTemplate, d);

            // Terminart -> Ort-Feld: Vor Ort = Kundenadresse, sonst Art als Marker
            const art = document.getElementById("tt_art").value;
            const artText = (TERMINARTEN.find((a) => a.value === art) || {}).label || "";
            let ort = "";
            if (art === "vorort") {
                ort = document.getElementById("tt_addr").value.trim();
            } else if (art === "teams") {
                ort = "Microsoft Teams";
            } else if (art === "telefon") {
                ort = "Telefon";
            } else if (art === "fernwartung") {
                ort = "Fernwartung";
            }

            const vorbehalt = document.getElementById("tt_vb").checked;

            // Anfahrt-Termin (nur "Vor Ort"): liegt direkt vor dem Haupttermin
            let anfahrt = null;
            if (art === "vorort" && document.getElementById("tt_anf").checked) {
                const anfMin = Number(document.getElementById("tt_anf_dur").value) || 0;
                if (anfMin > 0) {
                    const von = document.getElementById("tt_anf_von").value;
                    const firma = (settings.firmenAdresse || "").trim();
                    if (von === "firma" && !firma) {
                        alert("Keine Firmenadresse hinterlegt - bitte in den Optionen (Ticket-Termin) eintragen oder Einstellungen importieren.");
                        return;
                    }
                    const vonText = (von === "firma") ? "Firma (" + firma + ")" : "aktueller Standort";
                    anfahrt = {
                        subject: "Anfahrt: " + (d.kunde || "Termin") + (d.ticketNr ? " (" + d.ticketNr + ")" : ""),
                        body: "Anfahrt zum Vor-Ort-Termin" + (d.ticketNr ? " " + d.ticketNr : "") +
                            "\nVon: " + vonText +
                            (ort ? "\nZiel: " + ort : ""),
                        start: new Date(startDt.getTime() - anfMin * 60000),
                        end: startDt,
                        ort: ort
                    };
                }
            }

            if (mode === "m365") {
                // Direkt in den eigenen Kalender (Graph, ueber den Hintergrund-
                // Dienst). Anfahrt = zweites Event; Teams-Link kommt zurueck
                // und wandert in den Ticket-Eintrag; IDs werden je Ticket
                // gemerkt (Verschieben/Absagen).
                const tz = localTz();
                const attendees = [];
                if (document.getElementById("tt_inv").checked && d.email) {
                    attendees.push({ address: d.email, name: d.ansprechpartner || d.email });
                }
                const kol = calendar.getKollege();
                const beiKollege = !!(kol && kol.canEdit && document.getElementById("tt_ziel").value === "kol");
                const owner = beiKollege ? kol.mail : "";
                if (kol && document.getElementById("tt_kol_inv").checked) {
                    if (beiKollege) {
                        const me = m365 && m365.account && m365.account.upn ? m365.account.upn : "";
                        if (me) {
                            attendees.push({ address: me, name: (m365.account.name || me) });
                        }
                    } else {
                        attendees.push({ address: kol.mail, name: kol.name });
                    }
                }
                const kategorie = String(settings.m365Kategorie || "").trim();
                const erinnerung = Number(settings.m365ErinnerungMin);
                const basis = {
                    owner: owner,
                    timeZone: tz,
                    tentative: vorbehalt,
                    categories: kategorie ? [kategorie] : [],
                    reminderMin: Number.isFinite(erinnerung) && erinnerung >= 0 ? erinnerung : 15
                };
                const ev = Object.assign({
                    subject: subject,
                    body: body,
                    start: toGraphLocal(startDt),
                    end: toGraphLocal(endDt),
                    location: ort,
                    teams: art === "teams" && document.getElementById("tt_teams").checked,
                    attendees: attendees
                }, basis);
                const buttons = Array.from(bar.querySelectorAll("button"));
                buttons.forEach((b) => { b.disabled = true; });
                m365Btn.textContent = "Wird angelegt…";
                sendeM365({ type: "m365CreateEvent", event: ev }, (err, res) => {
                    if (err) {
                        buttons.forEach((b) => { b.disabled = false; });
                        m365Btn.textContent = "Outlook (Microsoft 365)";
                        if (res && res.reauth) {
                            showNote("Die Anmeldung bei Microsoft 365 ist abgelaufen - der Termin wurde NICHT angelegt.", "Jetzt anmelden", (b) => {
                                b.disabled = true;
                                b.textContent = "Anmeldung läuft…";
                                sendeM365({ type: "m365Reauth" }, (e3) => {
                                    if (e3) {
                                        showNote("Anmeldung fehlgeschlagen: " + e3, "Optionen öffnen", openOptionsM365);
                                        return;
                                    }
                                    refreshM365State(() => {
                                        showNote("Wieder angemeldet - jetzt bitte „Outlook (Microsoft 365)“ erneut klicken.", "", null);
                                    });
                                });
                            });
                            showAlternatives(true);
                            return;
                        }
                        showNote("Termin konnte nicht in Outlook angelegt werden: " + err +
                            (owner ? " - Tipp: unter „Anlegen in“ auf den eigenen Kalender wechseln (Einladung an " + kol.name + ")." : " - alternativ ICS oder Outlook Web verwenden."), "", null);
                        showAlternatives(true);
                        return;
                    }
                    console.info("Ticket-Termin: Termin über Microsoft 365 angelegt" + (res.webLink ? " (" + res.webLink + ")" : "") + ".");
                    const rec = {
                        id: res.id || "",
                        anfahrtId: "",
                        anfMin: anfahrt ? Math.round((startDt.getTime() - anfahrt.start.getTime()) / 60000) : 0,
                        start: toGraphLocal(startDt),
                        durMin: durMin,
                        subject: subject,
                        webLink: res.webLink || "",
                        attendees: attendees.length > 0,
                        owner: owner,
                        techniker: kol ? kol.name : "",
                        created: Date.now()
                    };
                    const abschluss = (zusatz) => {
                        saveTermin(d.ticketNr, rec);
                        const mitEintrag = settings.autoStatus !== false;
                        const eintrag = mitEintrag
                            ? setStatusTerminVereinbart(ziel, startDt, artText, durMin, res.joinUrl || "", kol ? kol.name : "")
                            : Promise.resolve("");
                        bestaetigungNachAnlage(d, startDt, durMin, artText, res.joinUrl || "", (mailZusatz) => {
                            fertigNachEintrag(eintrag, "Termin angelegt: " + fmtTerminKurz(startDt, durMin) +
                                (owner ? " im Kalender von " + kol.name : "") +
                                (attendees.length > 0 ? " · Einladung an " + attendees.map((a) => a.name).join(", ") : "") +
                                (res.joinUrl ? " · Teams-Link " + (mitEintrag ? "für den Ticket-Eintrag" : "im Kalendertermin") : "") + zusatz + mailZusatz, rec.webLink);
                        });
                    };
                    if (anfahrt) {
                        const anfEv = Object.assign({
                            subject: anfahrt.subject,
                            body: anfahrt.body,
                            start: toGraphLocal(anfahrt.start),
                            end: toGraphLocal(anfahrt.end),
                            location: anfahrt.ort,
                            teams: false,
                            attendees: []
                        }, basis);
                        sendeM365({ type: "m365CreateEvent", event: anfEv }, (e2, r2) => {
                            if (e2) {
                                abschluss(" · Anfahrt-Termin NICHT angelegt: " + e2);
                                return;
                            }
                            rec.anfahrtId = r2.id || "";
                            abschluss(" · Anfahrt " + rec.anfMin + " Min");
                        });
                    } else {
                        abschluss("");
                    }
                });
                return; // Panel bleibt bis zur Antwort offen
            }

            const statusEintrag = () => (settings.autoStatus !== false
                ? setStatusTerminVereinbart(ziel, startDt, artText, durMin)
                : Promise.resolve(""));
            const eintragMelden = (eintrag) => {
                eintrag.then((fehlt) => {
                    if (!fehlt) {
                        return;
                    }
                    if (panel.isConnected) {
                        showNote(fehlt + ".", "", null);
                    } else {
                        alert(fehlt + ".");
                    }
                });
            };

            if (mode === "ics") {
                downloadIcs(subject, body, startDt, endDt, d.ticketNr, ort, vorbehalt);
                if (anfahrt) {
                    // zweiter Download leicht verzoegert (Browser fragt ggf.
                    // einmalig "mehrere Downloads erlauben")
                    setTimeout(() => {
                        downloadIcs(anfahrt.subject, anfahrt.body, anfahrt.start, anfahrt.end, d.ticketNr, anfahrt.ort, vorbehalt, "Anfahrt");
                    }, 300);
                }
            } else {
                openOutlookWeb(subject, body, startDt, endDt, ort);
                if (anfahrt) {
                    // Popup-Blocker erlauben nur ein Fenster pro Klick - der
                    // Anfahrt-Termin braucht daher einen zweiten Klick
                    eintragMelden(statusEintrag());
                    head.textContent = "Anfahrt-Termin öffnen";
                    bar.textContent = "";
                    const anfBtn = document.createElement("button");
                    anfBtn.type = "button";
                    anfBtn.className = "tt-primary";
                    klIconText(anfBtn, "car", "Anfahrt in Outlook Web öffnen");
                    const doneBtn = document.createElement("button");
                    doneBtn.type = "button";
                    doneBtn.className = "tt-secondary";
                    doneBtn.textContent = "Ohne Anfahrt schließen";
                    doneBtn.addEventListener("click", closePanel);
                    // Die Bestaetigung braucht ebenfalls einen eigenen Klick
                    let mailOffen = mailCheck.checked && !!d.email;
                    let anfOffen = true;
                    const wennAllesErledigt = () => {
                        if (!mailOffen && !anfOffen) {
                            closePanel();
                        } else {
                            doneBtn.textContent = "Schließen";
                        }
                    };
                    anfBtn.addEventListener("click", () => {
                        openOutlookWeb(anfahrt.subject, anfahrt.body, anfahrt.start, anfahrt.end, anfahrt.ort);
                        anfOffen = false;
                        anfBtn.disabled = true;
                        wennAllesErledigt();
                    });
                    bar.appendChild(anfBtn);
                    if (mailOffen) {
                        const mailBtn = document.createElement("button");
                        mailBtn.type = "button";
                        mailBtn.className = "tt-primary";
                        mailBtn.textContent = "Bestätigung an den Ansprechpartner";
                        mailBtn.addEventListener("click", () => {
                            mailBtn.disabled = true;
                            bestaetigungNachAnlage(d, startDt, durMin, artText, "", (mailZusatz) => {
                                if (mailZusatz && /NICHT|Popup/.test(mailZusatz)) {
                                    mailBtn.disabled = false;
                                    showNote(mailZusatz.replace(/^ · /, ""), "", null);
                                    return;
                                }
                                mailOffen = false;
                                wennAllesErledigt();
                            });
                        });
                        bar.appendChild(mailBtn);
                    }
                    bar.appendChild(doneBtn);
                    return; // Panel bleibt fuer den zweiten Schritt offen
                }
            }
            eintragMelden(statusEintrag());
            // Bestaetigung auch ohne Microsoft 365 (mailto / Outlook Web / direkt)
            bestaetigungNachAnlage(d, startDt, durMin, artText, "", (mailZusatz) => {
                if (mailZusatz && /NICHT|Popup/.test(mailZusatz)) {
                    showNote("Termin erstellt." + mailZusatz, "", null);
                    return;
                }
                closePanel();
            });
        }
    }

    // ---------------------------------------------------------- Init

    // Modul-Schalter (Optionen -> "Module"): live zu-/abschaltbar
    let moduleEnabled = true;

    function removeTerminUi() {
        document.querySelectorAll(".__tt_tbtn, .__tt_wait_badge, .__tt_list_dot, .__tt_list_badge, .__tt_list_age, .__tt_bew_btn").forEach((el) => el.remove());
        ["__tt_btn", "__tt_panel", "__tt_route_panel", "__tt_makro_panel", "__tt_bew_panel"].forEach((id) => {
            const el = document.getElementById(id);
            if (el) {
                el.remove();
            }
        });
    }

    function init() {
        ladeM365Status();
        // Der MAIN-world-Hook hat die GraphQL-Antworten meist schon gesehen,
        // bevor dieses Script lief - gepufferte Antworten nachfordern
        try {
            window.postMessage({ source: "klToolbox-ticket-replay" }, location.origin);
        } catch (err) {
            console.info("[klToolbox] Wiederholung nicht anforderbar", err);
        }
        chrome.storage.local.get({ modTicket: true }, (items) => {
            moduleEnabled = items.modTicket !== false;
            if (moduleEnabled) {
                ensureButtons();
                waitTick();
            } else {
                // Falls der Observer vor dem Storage-Read schon gerendert hat
                removeTerminUi();
            }
        });
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === "local" && (changes.m365Auth || changes.m365Tenant || changes.m365ClientId)) {
                ladeM365Status();
            }
            if (area === "local" && changes.modTicket) {
                moduleEnabled = changes.modTicket.newValue !== false;
                if (moduleEnabled) {
                    ensureButtons();
                    waitTick();
                } else {
                    removeTerminUi();
                }
            }
        });
        // SPA: Toolbar entsteht dynamisch -> Button/Badge nachruesten
        // Toolbar-Buttons gebuendelt nachziehen statt bei JEDER DOM-Aenderung -
        // beim Rendern des Grids kommen Hunderte Aenderungen pro Sekunde.
        let buttonsTimer = null;
        const obs = new MutationObserver(() => {
            if (!moduleEnabled) {
                return;
            }
            if (buttonsTimer === null) {
                buttonsTimer = setTimeout(() => {
                    buttonsTimer = null;
                    ensureButtons();
                }, 250);
            }
            scheduleWaitBadge();
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
        // Anzeige minuetlich auffrischen (relevant fuer Prio-Hoch-Ampel)
        setInterval(() => {
            if (moduleEnabled) {
                renderWaitBadge();
                ensureListDots();
            }
        }, 60000);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
