// Version
// version = "1.22.0"  (Modul Ticket-Extras, klToolbox)
// datum   = "2026-12-22"
// autor   = "FK"
//
// Content-Script: Zusatzfunktionen im Ticketsystem, jede einzeln schaltbar
// (Optionen -> Ticketsystem-Funktionen einzeln):
//   ftTastatur    - Tastatur in der Ticketliste (j/k, Enter) und im Ticket
//                   (t Termin, n Nicht erreicht, m Makros, ? Uebersicht)
//   ftFilterChips - Filter-Chips ueber der Ticketliste (nutzen die Daten der
//                   Wartezeit-Anzeige aus content-termin.js)
//   ftRoulette    - Ticket-Roulette in der Ticketliste: lost ein Ticket ohne
//                   Bearbeiter aus (Animation, Konfetti, Ergebniskarte)
//   ftTeilen      - Knopf "Teilen" im Ticket (Toolbar) und im Projekt-Dialog
//                   (neben "Speichern"): Link kopieren, Link mit Titel
//                   kopieren, per E-Mail senden
//   ftDu          - Merkknopf "Du"/"Sie" neben dem Ansprechpartner im Ticket
//                   (Liste klDuListe aus content-vorlagen.js; die Anrede im
//                   Mail-Fenster nutzt sie)
//   ftCockpit     - Zeile unter dem Ansprechpartner: Geraet und Monitoring-
//                   Fehler des Kunden (nur mit eingerichteter Monitoring-API)
//   ftTicketLeisteV2 - neue Ticket-Leiste (Design-Handoff 2026-12-04): Systeme
//                   des Kunden als Chips mit Zustand, Aktionen daneben,
//                   bei wenig Platz kompakt. Standard an (seit 3.65.0); aus = alte Leiste.
//                   Seit 3.64.0 eine Zeile ueber die volle Breite: Ticketalter
//                   links, Blaettern des Ticketsystems rechts.
//   ftAuslastung  - Knopf "Zuweisen" in der Ticket-Leiste: oeffnet das Fenster
//                   "Bearbeiter zuweisen" mit der Auslastung der Kollegen
//                   (content-auslastung.js). Standard an (seit 3.65.0).
// Ausserdem beantwortet es die Popup-Anfrage "ticketKontext" (Kunde und
// Ticketnummer der offenen Ticketansicht).
//
// Verifiziert am 2026-11-11 im Ticketsystem: Die Liste ist ein DHTMLX-Grid
// (.gridbox, Zeilen in .objbox table.obj); ein Klick markiert die Zeile
// (Klasse rowselected), ein Doppelklick oeffnet das Ticket.

