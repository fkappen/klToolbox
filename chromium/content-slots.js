// Version
// version = "1.1.0"  (Modul Terminslots, klToolbox)
// datum   = "2026-12-16"
// autor   = "FK"
//
// Content-Script: "Terminslots" im Fenster "Email senden" (Wunsch 2026-12-16).
// Sucht freie Zeiten im eigenen Kalender (Microsoft 365), merkt die
// ausgewaehlten als "mit Vorbehalt" mit den Ticketdaten vor und fuegt sie als
// Liste in den Mailentwurf ein. Es wird nichts gesendet und niemand
// eingeladen. Sagt der Gespraechspartner zu, macht "Zusagen" aus der
// Vormerkung einen festen Termin und gibt die uebrigen wieder frei.
//
// Den Knopf setzt content-vorlagen.js in die Mail-Leiste (Schalter
// ftTerminSlots). Rechenlogik: slots-modell.js. Ticketdaten, Betreff- und
// Textvorlage: content-termin.js (window.klTerminHelfer). Einfuegen:
// content-vorlagen.js (window.klMailEinfuegen).
//
// Alternative: einen Buchungslink einfuegen (Optionen, Abschnitt
// "Buchungslinks", Schluessel buchungslinks), z. B. die persoenliche Seite von
// Microsoft Bookings. Reiner Text, ohne Microsoft 365 und ohne Vormerkung.
//
// Speicher: m365Slots = { Ticketnummer: [{ id, start, durMin, betreff }] }.

(function () {
    "use strict";

    const S = window.KltSlots;
    if (!S) {
        console.warn("klToolbox Terminslots: Datenmodell fehlt (slots-modell.js).");
        return;
    }

    const VORSATZ = "Vorläufig: ";
    const MAX_TAGE = 60;
    const DAUERN = [15, 30, 45, 60, 90, 120, 180, 240, 360];
    const WAHL_STANDARD = { anzahl: 3, dauer: 60, tagVon: "08:00", tagBis: "17:00", mittag: true };

    const pad = (n) => String(n).padStart(2, "0");
    const tagWert = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    const uhr = (d) => pad(d.getHours()) + ":" + pad(d.getMinutes());
    const plusMin = (d, m) => new Date(d.getTime() + m * 60000);

    function leseTag(v) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
        return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
    }

    function leseUhr(v) {
        const m = /^(\d{2}):(\d{2})/.exec(v || "");
        return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    }

    function dauerText(min) {
        if (min < 60) {
            return min + " Minuten";
        }
        return String(min / 60).replace(".", ",") + (min === 60 ? " Stunde" : " Stunden");
    }

    function slotText(start, ende, kurz) {
        return start.toLocaleDateString("de-DE", { weekday: kurz ? "short" : "long", day: "2-digit", month: "2-digit", year: "numeric" }) +
            ", " + uhr(start) + (kurz ? " – " : " bis ") + uhr(ende) + " Uhr";
    }

    function el(tag, klasse, text) {
        const n = document.createElement(tag);
        if (klasse) {
            n.className = klasse;
        }
        if (text) {
            n.textContent = text;
        }
        return n;
    }

    function knopf(text, klasse, klick) {
        const b = el("button", klasse, text);
        b.type = "button";
        b.addEventListener("click", klick);
        return b;
    }

    // Nachricht an den Hintergrund-Dienst; Fehler als Error (reauth = Anmeldung noetig)
    function sende(msg) {
        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage(msg, (res) => {
                const weg = chrome.runtime.lastError;
                if (!weg && res && res.ok) {
                    resolve(res);
                    return;
                }
                const e = new Error(weg ? weg.message : ((res && res.error) || "keine Antwort der Erweiterung"));
                e.reauth = !!(res && res.reauth);
                reject(e);
            });
        });
    }

    // ---------------------------------------------------------- Merkliste

    function ladeSlots(nr) {
        return new Promise((resolve) => {
            chrome.storage.local.get({ m365Slots: {} }, (s) => {
                const alle = (s.m365Slots && typeof s.m365Slots === "object") ? s.m365Slots : {};
                resolve(Array.isArray(alle[nr]) ? alle[nr] : []);
            });
        });
    }

    // Vergangene Vormerkungen aller Tickets fallen dabei aus der Merkliste
    // (nicht aus dem Kalender).
    function speichereSlots(nr, liste) {
        const H = window.klTerminHelfer;
        return new Promise((resolve, reject) => {
            chrome.storage.local.get({ m365Slots: {} }, (s) => {
                const alle = (s.m365Slots && typeof s.m365Slots === "object") ? s.m365Slots : {};
                alle[nr] = liste;
                for (const k of Object.keys(alle)) {
                    alle[k] = (Array.isArray(alle[k]) ? alle[k] : []).filter((x) => {
                        const d = H.parse(x.start);
                        return d && d.getTime() > Date.now();
                    });
                    if (alle[k].length === 0) {
                        delete alle[k];
                    }
                }
                chrome.storage.local.set({ m365Slots: alle }, () => {
                    const weg = chrome.runtime.lastError;
                    if (weg) {
                        reject(new Error(weg.message));
                    } else {
                        resolve();
                    }
                });
            });
        });
    }

    // ---------------------------------------------------------- Kalender

    // Belegte Zeiten [von, bis] wochenweise laden: eine Abfrage liefert
    // hoechstens 250 Eintraege. Ganztaegiges zaehlt mit, wenn es nicht als
    // "frei" eingetragen ist (Urlaub).
    async function ladeBelegt(von, bis) {
        const H = window.klTerminHelfer;
        const out = [];
        const ende = S.plusTage(bis, 1);
        for (let a = von; a < ende; a = S.plusTage(a, 7)) {
            const b = new Date(Math.min(S.plusTage(a, 7).getTime(), ende.getTime()));
            const res = await sende({ type: "m365CalendarView", owner: "", start: a.toISOString(), end: b.toISOString(), timeZone: H.zone() });
            const events = Array.isArray(res.events) ? res.events : [];
            if (events.length >= 250) {
                throw new Error("In der Woche ab " + a.toLocaleDateString("de-DE") + " stehen zu viele Termine, um sie vollständig zu prüfen.");
            }
            for (const ev of events) {
                if (!S.blockiert(ev.showAs)) {
                    continue;
                }
                const start = H.parse(ev.start);
                const stop = H.parse(ev.end);
                if (!start || !stop) {
                    throw new Error("Ein Kalendereintrag hat eine nicht lesbare Zeit.");
                }
                out.push({ start: start, end: stop });
            }
        }
        return out;
    }

    // ---------------------------------------------------------- Fenster

    function schliesse() {
        const p = document.getElementById("__klt_slots");
        if (p) {
            p.remove();
        }
        document.removeEventListener("keydown", aufEsc, true);
    }

    function aufEsc(e) {
        if (e.key === "Escape" && document.getElementById("__klt_slots")) {
            // nur dieses Fenster schliessen, nicht das Mail-Fenster
            e.preventDefault();
            e.stopPropagation();
            schliesse();
        }
    }

    // Ticketnummer, die im Mail-Fenster hinter dem Betreff steht ("| #123456")
    function nrImMailfenster(anker) {
        const win = anker.closest(".dhtmlx_window_active, .dhtmlx_window_inactive");
        if (!win) {
            return "";
        }
        for (const n of win.querySelectorAll("div, span, td, label")) {
            if (n.children.length === 0 && !n.closest(".ck-editor__editable")) {
                const m = /^\|?\s*#(\d{4,10})$/.exec((n.textContent || "").trim());
                if (m) {
                    return m[1];
                }
            }
        }
        return "";
    }

    function oeffne(anker, editor) {
        if (document.getElementById("__klt_slots")) {
            schliesse();
            return;
        }
        const H = window.klTerminHelfer;
        if (!H || typeof window.klMailEinfuegen !== "function") {
            console.warn("klToolbox Terminslots: Ticket-Module nicht vollständig geladen.");
            return;
        }
        const daten = H.daten();
        const nrMail = nrImMailfenster(anker);
        const nr = daten.ticketNr;

        const panel = el("div", "klt-panel klt-scope");
        panel.id = "__klt_slots";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "Terminslots finden");
        const kopf = el("div", "klt-head", "Terminslots finden");
        const zu = knopf("", "sl-zu", schliesse);
        zu.title = "Schließen (Esc)";
        zu.setAttribute("aria-label", "Schließen");
        zu.appendChild(klIcon("x", 16));
        kopf.appendChild(zu);
        const inhalt = el("div", "sl-inhalt");
        inhalt.appendChild(el("div", "sl-ticket", nr ? "Ticket " + nr + (daten.kunde ? " · " + daten.kunde : "") : "Kein Ticket erkannt"));
        const meldung = el("div", "sl-meldung");
        meldung.setAttribute("role", "status");
        meldung.hidden = true;
        const bestand = el("div", "sl-bestand");
        const form = el("div", "sl-form");
        const treffer = el("div", "sl-treffer");
        const fuss = el("div", "sl-fuss");
        const buchung = el("div", "sl-buchung");
        [bestand, form, meldung, treffer, fuss, buchung].forEach((n) => inhalt.appendChild(n));
        panel.appendChild(kopf);
        panel.appendChild(inhalt);
        document.documentElement.appendChild(panel);
        document.addEventListener("keydown", aufEsc, true);

        function melde(text, art, knopfText, klick) {
            meldung.textContent = text || "";
            meldung.hidden = !text;
            meldung.dataset.art = art || "fehler";
            if (knopfText) {
                meldung.appendChild(knopf(knopfText, "", klick));
            }
        }

        function optionen() {
            chrome.runtime.sendMessage({ type: "m365OpenOptions", anchor: "m365" });
        }

        function meldeFehler(text, err) {
            console.warn("klToolbox Terminslots: " + text, err);
            if (err && err.reauth) {
                melde("Die Anmeldung bei Microsoft 365 ist abgelaufen.", "fehler", "Jetzt anmelden", () => {
                    melde("Anmeldung läuft…", "info");
                    sende({ type: "m365Reauth" }).then(
                        () => melde("Wieder angemeldet – bitte den letzten Schritt wiederholen.", "ok"),
                        (e) => melde("Anmeldung fehlgeschlagen: " + e.message, "fehler", "Optionen öffnen", optionen));
                });
                return;
            }
            melde(text + " " + ((err && err.message) || err));
        }

        // Waehrend einer Abfrage alle Knoepfe und Felder sperren
        let laeuft = false;
        async function mitSperre(fn) {
            if (laeuft) {
                return;
            }
            laeuft = true;
            const felder = Array.from(inhalt.querySelectorAll("button, input, select")).filter((f) => !f.disabled);
            felder.forEach((f) => { f.disabled = true; });
            try {
                await fn();
            } finally {
                laeuft = false;
                felder.forEach((f) => { f.disabled = false; });
            }
        }

        // ---------------------------------------------- Buchungslink

        // Steht vor den Sperren unten: braucht weder Kalender noch Merkliste.
        // Es zaehlt die Nummer der E-Mail, nicht die des Tickets im Vordergrund.
        async function fuegeLinkEin(link) {
            const nrText = nrMail || nr;
            const offen = nrText ? (await ladeSlots(nrText)).filter((x) => {
                const d = H.parse(x.start);
                return d && d.getTime() > Date.now();
            }).length : 0;
            if (offen > 0 && !confirm("Zu Ticket " + nrText + (offen === 1 ? " ist noch 1 Termin" : " sind noch " + offen + " Termine") +
                " vorgemerkt. Mit Vorschlägen und Buchungslink könnte der Empfänger doppelt zusagen.\n\nBuchungslink trotzdem einfügen?")) {
                return;
            }
            if (window.klMailEinfuegen(editor, (du) => S.buchungstext(link, nrText, du), link.url)) {
                schliesse();
                return;
            }
            melde("Das Mail-Fenster ist nicht mehr offen – der Link wurde nicht eingefügt.");
        }

        chrome.storage.local.get({ buchungslinks: [] }, (s) => {
            const links = S.buchungslinks(s.buchungslinks);
            buchung.appendChild(el("b", "", "Oder: Buchungslink einfügen"));
            const z = el("div", "sl-feld");
            if (links.length === 0) {
                z.appendChild(el("span", "sl-leer", "Noch kein Buchungslink hinterlegt."));
                z.appendChild(knopf("Link hinterlegen", "", () => {
                    chrome.runtime.sendMessage({ type: "m365OpenOptions", anchor: "buchungslinks" });
                }));
                buchung.appendChild(z);
                return;
            }
            const wahl = auswahl("Buchungslink", links.map((l, i) => i), links.map((l) => l.name), 0);
            const zeigeZiel = () => { wahl.title = links[Number(wahl.value)].url; };
            wahl.addEventListener("change", zeigeZiel);
            zeigeZiel();
            z.appendChild(wahl);
            z.appendChild(knopf("Einfügen", "", () => {
                mitSperre(() => fuegeLinkEin(links[Number(wahl.value)])).catch((err) => meldeFehler("Einfügen fehlgeschlagen:", err));
            }));
            buchung.appendChild(z);
        });

        if (!nr) {
            melde("Die Ticketnummer wurde nicht gefunden – ohne sie lassen sich die Vormerkungen keinem Ticket zuordnen.");
            return;
        }
        if (nrMail && nrMail !== nr) {
            melde("Die E-Mail gehört zu Ticket " + nrMail + ", im Vordergrund steht aber Ticket " + nr + ". Bitte zuerst Ticket " + nrMail + " nach vorn holen.");
            return;
        }

        // ---------------------------------------------- vorhandene Vormerkungen

        async function zeigeBestand() {
            const liste = (await ladeSlots(nr)).filter((x) => {
                const d = H.parse(x.start);
                return d && d.getTime() > Date.now();
            });
            bestand.textContent = "";
            if (liste.length === 0) {
                return;
            }
            bestand.appendChild(el("b", "", "Zu diesem Ticket vorgemerkt"));
            for (const x of liste) {
                const start = H.parse(x.start);
                const z = el("div", "sl-zeile");
                z.appendChild(el("span", "", slotText(start, plusMin(start, x.durMin), true)));
                const b = knopf("Zusagen", "", () => mitSperre(() => sageZu(x, liste)));
                b.title = "Diesen Termin fest eintragen und die übrigen Vormerkungen löschen";
                z.appendChild(b);
                bestand.appendChild(z);
            }
            bestand.appendChild(knopf("Alle freigeben", "", () => {
                if (confirm(liste.length + (liste.length === 1 ? " Vormerkung" : " Vormerkungen") + " zu Ticket " + nr + " aus dem Kalender löschen?")) {
                    mitSperre(async () => {
                        const rest = await loesche(liste);
                        await speichereSlots(nr, rest);
                        await zeigeBestand();
                        melde(rest.length ? rest.length + " Vormerkung(en) konnten nicht gelöscht werden." : "Vormerkungen gelöscht.", rest.length ? "fehler" : "ok");
                    }).catch((err) => meldeFehler("Freigeben fehlgeschlagen:", err));
                }
            }));
        }

        // Loescht Vormerkungen im Kalender; zurueck kommen die, bei denen es misslang
        async function loesche(liste) {
            const rest = [];
            for (const x of liste) {
                try {
                    await sende({ type: "m365DeleteEvent", owner: "", id: x.id });
                } catch (err) {
                    console.warn("klToolbox Terminslots: Vormerkung nicht gelöscht:", err);
                    rest.push(x);
                }
            }
            return rest;
        }

        async function sageZu(x, liste) {
            const start = H.parse(x.start);
            const uebrige = liste.filter((y) => y !== x);
            if (!confirm("Termin fest eintragen: " + slotText(start, plusMin(start, x.durMin), true) +
                (uebrige.length ? "\n\nDie übrigen " + uebrige.length + " Vormerkungen werden aus dem Kalender gelöscht." : ""))) {
                return;
            }
            let res;
            try {
                res = await sende({
                    type: "m365UpdateEvent", owner: "", id: x.id, start: x.start, end: H.lokal(plusMin(start, x.durMin)),
                    timeZone: H.zone(), showAs: "busy", subject: x.betreff
                });
            } catch (err) {
                meldeFehler("Zusagen fehlgeschlagen:", err);
                return;
            }
            const rest = await loesche(uebrige);
            await speichereSlots(nr, rest);
            // Fuer "Verschieben"/"Absagen" im Termin-Fenster merken - einen
            // dort schon gemerkten Termin nicht verdraengen
            const schon = await new Promise((r) => H.laden(nr, r));
            if (!schon) {
                H.speichern(nr, {
                    id: x.id, anfahrtId: "", anfMin: 0, start: x.start, durMin: x.durMin, subject: x.betreff,
                    webLink: res.webLink || "", attendees: false, owner: "", techniker: "", created: Date.now()
                });
            }
            await zeigeBestand();
            melde("Fest eingetragen: " + slotText(start, plusMin(start, x.durMin), true) + "." +
                (rest.length ? " " + rest.length + " Vormerkung(en) konnten nicht gelöscht werden." : ""), rest.length ? "fehler" : "ok");
        }

        // ---------------------------------------------- Suche

        function feld(text, ...felder) {
            const z = el("div", "sl-feld");
            z.appendChild(el("span", "sl-label", text));
            felder.forEach((f) => z.appendChild(typeof f === "string" ? el("span", "", f) : f));
            form.appendChild(z);
        }
        function auswahl(name, werte, texte, wert) {
            const s = el("select");
            s.setAttribute("aria-label", name);
            werte.forEach((w, i) => {
                const o = el("option", "", texte[i]);
                o.value = String(w);
                s.appendChild(o);
            });
            s.value = String(wert);
            return s;
        }
        function eingabe(name, typ, wert) {
            const i = el("input");
            i.type = typ;
            i.value = wert;
            i.setAttribute("aria-label", name);
            return i;
        }

        function baueForm(w) {
            const heute = new Date();
            const anzahlen = [1, 2, 3, 4, 5, 6, 8, 10];
            const fAnzahl = auswahl("Anzahl Vorschläge", anzahlen, anzahlen.map(String), w.anzahl);
            const fDauer = auswahl("Dauer", DAUERN, DAUERN.map(dauerText), w.dauer);
            const fVon = eingabe("Zeitraum von", "date", tagWert(S.plusTage(heute, 1)));
            const fBis = eingabe("Zeitraum bis", "date", tagWert(S.plusTage(heute, 14)));
            fVon.min = tagWert(heute);
            fBis.min = tagWert(heute);
            const fTagVon = eingabe("Uhrzeit von", "time", w.tagVon);
            const fTagBis = eingabe("Uhrzeit bis", "time", w.tagBis);
            const fMittag = eingabe("12 bis 13 Uhr frei lassen", "checkbox", "");
            fMittag.checked = w.mittag !== false;
            const mittagLabel = el("label", "sl-haken");
            mittagLabel.appendChild(fMittag);
            mittagLabel.appendChild(document.createTextNode("12 bis 13 Uhr frei lassen"));

            feld("Vorschläge", fAnzahl, "je", fDauer);
            feld("Zeitraum", fVon, "bis", fBis);
            feld("Uhrzeit", fTagVon, "bis", fTagBis);
            feld("", mittagLabel);
            form.appendChild(knopf("Freie Zeiten suchen", "klt-primary", () => {
                const o = {
                    von: leseTag(fVon.value), bis: leseTag(fBis.value), tagVon: leseUhr(fTagVon.value), tagBis: leseUhr(fTagBis.value),
                    dauer: Number(fDauer.value), anzahl: Number(fAnzahl.value), mittag: fMittag.checked
                };
                if (!o.von || !o.bis || o.tagVon === null || o.tagBis === null) {
                    melde("Bitte Zeitraum und Uhrzeit vollständig angeben.");
                    return;
                }
                if (o.bis < o.von || o.tagBis <= o.tagVon) {
                    melde("Das Ende liegt vor dem Anfang – bitte Zeitraum und Uhrzeit prüfen.");
                    return;
                }
                if (S.plusTage(o.von, MAX_TAGE) < o.bis) {
                    melde("Der Zeitraum darf höchstens " + MAX_TAGE + " Tage lang sein.");
                    return;
                }
                chrome.storage.local.set({ slotWahl: { anzahl: o.anzahl, dauer: o.dauer, tagVon: fTagVon.value, tagBis: fTagBis.value, mittag: o.mittag } });
                mitSperre(() => suche(o)).catch((err) => meldeFehler("Suche fehlgeschlagen:", err));
            }));
        }

        async function suche(o) {
            treffer.textContent = "";
            fuss.textContent = "";
            melde("Kalender wird geprüft…", "info");
            o.belegt = await ladeBelegt(o.von, o.bis);
            o.jetzt = new Date();
            const erg = S.suche(o);
            if (erg.wahl.length === 0) {
                melde("Keine freie Zeit gefunden – bitte Zeitraum, Uhrzeit oder Dauer ändern.");
                return;
            }
            melde(erg.wahl.length < o.anzahl ? "Nur " + erg.wahl.length + " von " + o.anzahl + " gewünschten Terminen gefunden." : "", "info");
            const haken = [];
            const liste = (titel, slots, an) => {
                if (slots.length === 0) {
                    return;
                }
                treffer.appendChild(el("b", "", titel));
                for (const s of slots) {
                    const l = el("label", "sl-haken");
                    const i = el("input");
                    i.type = "checkbox";
                    i.checked = an;
                    i.addEventListener("change", zaehle);
                    l.appendChild(i);
                    l.appendChild(document.createTextNode(slotText(s.start, s.end, true)));
                    treffer.appendChild(l);
                    haken.push({ i: i, s: s });
                }
            };
            const gewaehlt = () => haken.filter((h) => h.i.checked).map((h) => h.s).sort((a, b) => a.start - b.start);
            const los = knopf("", "klt-primary", () => {
                mitSperre(() => merkeVor(gewaehlt(), o)).catch((err) => meldeFehler("Vormerken fehlgeschlagen:", err));
            });
            function zaehle() {
                const n = gewaehlt().length;
                los.textContent = n === 1 ? "1 Termin vormerken und einfügen" : n + " Termine vormerken und einfügen";
                los.disabled = n === 0;
            }
            liste("Vorschläge", erg.wahl, true);
            liste("Weitere freie Zeiten", erg.weitere, false);
            fuss.appendChild(los);
            zaehle();
        }

        // ---------------------------------------------- Vormerken und einfuegen

        async function merkeVor(slots, o) {
            for (let i = 0; i < slots.length; i++) {
                if (!S.istFrei(slots[i], slots.slice(0, i))) {
                    melde("Zwei der ausgewählten Zeiten überschneiden sich – bitte eine davon abwählen.");
                    return;
                }
            }
            if (!editor || !editor.isConnected) {
                melde("Das Mail-Fenster ist nicht mehr offen – es wurde nichts vorgemerkt.");
                return;
            }
            // Der Kalender kann sich seit der Suche geaendert haben
            melde("Termine werden vorgemerkt…", "info");
            const belegt = await ladeBelegt(o.von, o.bis);
            const weg = slots.filter((s) => !S.istFrei(s, belegt));
            if (weg.length > 0) {
                melde("Inzwischen belegt: " + weg.map((s) => slotText(s.start, s.end, true)).join("; ") + ". Es wurde nichts vorgemerkt – bitte neu suchen.");
                return;
            }
            const betreff = H.betreff(daten);
            const neu = [];
            try {
                for (const s of slots) {
                    const res = await sende({
                        type: "m365CreateEvent",
                        event: Object.assign({
                            subject: VORSATZ + betreff,
                            body: "Vorgemerkt als Terminvorschlag, Antwort steht aus.\n\n" + H.text(daten),
                            start: H.lokal(s.start), end: H.lokal(s.end), timeZone: H.zone(), owner: "",
                            tentative: true, teams: false, attendees: []
                        }, H.vorgaben())
                    });
                    if (!res.id) {
                        throw new Error("Microsoft 365 hat keine Termin-ID geliefert.");
                    }
                    neu.push({ id: res.id, start: H.lokal(s.start), durMin: o.dauer, betreff: betreff });
                }
            } catch (err) {
                // halbe Sachen vermeiden: die schon angelegten wieder loeschen
                const rest = await loesche(neu);
                if (rest.length > 0) {
                    await speichereSlots(nr, (await ladeSlots(nr)).concat(rest));
                    await zeigeBestand();
                }
                meldeFehler("Vormerken fehlgeschlagen" + (rest.length ? ", " + rest.length + " Vormerkung(en) stehen noch im Kalender (siehe oben):" : ", es wurde nichts eingefügt:"), err);
                return;
            }
            await speichereSlots(nr, (await ladeSlots(nr)).concat(neu));

            const eingefuegt = window.klMailEinfuegen(editor, (du) =>
                "Terminvorschläge (Dauer jeweils " + dauerText(o.dauer) + "):\n\n" +
                slots.map((s, i) => (i + 1) + ") " + slotText(s.start, s.end, false)).join("\n") +
                "\n\n" + (du ? "Bitte gib mir kurz Bescheid, welcher Termin dir passt. Bis zu deiner Rückmeldung"
                    : "Bitte teilen Sie mir kurz mit, welcher Termin Ihnen passt. Bis zu Ihrer Rückmeldung") +
                (slots.length === 1 ? " halte ich diesen Termin frei." : " halte ich diese Termine frei.") + "\n");
            if (eingefuegt) {
                schliesse();
                return;
            }
            treffer.textContent = "";
            fuss.textContent = "";
            await zeigeBestand();
            melde("Die Termine sind vorgemerkt, konnten aber nicht eingefügt werden, weil das Mail-Fenster geschlossen wurde.");
        }

        // ---------------------------------------------- Start

        melde("Verbindung zu Microsoft 365 wird geprüft…", "info");
        sende({ type: "m365Status" }).then((st) => {
            if (!st.identity) {
                melde("Microsoft 365 steht in diesem Browser nicht zur Verfügung.");
                return;
            }
            if (!st.configured || !st.permission || !st.connected) {
                melde("Für die Suche im Kalender muss Microsoft 365 verbunden sein.", "fehler", "Optionen öffnen", optionen);
                return;
            }
            melde("");
            chrome.storage.local.get({ slotWahl: WAHL_STANDARD }, (s) => {
                baueForm(Object.assign({}, WAHL_STANDARD, s.slotWahl));
            });
            return zeigeBestand();
        }).catch((err) => meldeFehler("Microsoft 365 ist nicht erreichbar:", err));
    }

    window.klSlotsOeffnen = oeffne;

    // Modul oder Schalter aus: offenes Fenster schliessen
    chrome.storage.onChanged.addListener((ch, area) => {
        if (area === "local" && ((ch.modTicket && ch.modTicket.newValue === false) || (ch.ftTerminSlots && ch.ftTerminSlots.newValue === false))) {
            schliesse();
        }
    });
})();