(function () {
    "use strict";

    if (window !== window.top) {
        return;
    }

    const DEFAULTS = {
        modTicket: true,
        // Kuerzel bewusst standardmaessig AUS: einzelne Tasten loesen Aktionen
        // aus - das soll jeder selbst einschalten. Chips sind unaufdringlich.
        ftTastatur: false,
        ftFilterChips: true,
        ftTeilen: true,
        ftRoulette: true,
        ftDu: true,
        ftCockpit: true,
        ftTicketLeisteV2: true,
        ftAuslastung: true,
        // nur zum Mitbekommen von Aenderungen (Knopf neu zeichnen)
        duKontakte: [],
        // Topf: nur Tickets ohne Bearbeiter (Standard, Vorgabe Felix 2026-11-30);
        // ausgeschaltet = alle Tickets, die in der Liste stehen
        ftRouletteNurFrei: true,
        // Ticketlink-Vorlage (%TICKETNR%) - kommt per Settings-Import
        linkTemplate: ""
    };
    let settings = Object.assign({}, DEFAULTS);

    // ---------------------------------------------------------- Helfer

    function isVisible(el) {
        if (!el) {
            return false;
        }
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
    }

    function aktiv(schalter) {
        return settings.modTicket !== false && settings[schalter] === true;
    }

    // Ticketansicht offen? (Toolbar der Vollbild-Ansicht)
    function ticketToolbar() {
        const tb = klTicketRoot().querySelector(".ap-toolbar--fullscreen-at-top");
        if (!tb || !isVisible(tb)) {
            return null;
        }
        // Nur geparkte Ticketfenster (reine Titelzeile, ca. 30 px): kein
        // offenes Ticket, auch wenn ihre Leiste noch im Dokument steht
        const win = tb.closest(".dhtmlx_window_active, .dhtmlx_window_inactive");
        return (win && win.getBoundingClientRect().height < 80) ? null : tb;
    }

    // Das Ticket-Grid: das sichtbare Grid, das Wartezeit-Anzeigen traegt
    function ticketGrid() {
        for (const g of document.querySelectorAll(".gridbox")) {
            if (isVisible(g) && g.querySelector(".__tt_list_age")) {
                return g;
            }
        }
        return null;
    }

    function gridRows(grid) {
        return Array.from(grid.querySelectorAll(".objbox table.obj tbody tr"))
            .filter((tr) => tr.children.length > 1 && tr.children[0].tagName === "TD" &&
                !tr.classList.contains("__klt_hidden"));
    }

    function maus(el, typ) {
        el.dispatchEvent(new MouseEvent(typ, { bubbles: true, cancelable: true, view: window }));
    }

    // ---------------------------------------------------------- Kontext fuers Popup

    // Kunde: <strong>12345 - Muster GmbH</strong>; Ticketnummer aus dem
    // Fenstertitel "Ticket #123456 - ..." (wie content-termin.js)
    function ticketKontext() {
        if (!ticketToolbar()) {
            return null;
        }
        const out = { kundennr: "", kunde: "", ticketnr: "" };
        for (const s of klTicketRoot().querySelectorAll("strong")) {
            const m = (s.textContent || "").trim().match(/^(\d{3,8})\s*-\s*(.{2,})$/);
            if (m && isVisible(s)) {
                out.kundennr = m[1];
                out.kunde = m[2].trim();
                break;
            }
        }
        for (const el of klTicketRoot().querySelectorAll("div, span")) {
            if (el.childElementCount === 0) {
                const m = /^Ticket #(\d+)/.exec((el.textContent || "").trim());
                if (m && isVisible(el)) {
                    out.ticketnr = m[1];
                    break;
                }
            }
        }
        return (out.kundennr || out.ticketnr) ? out : null;
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        if (msg && msg.type === "ticketKontext") {
            try {
                sendResponse({ ok: true, kontext: ticketKontext() });
            } catch (err) {
                console.warn("klToolbox: Ticket-Kontext nicht lesbar:", err);
                sendResponse({ ok: false });
            }
        }
        return false;
    });

    // ---------------------------------------------------------- Teilen
    // Ticket: Link aus der Ticketlink-Vorlage. Projekt: /projects?id=<ID>
    // (Direktlink geprueft 2026-11-20); die ID liefert der Seiten-Hook als
    // html[data-klt-row] bzw. steht nach einem Direktaufruf in der Adresse.
    // Projekte oeffnen als DHTMLX-Fenster "Projekt <Name> aendern" ohne
    // Toolbar - der Knopf sitzt dort vor "Speichern".

    function fensterTitel(re) {
        for (const el of document.querySelectorAll(".dhtmlx_wins_title")) {
            const m = re.exec((el.textContent || "").trim());
            if (m && isVisible(el)) {
                return { el: el, m: m };
            }
        }
        return null;
    }

    function ticketDaten() {
        const k = ticketKontext();
        if (!k || !k.ticketnr) {
            return null;
        }
        let bez = "";
        for (const el of klTicketRoot().querySelectorAll("div, span")) {
            if (el.childElementCount === 0 && isVisible(el)) {
                const m = /^Ticket #\d+\s*-\s*(.+)$/.exec((el.textContent || "").trim());
                if (m) {
                    bez = m[1].trim();
                    break;
                }
            }
        }
        const tpl = (settings.linkTemplate || "").trim();
        return {
            titel: "Ticket #" + k.ticketnr + (bez ? " – " + bez : "") +
                (k.kundennr ? " (" + k.kundennr + (k.kunde ? " " + k.kunde : "") + ")" : ""),
            url: tpl ? tpl.replace(/%TICKETNR%/g, k.ticketnr) : "",
            ohneLink: "Ticketlink-Vorlage fehlt (Optionen → Ticket-Termin)"
        };
    }

    function projektDaten() {
        const t = fensterTitel(/^Projekt (.+) ändern$/);
        if (!t) {
            return null;
        }
        const name = t.m[1].trim();
        let id = "";
        if (/\/projects\/?$/.test(location.pathname)) {
            const row = (document.documentElement.getAttribute("data-klt-row") || "").split("|");
            if (row.length === 2 && row[0] === location.pathname && /^\d+$/.test(row[1])) {
                // Gegenprobe: die markierte Zeile muss den Projektnamen tragen
                const sel = document.querySelector(".gridbox tr.rowselected");
                if (!sel || (sel.textContent || "").indexOf(name) !== -1) {
                    id = row[1];
                }
            } else {
                const m = /[?&]id=(\d+)/.exec(location.search);
                if (m) {
                    id = m[1];
                }
            }
        }
        return {
            titel: "Projekt – " + name,
            url: id ? location.origin + "/projects?id=" + id : "",
            ohneLink: "Projektnummer nicht ermittelbar – Projekt über die Projektliste öffnen"
        };
    }

    function schliesseTeilen() {
        const p = document.getElementById("__klt_share");
        if (p) {
            p.remove();
            return true;
        }
        return false;
    }

    function escHtml(s) {
        return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    async function kopiere(text, html) {
        if (html && typeof ClipboardItem === "function" && navigator.clipboard && navigator.clipboard.write) {
            try {
                await navigator.clipboard.write([new ClipboardItem({
                    "text/plain": new Blob([text], { type: "text/plain" }),
                    "text/html": new Blob([html], { type: "text/html" })
                })]);
                return;
            } catch (err) {
                console.warn("klToolbox: Kopieren mit Formatierung nicht möglich, nehme reinen Text:", err);
            }
        }
        await navigator.clipboard.writeText(text);
    }

    function quittiere(anchor, ok) {
        const merk = anchor.__kltIcon;
        klIconText(anchor, ok ? "check" : "x", ok ? "Kopiert" : "Fehler");
        setTimeout(() => {
            if (anchor.isConnected) {
                klIconRestore(anchor, merk);
            }
        }, 2000);
    }

    function zeigeTeilen(anchor, daten) {
        if (schliesseTeilen() || !daten) {
            return;
        }
        const panel = document.createElement("div");
        panel.id = "__klt_share";
        panel.className = "klt-panel klt-scope";
        const eintrag = (icon, text, aktion) => {
            const b = document.createElement("button");
            b.type = "button";
            klIconText(b, icon, text, 15);
            if (!daten.url) {
                b.disabled = true;
                b.title = daten.ohneLink;
            }
            b.addEventListener("click", () => {
                schliesseTeilen();
                aktion();
            });
            panel.appendChild(b);
        };
        eintrag("link", "Link kopieren", () => {
            kopiere(daten.url, "").then(() => quittiere(anchor, true)).catch((err) => {
                console.warn("klToolbox: Link nicht kopiert:", err);
                quittiere(anchor, false);
            });
        });
        eintrag("copy", "Link mit Titel kopieren", () => {
            kopiere(daten.titel + "\n" + daten.url,
                '<a href="' + escHtml(daten.url) + '">' + escHtml(daten.titel) + "</a>")
                .then(() => quittiere(anchor, true)).catch((err) => {
                    console.warn("klToolbox: Link nicht kopiert:", err);
                    quittiere(anchor, false);
                });
        });
        eintrag("mail", "Per E-Mail senden", () => {
            const a = document.createElement("a");
            a.href = "mailto:?subject=" + encodeURIComponent(daten.titel) +
                "&body=" + encodeURIComponent(daten.titel + "\n" + daten.url + "\n");
            a.click();
        });
        if (!daten.url) {
            const hint = document.createElement("div");
            hint.className = "klt-foot";
            hint.textContent = daten.ohneLink;
            panel.appendChild(hint);
        }
        document.documentElement.appendChild(panel);
        const r = anchor.getBoundingClientRect();
        const w = panel.offsetWidth || 230;
        panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + "px";
        if (r.top < window.innerHeight / 2) {
            panel.style.top = (r.bottom + 6) + "px";
        } else {
            panel.style.bottom = (window.innerHeight - r.top + 6) + "px";
        }
    }

    document.addEventListener("mousedown", (e) => {
        const p = document.getElementById("__klt_share");
        if (p && !p.contains(e.target) && !(e.target.closest && e.target.closest(".__klt_share_btn"))) {
            schliesseTeilen();
        }
    }, true);

    function ensureTeilen() {
        const an = aktiv("ftTeilen");
        // Ticket: Knopf in der Toolbar
        const tb = an ? ticketToolbar() : null;
        if (tb && !tb.querySelector(".__klt_share_btn")) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "ap-button light __tt_tbtn __klt_share_btn";
            btn.title = "Link zu diesem Ticket teilen (kopieren oder per E-Mail)";
            klIconText(btn, "share-2", "Teilen");
            btn.addEventListener("click", () => zeigeTeilen(btn, ticketDaten()));
            (tb.firstElementChild || tb).appendChild(btn);
        }
        // Projekt: Knopf vor "Speichern" im Projektfenster
        const pt = an ? fensterTitel(/^Projekt (.+) ändern$/) : null;
        const fenster = pt ? pt.el.closest(".dhtmlx_window_active, .dhtmlx_window_inactive") : null;
        if (fenster && !fenster.querySelector(".__klt_share_btn")) {
            const save = Array.from(fenster.querySelectorAll("button"))
                .find((b) => (b.textContent || "").trim() === "Speichern" && isVisible(b));
            if (save && save.parentElement) {
                const btn = document.createElement("button");
                btn.type = "button";
                // Klassen des Nachbarknopfs uebernehmen = nativer Look
                btn.className = String(save.className || "ap-button") + " __klt_share_btn __klt_share_pbtn";
                btn.title = "Link zu diesem Projekt teilen (kopieren oder per E-Mail)";
                klIconText(btn, "share-2", "Teilen");
                btn.addEventListener("click", (e) => {
                    e.preventDefault();
                    zeigeTeilen(btn, projektDaten());
                });
                save.parentElement.insertBefore(btn, save);
            }
        }
        if (!an) {
            document.querySelectorAll(".__klt_share_btn").forEach((b) => b.remove());
            schliesseTeilen();
        }
    }

    // ---------------------------------------------------------- per Du
    // Merkknopf neben dem Ansprechpartner des Tickets. Verifiziert am
    // 2026-11-30: <div>Ansprechpartner:</div><div><div><span><input value=
    // "Müller, Armin">…</span><button>Melden</button></div></div>. Gesucht wird
    // ueber den Beschriftungstext, nicht ueber die css-Hash-Klassen.
    function duFeld() {
        for (const d of klTicketRoot().querySelectorAll("div")) {
            if (d.childElementCount !== 0 || !/^ansprechpartner:?$/i.test((d.textContent || "").trim())) {
                continue;
            }
            const box = d.nextElementSibling;
            const input = box ? box.querySelector("input[type=text]") : null;
            if (input && isVisible(input)) {
                const span = input.closest("span");
                return { input: input, host: (span && span.parentElement) || box };
            }
        }
        return null;
    }

    function ensureDu() {
        const feld = (aktiv("ftDu") && typeof klDuIst === "function") ? duFeld() : null;
        for (const b of document.querySelectorAll(".__klt_du_btn")) {
            if (!feld || b.parentElement !== feld.host) {
                b.remove();
            }
        }
        if (!feld) {
            return;
        }
        const roh = (feld.input.value || feld.input.getAttribute("value") || "").trim();
        const kunde = klDuKunde();
        const d = klDuNorm(roh);
        let btn = feld.host.querySelector(".__klt_du_btn");
        if (!d.key) {
            // kein Ansprechpartner oder nur ein Namensteil: nichts zu merken
            if (btn) {
                btn.remove();
            }
            return;
        }
        if (!btn) {
            btn = document.createElement("button");
            btn.type = "button";
            btn.className = "__klt_du_btn";
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                klDuSetze(btn.dataset.roh, btn.dataset.kunde, btn.dataset.du !== "1", schedule);
            });
            feld.host.appendChild(btn);
        }
        const du = klDuIst(roh, kunde);
        const stand = roh + "|" + kunde + "|" + (du ? "1" : "0");
        // nur bei Aenderung schreiben (Observer-Schleife!)
        if (btn.dataset.stand !== stand) {
            btn.dataset.stand = stand;
            btn.dataset.roh = roh;
            btn.dataset.kunde = kunde;
            btn.dataset.du = du ? "1" : "0";
            btn.classList.toggle("an", du);
            btn.textContent = du ? "Du" : "Sie";
            btn.title = du
                ? "Mit " + d.name + " bist du per Du – die Anrede im Mail-Fenster wird „Hallo " + d.vorname + ",“. Klick: wieder auf Sie stellen."
                : "Klick: merken, dass du mit " + d.name + " per Du bist (nur in diesem Browser gespeichert).";
        }
    }

    // ---------------------------------------------------------- Monitoring-Daten
    // Zeile unter dem Ansprechpartner: Geraet des Ansprechpartners und offene
    // Monitoring-Fehler des Kunden. Die Daten holt der Hintergrund-Dienst
    // (Nachricht "ticketInfo"); ohne eingerichtete API oder ohne Treffer
    // bleibt die Zeile unsichtbar. Werte nur als Text, Links nur mit https://.
    const TI_ZUORDNUNG = {
        assignedDevice: "zugewiesen",
        lastLogon: "letzte Anmeldung",
        displayName: "Anzeigename",
        rdpBenutzername: "RDP-Benutzer"
    };

    function tiHttps(url) {
        return typeof url === "string" && /^https:\/\//i.test(url);
    }

    function tiOeffnen(url) {
        if (tiHttps(url)) {
            window.open(url, "_blank", "noopener,noreferrer");
        }
    }

    // Knopf im Stil der Ticket-Leiste (wie "Termin"); ohne https-Ziel bleibt
    // er eine reine Anzeige.
    function tiKnopf(icon, text, titel, url, klasse) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "ap-button light __tt_tbtn __klt_ti_btn" + (klasse ? " " + klasse : "");
        klIconText(b, icon, String(text));
        if (titel) {
            b.title = titel;
        }
        if (tiHttps(url)) {
            b.addEventListener("click", () => tiOeffnen(url));
        } else {
            b.classList.add("__klt_ti_ohne");
        }
        return b;
    }

    function tiPunkt(online) {
        const punkt = document.createElement("span");
        punkt.className = "__klt_ti_punkt" + (online ? " an" : "");
        return punkt;
    }

    function tiLeise(text) {
        const el = document.createElement("span");
        el.className = "__klt_ti_leise";
        el.textContent = String(text);
        return el;
    }

    function tiGeraetInfo(g) {
        const info = [];
        if (typeof g.online === "boolean") {
            info.push(g.online ? "online" : "offline");
        }
        if (typeof g.os === "string" && g.os) {
            info.push(g.os);
        }
        const gesehen = new Date(g.lastContact);
        if (g.lastContact && !isNaN(gesehen.getTime())) {
            info.push("zuletzt gesehen " + gesehen.toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }));
        }
        if (TI_ZUORDNUNG[g.matchedBy]) {
            info.push("Zuordnung: " + TI_ZUORDNUNG[g.matchedBy]);
        }
        return info;
    }

    function schliesseTiMenu() {
        const p = document.getElementById("__klt_ti_menu");
        if (p) {
            const anker = p.__kltAnker || true;
            p.remove();
            if (anker !== true && anker.hasAttribute && anker.hasAttribute("aria-expanded")) {
                anker.setAttribute("aria-expanded", "false");
            }
            return anker;
        }
        return null;
    }

    const TI_ZUSTAND = { down: "Fehler", ack: "Fehler bestätigt", warn: "Warnung", ok: "ok", paused: "pausiert" };

    // Eine Zeile der Liste. e = { kopf } (Zwischenueberschrift) oder
    // { mehr: [...], text } (klappt weitere Zeilen auf) oder ein Ziel:
    // { punkt (true/false) | zustand (down/ack/warn/ok/paused) | icon,
    //   text, leise, titel, url, fern (Fernwartungs-Link) }.
    function tiZeile(e) {
        if (e.kopf) {
            const k = document.createElement("div");
            k.className = "__klt_ti_kopf";
            k.textContent = String(e.kopf);
            return k;
        }
        // Kopf der Liste: { haupt: { icon, text, sub, punkt } }
        if (e.haupt) {
            const h = document.createElement("div");
            h.className = "__klt_ti_haupt";
            const ic = document.createElement("span");
            ic.className = "__klt_ti_haupt_ic";
            const svg = klIcon(e.haupt.icon, 17);
            if (svg) {
                svg.setAttribute("class", "klt-ico");
                ic.appendChild(svg);
            }
            h.appendChild(ic);
            const tx = document.createElement("div");
            const b1 = document.createElement("b");
            b1.textContent = String(e.haupt.text);
            tx.appendChild(b1);
            if (e.haupt.sub) {
                const s = document.createElement("small");
                if (typeof e.haupt.punkt === "boolean") {
                    s.appendChild(tiPunkt(e.haupt.punkt));
                }
                s.appendChild(document.createTextNode(String(e.haupt.sub)));
                tx.appendChild(s);
            }
            h.appendChild(tx);
            return h;
        }
        // Zahlen-Kacheln: { kacheln: [{ n, text, ton }] }
        if (Array.isArray(e.kacheln)) {
            const k = document.createElement("div");
            k.className = "__klt_ti_kacheln";
            for (const x of e.kacheln) {
                const c = document.createElement("div");
                c.className = "__klt_ti_kachel";
                if (x.ton) {
                    c.dataset.ton = x.ton;
                }
                const n = document.createElement("b");
                n.textContent = String(x.n);
                c.appendChild(n);
                const s = document.createElement("span");
                s.textContent = String(x.text);
                c.appendChild(s);
                k.appendChild(c);
            }
            return k;
        }
        if (e.hinweis) {
            const k = document.createElement("div");
            k.className = "__klt_ti_leer";
            k.textContent = String(e.hinweis);
            return k;
        }
        // System-Zeile der Fernwartung: { host: true, punkt, text, leise, url, fern }
        if (e.host === true) {
            const r = document.createElement("div");
            r.className = "__klt_ti_host" + (e.punkt === false ? " aus" : "");
            r.dataset.name = String(e.text).toLowerCase();
            r.appendChild(tiPunkt(e.punkt === true));
            const n = document.createElement("span");
            n.className = "__klt_ti_hname";
            n.textContent = String(e.text);
            n.title = String(e.text);
            r.appendChild(n);
            if (e.leise) {
                r.appendChild(tiLeise(e.leise));
            }
            const ib = (icon, titel, aktion, leise) => {
                const k = document.createElement("button");
                k.type = "button";
                k.className = "__klt_ti_ibtn" + (leise ? " leise" : "");
                klIconText(k, icon, "", 14);
                k.title = titel;
                k.setAttribute("aria-label", titel);
                k.addEventListener("click", () => aktion(k));
                r.appendChild(k);
            };
            if (tiHttps(e.fern)) {
                ib("screenconnect", "Fernwartung starten: " + String(e.text), () => {
                    schliesseTiMenu();
                    tiOeffnen(e.fern);
                });
            }
            if (tiHttps(e.url)) {
                ib("external-link", "In NinjaOne öffnen: " + String(e.text), () => {
                    schliesseTiMenu();
                    tiOeffnen(e.url);
                });
            }
            ib("copy", "Namen kopieren: " + String(e.text), (k) => {
                kopiere(String(e.text)).then(() => true, (err) => {
                    console.warn("klToolbox: Kopieren fehlgeschlagen:", err);
                    return false;
                }).then((ok) => {
                    klIconText(k, ok ? "check" : "x", "", 14);
                    setTimeout(() => {
                        if (k.isConnected) {
                            klIconText(k, "copy", "", 14);
                        }
                    }, 1500);
                });
            }, true);
            return r;
        }
        const b = document.createElement("button");
        b.type = "button";
        if (Array.isArray(e.mehr)) {
            klIconText(b, "chevron-down", String(e.text), 15);
            b.addEventListener("click", () => {
                for (const m of e.mehr) {
                    b.parentNode.insertBefore(tiZeile(m), b);
                }
                b.remove();
            });
            return b;
        }
        if (typeof e.zustand === "string" && TI_ZUSTAND[e.zustand]) {
            const p = tiPunkt(false);
            p.classList.add("z-" + e.zustand);
            b.appendChild(p);
        } else if (typeof e.punkt === "boolean") {
            b.appendChild(tiPunkt(e.punkt));
        } else if (e.icon) {
            const svg = klIcon(e.icon, 15);
            if (svg) {
                svg.setAttribute("class", "klt-ico");
                b.appendChild(svg);
            }
        }
        const name = document.createElement("span");
        name.textContent = String(e.text);
        if (e.unter) {
            // zweite Zeile unter dem Namen (Leiste V2: Sensor / Geraet)
            name.className = "__klt_ti_name";
            const u = document.createElement("span");
            u.className = "__klt_ti_unter";
            u.textContent = String(e.unter);
            name.appendChild(u);
            b.classList.add("__klt_ti_zwei");
        }
        if (e.ton) {
            b.dataset.ton = String(e.ton);
        }
        b.appendChild(name);
        if (e.leise) {
            b.appendChild(tiLeise(e.leise));
        }
        if (e.extern === true) {
            const ext = klIcon("external-link", 13);
            if (ext) {
                ext.setAttribute("class", "klt-ico __klt_ti_ext");
                b.appendChild(ext);
            }
        }
        if (e.titel) {
            b.title = String(e.titel);
        }
        if (tiHttps(e.url)) {
            b.addEventListener("click", () => {
                schliesseTiMenu();
                tiOeffnen(e.url);
            });
        } else if (typeof e.aktion === "function") {
            b.addEventListener("click", () => {
                schliesseTiMenu();
                e.aktion();
            });
        } else {
            b.disabled = true;
        }
        if (!tiHttps(e.fern)) {
            return b;
        }
        // Ziel + eigener Knopf fuer die Fernwartung
        const reihe = document.createElement("div");
        reihe.className = "__klt_ti_reihe";
        reihe.appendChild(b);
        const f = document.createElement("button");
        f.type = "button";
        f.className = "__klt_ti_fern";
        klIconText(f, "screenconnect", "", 15);
        f.title = "Fernwartung starten: " + String(e.text);
        f.setAttribute("aria-label", f.title);
        f.addEventListener("click", () => {
            schliesseTiMenu();
            tiOeffnen(e.fern);
        });
        reihe.appendChild(f);
        return reihe;
    }

    // Liste an einem Leisten-Knopf. opt (Leiste V2): { v2, breite (xs/s/m/l),
    // filter (Suchfeld ueber den System-Zeilen), fussKnopf { text, url },
    // fokus (ersten Eintrag fokussieren - beim Oeffnen per Tastatur) }
    function zeigeTiMenu(anchor, eintraege, fuss, opt) {
        // zweiter Klick auf denselben Knopf schliesst nur
        if (schliesseTiMenu() === anchor) {
            return;
        }
        const o = opt || {};
        const panel = document.createElement("div");
        panel.id = "__klt_ti_menu";
        panel.className = "klt-panel klt-scope" + (o.v2 ? " __klt_v2" : "");
        if (o.breite) {
            panel.dataset.breite = String(o.breite);
        }
        panel.__kltAnker = anchor;
        let feld = null;
        if (o.filter) {
            const rahmen = document.createElement("label");
            rahmen.className = "__klt_ti_filter";
            const lupe = klIcon("search", 14);
            if (lupe) {
                lupe.setAttribute("class", "klt-ico");
                rahmen.appendChild(lupe);
            }
            feld = document.createElement("input");
            feld.type = "text";
            feld.placeholder = "System filtern";
            feld.setAttribute("aria-label", "System filtern");
            feld.setAttribute("autocomplete", "off");
            feld.spellcheck = false;
            rahmen.appendChild(feld);
            panel.appendChild(rahmen);
        }
        for (const e of eintraege) {
            panel.appendChild(tiZeile(e));
        }
        if (feld) {
            const leer = tiZeile({ hinweis: "Keine Treffer" });
            leer.hidden = true;
            panel.appendChild(leer);
            feld.addEventListener("input", () => {
                const q = feld.value.trim().toLowerCase();
                let kopf = null;
                let n = 0;
                let treffer = 0;
                for (const k of Array.from(panel.children)) {
                    if (k.classList.contains("__klt_ti_kopf")) {
                        if (kopf) {
                            kopf.hidden = n === 0;
                        }
                        kopf = k;
                        n = 0;
                    } else if (k.classList.contains("__klt_ti_host")) {
                        const da = !q || (k.dataset.name || "").indexOf(q) >= 0;
                        k.hidden = !da;
                        if (da) {
                            n++;
                            treffer++;
                        }
                    }
                }
                if (kopf) {
                    kopf.hidden = n === 0;
                }
                leer.hidden = treffer > 0;
            });
        }
        if (o.fussKnopf && tiHttps(o.fussKnopf.url)) {
            const f = document.createElement("div");
            f.className = "__klt_ti_fuss";
            const s = document.createElement("span");
            s.textContent = fuss ? String(fuss) : "";
            f.appendChild(s);
            const k = document.createElement("button");
            k.type = "button";
            klIconText(k, "external-link", String(o.fussKnopf.text), 12, true);
            k.addEventListener("click", () => {
                schliesseTiMenu();
                tiOeffnen(o.fussKnopf.url);
            });
            f.appendChild(k);
            panel.appendChild(f);
        } else if (fuss) {
            const hint = document.createElement("div");
            hint.className = "klt-foot";
            hint.textContent = fuss;
            panel.appendChild(hint);
        }
        document.documentElement.appendChild(panel);
        const r = anchor.getBoundingClientRect();
        const w = panel.offsetWidth || 260;
        panel.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + "px";
        if (r.top < window.innerHeight / 2) {
            panel.style.top = (r.bottom + 6) + "px";
            panel.style.maxHeight = Math.max(160, window.innerHeight - r.bottom - 20) + "px";
        } else {
            panel.style.bottom = (window.innerHeight - r.top + 6) + "px";
            panel.style.maxHeight = Math.max(160, r.top - 20) + "px";
        }
        if (anchor.hasAttribute && anchor.hasAttribute("aria-expanded")) {
            anchor.setAttribute("aria-expanded", "true");
        }
        if (feld) {
            feld.focus();
        } else if (o.fokus) {
            const erster = panel.querySelector("button:not(:disabled)");
            if (erster) {
                erster.focus();
            }
        }
    }

    // Tastatur in der offenen Liste: Esc schliesst (und nur die Liste, nicht
    // das Ticketfenster dahinter - deshalb am window, vor der Seite), Pfeile
    // und Pos1/Ende bewegen den Fokus.
    window.addEventListener("keydown", (e) => {
        const p = document.getElementById("__klt_ti_menu");
        if (!p) {
            return;
        }
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            const a = p.__kltAnker;
            schliesseTiMenu();
            if (a && a.isConnected && a.focus) {
                a.focus();
            }
            return;
        }
        const hier = document.activeElement;
        if (!hier || !p.contains(hier)) {
            return;
        }
        const imFeld = hier.tagName === "INPUT";
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && (imFeld || (e.key !== "Home" && e.key !== "End"))) {
            return;
        }
        const f = Array.from(p.querySelectorAll("button, input"))
            .filter((n) => !n.disabled && n.getClientRects().length > 0);
        if (f.length === 0) {
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        let i = f.indexOf(hier);
        if (e.key === "Home") {
            i = 0;
        } else if (e.key === "End") {
            i = f.length - 1;
        } else if (e.key === "ArrowDown") {
            i = i < 0 ? 0 : (i + 1) % f.length;
        } else {
            i = i <= 0 ? f.length - 1 : i - 1;
        }
        f[i].focus();
    }, true);

    document.addEventListener("mousedown", (e) => {
        const p = document.getElementById("__klt_ti_menu");
        if (p && !p.contains(e.target) && !(e.target.closest && e.target.closest(".__klt_ti_mehr"))) {
            schliesseTiMenu();
        }
    }, true);

    // Leisten-Knopf, der eine Liste oeffnet (kleiner Pfeil am Ende)
    function tiMenuKnopf(icon, text, titel, klasse, eintraege, fuss, zusatz) {
        const b = tiKnopf(icon, text, titel, "", "__klt_ti_mehr" + (klasse ? " " + klasse : ""));
        b.classList.remove("__klt_ti_ohne");
        b.setAttribute("aria-haspopup", "true");
        for (const z of (zusatz || [])) {
            b.appendChild(z);
        }
        const pfeil = klIcon("chevron-down", 12);
        if (pfeil) {
            pfeil.setAttribute("class", "klt-ico __klt_ti_pfeil");
            b.appendChild(pfeil);
        }
        b.addEventListener("click", () => zeigeTiMenu(b, eintraege, fuss));
        return b;
    }

    // ----- Leiste V2: Chip mit Zustand. o = { url | liste (+ fuss, menu) |
    // aktion, zusatz: [Elemente], bleibt (Text auch kompakt zeigen),
    // klasse, aria }
    function tiChip(icon, text, titel, o) {
        o = o || {};
        const b = document.createElement("button");
        b.type = "button";
        b.className = "__klt_ti_btn __klt_tb_chip" + (o.klasse ? " " + o.klasse : "");
        const svg = klIcon(icon, 14);
        if (svg) {
            svg.setAttribute("class", "klt-ico");
            b.appendChild(svg);
        }
        const l = document.createElement("span");
        l.className = "__klt_tb_text" + (o.bleibt ? " bleibt" : "");
        l.textContent = String(text);
        b.appendChild(l);
        for (const z of (o.zusatz || [])) {
            b.appendChild(z);
        }
        if (titel) {
            b.title = titel;
        }
        b.setAttribute("aria-label", o.aria || String(text));
        if (Array.isArray(o.liste)) {
            b.classList.add("__klt_ti_mehr");
            b.setAttribute("aria-haspopup", "true");
            b.setAttribute("aria-expanded", "false");
            const pfeil = klIcon("chevron-down", 13);
            if (pfeil) {
                pfeil.setAttribute("class", "klt-ico __klt_ti_pfeil");
                b.appendChild(pfeil);
            }
            b.addEventListener("click", () => zeigeTiMenu(b, o.liste, o.fuss, o.menu));
            b.addEventListener("keydown", (e) => {
                if (e.key !== "ArrowDown") {
                    return;
                }
                e.preventDefault();
                const p = document.getElementById("__klt_ti_menu");
                if (!p || p.__kltAnker !== b) {
                    zeigeTiMenu(b, o.liste, o.fuss, Object.assign({}, o.menu, { fokus: true }));
                }
            });
        } else if (tiHttps(o.url)) {
            b.addEventListener("click", () => tiOeffnen(o.url));
        } else if (typeof o.aktion === "function") {
            b.addEventListener("click", o.aktion);
        } else {
            b.classList.add("__klt_ti_ohne");
        }
        return b;
    }

    // Zaehler-Pille am Chip: ton = ok | warn | error | neutral
    function tiZahl(ton, text, icon) {
        const z = document.createElement("span");
        z.className = "__klt_tb_zahl";
        z.dataset.ton = ton;
        if (icon) {
            const svg = klIcon(icon, 10);
            if (svg) {
                svg.setAttribute("class", "klt-ico");
                z.appendChild(svg);
            }
        } else if (ton === "ok") {
            z.appendChild(tiPunkt(true));
        }
        z.appendChild(document.createTextNode(String(text)));
        return z;
    }

    // Kunde in einem System nicht gefunden (Wunsch 2026-12-11): sichtbar,
    // aber zurueckhaltend und ohne Ziel. Eigene Klasse - "__klt_ti_aus"
    // bleibt den Hinweisen vorbehalten, an denen die Abfrage-Wache haengt.
    function tiFehlt(v2, icon, text, titel) {
        if (v2) {
            return tiChip(icon, text, titel, { klasse: "__klt_ti_fehlt", zusatz: [tiZahl("neutral", "fehlt")], aria: text + ", Kunde nicht gefunden" });
        }
        return tiKnopf(icon, text + " fehlt", titel, "", "__klt_ti_fehlt");
    }

    function tiText(wert) {
        return typeof wert === "string" ? wert : "";
    }

    // Uhrzeit, an anderen Tagen mit Datum; "" wenn nicht lesbar. Die API
    // liefert Ortszeit ohne Zeitzone.
    function tiZeit(wert) {
        const d = new Date(tiText(wert));
        if (!tiText(wert) || isNaN(d.getTime())) {
            return "";
        }
        const zeit = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
        return d.toDateString() === new Date().toDateString()
            ? zeit : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" }) + " " + zeit;
    }

    function tiZiele(liste) {
        let n = 0;
        for (const e of liste) {
            if (Array.isArray(e.mehr)) {
                n += tiZiele(e.mehr);
            } else if (tiHttps(e.url)) {
                n += tiHttps(e.fern) ? 2 : 1;
            }
        }
        return n;
    }

    // Anzeige als Knoepfe im Stil der Ticket-Leiste (Wunsch 2026-12-04):
    // Geraete/Server/RDS-Sitzung, Benutzerverwaltung (CIPP) und Monitoring.
    // Regel: gibt es mehr als ein Ziel, oeffnet der Knopf eine Liste; bei
    // genau einem Ziel fuehrt er direkt dorthin.
    function zeigeTicketInfo(zeile, data) {
        zeile.textContent = "";
        schliesseTiMenu();
        // neue Leiste (ftTicketLeisteV2): gleiche Daten, Anzeige als Chips
        const v2 = !!zeile.closest(".__klt_tb");
        const ninja = (data && typeof data.ninja === "object" && data.ninja) || {};
        const prtg = (data && typeof data.prtg === "object" && data.prtg) || {};
        const cipp = (data && typeof data.cipp === "object" && data.cipp) || {};
        const rds = (data && typeof data.rds === "object" && data.rds) || {};

        // --- Geraete des Ansprechpartners, RDS-Sitzung, Server des Kunden ---
        const geraete = (ninja.status === "ok" && Array.isArray(ninja.devices))
            ? ninja.devices.filter((g) => g && typeof g.name === "string" && g.name).slice(0, 10) : [];
        const server = (ninja.status === "ok" && Array.isArray(ninja.servers))
            ? ninja.servers.filter((g) => g && typeof g.name === "string" && g.name).slice(0, 60) : [];
        const sitzung = (rds.status === "ok" && rds.session && typeof rds.session === "object" && tiText(rds.session.host))
            ? rds.session : null;
        const orgUrl = (ninja.status === "ok" && ninja.org && tiHttps(ninja.org.url)) ? ninja.org.url : "";
        let unsicher = "";
        if (typeof ninja.initials === "string" && ninja.initials) {
            unsicher = "Treffer nur über das Kürzel „" + ninja.initials + "“ aus den Initialen – unsicher";
        } else if (ninja.ambiguous === true) {
            unsicher = "Mehrere Geräte passen zum Ansprechpartner – nicht eindeutig";
        }
        const abschnitte = (sitzung ? 1 : 0) + (geraete.length > 0 ? 1 : 0) + (server.length > 0 ? 1 : 0) > 1;
        const nListe = [];
        let sitzungKurz = "";
        if (sitzung) {
            const aktiv = /aktiv|active/i.test(tiText(sitzung.state));
            const seit = tiZeit(sitzung.since);
            const stand = tiZeit(rds.stand);
            const client = tiText(sitzung.clientName);
            sitzungKurz = "→ " + sitzung.host;
            nListe.push({ kopf: "Arbeitet an" });
            if (client && !geraete.some((g) => g.name.toLowerCase() === client.toLowerCase())) {
                nListe.push({ icon: "monitor", text: client, leise: tiText(sitzung.clientIp), titel: "Client-PC der RDS-Sitzung", url: "" });
            }
            nListe.push({
                punkt: aktiv,
                text: sitzung.host,
                leise: [tiText(sitzung.state), seit ? "seit " + seit : ""].filter((x) => x).join(" "),
                titel: ["RDS-Sitzung des Ansprechpartners", client ? "Client: " + client : "", tiText(sitzung.clientIp),
                    stand ? "Stand " + stand + (rds.alt === true ? " (veraltet)" : "") : ""].filter((x) => x).join("\n"),
                url: sitzung.url,
                fern: sitzung.remoteUrl,
                art: "sitzung"
            });
            if (stand) {
                unsicher = [unsicher, "RDS-Sitzung: Stand " + stand + (rds.alt === true ? " – veraltet" : "")].filter((x) => x).join(" · ");
            }
        }
        if (geraete.length > 0 && abschnitte) {
            nListe.push({ kopf: "Geräte des Ansprechpartners" });
        }
        for (const g of geraete) {
            const kurz = [];
            if (typeof g.online === "boolean") {
                kurz.push(g.online ? "online" : "offline");
            }
            if (TI_ZUORDNUNG[g.matchedBy]) {
                kurz.push(TI_ZUORDNUNG[g.matchedBy]);
            }
            nListe.push({
                punkt: typeof g.online === "boolean" ? g.online : undefined,
                icon: "monitor",
                text: g.name,
                leise: kurz.join(" · "),
                titel: tiGeraetInfo(g).join("\n"),
                url: g.url,
                fern: g.remoteUrl,
                art: "geraet"
            });
        }
        if (server.length > 0) {
            nListe.push({ kopf: "Server" });
            for (const s of server) {
                nListe.push({
                    punkt: typeof s.online === "boolean" ? s.online : undefined,
                    icon: "server",
                    text: s.name,
                    leise: typeof s.online === "boolean" ? (s.online ? "online" : "offline") : "",
                    titel: tiGeraetInfo(s).join("\n"),
                    url: s.url,
                    fern: s.remoteUrl,
                    art: "server"
                });
            }
        }
        // Arbeitsplaetze des Kunden: liefert die API nur, wenn kein Geraet
        // zum Ansprechpartner passt (z. B. Ansprechpartner "Microsoft
        // Security") - der Kunde ist dann allein ueber die Kundennummer
        // zugeordnet (Wunsch 2026-12-09, API ab 0.64.0)
        const weitere = (ninja.status === "ok" && Array.isArray(ninja.clients))
            ? ninja.clients.filter((g) => g && typeof g.name === "string" && g.name).slice(0, 40) : [];
        if (weitere.length > 0) {
            nListe.push({ kopf: "Geräte des Kunden" });
            for (const g of weitere) {
                const wer = tiText(g.lastUser).split(/[\\/]/).pop().slice(0, 40);
                nListe.push({
                    punkt: typeof g.online === "boolean" ? g.online : undefined,
                    icon: "monitor",
                    text: g.name,
                    leise: [typeof g.online === "boolean" ? (g.online ? "online" : "offline") : "", wer].filter((x) => x).join(" · "),
                    titel: tiGeraetInfo(g).concat(wer ? ["Benutzer: " + wer] : []).join("\n"),
                    url: g.url,
                    fern: g.remoteUrl,
                    art: "kunde"
                });
            }
        }
        if (orgUrl) {
            nListe.push({ icon: "building-2", text: "Kunde in NinjaOne", titel: "Geräteübersicht des Kunden", url: orgUrl });
        }
        const nZiele = tiZiele(nListe);
        // die API meldet den Kunden ohne Organisation: in NinjaOne nicht angelegt
        const ninjaFehlt = ninja.status === "ok" && !ninja.org && nZiele === 0 && !sitzung;
        const ninjaFehltTitel = "Kunde nicht in NinjaOne gefunden (keine Organisation mit dieser Kundennummer).";
        if (v2) {
            const g1 = geraete.length === 1 ? geraete[0] : null;
            const zweifel = (typeof ninja.initials === "string" && ninja.initials) || ninja.ambiguous === true;
            let name = "";
            let icon = "ninjaone";
            let punkt = null;
            let titel = "";
            if (g1) {
                name = g1.name;
                punkt = typeof g1.online === "boolean" ? g1.online : null;
                titel = tiGeraetInfo(g1).concat(sitzungKurz ? ["RDS-Sitzung auf " + sitzung.host] : []).join("\n");
            } else if (geraete.length > 1) {
                name = geraete.length + " Geräte";
                punkt = geraete.some((g) => g.online === true);
                titel = "Geräte des Ansprechpartners anzeigen";
            } else if (sitzung) {
                name = tiText(sitzung.clientName) || sitzung.host;
                titel = "RDS-Sitzung des Ansprechpartners auf " + sitzung.host;
            } else if (nZiele > 0) {
                name = "NinjaOne";
                titel = "Kein Gerät zum Ansprechpartner gefunden – " +
                    (nZiele > 1 ? "Geräte und Kunde in NinjaOne" : "Kunde in NinjaOne öffnen");
            }
            if (name) {
                const zusatz = [];
                if (punkt !== null) {
                    zusatz.push(tiPunkt(punkt));
                }
                if (sitzungKurz && name !== sitzung.host) {
                    zusatz.push(tiLeise(sitzungKurz));
                } else if (zweifel) {
                    zusatz.push(tiLeise("?"));
                }
                const o = {
                    zusatz: zusatz,
                    bleibt: true,
                    aria: [name, punkt === null ? "" : (punkt ? "online" : "offline")].filter((x) => x).join(", ")
                };
                if (nZiele > 1) {
                    o.liste = (g1 ? [{ haupt: { icon: "monitor", text: g1.name, sub: tiGeraetInfo(g1).join(" · "), punkt: punkt === null ? undefined : punkt } }] : [])
                        .concat(nListe);
                    o.fuss = unsicher || (geraete.length === 0 && !sitzung ? "Kein Gerät zum Ansprechpartner gefunden." : "");
                    o.menu = { v2: true, breite: "m" };
                } else {
                    const einzel = nListe.filter((e) => tiHttps(e.url))[0];
                    o.url = einzel ? einzel.url : "";
                }
                zeile.appendChild(tiChip(icon, name, [titel, unsicher].filter((x) => x).join("\n"), o));
            } else if (ninjaFehlt) {
                zeile.appendChild(tiFehlt(true, "ninjaone", "NinjaOne", ninjaFehltTitel));
            }
        } else if (geraete.length === 1) {
            const g = geraete[0];
            const info = tiGeraetInfo(g);
            if (sitzungKurz) {
                info.push("RDS-Sitzung auf " + sitzung.host);
            }
            const zusatz = [];
            if (typeof g.online === "boolean") {
                zusatz.push(tiPunkt(g.online));
            }
            const art = TI_ZUORDNUNG[g.matchedBy] || "";
            const zweifel = (typeof ninja.initials === "string" && ninja.initials) || ninja.ambiguous === true;
            if (sitzungKurz) {
                zusatz.push(tiLeise(sitzungKurz));
            } else if (art || zweifel) {
                zusatz.push(tiLeise(art + (zweifel ? (art ? " " : "") + "?" : "")));
            }
            if (nZiele > 1) {
                zeile.appendChild(tiMenuKnopf("ninjaone", g.name, info.join("\n"), "", nListe, unsicher, zusatz));
            } else {
                const b = tiKnopf("ninjaone", g.name, info.join("\n"), g.url);
                for (const z of zusatz) {
                    b.appendChild(z);
                }
                zeile.appendChild(b);
            }
        } else if (geraete.length > 1) {
            const zusatz = [tiPunkt(geraete.some((g) => g.online === true))];
            if (sitzungKurz) {
                zusatz.push(tiLeise(sitzungKurz));
            } else if (ninja.ambiguous === true || (typeof ninja.initials === "string" && ninja.initials)) {
                zusatz.push(tiLeise("?"));
            }
            zeile.appendChild(tiMenuKnopf("ninjaone", geraete.length + " Geräte",
                "Geräte des Ansprechpartners anzeigen" + (unsicher ? "\n" + unsicher : ""), "", nListe, unsicher, zusatz));
        } else if (sitzung) {
            const client = tiText(sitzung.clientName);
            zeile.appendChild(tiMenuKnopf("ninjaone", client || sitzung.host,
                "RDS-Sitzung des Ansprechpartners auf " + sitzung.host, "", nListe, unsicher, client ? [tiLeise(sitzungKurz)] : []));
        } else if (nZiele > 1) {
            zeile.appendChild(tiMenuKnopf("ninjaone", "NinjaOne Kunde",
                "Kein Gerät zum Ansprechpartner gefunden – Server und Kunde in NinjaOne", "", nListe,
                "Kein Gerät zum Ansprechpartner gefunden."));
        } else if (orgUrl) {
            zeile.appendChild(tiKnopf("ninjaone", "NinjaOne Kunde",
                "Kein Gerät zum Ansprechpartner gefunden – Kunde in NinjaOne öffnen", orgUrl));
        } else if (ninjaFehlt) {
            zeile.appendChild(tiFehlt(false, "ninjaone", "NinjaOne", ninjaFehltTitel));
        }

        // --- Fernwartung: eigener Knopf mit allen Systemen, zu denen die API
        // einen Direktlink liefert (Wunsch 2026-12-04) ---
        const fListe = nListe.filter((e) => tiHttps(e.fern)).map((e) => ({
            punkt: e.punkt, icon: e.icon, text: e.text, leise: e.leise, titel: "Fernwartung starten: " + e.text, url: e.fern
        }));
        if (v2) {
            // je System einmal; ob es online ist, sagt der Geraete-Eintrag
            // (der Punkt der RDS-Sitzung meint die Sitzung, nicht den Server)
            const gesehen = {};
            const hosts = [];
            for (const e of nListe) {
                const k = String(e.text).toLowerCase();
                if (!tiHttps(e.fern) || gesehen[k]) {
                    continue;
                }
                gesehen[k] = true;
                let punkt = e.punkt;
                if (e.art === "sitzung") {
                    const zw = nListe.filter((x) => x.art && x.art !== "sitzung" && String(x.text).toLowerCase() === k)[0];
                    punkt = zw ? zw.punkt : undefined;
                }
                hosts.push({ art: e.art, text: e.text, punkt: punkt, url: e.url, fern: e.fern });
            }
            const gruppe = (e) => (e.art === "kunde" ? "Geräte des Kunden"
                : (e.art !== "server" ? "Ansprechpartner" : (/RDS\d*$/i.test(String(e.text)) ? "Terminalserver" : "Server")));
            const online = hosts.filter((e) => e.punkt === true).length;
            const bekannt = hosts.some((e) => typeof e.punkt === "boolean");
            const zahl = !bekannt ? tiZahl("neutral", hosts.length)
                : (online === hosts.length ? tiZahl("ok", hosts.length) : tiZahl("warn", online + "/" + hosts.length));
            const aria = "Fernwartung, " + (bekannt ? online + " von " + hosts.length + " Systemen online" : hosts.length + " Systeme");
            if (hosts.length === 1) {
                zeile.appendChild(tiChip("screenconnect", "Fernwartung", "Fernwartung starten: " + hosts[0].text,
                    { url: hosts[0].fern, zusatz: [zahl], aria: aria }));
            } else if (hosts.length > 1) {
                const hListe = [];
                for (const gname of ["Ansprechpartner", "Terminalserver", "Server", "Geräte des Kunden"]) {
                    const teil = hosts.filter((e) => gruppe(e) === gname)
                        .sort((a, b) => String(a.text).localeCompare(String(b.text), "de"));
                    if (teil.length > 0) {
                        hListe.push({ kopf: gname });
                    }
                    for (const e of teil) {
                        hListe.push({
                            host: true,
                            punkt: e.punkt,
                            text: e.text,
                            leise: typeof e.punkt === "boolean" ? (e.punkt ? "online" : "offline") : "",
                            url: e.url,
                            fern: e.fern
                        });
                    }
                }
                zeile.appendChild(tiChip("screenconnect", "Fernwartung", "Fernwartung zu einem System des Kunden starten", {
                    liste: hListe,
                    zusatz: [zahl],
                    aria: aria,
                    fuss: bekannt ? online + " von " + hosts.length + " online" : hosts.length + " Systeme",
                    menu: { v2: true, breite: "m", filter: hosts.length >= 8, fussKnopf: orgUrl ? { text: "Kunde in NinjaOne", url: orgUrl } : null }
                }));
            }
        } else if (fListe.length === 1) {
            zeile.appendChild(tiKnopf("screenconnect", "Fernwartung", fListe[0].titel, fListe[0].url));
        } else if (fListe.length > 1) {
            zeile.appendChild(tiMenuKnopf("screenconnect", "Fernwartung",
                "Fernwartung zu einem System des Kunden starten", "", fListe, ""));
        }

        // --- Benutzerverwaltung (CIPP): Benutzer des Ansprechpartners, Kunde ---
        // Zustand fuer die Fehlersuche am Element (keine Personendaten)
        zeile.dataset.cipp = (tiText(cipp.status) || "fehlt in der Antwort") + (cipp.pending === true ? " (pending)" : "") +
            (tiText(cipp.note) ? ": " + cipp.note : "");
        const tenant = (cipp.status === "ok" && cipp.tenant && tiHttps(cipp.tenant.url)) ? cipp.tenant : null;
        const cippFehlt = cipp.status === "ok" && !cipp.tenant && cipp.pending !== true;
        const cippFehltTitel = tiText(cipp.note) || "Kunde nicht in CIPP gefunden (kein Tenant mit dieser Kundennummer).";
        if (v2) {
            if (tenant) {
                const u = (cipp.user && tiHttps(cipp.user.url)) ? cipp.user : null;
                const aria = "CIPP" + (tiText(tenant.name) ? ", Tenant " + tenant.name : "");
                if (u) {
                    const uName = tiText(u.name) || "Benutzer";
                    zeile.appendChild(tiChip("cloud", "CIPP",
                        [uName, tiText(u.upn), u.enabled === false ? "Konto deaktiviert" : ""].filter((x) => x).join("\n"), {
                            aria: aria,
                            liste: [
                                { haupt: { icon: "cloud", text: tiText(tenant.name) || "CIPP", sub: "Tenant in CIPP" } },
                                { icon: "user", text: uName, leise: u.enabled === false ? "deaktiviert" : "", titel: tiText(u.upn), url: u.url, extern: true },
                                { icon: "building-2", text: "Kunde in CIPP", titel: tiText(tenant.name), url: tenant.url, extern: true }
                            ],
                            menu: { v2: true, breite: "s" }
                        }));
                } else {
                    zeile.appendChild(tiChip("cloud", "CIPP",
                        ["Kunde in CIPP öffnen", tiText(tenant.name), tiText(cipp.note)].filter((x) => x).join("\n"),
                        { url: tenant.url, aria: aria }));
                }
            } else if (cipp.status === "error") {
                zeile.appendChild(tiChip("cloud", "CIPP nicht abrufbar",
                    tiText(cipp.note) || "Die Monitoring-API erreicht CIPP gerade nicht.", { klasse: "__klt_ti_aus" }));
            } else if (cippFehlt) {
                zeile.appendChild(tiFehlt(true, "cloud", "CIPP", cippFehltTitel));
            }
        } else if (tenant) {
            const u = (cipp.user && tiHttps(cipp.user.url)) ? cipp.user : null;
            if (u) {
                const uName = tiText(u.name) || "Benutzer";
                const cListe = [
                    { icon: "user", text: uName, leise: u.enabled === false ? "deaktiviert" : "", titel: tiText(u.upn), url: u.url },
                    { icon: "building-2", text: "Kunde in CIPP", titel: tiText(tenant.name), url: tenant.url }
                ];
                zeile.appendChild(tiMenuKnopf("user", "CIPP",
                    [uName, tiText(u.upn), u.enabled === false ? "Konto deaktiviert" : ""].filter((x) => x).join("\n"),
                    "", cListe, "", [tiLeise("Benutzer")]));
            } else {
                zeile.appendChild(tiKnopf("cloud", "CIPP Kunde",
                    ["Kunde in CIPP öffnen", tiText(tenant.name), tiText(cipp.note)].filter((x) => x).join("\n"), tenant.url));
            }
        } else if (cipp.status === "error") {
            zeile.appendChild(tiKnopf("cloud", "CIPP nicht abrufbar",
                tiText(cipp.note) || "Die Monitoring-API erreicht CIPP gerade nicht.", "", "__klt_ti_aus"));
        } else if (cippFehlt) {
            zeile.appendChild(tiFehlt(false, "cloud", "CIPP", cippFehltTitel));
        }

        // --- Monitoring (PRTG): Fehler-Sensoren, Geraete mit Zustand, Kunde je System ---
        const fehler = Number(prtg.fehler);
        const items = Array.isArray(prtg.items) ? prtg.items.filter((i) => i && typeof i === "object") : [];
        const links = Array.isArray(prtg.links) ? prtg.links.filter((l) => l && tiHttps(l.url)) : [];
        const pGeraete = Array.isArray(prtg.devices)
            ? prtg.devices.filter((g) => g && typeof g.name === "string" && g.name).slice(0, 150) : [];
        // prtg.url = Link auf den Kunden im Monitoring; ohne ihn fuehrt der
        // Fehler-Knopf auf den ersten Sensor.
        const prtgKunde = tiHttps(prtg.url) ? prtg.url : "";
        const pZeile = (g) => {
            const zahl = [];
            const nDown = Number(g.down) + Number(g.ack);
            if (nDown > 0) {
                zahl.push(nDown + " Fehler");
            }
            if (Number(g.warn) > 0) {
                zahl.push(g.warn + (Number(g.warn) === 1 ? " Warnung" : " Warnungen"));
            }
            return {
                zustand: TI_ZUSTAND[g.state] ? g.state : undefined,
                icon: "server",
                text: g.name,
                leise: zahl.join(" · ") || (g.state === "paused" ? "pausiert" : ""),
                titel: [TI_ZUSTAND[g.state] ? "Zustand: " + TI_ZUSTAND[g.state] : "", tiText(g.host),
                    isFinite(Number(g.total)) ? g.total + " Sensoren" : "",
                    tiText(g.system) ? "System: " + g.system.toUpperCase() : ""].filter((x) => x).join("\n"),
                url: g.url
            };
        };
        const auffaellig = pGeraete.filter((g) => g.state === "down" || g.state === "ack" || g.state === "warn");
        const ruhig = pGeraete.filter((g) => auffaellig.indexOf(g) < 0);
        const nWarn = pGeraete.filter((g) => g.state === "warn").length;
        const pListe = [];
        if (items.length > 0) {
            if (pGeraete.length > 0) {
                pListe.push({ kopf: "Sensoren im Fehler" });
            }
            for (const i of items) {
                pListe.push({
                    icon: "triangle-alert",
                    text: [i.geraet, i.sensor].filter((x) => typeof x === "string" && x).join(" · ") || "Sensor",
                    leise: tiText(i.seit) ? "seit " + i.seit : "",
                    titel: tiText(i.text),
                    url: i.url,
                    sensor: tiText(i.sensor),
                    geraet: tiText(i.geraet)
                });
            }
        }
        if (pGeraete.length > 0) {
            pListe.push({ kopf: "Geräte (" + pGeraete.length + ")" });
            for (const g of auffaellig) {
                pListe.push(pZeile(g));
            }
            if (ruhig.length > 0 && (auffaellig.length > 0 || ruhig.length > 8)) {
                pListe.push({ mehr: ruhig.map(pZeile), text: ruhig.length + (auffaellig.length > 0 ? " weitere ohne Befund" : " Geräte ohne Befund") });
            } else {
                for (const g of ruhig) {
                    pListe.push(pZeile(g));
                }
            }
        }
        if (links.length > 0) {
            for (const l of links) {
                pListe.push({
                    icon: "building-2",
                    text: "Kunde in PRTG" + (links.length > 1 && tiText(l.system) ? " (" + l.system.toUpperCase() + ")" : ""),
                    titel: tiText(l.name) || "Geräteübersicht des Kunden",
                    url: l.url,
                    kunde: true
                });
            }
        } else if (prtgKunde) {
            pListe.push({ icon: "building-2", text: "Kunde in PRTG", titel: "Geräteübersicht des Kunden", url: prtgKunde, kunde: true });
        }
        const pZiele = tiZiele(pListe);
        const pStand = tiZeit(prtg.devicesStand);
        const pFuss = [tiText(prtg.devicesNote), pGeraete.length > 0 && pStand ? "Gerätestand " + pStand : ""].filter((x) => x).join(" · ");
        // weder Fehler noch Geraete noch ein Link auf den Kunden: im Monitoring
        // gibt es zu dieser Kundennummer nichts - nicht als "OK" ausgeben
        const prtgFehlt = prtg.status === "ok" && fehler === 0 && items.length === 0 && links.length === 0 && !prtgKunde && pGeraete.length === 0;
        if (prtgFehlt) {
            zeile.appendChild(tiFehlt(v2, "activity", "PRTG",
                "Kunde nicht in PRTG gefunden (keine Gruppe oder Probe mit dieser Kundennummer)."));
        } else if (v2) {
            if (prtg.status === "ok" && isFinite(fehler) && fehler >= 0) {
                // Warnungen: Summe der Sensoren je Geraet; liefert die API
                // keine Zahl, zaehlen die Geraete im Zustand Warnung
                let warnS = 0;
                for (const g of pGeraete) {
                    const w = Number(g.warn);
                    if (isFinite(w) && w > 0) {
                        warnS += w;
                    }
                }
                const nW = warnS > 0 ? warnS : nWarn;
                const nPause = pGeraete.filter((g) => g.state === "paused").length;
                const ton = fehler > 0 ? "error" : (nW > 0 ? "warn" : "ok");
                const zahl = ton === "ok" ? tiZahl("ok", "OK") : tiZahl(ton, ton === "error" ? fehler : nW, "triangle-alert");
                const klar = fehler > 0 ? fehler + " Fehler" : (nW > 0 ? nW + (nW === 1 ? " Warnung" : " Warnungen") : "alles OK");
                const kacheln = [{ n: fehler, text: "Fehler", ton: fehler > 0 ? "error" : "" }];
                if (pGeraete.length > 0) {
                    kacheln.push({ n: nW, text: nW === 1 ? "Warnung" : "Warnungen", ton: nW > 0 ? "warn" : "" });
                    kacheln.push({ n: nPause, text: "Geräte pausiert", ton: "" });
                }
                const kundeUrl = prtgKunde || (links.length > 0 ? links[0].url : "");
                const liste = [{ kacheln: kacheln }];
                if (items.length === 0 && auffaellig.length === 0) {
                    liste.push({ hinweis: "Keine offenen Meldungen" });
                }
                for (const e of pListe) {
                    if (e.kunde === true && links.length <= 1) {
                        continue;   // steht als Knopf im Fuss
                    }
                    liste.push(e.sensor ? Object.assign({}, e, { text: e.sensor, unter: e.geraet, ton: "error" }) : e);
                }
                const titel = fehler > 0
                    ? items.map((i) => [i.geraet, i.sensor, i.text, i.seit ? "seit " + i.seit : ""]
                        .filter((x) => typeof x === "string" && x).join(" · ")).filter((x) => x).join("\n")
                    : "Kein Sensor dieses Kunden im Zustand Fehler" + (nW > 0 ? "; " + klar + "." : ".");
                const o = { zusatz: [zahl], aria: "PRTG, " + klar };
                if (pZiele > 1) {
                    o.liste = liste;
                    o.fuss = [fehler > items.length ? "Weitere " + (fehler - items.length) + " Fehler stehen im Monitoring." : "", pFuss]
                        .filter((x) => x).join(" ");
                    o.menu = { v2: true, breite: "l", fussKnopf: kundeUrl ? { text: "In PRTG öffnen", url: kundeUrl } : null };
                } else {
                    o.url = kundeUrl || (items.length > 0 ? items[0].url : "");
                }
                zeile.appendChild(tiChip("activity", "PRTG", titel, o));
            }
        } else if (prtg.status === "ok" && isFinite(fehler) && fehler > 0) {
            const liste = items.map((i) => [i.geraet, i.sensor, i.text, i.seit ? "seit " + i.seit : ""]
                .filter((x) => typeof x === "string" && x).join(" · ")).filter((x) => x);
            const titel = liste.join("\n") + (fehler > liste.length ? "\n…" : "");
            if (pZiele > 1) {
                zeile.appendChild(tiMenuKnopf("triangle-alert", "PRTG: " + fehler + " Fehler", titel, "__klt_ti_fehler", pListe,
                    [fehler > items.length ? "Weitere " + (fehler - items.length) + " Fehler stehen im Monitoring." : "", pFuss].filter((x) => x).join(" ")));
            } else {
                const ziel = prtgKunde || (items.length > 0 ? items[0].url : "");
                zeile.appendChild(tiKnopf("triangle-alert", "PRTG: " + fehler + " Fehler", titel, ziel, "__klt_ti_fehler"));
            }
        } else if (prtg.status === "ok" && fehler === 0) {
            const titel = "Kein Sensor dieses Kunden im Zustand Fehler" + (nWarn > 0 ? "; " + nWarn + " Gerät(e) mit Warnung." : ".") +
                (pGeraete.length > 0 ? "" : " Warnungen und pausierte Sensoren sind nicht enthalten.");
            const text = nWarn > 0 ? "PRTG: " + nWarn + (nWarn === 1 ? " Warnung" : " Warnungen") : "PRTG ok";
            const icon = nWarn > 0 ? "triangle-alert" : "shield-check";
            const klasse = nWarn > 0 ? "__klt_ti_warn" : "__klt_ti_gut";
            if (pZiele > 1) {
                zeile.appendChild(tiMenuKnopf(icon, text, titel, klasse, pListe, pFuss || "Kein Sensor im Zustand Fehler."));
            } else {
                zeile.appendChild(tiKnopf(icon, text, titel, prtgKunde, klasse));
            }
        }
        zeile.hidden = zeile.childNodes.length === 0;
        if (v2) {
            tbFit(zeile.closest(".__klt_tb"));
        }
    }

    // ---------------------------------------------------------- Ticket-Leiste V2
    // Design-Handoff 2026-12-04 (ftTicketLeisteV2, Standard an): eine Leiste
    // mit zwei Gruppen - links die Systeme des Kunden als Chips (Zeile der
    // Monitoring-Daten), rechts die Aktionen am Ticket (Termin, Nicht
    // erreicht ...). Die Aktions-Knoepfe legen weiter content-termin.js und
    // ensureTeilen() an; hier werden sie nur in die Leiste umgehaengt. Bei
    // wenig Platz wird die Leiste kompakt: Chips ohne Beschriftung, die
    // Aktionen aus TB_UEBERLAUF wandern hinter den Knopf "...".
    const TB_REIHE = ["__tt_termin_tbtn", "__tt_ne_tbtn", "__klt_al_tbtn", "__tt_abo_tbtn", "__tt_route_tbtn", "__tt_makro_tbtn", "__klt_share_btn"];
    const TB_UEBERLAUF = ["__klt_al_tbtn", "__tt_abo_tbtn", "__tt_route_tbtn", "__tt_makro_tbtn", "__klt_share_btn"];
    const TB_HYSTERESE = 16;
    let tbBeobachter = null;

    function tbRang(b) {
        for (let i = 0; i < TB_REIHE.length; i++) {
            if (b.classList.contains(TB_REIHE[i])) {
                return i;
            }
        }
        return TB_REIHE.length;
    }

    // Passt die gruppierte Fassung in die Leiste des Ticketsystems? Sonst
    // kompakt; zurueck erst mit etwas Luft (kein Flackern an der Grenze).
    function tbFit(bar) {
        if (!bar || !bar.isConnected) {
            return;
        }
        const tb = bar.closest(".ap-toolbar--fullscreen-at-top");
        if (!tb) {
            return;
        }
        // Seit 3.64.0 ist der Block mit der Leiste eine Zeile ueber die volle
        // Breite (CSS): links die Leiste, rechts das Blaettern des
        // Ticketsystems. Frei ist, was das Blaettern uebrig laesst.
        const host = bar.parentElement;
        if (!host || host.clientWidth <= 0) {
            return;   // unsichtbar - beim naechsten Durchlauf erneut
        }
        const cs = getComputedStyle(host);
        let frei = host.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
        for (const k of host.children) {
            const ks = getComputedStyle(k);
            const w = k.getBoundingClientRect().width;
            if (k !== bar && w > 0 && ks.position !== "absolute" && ks.position !== "fixed") {
                frei -= w + (parseFloat(ks.marginLeft) || 0) + (parseFloat(ks.marginRight) || 0) + (parseFloat(cs.columnGap) || 0);
            }
        }
        frei = Math.floor(frei);
        if (frei < 120) {
            return;
        }
        const alt = bar.dataset.mode === "kompakt" ? "kompakt" : "gruppiert";
        // Breite der gruppierten Fassung messen (Attribut kurz umstellen)
        if (alt !== "gruppiert") {
            bar.dataset.mode = "gruppiert";
        }
        const bs = getComputedStyle(bar);
        let noetig = (parseFloat(bs.paddingLeft) || 0) + (parseFloat(bs.paddingRight) || 0) +
            (parseFloat(bs.borderLeftWidth) || 0) + (parseFloat(bs.borderRightWidth) || 0);
        let n = 0;
        for (const k of bar.children) {
            const w = k.getBoundingClientRect().width;
            if (w > 0) {
                const ks = getComputedStyle(k);
                // Aktionen bzw. der Strich davor stehen per margin auto
                // rechts - der gemessene linke Rand ist dort kein Bedarf
                let rand = (parseFloat(ks.marginLeft) || 0) + (parseFloat(ks.marginRight) || 0);
                if (k.classList.contains("__klt_tb_akt")) {
                    rand = 0;
                } else if (k.classList.contains("__klt_tb_teiler") && !k.classList.contains("__klt_tb_teiler0")) {
                    rand = (parseFloat(ks.marginRight) || 0) * 2;
                }
                noetig += w + rand;
                n++;
            }
        }
        noetig = Math.ceil(noetig + (parseFloat(bs.columnGap) || 0) * Math.max(0, n - 1));
        let neu = alt;
        if (alt === "gruppiert" && noetig > frei) {
            neu = "kompakt";
        } else if (alt === "kompakt" && frei >= noetig + TB_HYSTERESE) {
            neu = "gruppiert";
        }
        if (bar.dataset.mode !== neu) {
            bar.dataset.mode = neu;
        }
        if (neu !== alt) {
            schliesseTiMenu();
        }
    }

    function ensureLeisteV2() {
        const an = settings.modTicket !== false && settings.ftTicketLeisteV2 === true;
        // Die Zeile selbst haengt an dieser Klasse (CSS), nicht an der fertigen
        // Leiste: das Ticketsystem baut den Block bei jedem Ticketwechsel neu
        // auf - so steht er sofort als Zeile da und springt nicht um.
        if (document.documentElement.classList.contains("klt-tbv2") !== an) {
            document.documentElement.classList.toggle("klt-tbv2", an);
        }
        for (const tb of document.querySelectorAll(".ap-toolbar--fullscreen-at-top")) {
            const host = tb.firstElementChild || tb;
            let bar = null;
            for (const k of host.children) {
                if (k.classList.contains("__klt_tb")) {
                    bar = k;
                }
            }
            if (!an) {
                if (bar) {
                    // zurueck zur alten Leiste: Ticketalter wieder an den
                    // Anfang des Bandes, Aktions-Knoepfe wieder direkt
                    // in den Block; die Chips baut ensureTicketInfo() neu
                    const alter = bar.querySelector(":scope > .__tt_wait_badge");
                    if (alter && tb.parentElement) {
                        tb.parentElement.insertBefore(alter, tb.parentElement.firstChild);
                    }
                    for (const b of Array.from(bar.querySelectorAll(".__klt_tb_akt > .__tt_tbtn"))) {
                        b.classList.remove("__klt_tb_ueber");
                        host.appendChild(b);
                    }
                    bar.remove();
                    schliesseTiMenu();
                }
                continue;
            }
            if (!bar) {
                bar = document.createElement("div");
                bar.className = "__klt_tb";
                bar.dataset.mode = "gruppiert";
                bar.setAttribute("role", "toolbar");
                bar.setAttribute("aria-label", "Ticket-Leiste");
                // Strich hinter dem Ticketalter (nur sichtbar, wenn es da ist)
                const teiler0 = document.createElement("span");
                teiler0.className = "__klt_tb_teiler __klt_tb_teiler0";
                teiler0.setAttribute("aria-hidden", "true");
                bar.appendChild(teiler0);
                const umg = document.createElement("div");
                umg.className = "__klt_tb_umg";
                umg.setAttribute("role", "group");
                umg.setAttribute("aria-label", "Systeme des Kunden");
                const teiler = document.createElement("span");
                teiler.className = "__klt_tb_teiler";
                teiler.setAttribute("aria-hidden", "true");
                const akt = document.createElement("div");
                akt.className = "__klt_tb_akt";
                akt.setAttribute("role", "group");
                akt.setAttribute("aria-label", "Aktionen");
                const mehr = document.createElement("button");
                mehr.type = "button";
                mehr.className = "__klt_tb_mehr __klt_ti_mehr";
                mehr.hidden = true;
                mehr.title = "Weitere Aktionen";
                mehr.setAttribute("aria-label", "Weitere Aktionen");
                mehr.setAttribute("aria-haspopup", "true");
                mehr.setAttribute("aria-expanded", "false");
                klIconText(mehr, "ellipsis", "", 15);
                const oeffne = (fokus) => {
                    const liste = Array.from(akt.querySelectorAll(".__klt_tb_ueber")).map((b) => ({
                        icon: b.__kltIcon ? b.__kltIcon[0] : "",
                        text: (b.__kltIcon ? b.__kltIcon[1] : (b.textContent || "")).trim() || "Aktion",
                        titel: b.title,
                        aktion: () => b.click()
                    }));
                    zeigeTiMenu(mehr, liste, "", { v2: true, breite: "xs", fokus: fokus });
                };
                mehr.addEventListener("click", () => oeffne(false));
                mehr.addEventListener("keydown", (e) => {
                    const p = document.getElementById("__klt_ti_menu");
                    if (e.key === "ArrowDown" && (!p || p.__kltAnker !== mehr)) {
                        e.preventDefault();
                        oeffne(true);
                    }
                });
                akt.appendChild(mehr);
                bar.appendChild(umg);
                bar.appendChild(teiler);
                bar.appendChild(akt);
                host.appendChild(bar);
                if (!tb.__kltTbBeobachtet && typeof ResizeObserver === "function") {
                    if (!tbBeobachter) {
                        tbBeobachter = new ResizeObserver((eintraege) => {
                            for (const en of eintraege) {
                                try {
                                    tbFit(en.target.querySelector(".__klt_tb"));
                                } catch (err) {
                                    console.warn("klToolbox: Leisten-Breite nicht messbar:", err);
                                }
                            }
                        });
                    }
                    tb.__kltTbBeobachtet = true;
                    tbBeobachter.observe(tb);
                }
            }
            const akt = bar.querySelector(".__klt_tb_akt");
            const mehr = akt ? akt.querySelector(".__klt_tb_mehr") : null;
            if (!akt || !mehr) {
                continue;
            }
            // Ticketalter (legt content-termin.js an den Anfang des Bandes)
            // an den Anfang der Leiste holen - eigenes Element, kein Knoten
            // des Ticketsystems. Dessen Blaettern bleibt, wo es ist, und
            // steht per CSS rechts in derselben Zeile.
            const band = tb.parentElement;
            const alter = band ? band.querySelector(":scope > .__tt_wait_badge") : null;
            if (alter) {
                const doppelt = bar.querySelector(":scope > .__tt_wait_badge");
                if (doppelt) {
                    doppelt.remove();
                }
                bar.insertBefore(alter, bar.firstChild);
            }
            // neu angelegte Aktions-Knoepfe einsammeln
            for (const k of Array.from(host.children)) {
                if (k.classList.contains("__tt_tbtn")) {
                    if (TB_UEBERLAUF.some((c) => k.classList.contains(c))) {
                        k.classList.add("__klt_tb_ueber");
                    }
                    akt.insertBefore(k, mehr);
                }
            }
            // feste Reihenfolge; nur umhaengen, wenn sie nicht stimmt
            // (jedes Umhaengen stoesst den Beobachter an)
            const ist = Array.from(akt.children).filter((k) => k !== mehr);
            const soll = ist.slice().sort((a, b) => tbRang(a) - tbRang(b));
            if (soll.some((k, i) => k !== ist[i])) {
                for (const k of soll) {
                    akt.insertBefore(k, mehr);
                }
            }
            const ohne = !akt.querySelector(".__klt_tb_ueber");
            if (mehr.hidden !== ohne) {
                mehr.hidden = ohne;
            }
            tbFit(bar);
        }
    }

    // Fuer content-termin.js: neue Leiste sofort nachziehen (gleich nach dem
    // Anlegen der Knoepfe bzw. vor dem Ticketalter), ohne auf tick() zu warten.
    window.klLeisteV2Sync = function () {
        if (settings.modTicket === false || settings.ftTicketLeisteV2 !== true) {
            return;
        }
        ensureTeilen();
        ensureAuslastungKnopf();
        ensureLeisteV2();
    };

    // Knopf "Zuweisen" (ftAuslastung): oeffnet das Fenster "Bearbeiter
    // zuweisen" aus content-auslastung.js. Steht in der alten Leiste als
    // normaler Knopf, in der neuen bei den Aktionen.
    function ensureAuslastungKnopf() {
        const an = aktiv("ftAuslastung");
        for (const tb of document.querySelectorAll(".ap-toolbar--fullscreen-at-top")) {
            const da = tb.querySelector(".__klt_al_tbtn");
            if (an && !da) {
                const host = tb.firstElementChild || tb;
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "ap-button light __tt_tbtn __klt_al_tbtn";
                btn.title = "Bearbeiter zuweisen – mit der Auslastung der Kollegen aus Microsoft 365";
                klIconText(btn, "users", "Zuweisen");
                btn.addEventListener("click", () => {
                    if (typeof window.klAuslastungPanel === "function") {
                        window.klAuslastungPanel();
                    } else {
                        console.warn("klToolbox: Auslastungs-Modul nicht geladen (Erweiterung neu laden).");
                    }
                });
                host.appendChild(btn);
            } else if (!an && da) {
                da.remove();
            }
        }
    }

    // Vorab-Abfrage beim Oeffnen aus der Ticketliste (Doppelklick): Kunde
    // und Ansprechpartner stehen in der Listenzeile, also laeuft die Abfrage
    // schon, waehrend das Ticketfenster noch aufgebaut wird. Die Antwort
    // merkt der Hintergrund-Dienst; die Anzeige holt sie von dort.
    let tiVorab = null;   // { nr, kunde, contact, at }

    function tiSpalte(gridbox, name) {
        const kopf = Array.from(gridbox.querySelectorAll(".xhdr td"));
        for (let i = 0; i < kopf.length; i++) {
            if ((kopf[i].textContent || "").trim() === name) {
                return i;
            }
        }
        return -1;
    }

    document.addEventListener("dblclick", (e) => {
        try {
            if (!aktiv("ftCockpit") || !e.target || !e.target.closest) {
                return;
            }
            const tr = e.target.closest(".objbox table.obj tbody tr");
            const gridbox = tr ? tr.closest(".gridbox") : null;
            if (!gridbox) {
                return;
            }
            const iKunde = tiSpalte(gridbox, "Kunde");
            const iTicket = tiSpalte(gridbox, "Ticket");
            const iAp = tiSpalte(gridbox, "Ansprechpartner");
            if (iKunde < 0 || iTicket < 0 || !tr.children[iKunde] || !tr.children[iTicket]) {
                return;
            }
            const mk = /^(\d{3,8})\s*-\s/.exec((tr.children[iKunde].textContent || "").trim());
            const mt = /(\d{4,})\s*$/.exec((tr.children[iTicket].textContent || "").trim());
            if (!mk || !mt) {
                return;
            }
            const contact = (iAp >= 0 && tr.children[iAp]) ? (tr.children[iAp].textContent || "").trim().slice(0, 120) : "";
            tiVorab = { nr: mt[1], kunde: mk[1], contact: contact, at: Date.now() };
            chrome.runtime.sendMessage({ type: "ticketInfo", ref: mk[1], contact: contact }, () => {
                // Antwort nur fuer den Zwischenspeicher; Fehler zeigt die Anzeige
                void chrome.runtime.lastError;
            });
            schedule();
        } catch (err) {
            console.warn("klToolbox: Vorab-Abfrage fehlgeschlagen:", err);
        }
    }, true);

    function ensureTicketInfo() {
        const an = aktiv("ftCockpit");
        const feld = an ? duFeld() : null;
        const box = (feld && feld.host) ? feld.host.parentElement : null;
        // Platz: in der Ticket-Leiste vor "Termin" (Wunsch 2026-12-04, wirkt
        // wie aus einem Guss). Die Leiste des Fensters suchen, in dem das
        // Ansprechpartner-Feld liegt; ohne Leiste bleibt die Zeile am Feld.
        let leiste = null;
        for (let el = box; el && el !== document.body && !leiste; el = el.parentElement) {
            const tb = el.querySelector(".ap-toolbar--fullscreen-at-top");
            if (tb) {
                leiste = tb.firstElementChild || tb;
            }
        }
        // Frueh anfangen (gemessen 2026-12-04): das Ticketsystem zeichnet den
        // Kunden rund 3 s vor dem Ansprechpartner-Feld. Sobald Leiste und
        // Kundennummer da sind, schon ohne Ansprechpartner fragen - die
        // Angaben zum Kunden stehen dann sofort da, die zum Ansprechpartner
        // folgen mit der zweiten Abfrage.
        if (!box && an) {
            const tb = ticketToolbar();
            if (tb) {
                leiste = tb.firstElementChild || tb;
            }
        }
        // neue Leiste (ftTicketLeisteV2): die Zeile gehoert in deren linke Gruppe
        if (leiste) {
            for (const k of leiste.children) {
                if (k.classList.contains("__klt_tb")) {
                    leiste = k.querySelector(".__klt_tb_umg") || leiste;
                    break;
                }
            }
        }
        const ziel = leiste || box;
        let kunde = ziel ? klDuKunde() : "";
        // Noch frueher: wurde das Ticket eben aus der Liste geoeffnet, sind
        // Kunde und Ansprechpartner aus der Listenzeile bekannt und die
        // Abfrage laeuft schon (tiVorab). Passt die Ticketnummer im
        // Fenstertitel, gelten diese Angaben, bis das Fenster die eigenen zeigt.
        let vorab = null;
        if (ziel && tiVorab && Date.now() - tiVorab.at < 60000 && (!kunde || kunde === tiVorab.kunde)) {
            if (klTicketNr() === tiVorab.nr) {
                vorab = tiVorab;
                kunde = vorab.kunde;
            }
        }
        for (const z of document.querySelectorAll(".__klt_ti")) {
            if (!ziel || !kunde || z.parentElement !== ziel) {
                z.remove();
            }
        }
        if (!ziel || !kunde) {
            return;
        }
        // waehrend der Ansprechpartner bearbeitet wird, nicht je Tastendruck fragen
        if (feld && document.activeElement === feld.input) {
            return;
        }
        const roh = feld ? (feld.input.value || feld.input.getAttribute("value") || "").trim() : (vorab ? vorab.contact : "");
        let zeile = null;
        for (const z of ziel.children) {
            if (z.classList.contains("__klt_ti")) {
                zeile = z;
            }
        }
        if (!zeile) {
            zeile = document.createElement("div");
            zeile.className = leiste ? "__klt_ti __klt_ti_leiste" : "__klt_ti";
            zeile.hidden = true;
            let vor = null;
            if (leiste) {
                for (const k of leiste.children) {
                    if (!vor && k.classList.contains("__tt_tbtn")) {
                        vor = k;
                    }
                }
            }
            // ohne Knopf (alle abgeschaltet) ans Ende; spaeter angelegte
            // Knoepfe haengen sich dahinter an
            ziel.insertBefore(zeile, vor);
        }
        const stand = kunde + "|" + roh;
        // nur bei Aenderung fragen und schreiben (Observer-Schleife!)
        if (zeile.dataset.stand === stand) {
            return;
        }
        // gleicher Kunde, nur der Ansprechpartner kam dazu oder wechselte:
        // die Anzeige bleibt stehen, bis die neue Antwort da ist
        const gleicherKunde = (zeile.dataset.stand || "").split("|")[0] === kunde;
        zeile.dataset.stand = stand;
        // Jeder Durchlauf bekommt eine eigene Kennung: Antworten und Zeitgeber
        // eines FRUEHEREN Durchlaufs zum selben Kunden und Ansprechpartner
        // (z. B. vor der Neuanmeldung gestartet) duerfen die Anzeige des
        // aktuellen nicht mehr ueberschreiben (Meldung 2026-12-11).
        const lauf = String(Date.now()) + "-" + String(Math.random()).slice(2, 8);
        zeile.dataset.lauf = lauf;
        const aktuell = () => zeile.isConnected && zeile.dataset.stand === stand && zeile.dataset.lauf === lauf;
        // Steht in der Zeile nichts oder nur ein Hinweis-Knopf (auch
        // "Wird geprüft…"), darf eine ausbleibende Antwort gemeldet werden
        const nurHinweis = () => zeile.childNodes.length === 0 || !!zeile.querySelector(".__klt_ti_aus");
        if (!gleicherKunde) {
            zeile.textContent = "";
            zeile.hidden = true;
        }
        // eine offene Liste nicht unter der Maus wegziehen: warten, bis sie zu ist
        const zeigeWennFrei = (data, n) => {
            if (!aktuell()) {
                return;
            }
            if (n > 0 && zeile.childNodes.length > 0 && document.getElementById("__klt_ti_menu")) {
                setTimeout(() => zeigeWennFrei(data, n - 1), 1500);
                return;
            }
            zeigeTicketInfo(zeile, data);
        };
        // rest = weitere Versuche, solange die API "cipp.pending" meldet
        // (Benutzerliste des Kunden wird dort gerade erst geladen)
        // sichtbarer Hinweis statt leerer Leiste (Wunsch 2026-12-04); Klick
        // fragt erneut (Fehler merkt der Hintergrund-Dienst eine Minute)
        const melde = (grund, reauth, seite) => {
            if (!aktuell()) {
                return;
            }
            if (seite) {
                klDiag("Monitoring (Seite)", String(grund).slice(0, 200));
            }
            console.info("klToolbox: Monitoring-Daten nicht verfügbar:", grund);
            zeile.textContent = "";
            schliesseTiMenu();
            // Microsoft-Anmeldung abgelaufen (Meldung 2026-12-08: der Hinweis
            // "Monitoring nicht erreichbar" fuehrte in die Irre): sagen, was
            // fehlt - der Klick meldet neu an und fragt danach erneut
            if (reauth) {
                const a = tiKnopf("key-round", "Microsoft 365: neu anmelden",
                    "Die Anmeldung bei Microsoft 365 ist abgelaufen – ohne sie kommen keine Monitoring-Daten.\nKlick: neu anmelden", "", "__klt_ti_aus");
                a.classList.remove("__klt_ti_ohne");
                a.addEventListener("click", () => {
                    a.disabled = true;
                    klIconText(a, "key-round", "Anmeldung läuft…");
                    const nochmal = (fehler) => {
                        if (!a.isConnected) {
                            return;
                        }
                        a.disabled = false;
                        klIconText(a, "key-round", "Microsoft 365: neu anmelden");
                        a.title = "Anmeldung fehlgeschlagen: " + String(fehler).slice(0, 300) + "\nKlick: erneut versuchen";
                    };
                    try {
                        chrome.runtime.sendMessage({ type: "m365Reauth" }, (res) => {
                            const fehler = chrome.runtime.lastError
                                ? chrome.runtime.lastError.message
                                : (res && res.ok ? "" : ((res && res.error) || "keine Antwort"));
                            if (fehler) {
                                nochmal(fehler);
                                return;
                            }
                            zeile.dataset.stand = "";
                            ensureTicketInfo();
                        });
                    } catch (err) {
                        nochmal(err && err.message || err);
                    }
                });
                zeile.appendChild(a);
                zeile.hidden = false;
                return;
            }
            const h = tiKnopf("triangle-alert", "Monitoring nicht erreichbar",
                String(grund).slice(0, 300) + "\nKlick: erneut versuchen", "", "__klt_ti_aus");
            h.classList.remove("__klt_ti_ohne");
            // Erneut fragen - am gemerkten Fehler des Hintergrund-Dienstes
            // vorbei (erneut). Der Knopf zeigt kurz "Wird geprüft…", damit
            // der Klick sichtbar etwas tut, auch wenn wieder derselbe
            // Fehler kommt (Meldung 2026-12-09: "geklickt, es passiert nichts").
            const nochmal = () => {
                if (!h.isConnected || h.disabled) {
                    return;
                }
                h.disabled = true;
                klIconText(h, "refresh-cw", "Wird geprüft…");
                setTimeout(() => {
                    if (!aktuell()) {
                        return;
                    }
                    // Kunde bleibt im Merker: so bleibt der Knopf stehen, bis die Antwort da ist
                    zeile.dataset.stand = kunde + "|?erneut";
                    zeile.dataset.erneut = "1";
                    ensureTicketInfo();
                }, 700);
            };
            h.addEventListener("click", nochmal);
            zeile.appendChild(h);
            zeile.hidden = false;
            // Kurze Ausfaelle (Neustart der Monitoring-API) heilen von selbst:
            // nach 30 s noch einmal fragen, hoechstens dreimal je Ticket
            const auto = Number(zeile.dataset.auto) || 0;
            if (auto < 3) {
                setTimeout(() => {
                    if (h.isConnected && zeile.dataset.stand === stand) {
                        zeile.dataset.auto = String(auto + 1);
                        nochmal();
                    }
                }, 30000);
            }
        };
        const frage = (rest) => {
            // Bleibt die Antwort aus (Hintergrund-Dienst haengt, z. B. an der
            // Anmeldung), darf die Leiste nicht still leer bleiben
            let da = false;
            const wache = setTimeout(() => {
                if (!da && nurHinweis()) {
                    melde("Keine Antwort der Erweiterung nach 20 Sekunden.", false, true);
                }
            }, 20000);
            const erneut = zeile.dataset.erneut === "1";
            delete zeile.dataset.erneut;
            const antwort = (res) => {
                da = true;
                clearTimeout(wache);
                if (chrome.runtime.lastError) {
                    if (nurHinweis()) {
                        melde("Die Erweiterung hat nicht geantwortet: " + String(chrome.runtime.lastError.message || ""), false, true);
                    }
                    return;
                }
                if (!aktuell()) {
                    return;
                }
                if (!res || !res.ok || !res.data) {
                    if (res && res.error) {
                        melde(res.error, res.reauth === true);
                    }
                    return;
                }
                delete zeile.dataset.auto;
                zeigeWennFrei(res.data, 40);
                if (rest > 0 && res.data.cipp && res.data.cipp.pending === true) {
                    setTimeout(() => {
                        if (aktuell()) {
                            frage(rest - 1);
                        }
                    }, rest > 1 ? 2000 : 5000);
                }
            };
            try {
                chrome.runtime.sendMessage({ type: "ticketInfo", ref: kunde, contact: roh, erneut: erneut }, antwort);
            } catch (err) {
                // sonst ueberschriebe die Wache nach 20 s den Hinweis "Seite neu laden"
                clearTimeout(wache);
                throw err;
            }
        };
        try {
            frage(2);
        } catch (err) {
            console.warn("klToolbox: Monitoring-Daten nicht abrufbar:", err);
            // Haeufigster Grund (2026-12-04): die Erweiterung wurde neu
            // geladen oder aktualisiert, waehrend diese Seite offen war -
            // dann erreicht die Seite die Erweiterung nicht mehr, bis sie
            // neu geladen wird. Sichtbar sagen statt leer bleiben.
            zeile.textContent = "";
            const h = tiKnopf("refresh-cw", "klToolbox: Seite neu laden",
                "Die Erweiterung wurde neu geladen oder aktualisiert. Diese Seite erreicht sie erst nach dem Neuladen (F5) wieder.\n" +
                String(err && err.message || err).slice(0, 200) + "\nKlick: Seite neu laden", "", "__klt_ti_aus");
            h.classList.remove("__klt_ti_ohne");
            h.addEventListener("click", () => {
                if (confirm("Seite jetzt neu laden? Nicht gespeicherte Eingaben im Ticket gehen verloren.")) {
                    location.reload();
                }
            });
            zeile.appendChild(h);
            zeile.hidden = false;
        }
    }

    // ---------------------------------------------------------- Ticket-Roulette
    // Wer nicht weiss, welches Ticket er nehmen soll: Das Roulette lost eines
    // der Tickets OHNE Bearbeiter aus der ganzen Liste aus (ftRouletteNurFrei
    // aus = alle Tickets der Liste). Es weist nichts zu und
    // speichert nichts - es markiert nur eine Zeile und bietet "Oeffnen" an.
    // Spalten ueber die Header-IDs des Grids (geprueft 2026-11-30):
    // _assignees (unbesetzt = Text "Keine Bearbeiter"), _id, _customer, _subject.

    const ROUL_SPRUECHE = [
        "Rien ne va plus.",
        "Das Schicksal hat gesprochen.",
        "Keine Ausreden mehr.",
        "Dieses Ticket hat auf dich gewartet.",
        "Glückwunsch. Oder Beileid.",
        "Die Kugel ist gefallen.",
        "Einer muss es ja machen.",
        "Das Los ist unbestechlich.",
        "Frisch gezogen, nur für dich.",
        "Heute ist dein Glückstag. Vielleicht."
    ];
    let roulLaeuft = false;

    function gridSpalte(grid, suffix) {
        const hdr = Array.from(grid.querySelectorAll(".xhdr table.hdr tr")).find((r) => r.querySelector("td"));
        if (!hdr) {
            return -1;
        }
        return Array.from(hdr.children).findIndex((td) => !!td.querySelector("[id$='_" + suffix + "']"));
    }

    // Alle Ticketzeilen der Liste (nicht weggefilterte); mit ftRouletteNurFrei
    // nur die ohne Bearbeiter
    function roulKandidaten(grid) {
        const iB = gridSpalte(grid, "assignees");
        const iId = gridSpalte(grid, "id");
        // gueltige Ticketzeile = Nummer in der ID-Spalte (frisch nachgeladene
        // Zeilen tragen die Wartezeit-Anzeige noch nicht)
        const rows = gridRows(grid).filter((tr) => iId >= 0
            ? /\d{4,10}\s*$/.test(((tr.children[iId] || {}).textContent || "").trim())
            : !!tr.querySelector(".__tt_list_age"));
        if (settings.ftRouletteNurFrei === false) {
            return { rows: rows, spalteFehlt: false, alle: true, geladen: rows.length };
        }
        if (iB < 0) {
            return { rows: rows, spalteFehlt: true, geladen: rows.length };
        }
        return {
            rows: rows.filter((tr) => tr.children[iB] && /keine bearbeiter/i.test(tr.children[iB].textContent || "")),
            spalteFehlt: false,
            geladen: rows.length
        };
    }

    function roulZeilenDaten(grid, tr) {
        const zelle = (suffix) => {
            const i = gridSpalte(grid, suffix);
            return (i >= 0 && tr.children[i]) ? tr.children[i] : null;
        };
        const idZelle = zelle("id");
        const kdZelle = zelle("customer");
        const bzZelle = zelle("subject");
        const nr = idZelle ? (/(\d{4,10})\s*$/.exec((idZelle.textContent || "").trim()) || [])[1] || "" : "";
        const age = tr.querySelector(".__tt_list_age");
        const bbZelle = zelle("assignees");
        const bearbeiter = bbZelle ? (bbZelle.textContent || "").replace(/\s+/g, " ").trim() : "";
        return {
            bearbeiter: /keine bearbeiter/i.test(bearbeiter) ? "" : bearbeiter,
            nr: nr,
            kunde: kdZelle ? ((kdZelle.firstElementChild || kdZelle).textContent || "").trim() : "",
            bezeichnung: bzZelle ? (bzZelle.textContent || "").trim() : "",
            wartezeit: age ? (age.title || "") : ""
        };
    }

    function roulMarkiere(grid, tr, sieger) {
        grid.querySelectorAll("tr.__klt_roul, tr.__klt_roul_win").forEach((r) => {
            r.classList.remove("__klt_roul", "__klt_roul_win");
        });
        if (tr) {
            tr.classList.add(sieger ? "__klt_roul_win" : "__klt_roul");
        }
    }

    function roulBuehneAb() {
        document.querySelectorAll(".__klt_roul_spot").forEach((s) => s.remove());
        document.querySelectorAll(".gridbox.__klt_roul_an").forEach((g) => g.classList.remove("__klt_roul_an"));
        document.querySelectorAll("tr.__klt_roul_kand, tr.__klt_roul_spur, tr[style*='--klt-rc']").forEach((r) => {
            r.classList.remove("__klt_roul_kand", "__klt_roul_spur");
            r.style.removeProperty("--klt-rc");
        });
    }

    function schliesseRoulette() {
        const p = document.getElementById("__klt_roul");
        if (!roulLaeuft) {
            roulBuehneAb();
        }
        document.querySelectorAll("tr.__klt_roul, tr.__klt_roul_win").forEach((r) => {
            r.classList.remove("__klt_roul", "__klt_roul_win");
        });
        if (p) {
            p.remove();
            return true;
        }
        return false;
    }

    function warte(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    // Die Animation in drei Akten - bunt und ueber die GANZE Liste:
    //  1. Kessel: Die Liste dreht einmal komplett durch (bis ganz unten und
    //     zurueck). Dabei rendert das Ticketsystem alle Zeilen nach - erst
    //     danach steht fest, welche Tickets im Topf sind (geprueft 2026-11-30:
    //     52 -> 64 Zeilen nach einem Durchlauf). Unterwegs blitzen Zeilen
    //     in wechselnden Farben auf.
    //  2. Anfahrt: Die Liste faehrt zum (jetzt gelosten) Gewinner.
    //  3. Kugel: Ein bunter Lichtbalken springt kreuz und quer durch die
    //     sichtbaren Kandidaten, pendelt dann um den Gewinner aus - mal
    //     darueber, mal darunter, immer knapper - und rastet ein.
    const ROUL_FARBEN = ["#e53935", "#fb8c00", "#fdd835", "#43a047", "#00acc1", "#1e88e5", "#8e24aa", "#d81b60"];

    function roulBlitz(tr, farbe) {
        tr.style.setProperty("--klt-rc", farbe);
        tr.classList.remove("__klt_roul_spur");
        void tr.offsetWidth; // Neustart der Animation erzwingen
        tr.classList.add("__klt_roul_spur");
    }

    // Liste weich an eine Position fahren; unterwegs blitzen sichtbare Zeilen
    function roulFahre(grid, box, ziel, ms, blitzen) {
        return new Promise((resolve) => {
            const start = box.scrollTop;
            const weg = ziel - start;
            const t0 = performance.now();
            let letzterBlitz = 0;
            let farbe = Math.floor(Math.random() * ROUL_FARBEN.length);
            const schritt = (jetzt) => {
                const t = Math.min(1, (jetzt - t0) / Math.max(1, ms));
                const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                box.scrollTop = start + weg * e;
                if (blitzen && jetzt - letzterBlitz > 55) {
                    letzterBlitz = jetzt;
                    const bb = box.getBoundingClientRect();
                    const sichtbar = gridRows(grid).filter((tr) => {
                        const r = tr.getBoundingClientRect();
                        return r.bottom > bb.top && r.top < bb.bottom;
                    });
                    if (sichtbar.length > 0) {
                        roulBlitz(sichtbar[Math.floor(Math.random() * sichtbar.length)], ROUL_FARBEN[farbe++ % ROUL_FARBEN.length]);
                    }
                }
                if (t < 1) {
                    requestAnimationFrame(schritt);
                } else {
                    resolve();
                }
            };
            requestAnimationFrame(schritt);
        });
    }

    // Akt 1: einmal ganz durch (laedt alle Zeilen); ohne Animation in Spruengen
    async function roulLadeAlle(grid, box, ruhig) {
        const max = box.scrollHeight - box.clientHeight;
        if (max <= 4) {
            return;
        }
        const seiten = max / Math.max(1, box.clientHeight);
        if (ruhig) {
            const merk = box.scrollTop;
            for (let y = 0; y <= max; y += Math.round(box.clientHeight * 0.8)) {
                box.scrollTop = y;
                await warte(40);
            }
            box.scrollTop = max;
            await warte(80);
            box.scrollTop = merk;
            return;
        }
        // Seitenweise mit kurzem Halt: Das Grid rendert neue Zeilen erst, wenn
        // die Liste kurz steht. Eine Durchfahrt in einem Zug liess Zeilen aus
        // (Test 2026-11-30: 41 statt aller Tickets im Topf). Sehr lange Listen:
        // nach 12 Seiten ist Schluss, im Topf ist dann, was geladen wurde.
        // An jedem Halt warten, bis keine Zeilen mehr dazukommen: das Grid
        // laedt verzoegert nach (Test: 50 von 62 Tickets bei festem Halt von
        // 130 ms). Hoechstens 900 ms je Halt.
        const zeilenZahl = () => grid.querySelectorAll(".objbox table.obj tbody tr").length;
        const warteStabil = async () => {
            await warte(140);
            let zahl = zeilenZahl();
            let ruhe = 0;
            for (let i = 0; i < 12 && ruhe < 2; i++) {
                await warte(65);
                const neu = zeilenZahl();
                ruhe = (neu === zahl) ? ruhe + 1 : 0;
                zahl = neu;
            }
        };
        const schrittweite = Math.max(60, Math.round(box.clientHeight * 0.7));
        let y = 0;
        let seite = 0;
        while (y < max && seite < 12) {
            y = Math.min(max, y + schrittweite);
            seite++;
            await roulFahre(grid, box, y, 230, true);
            await warteStabil();
        }
        await roulFahre(grid, box, 0, Math.max(450, Math.min(1200, seiten * 320)), true);
    }

    // Akt 3: der Lichtbalken
    async function roulKugel(grid, box, kandidaten, sieger) {
        const br = box.getBoundingClientRect();
        const buehne = kandidaten.filter((tr) => {
            const r = tr.getBoundingClientRect();
            return r.top >= br.top - 1 && r.bottom <= br.bottom + 1;
        });
        const n = buehne.length;
        const ziel = buehne.indexOf(sieger);
        if (ziel === -1 || n < 2) {
            return;
        }
        const spot = document.createElement("div");
        spot.className = "__klt_roul_spot";
        let farbe = Math.floor(Math.random() * ROUL_FARBEN.length);
        const setze = (tr, ms, einrasten) => {
            const r = tr.getBoundingClientRect();
            const bb = box.getBoundingClientRect();
            spot.style.setProperty("--klt-rc", ROUL_FARBEN[farbe % ROUL_FARBEN.length]);
            spot.style.width = Math.max(40, box.clientWidth - 4) + "px";
            spot.style.height = Math.max(8, r.height - 2) + "px";
            spot.style.transition = "transform " + Math.round(ms) + "ms " +
                (einrasten ? "cubic-bezier(.2,.85,.3,1.3)" : "cubic-bezier(.3,.1,.3,1)") +
                ", opacity 160ms ease, border-color 120ms linear";
            spot.style.transform = "translate(" + Math.round(bb.left + 2) + "px," + Math.round(r.top + 1) + "px)";
        };
        // Sprungfolge: erst kreuz und quer, dann um den Gewinner auspendeln
        const folge = [];
        let pos = Math.floor(Math.random() * n);
        const wild = 6 + Math.floor(Math.random() * 3);
        for (let i = 0; i < wild; i++) {
            let neu = Math.floor(Math.random() * n);
            if (neu === pos) {
                neu = (neu + 1 + Math.floor(Math.random() * (n - 1))) % n;
            }
            pos = neu;
            folge.push({ i: pos, ms: 70 + i * 8 });
        }
        let seite = Math.random() < 0.5 ? 1 : -1;
        const weiten = [5, 4, 3, 2, 2, 1, 1];
        weiten.forEach((w, k) => {
            let neu = ziel + seite * w;
            if (neu < 0 || neu > n - 1) {
                neu = ziel - seite * w; // am Rand: zur anderen Seite ausweichen
            }
            neu = Math.max(0, Math.min(n - 1, neu));
            if (neu === pos && n > 2) {
                neu = Math.max(0, Math.min(n - 1, neu + (neu < n - 1 ? 1 : -1)));
            }
            pos = neu;
            folge.push({ i: pos, ms: 120 + Math.pow((k + 1) / weiten.length, 1.7) * 340 });
            seite = -seite;
        });
        folge.push({ i: ziel, ms: 540, fest: true });
        try {
            grid.classList.add("__klt_roul_an");
            kandidaten.forEach((tr) => tr.classList.add("__klt_roul_kand"));
            let vorher = buehne[folge[0].i];
            setze(vorher, 0, false);
            document.documentElement.appendChild(spot);
            await warte(30);
            spot.classList.add("an");
            await warte(140);
            for (let k = 1; k < folge.length; k++) {
                const tr = buehne[folge[k].i];
                if (!tr.isConnected || !spot.isConnected) {
                    return;
                }
                roulBlitz(vorher, ROUL_FARBEN[farbe % ROUL_FARBEN.length]);
                farbe++;
                setze(tr, folge[k].ms * 0.85, folge[k].fest === true);
                vorher = tr;
                await warte(folge[k].ms);
            }
            // einrasten: Regenbogen-Ring, dann loest sich der Balken
            spot.classList.add("fest");
            await warte(520);
            spot.classList.add("weg");
            await warte(240);
        } finally {
            roulBuehneAb();
        }
    }

    // Konfetti aus der Gewinnerzeile (Web Animations API, raeumt sich selbst weg)
    function roulKonfetti(tr) {
        const r = tr.getBoundingClientRect();
        const farben = ROUL_FARBEN;
        const x0 = r.left + Math.min(r.width, 600) / 2;
        const y0 = r.top + r.height / 2;
        for (let i = 0; i < 44; i++) {
            const teil = document.createElement("div");
            teil.className = "__klt_konfetti";
            teil.style.left = x0 + "px";
            teil.style.top = y0 + "px";
            teil.style.background = farben[i % farben.length];
            if (i % 3 === 0) {
                teil.style.borderRadius = "50%";
            }
            document.documentElement.appendChild(teil);
            const winkel = Math.random() * Math.PI * 2;
            const weite = 90 + Math.random() * 260;
            const dx = Math.cos(winkel) * weite;
            const dy = Math.sin(winkel) * weite - 120;
            const anim = teil.animate([
                { transform: "translate(0,0) rotate(0deg)", opacity: 1 },
                { transform: "translate(" + dx + "px," + dy + "px) rotate(" + (Math.random() * 720 - 360) + "deg)", opacity: 1, offset: 0.6 },
                { transform: "translate(" + (dx * 1.15) + "px," + (dy + 260) + "px) rotate(" + (Math.random() * 1080 - 540) + "deg)", opacity: 0 }
            ], { duration: 1300 + Math.random() * 700, easing: "cubic-bezier(.15,.7,.3,1)" });
            anim.onfinish = () => teil.remove();
            setTimeout(() => teil.remove(), 2600);
        }
    }

    // "(62 Datensaetze)" aus der Filterleiste ueber dem Grid; 0 = unbekannt
    function roulDatensaetze(grid) {
        const rsGrid = grid.closest("rs-grid");
        const leiste = rsGrid ? rsGrid.previousElementSibling : null;
        const m = leiste ? /\((\d+)\s+Datens/.exec(leiste.textContent || "") : null;
        return m ? Number(m[1]) : 0;
    }

    function zeigeRoulErgebnis(grid, tr, anzahl, spalteFehlt, btn, geladen) {
        const alt = document.getElementById("__klt_roul");
        if (alt) {
            alt.remove();
        }
        const panel = document.createElement("div");
        panel.id = "__klt_roul";
        panel.className = "klt-panel klt-scope";
        const head = document.createElement("div");
        head.className = "klt-head";
        klIconText(head, "dices", " Ticket-Roulette", 16);
        panel.appendChild(head);
        const body = document.createElement("div");
        body.className = "klt-roul-body";
        const zeile = (cls, text) => {
            const d = document.createElement("div");
            d.className = cls;
            d.textContent = text;
            body.appendChild(d);
            return d;
        };
        const bar = document.createElement("div");
        bar.className = "klt-roul-bar";
        const knopf = (text, primaer, aktion) => {
            const b = document.createElement("button");
            b.type = "button";
            if (primaer) {
                b.className = "klt-primary";
            }
            b.textContent = text;
            b.addEventListener("click", aktion);
            bar.appendChild(b);
            return b;
        };
        if (!tr) {
            zeile("klt-roul-spruch", "Der Topf ist leer.");
            zeile("klt-roul-text", settings.ftRouletteNurFrei === false
                ? "Die Liste ist leer. Feierabend? Oder der Filter ist zu streng."
                : "In der Liste gibt es kein Ticket ohne Bearbeiter. Feierabend? Oder der Filter ist zu streng.");
            knopf("Schließen", true, () => schliesseRoulette());
        } else {
            const d = roulZeilenDaten(grid, tr);
            zeile("klt-roul-spruch", ROUL_SPRUECHE[Math.floor(Math.random() * ROUL_SPRUECHE.length)]);
            zeile("klt-roul-nr", d.nr ? "#" + d.nr : "Ticket");
            if (d.kunde) {
                zeile("klt-roul-kunde", d.kunde);
            }
            if (d.bezeichnung) {
                zeile("klt-roul-text", d.bezeichnung);
            }
            if (d.bearbeiter) {
                zeile("klt-roul-info", "Bearbeiter: " + d.bearbeiter);
            }
            if (d.wartezeit) {
                zeile("klt-roul-info", d.wartezeit);
            }
            zeile("klt-roul-info", anzahl + (anzahl === 1 ? " Ticket" : " Tickets") + " im Topf" +
                (settings.ftRouletteNurFrei === false ? " (alle Tickets der Liste)"
                    : (spalteFehlt ? " (Spalte „Bearbeiter“ ist ausgeblendet – alle Zeilen)" : " ohne Bearbeiter")));
            // Das Ticketsystem laedt lange Listen blockweise und manchmal nicht
            // bis zum Ende (geprueft 2026-11-30: 50 von 62, auch bei Scrollen
            // von Hand) - dann offen sagen, dass nicht alles im Topf sein konnte
            const gesamt = roulDatensaetze(grid);
            if (gesamt > 0 && geladen > 0 && geladen < gesamt) {
                zeile("klt-roul-info", "Hinweis: Die Liste hat erst " + geladen + " von " + gesamt + " Tickets geladen.");
            }
            knopf("Schließen", false, () => schliesseRoulette());
            if (anzahl > 1) {
                knopf("Nochmal drehen", false, () => {
                    schliesseRoulette();
                    dreheRoulette(btn);
                });
            }
            knopf("Ticket öffnen", true, () => {
                schliesseRoulette();
                if (tr.isConnected) {
                    maus(tr.children[Math.min(5, tr.children.length - 1)], "dblclick");
                }
            });
        }
        body.appendChild(bar);
        panel.appendChild(body);
        document.documentElement.appendChild(panel);
        // Karte an die Gewinnerzeile haengen (darunter, sonst darueber), damit
        // die Zeile sichtbar bleibt; passt beides nicht, bleibt sie mittig
        if (tr && tr.isConnected && grid) {
            const r = tr.getBoundingClientRect();
            const g = grid.getBoundingClientRect();
            const h = panel.offsetHeight;
            let top = null;
            if (r.bottom + 14 + h < window.innerHeight - 8) {
                top = r.bottom + 14;
            } else if (r.top - 14 - h > 8) {
                top = r.top - 14 - h;
            }
            if (top !== null) {
                panel.classList.add("an-zeile");
                panel.style.top = Math.round(top) + "px";
                panel.style.left = Math.round(g.left + Math.min(g.width, window.innerWidth - g.left) / 2) + "px";
            }
        }
    }

    async function dreheRoulette(btn) {
        if (roulLaeuft) {
            return;
        }
        const grid = ticketGrid();
        const box = grid ? grid.querySelector(".objbox") : null;
        if (!grid || !box) {
            return;
        }
        schliesseRoulette();
        roulLaeuft = true;
        if (btn) {
            btn.classList.add("dreht");
        }
        try {
            const ruhig = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
            // Akt 1: ganze Liste durchdrehen - danach sind alle Zeilen da
            await roulLadeAlle(grid, box, ruhig);
            const k = roulKandidaten(grid);
            if (k.rows.length === 0) {
                roulBuehneAb();
                zeigeRoulErgebnis(grid, null, 0, k.spalteFehlt, btn, k.geladen);
                return;
            }
            const sieger = k.rows[Math.floor(Math.random() * k.rows.length)];
            // Akt 2: zum Gewinner fahren (mittig, soweit die Liste es zulaesst)
            const br = box.getBoundingClientRect();
            const sr = sieger.getBoundingClientRect();
            const ziel = Math.max(0, Math.min(box.scrollHeight - box.clientHeight,
                box.scrollTop + (sr.top - br.top) - (box.clientHeight - sr.height) / 2));
            if (ruhig) {
                box.scrollTop = ziel;
            } else {
                await roulFahre(grid, box, ziel, 750, true);
                await warte(80);
                // Akt 3: der Lichtbalken
                if (k.rows.length > 1) {
                    await roulKugel(grid, box, k.rows, sieger);
                }
            }
            if (!sieger.isConnected) {
                // Liste wurde waehrend des Drehens neu aufgebaut
                roulMarkiere(grid, null, false);
                return;
            }
            roulMarkiere(grid, sieger, true);
            if (!ruhig) {
                roulKonfetti(sieger);
            }
            zeigeRoulErgebnis(grid, sieger, k.rows.length, k.spalteFehlt, btn, k.geladen);
        } catch (err) {
            console.warn("klToolbox: Ticket-Roulette fehlgeschlagen:", err);
        } finally {
            roulBuehneAb();
            roulLaeuft = false;
            if (btn) {
                btn.classList.remove("dreht");
            }
        }
    }

    // ---------------------------------------------------------- Filter-Chips

    // Jeder Chip prueft die Daten der Wartezeit-Anzeige einer Zeile:
    // data-s = Ampelstufe (1-4, n = neutral/erledigt), data-m = Alter in Minuten
    const CHIPS = [
        { id: "faellig", name: "Überfällig", title: "Ampelstufe 3 und 4", test: (d) => d.s === "3" || d.s === "4" },
        { id: "alt7", name: "Älter als 7 Tage", title: "Erstellt vor mehr als 7 Tagen", test: (d) => d.m > 7 * 1440 },
        { id: "heute", name: "Heute neu", title: "In den letzten 24 Stunden erstellt", test: (d) => d.m < 1440 },
        { id: "wartet", name: "Wartet", title: "Neutral eingefärbte Tickets (Warten auf …, Erledigt)", test: (d) => d.s === "n" }
    ];
    let chipAktiv = "";

    function ensureChips() {
        const alt = document.querySelector(".__klt_chips");
        const mitChips = aktiv("ftFilterChips");
        const mitRoulette = aktiv("ftRoulette");
        const grid = (mitChips || mitRoulette) ? ticketGrid() : null;
        if (!mitChips && chipAktiv) {
            chipAktiv = "";
        }
        if (!grid) {
            if (alt) {
                alt.remove();
            }
            schliesseRoulette();
            if (chipAktiv || document.querySelector("tr.__klt_hidden")) {
                document.querySelectorAll("tr.__klt_hidden").forEach((tr) => tr.classList.remove("__klt_hidden"));
            }
            return;
        }
        // Platz: die Filterleiste direkt ueber dem Grid, rechts unten (dort ist
        // die dritte Zeile frei). NICHT vor das Grid einfuegen - dessen Hoehe
        // rechnet das Ticketsystem fest aus, eine Zeile davor schiebt es um
        // ihre Hoehe aus dem Fenster (geprueft 2026-11-11).
        const rsGrid = grid.closest("rs-grid");
        const host = rsGrid ? rsGrid.previousElementSibling : null;
        if (!host || !host.classList.contains("ap-toolbar")) {
            if (alt) {
                alt.remove();
            }
            return;
        }
        let leiste = alt;
        const cfg = (mitChips ? "c" : "") + (mitRoulette ? "r" : "");
        if (!leiste || leiste.parentElement !== host || leiste.dataset.cfg !== cfg) {
            if (leiste) {
                leiste.remove();
            }
            if (!host.classList.contains("__klt_chips_host")) {
                host.classList.add("__klt_chips_host");
            }
            leiste = document.createElement("div");
            leiste.className = "__klt_chips";
            leiste.dataset.cfg = cfg;
            const icon = mitChips ? klIcon("filter", 14) : null;
            if (icon) {
                icon.setAttribute("class", "klt-ico");
                leiste.appendChild(icon);
            }
            for (const chip of (mitChips ? CHIPS : [])) {
                const b = document.createElement("button");
                b.type = "button";
                b.dataset.chip = chip.id;
                b.title = chip.title;
                b.textContent = chip.name;
                b.addEventListener("click", () => {
                    chipAktiv = (chipAktiv === chip.id) ? "" : chip.id;
                    applyChips();
                });
                leiste.appendChild(b);
            }
            const info = document.createElement("span");
            info.className = "klt-chips-info";
            leiste.appendChild(info);
            // Roulette: ganz rechts, nur das Symbol (Vorgabe Felix 2026-11-30);
            // die Erklaerung steht im Tooltip
            if (mitRoulette) {
                const rb = document.createElement("button");
                rb.type = "button";
                rb.className = "klt-roul-btn";
                rb.title = "Ticket-Roulette: lost eines der Tickets ohne Bearbeiter aus dieser Liste aus (weist nichts zu)";
                rb.setAttribute("aria-label", "Ticket-Roulette");
                const wuerfel = klIcon("dices", 15);
                if (wuerfel) {
                    wuerfel.setAttribute("class", "klt-ico");
                    rb.appendChild(wuerfel);
                } else {
                    rb.textContent = "Roulette";
                }
                rb.addEventListener("click", () => dreheRoulette(rb));
                leiste.appendChild(rb);
            }
            host.appendChild(leiste);
            pruefePlatz();
        }
        applyChips();
    }

    // Reicht der freie Bereich rechts unten in der Filterleiste nicht (schmales
    // Fenster), werden die Chips ausgeblendet statt Filterfelder zu ueberdecken.
    function pruefePlatz() {
        const leiste = document.querySelector(".__klt_chips");
        const host = leiste ? leiste.parentElement : null;
        if (!leiste || !host) {
            return;
        }
        leiste.classList.remove("eng");
        const hr = host.getBoundingClientRect();
        const lr = leiste.getBoundingClientRect();
        let belegtBis = hr.left;
        for (const el of host.querySelectorAll("a, select, input, label, span, div")) {
            if (el.childElementCount !== 0 || leiste.contains(el)) {
                continue;
            }
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.bottom > lr.top && r.top < lr.bottom && r.right < lr.right) {
                belegtBis = Math.max(belegtBis, r.right);
            }
        }
        const eng = belegtBis + 12 > lr.left;
        leiste.classList.toggle("eng", eng);
        if (eng && chipAktiv) {
            chipAktiv = "";
            applyChips();
        }
    }
    window.addEventListener("resize", () => {
        clearTimeout(pruefePlatz.timer);
        pruefePlatz.timer = setTimeout(pruefePlatz, 300);
    });

    // Zeilen ein-/ausblenden. Schreibt nur bei Aenderung (Observer-Schleife!).
    function applyChips() {
        const leiste = document.querySelector(".__klt_chips");
        const grid = ticketGrid();
        if (!leiste || !grid) {
            return;
        }
        const chip = CHIPS.find((c) => c.id === chipAktiv) || null;
        for (const b of leiste.querySelectorAll("button")) {
            const an = b.dataset.chip === chipAktiv;
            if (b.classList.contains("aktiv") !== an) {
                b.classList.toggle("aktiv", an);
            }
        }
        let sichtbar = 0;
        let gesamt = 0;
        for (const tr of grid.querySelectorAll(".objbox table.obj tbody tr")) {
            const age = tr.querySelector(".__tt_list_age");
            if (!age) {
                continue;
            }
            gesamt++;
            const passt = !chip || chip.test({ s: age.dataset.s || "", m: Number(age.dataset.m || 0) });
            if (tr.classList.contains("__klt_hidden") === passt) {
                tr.classList.toggle("__klt_hidden", !passt);
            }
            if (passt) {
                sichtbar++;
            }
        }
        const info = leiste.querySelector(".klt-chips-info");
        const text = chip ? sichtbar + " von " + gesamt : "";
        if (info && info.textContent !== text) {
            info.textContent = text;
        }
    }

    // ---------------------------------------------------------- Tastatur

    const KUERZEL = [
        ["j", "Ticketliste: nächste Zeile"],
        ["k", "Ticketliste: vorige Zeile"],
        ["Enter", "Ticketliste: markiertes Ticket öffnen"],
        ["r", "Ticketliste: Ticket-Roulette drehen"],
        ["t", "Ticket: Termin"],
        ["n", "Ticket: Nicht erreicht (legt den Eintrag an)"],
        ["m", "Ticket: Makros"],
        ["?", "Diese Übersicht"]
    ];

    function tipptGerade(e) {
        const t = e.target;
        if (!t || !t.closest) {
            return false;
        }
        if (t.isContentEditable || t.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], .ck-editor")) {
            return true;
        }
        const a = document.activeElement;
        return !!(a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)));
    }

    function cursorRow(grid) {
        return grid.querySelector("tr.__klt_cursor:not(.__klt_hidden)") || grid.querySelector("tr.rowselected:not(.__klt_hidden)");
    }

    // Echter Mausklick in die Liste: ab jetzt gilt die angeklickte Zeile, nicht
    // mehr die mit j/k gewaehlte (eigene Klicks sind nicht isTrusted)
    document.addEventListener("mousedown", (e) => {
        if (e.isTrusted && e.target && e.target.closest && e.target.closest(".gridbox")) {
            document.querySelectorAll("tr.__klt_cursor").forEach((tr) => tr.classList.remove("__klt_cursor"));
        }
    }, true);

    function bewegeCursor(grid, schritt) {
        const rows = gridRows(grid);
        if (rows.length === 0) {
            return;
        }
        const alt = cursorRow(grid);
        let i = alt ? rows.indexOf(alt) : -1;
        i = (i === -1) ? (schritt > 0 ? 0 : rows.length - 1) : Math.max(0, Math.min(rows.length - 1, i + schritt));
        const neu = rows[i];
        grid.querySelectorAll("tr.__klt_cursor").forEach((tr) => tr.classList.remove("__klt_cursor"));
        neu.classList.add("__klt_cursor");
        // native Auswahl mitziehen (Klick markiert die Zeile im Grid)
        const zelle = neu.children[Math.min(5, neu.children.length - 1)];
        maus(zelle, "mousedown");
        maus(zelle, "mouseup");
        maus(zelle, "click");
        neu.scrollIntoView({ block: "nearest" });
    }

    function oeffneCursor(grid) {
        const row = cursorRow(grid);
        if (!row) {
            return false;
        }
        maus(row.children[Math.min(5, row.children.length - 1)], "dblclick");
        return true;
    }

    function schliesseUebersicht() {
        const p = document.getElementById("__klt_keys");
        if (p) {
            p.remove();
            return true;
        }
        return false;
    }

    function zeigeUebersicht() {
        if (schliesseUebersicht()) {
            return;
        }
        const panel = document.createElement("div");
        panel.id = "__klt_keys";
        panel.className = "klt-panel klt-scope";
        const head = document.createElement("div");
        head.className = "klt-head";
        klIconText(head, "keyboard", " Tastenkürzel", 16);
        panel.appendChild(head);
        const table = document.createElement("table");
        for (const [taste, text] of KUERZEL) {
            const tr = document.createElement("tr");
            const td1 = document.createElement("td");
            const kbd = document.createElement("kbd");
            kbd.textContent = taste;
            td1.appendChild(kbd);
            const td2 = document.createElement("td");
            td2.textContent = text;
            tr.appendChild(td1);
            tr.appendChild(td2);
            table.appendChild(tr);
        }
        panel.appendChild(table);
        const foot = document.createElement("div");
        foot.className = "klt-foot";
        foot.textContent = "Kürzel wirken nicht, solange in einem Feld oder im Editor getippt wird. Esc schließt.";
        panel.appendChild(foot);
        document.documentElement.appendChild(panel);
    }

    function onKey(e) {
        // Esc schliesst zuerst das Teilen-Menue (ohne dass das Ticketsystem
        // seine "Aenderungen verwerfen?"-Rueckfrage zeigt)
        if (e.key === "Escape" && (schliesseTeilen() || schliesseTiMenu() || schliesseRoulette())) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        if (!aktiv("ftTastatur") || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) {
            return;
        }
        if (e.key === "Escape") {
            if (schliesseUebersicht()) {
                e.stopPropagation();
            }
            return;
        }
        if (tipptGerade(e)) {
            return;
        }
        const tb = ticketToolbar();
        let erledigt = false;
        if (e.key === "?") {
            zeigeUebersicht();
            erledigt = true;
        } else if (tb) {
            // Ticketansicht: Knoepfe der klToolbox ausloesen
            const map = { t: ".__tt_termin_tbtn", n: ".__tt_ne_tbtn", m: ".__tt_makro_tbtn" };
            const sel = map[e.key];
            const btn = sel ? tb.querySelector(sel) : null;
            if (btn) {
                // "Nicht erreicht" schreibt sofort einen Eintrag - ein
                // einzelner Tastendruck braucht deshalb eine Rueckfrage
                if (e.key !== "n" || confirm("Eintrag „Nicht erreicht“ in Ticket " + (klTicketNr() || "(ohne Nummer)") + " anlegen und speichern?")) {
                    btn.click();
                }
                erledigt = true;
            }
        } else {
            const grid = ticketGrid();
            if (grid) {
                if (e.key === "j") {
                    bewegeCursor(grid, 1);
                    erledigt = true;
                } else if (e.key === "k") {
                    bewegeCursor(grid, -1);
                    erledigt = true;
                } else if (e.key === "Enter" && !(e.target && e.target.closest && e.target.closest("button, a, [role='button']"))) {
                    erledigt = oeffneCursor(grid);
                } else if (e.key === "r" && aktiv("ftRoulette")) {
                    dreheRoulette(document.querySelector(".__klt_chips .klt-roul-btn"));
                    erledigt = true;
                }
            }
        }
        if (erledigt) {
            e.preventDefault();
            e.stopPropagation();
        }
    }

    // ---------------------------------------------------------- Was ist neu
    // Nach einem Update einmalig eine kleine Karte unten rechts (nur im
    // obersten Fenster). Inhalt kommt vom Hintergrund-Dienst (neu.json);
    // "OK" bzw. "Alle Neuerungen" raeumt den Merker ab - in allen Tabs.
    function schliesseNeu() {
        const p = document.getElementById("__klt_neu");
        if (p) {
            p.remove();
        }
    }

    function zeigeNeu(res) {
        if (document.getElementById("__klt_neu")) {
            return;
        }
        const punkte = [];
        for (const e of res.eintraege) {
            if (e && Array.isArray(e.p)) {
                for (const p of e.p) {
                    punkte.push(String(p));
                }
            }
        }
        if (punkte.length === 0) {
            return;
        }
        const panel = document.createElement("div");
        panel.id = "__klt_neu";
        panel.className = "klt-panel klt-scope";
        const kopf = document.createElement("div");
        kopf.className = "klt-head";
        const titel = document.createElement("span");
        titel.textContent = "Was ist neu? – Version " + String(res.version || "");
        kopf.appendChild(titel);
        panel.appendChild(kopf);
        const ul = document.createElement("ul");
        for (const p of punkte.slice(0, 4)) {
            const li = document.createElement("li");
            li.textContent = p;
            ul.appendChild(li);
        }
        if (punkte.length > 4) {
            const li = document.createElement("li");
            li.textContent = "… und " + (punkte.length - 4) + " weitere";
            ul.appendChild(li);
        }
        panel.appendChild(ul);
        const fuss = document.createElement("div");
        fuss.className = "klt-neu-fuss";
        const alle = document.createElement("button");
        alle.type = "button";
        alle.textContent = "Alle Neuerungen";
        alle.addEventListener("click", () => {
            schliesseNeu();
            chrome.runtime.sendMessage({ type: "neuSeite" }, () => {
                if (chrome.runtime.lastError) {
                    console.warn("klToolbox: Seite „Was ist neu?“ nicht geöffnet:", chrome.runtime.lastError.message);
                }
            });
        });
        const ok = document.createElement("button");
        ok.type = "button";
        ok.className = "klt-primary";
        ok.textContent = "OK";
        ok.addEventListener("click", () => {
            schliesseNeu();
            chrome.runtime.sendMessage({ type: "neuGesehen" }, () => {
                if (chrome.runtime.lastError) {
                    console.warn("klToolbox: Lesebestätigung nicht gespeichert:", chrome.runtime.lastError.message);
                }
            });
        });
        fuss.appendChild(alle);
        fuss.appendChild(ok);
        panel.appendChild(fuss);
        document.documentElement.appendChild(panel);
    }

    function pruefeNeu() {
        try {
            chrome.runtime.sendMessage({ type: "neuOffen" }, (res) => {
                if (chrome.runtime.lastError || !res || !res.ok || !Array.isArray(res.eintraege) || res.eintraege.length === 0) {
                    return;
                }
                zeigeNeu(res);
            });
        } catch (err) {
            console.warn("klToolbox: Neuerungen nicht abrufbar:", err);
        }
    }

    // ---------------------------------------------------------- Start

    let tickTimer = null;
    // ---------------------------------------------------------- Selbstpruefung
    // Aendert das Ticketsystem seinen Aufbau, fehlen die Knoepfe der
    // Erweiterung ohne jede Fehlermeldung. Steht ein Ticketfenster (Titel
    // "Ticket #...", nicht geparkt) laenger als 6 s ohne erkannte Knopfleiste
    // oder ohne lesbare Ticketnummer, geht das in die Diagnose (klDiag, im
    // Popup ueber "Diagnose kopieren" abrufbar). Nur im obersten Fenster.
    let ankerSeit = 0;
    function pruefeAnker() {
        if (window.top !== window || settings.modTicket === false) {
            return;
        }
        let offen = false;
        for (const el of document.querySelectorAll(".dhtmlx_wins_title")) {
            if (!/^Ticket #\d+/.test((el.textContent || "").trim())) {
                continue;
            }
            // geparkte Fenster zeigen nur die Titelzeile (ca. 30 px)
            const win = el.closest(".dhtmlx_window_active, .dhtmlx_window_inactive");
            if (win && win.getBoundingClientRect().height >= 80) {
                offen = true;
                break;
            }
        }
        if (!offen) {
            ankerSeit = 0;
            return;
        }
        const tb = ticketToolbar();
        const nr = !!tb && klTicketNr() !== "";
        if (tb && nr) {
            ankerSeit = 0;
            return;
        }
        if (!ankerSeit) {
            // Ticket baut sich noch auf: spaeter noch einmal ansehen
            ankerSeit = Date.now();
            setTimeout(schedule, 6500);
            return;
        }
        if (Date.now() - ankerSeit < 6000) {
            return;
        }
        if (!tb) {
            klDiag("Ticketsystem", "Ticket ist offen, aber die Knopfleiste wurde nicht gefunden – die Knöpfe der Erweiterung fehlen (Aufbau des Ticketsystems geändert?)");
        } else {
            klDiag("Ticketsystem", "Ticket ist offen, aber die Ticketnummer wurde nicht gefunden – Termin und Bestätigung arbeiten ohne Nummer (Aufbau des Ticketsystems geändert?)");
        }
    }

    function tick() {
        tickTimer = null;
        try {
            pruefeAnker();
        } catch (err) {
            console.warn("klToolbox: Selbstprüfung fehlgeschlagen:", err);
        }
        try {
            ensureChips();
        } catch (err) {
            console.warn("klToolbox: Filter-Chips fehlgeschlagen:", err);
        }
        try {
            ensureTeilen();
        } catch (err) {
            console.warn("klToolbox: Teilen-Knopf fehlgeschlagen:", err);
        }
        try {
            ensureAuslastungKnopf();
        } catch (err) {
            console.warn("klToolbox: Knopf Zuweisen fehlgeschlagen:", err);
        }
        try {
            ensureLeisteV2();
        } catch (err) {
            console.warn("klToolbox: Ticket-Leiste fehlgeschlagen:", err);
        }
        try {
            ensureDu();
        } catch (err) {
            console.warn("klToolbox: Du-Knopf fehlgeschlagen:", err);
        }
        try {
            ensureTicketInfo();
        } catch (err) {
            console.warn("klToolbox: Monitoring-Zeile fehlgeschlagen:", err);
        }
    }
    function schedule() {
        if (tickTimer === null) {
            tickTimer = setTimeout(tick, 400);
        }
    }

    function init() {
        chrome.storage.local.get(DEFAULTS, (items) => {
            settings = items;
            schedule();
        });
        if (window.top === window) {
            pruefeNeu();
        }
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== "local") {
                return;
            }
            // in einem anderen Tab gelesen -> Karte auch hier schliessen
            if (changes.neuSeit && !changes.neuSeit.newValue) {
                schliesseNeu();
            }
            let relevant = false;
            for (const k of Object.keys(changes)) {
                if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
                    // geloeschter Schluessel (Import, Zuruecksetzen) = Standard
                    settings[k] = changes[k].newValue === undefined ? DEFAULTS[k] : changes[k].newValue;
                    relevant = true;
                }
            }
            if (relevant) {
                if (!aktiv("ftTastatur")) {
                    schliesseUebersicht();
                    document.querySelectorAll("tr.__klt_cursor").forEach((tr) => tr.classList.remove("__klt_cursor"));
                }
                schedule();
            }
        });
        document.addEventListener("keydown", onKey, true);
        // SPA: Liste und Zeilen entstehen dynamisch -> gebuendelt nachziehen
        new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
