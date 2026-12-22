// Version
// version = "1.2.0"  (Modul Auslastung, klToolbox)
// datum   = "2026-12-22"
// autor   = "FK"
//
// Content-Script: Auslastung der Kollegen in der Bearbeiter-Auswahl des
// Ticketsystems (Design-Handoff C.14, Variante 3a - Ergaenzung der
// bestehenden Auswahl "Verfuegbar / Ausgewaehlt"). Je Eintrag: Status jetzt
// ("frei bis 14:00", "belegt bis 11:30", "abwesend") und ein Mini-Balken des
// Tages. Dazu das eigene Fenster "Bearbeiter zuweisen" (Variante 3b, Knopf
// "Zuweisen" in der Ticket-Leiste; siehe Abschnitt Panel). Schalter
// ftAuslastung (Optionen -> Ticketsystem-Funktionen einzeln), Standard an (seit 3.65.0).
//
// Daten: Frei/Belegt aus Microsoft 365 (getSchedule), Abruf im Hintergrund
// ueber die vorhandene Anmeldung (Nachricht m365Auslastung). Abgefragt werden
// nur der heutige Tag und nur die Adressen, die in der Auswahl stehen; zurueck
// kommen nur Zeiten und Status, kein Betreff. 5 Minuten im Speicher gehalten.
// Ein Fehler beim Abruf blockiert das Zuweisen nie - dann steht nur ein
// Hinweis unter der Auswahl.
//
// Verifiziert am 2026-12-07 im Ticketsystem: Die Auswahl ist EIN Element
// .ap-floating-choice-list direkt im body, das beim Schliessen nur
// ausgeblendet wird (display none). Eintraege: .items > .item >
// .compact.one-liner mit Name, <br>, span.weak (E-Mail). Beim Suchen werden
// Eintraege nur ausgeblendet, nicht neu erzeugt. Das Feld ist ein .ap-select,
// die Beschriftung ein .ap-label im selben Block.

(function () {
    "use strict";

    if (window !== window.top) {
        return;
    }
    const S = window.KltSchedule;
    if (!S) {
        console.warn("klToolbox Auslastung: Datenmodell fehlt (auslastung-modell.js).");
        return;
    }

    // Selektoren an einer Stelle - das Ticketsystem aendert sich gelegentlich
    const SEL = {
        feld: ".ap-select",
        label: ".ap-label",
        liste: ".ap-floating-choice-list",
        eintrag: ".items > .item",
        verfuegbar: ".available-choices",
        gewaehlt: ".selected-choices",
        mail: "span.weak"
    };
    const FELD_RX = /^Bearbeiter\b/i;
    const MAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const T0 = 7, T1 = 18;              // sichtbarer Tagesausschnitt des Balkens
    const CACHE_MS = 5 * 60 * 1000;
    const WARTE_MS = 20000;

    const DEFAULTS = { modTicket: true, ftAuslastung: true };
    let settings = Object.assign({}, DEFAULTS);
    let cache = {};                     // Schluessel Datum|Adressen -> { at, models }
    let aktiv = null;                   // { root, res, fehler, laedt, gefragt, timer, beob }
    let gewarnt = false;
    let still = false;                  // eigene Klicks am Feld (Panel) - keine Anzeige in der Auswahl

    function an() {
        return settings.modTicket !== false && settings.ftAuslastung === true;
    }

    function pad(n) {
        return (n < 10 ? "0" : "") + n;
    }
    function heuteISO(d) {
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }
    // Annahme: Der Browser laeuft in derselben Zeitzone, in der abgefragt wird
    // (KltSchedule.TZ) - sonst stuende die "jetzt"-Marke versetzt.
    function jetztStunde(d) {
        return d.getHours() + d.getMinutes() / 60;
    }
    function klemm(h) {
        return Math.max(T0, Math.min(T1, h));
    }
    function links(h) {
        return ((klemm(h) - T0) / (T1 - T0) * 100).toFixed(3) + "%";
    }
    function breite(a, b) {
        return ((klemm(b) - klemm(a)) / (T1 - T0) * 100).toFixed(3) + "%";
    }

    // ------------------------------------------------------ Auswahl lesen

    function eintraege(root) {
        const out = [];
        root.querySelectorAll(SEL.eintrag).forEach((it) => {
            const w = it.querySelector(SEL.mail);
            const mail = w ? String(w.textContent || "").trim().toLowerCase() : "";
            if (MAIL_RX.test(mail)) {
                out.push({ el: it, mail: mail });
            }
        });
        return out;
    }

    // Beschriftung des Feldes, zu dem ein .ap-select gehoert
    function feldName(feld) {
        let e = feld.parentElement;
        for (let i = 0; e && i < 5; i++, e = e.parentElement) {
            const l = e.querySelector(SEL.label);
            if (l) {
                return String(l.textContent || "").replace(/[*:]/g, "").trim();
            }
        }
        return "";
    }

    function offeneListe() {
        for (const r of document.querySelectorAll(SEL.liste)) {
            if (r.getClientRects().length > 0) {
                return r;
            }
        }
        return null;
    }

    // ------------------------------------------------------ Laden

    function sende(req) {
        return new Promise((resolve, reject) => {
            let fertig = false;
            const wache = setTimeout(() => {
                if (!fertig) {
                    fertig = true;
                    reject(new Error("keine Antwort (Zeitlimit)"));
                }
            }, WARTE_MS);
            try {
                chrome.runtime.sendMessage({ type: "m365Auslastung", req: req }, (res) => {
                    if (fertig) {
                        return;
                    }
                    fertig = true;
                    clearTimeout(wache);
                    if (chrome.runtime.lastError) {
                        reject(new Error(chrome.runtime.lastError.message || "Erweiterung nicht erreichbar"));
                    } else if (!res || res.ok !== true) {
                        reject(new Error((res && res.error) || "unbekannter Fehler"));
                    } else {
                        resolve(res);
                    }
                });
            } catch (err) {
                // nach einem Update der Erweiterung ist die Seite verwaist
                fertig = true;
                clearTimeout(wache);
                reject(new Error("Seite neu laden (Erweiterung wurde aktualisiert)"));
            }
        });
    }

    function lade(mails, neu) {
        const now = new Date();
        const datum = heuteISO(now);
        const liste = mails.slice().sort();
        const key = datum + "|" + liste.join(",");
        const hit = cache[key];
        if (!neu && hit && (now - hit.at) < CACHE_MS) {
            return Promise.resolve(hit);
        }
        return sende(S.buildRequest(liste, datum)).then((json) => {
            const res = { at: now, datum: datum, models: S.parseResponse(json, datum) };
            cache = {};                 // nur den aktuellen Stand halten
            cache[key] = res;
            return res;
        });
    }

    // ------------------------------------------------------ Anzeige

    function kurz(a) {
        if (a.tone === "unknown") {
            return "kein Kalender";
        }
        return a.statusText.replace("im Termin bis", "belegt bis")
            .replace("vorläufig belegt bis", "vorl. bis")
            .replace("frei bis Dienstende", "frei");
    }

    // Texte stehen in Attributen (CSS zeigt sie an), nicht im Textinhalt - die
    // Suche der Auswahl soll nur Name und Adresse treffen.
    function dekoriere(it, model, now) {
        const alt = it.el.querySelector(":scope > .klt-al3a");
        if (alt) {
            alt.remove();
        }
        const m = model || { error: "kein Postfach", items: [], work: S.DEFAULT_WORK };
        const a = S.analyse(m, now);
        const box = document.createElement("span");
        box.className = "klt-al3a";
        box.title = "Heute laut Microsoft 365: " + a.summary;
        const st = document.createElement("span");
        st.className = "klt-al3a-status";
        st.setAttribute("data-tone", a.tone);
        st.setAttribute("data-t", kurz(a));
        st.setAttribute("aria-label", a.summary);
        const bar = document.createElement("span");
        bar.className = "klt-al3a-bar";
        bar.setAttribute("aria-hidden", "true");
        if (!m.error) {
            const w = document.createElement("span");
            w.className = "klt-al3a-work";
            w.style.left = links(m.work[0]);
            w.style.width = breite(m.work[0], m.work[1]);
            bar.appendChild(w);
            m.items.forEach((i) => {
                if (i.end <= T0 || i.start >= T1) {
                    return;
                }
                const s = document.createElement("span");
                s.setAttribute("data-s", i.status);
                s.style.left = links(i.start);
                s.style.width = breite(i.start, i.end);
                bar.appendChild(s);
            });
            if (now >= T0 && now <= T1) {
                const n = document.createElement("span");
                n.className = "klt-al3a-now";
                n.style.left = links(now);
                bar.appendChild(n);
            }
        }
        box.appendChild(st);
        box.appendChild(bar);
        it.el.classList.add("klt-al3a-item");
        it.el.appendChild(box);
    }

    function hinweis(root, text) {
        let h = root.querySelector(":scope > .klt-al3a-hinweis");
        if (!text) {
            if (h) {
                h.remove();
            }
            return;
        }
        if (!h) {
            h = document.createElement("div");
            h.className = "klt-al3a-hinweis";
            root.appendChild(h);
        }
        h.textContent = text;
    }

    function raeume(root) {
        root.querySelectorAll(".klt-al3a").forEach((x) => x.remove());
        root.querySelectorAll(".klt-al3a-item").forEach((x) => x.classList.remove("klt-al3a-item"));
        hinweis(root, "");
    }

    // nurNeue: nur Eintraege ohne Anzeige (nach Verschieben zwischen den Spalten)
    function zeichne(nurNeue) {
        if (!aktiv || !aktiv.res) {
            return;
        }
        const now = jetztStunde(new Date());
        eintraege(aktiv.root).forEach((it) => {
            if (nurNeue && it.el.querySelector(":scope > .klt-al3a")) {
                return;
            }
            dekoriere(it, aktiv.res.models[it.mail], now);
        });
    }

    function neueAdresse(a) {
        return eintraege(a.root).some((it) => a.gefragt[it.mail] !== true);
    }

    function hole() {
        const a = aktiv;
        if (!a) {
            return;
        }
        const mails = [];
        eintraege(a.root).forEach((it) => {
            if (mails.indexOf(it.mail) === -1) {
                mails.push(it.mail);
            }
        });
        if (mails.length === 0) {
            // Liste laedt noch oder hat keine Adressen - der Beobachter meldet sich
            return;
        }
        if (a.laedt) {
            return;
        }
        a.laedt = true;
        mails.forEach((m) => {
            a.gefragt[m] = true;
        });
        lade(mails).then((res) => {
            a.laedt = false;
            if (aktiv !== a) {
                return;
            }
            a.res = res;
            hinweis(a.root, "");
            zeichne(false);
            // waehrend des Abrufs nachgekommene Eintraege (z. B. Spalte
            // "Ausgewaehlt") - je Adresse hoechstens einmal nachfragen
            if (neueAdresse(a)) {
                hole();
            }
        }).catch((err) => {
            a.laedt = false;
            console.warn("klToolbox Auslastung: Abruf fehlgeschlagen:", err);
            if (aktiv !== a) {
                return;
            }
            a.fehler = true;
            hinweis(a.root, "Auslastung nicht abrufbar: " + (err && err.message ? err.message : "unbekannter Fehler"));
        });
    }

    function stoppe() {
        if (!aktiv) {
            return;
        }
        const a = aktiv;
        aktiv = null;
        clearInterval(a.timer);
        a.beob.disconnect();
        raeume(a.root);
    }

    function starte(root) {
        if (aktiv && aktiv.root === root) {
            return;
        }
        stoppe();
        const a = { root: root, res: null, fehler: false, laedt: false, gefragt: {}, timer: 0, beob: null };
        // Eintraege kommen nach (Liste laedt) oder wechseln die Spalte; die
        // Auswahl wird beim Schliessen nur ausgeblendet (style am Element).
        a.beob = new MutationObserver((muts) => {
            if (aktiv !== a) {
                return;
            }
            if (root.getClientRects().length === 0) {
                stoppe();
                return;
            }
            // eigene Aenderungen ignorieren (sonst Endlosschleife)
            const fremd = muts.some((m) => {
                if (m.type !== "childList") {
                    return false;
                }
                for (const n of m.addedNodes) {
                    if (n.nodeType === 1 && !/^klt-al3a/.test(String(n.className || ""))) {
                        return true;
                    }
                }
                return false;
            });
            if (!fremd) {
                return;
            }
            if (a.res) {
                // neue Adresse dabei? dann neu abfragen, sonst nur ergaenzen
                if (neueAdresse(a) && !a.fehler) {
                    hole();
                }
                zeichne(true);
            } else if (!a.fehler) {
                hole();
            }
        });
        a.beob.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
        // "jetzt"-Marke nachziehen; nach Ablauf des Zwischenspeichers neu holen
        a.timer = setInterval(() => {
            if (aktiv !== a) {
                return;
            }
            if (!root.isConnected || root.getClientRects().length === 0) {
                stoppe();
                return;
            }
            if (a.res && (new Date() - a.res.at) >= CACHE_MS) {
                hole();
            } else {
                zeichne(false);
            }
        }, 60 * 1000);
        aktiv = a;
        hole();
    }

    // ------------------------------------------------------ Panel (3b)
    // Eigenes Fenster "Bearbeiter zuweisen" (Knopf "Zuweisen" in der
    // Ticket-Leiste, legt content-extras.js an): alle Kollegen der Auswahl
    // mit Status, Tagesbalken und freier Zeit; sortieren, filtern, suchen.
    // Die Liste kommt aus der Bearbeiter-Auswahl des Ticketsystems, die dafuer
    // kurz unsichtbar geoeffnet wird. "Uebernehmen" setzt das Feld auf
    // demselben Weg (Klicks auf die Eintraege der Auswahl) - gespeichert wird
    // erst mit "Speichern" im Ticket.
    // Verifiziert am 2026-12-07: Klick auf das Feld oeffnet die Auswahl, Klick
    // auf einen Eintrag unter "Verfuegbar" waehlt ihn aus, Klick auf einen
    // Eintrag unter "Ausgewaehlt" nimmt ihn heraus, mousedown ausserhalb
    // schliesst sie - jeweils auch mit Ereignissen aus dem Script.

    const FREI_VIEL = 4, FREI_WENIG = 1.5;   // Schwellen fuer die Farbe der freien Stunden
    const TON_ICON = { free: "circle-check", busy: "clock", oof: "plane", off: "clock", unknown: "calendar-off", loading: "refresh-cw" };
    const ART = { busy: "", tentative: "vorläufig", oof: "abwesend", workingElsewhere: "woanders tätig" };
    let panel = null;                   // { wrap, p, taste }

    function warte(ms) {
        return new Promise((resolve) => setTimeout(resolve, ms));
    }

    function el(tag, attrs, kids) {
        const n = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach((k) => {
                const v = attrs[k];
                if (v === null || v === undefined || v === false) {
                    return;
                }
                if (k === "class") {
                    n.className = v;
                } else if (k === "text") {
                    n.textContent = v;
                } else if (k === "style") {
                    n.setAttribute("style", v);
                } else if (k.slice(0, 2) === "on" && typeof v === "function") {
                    n.addEventListener(k.slice(2), v);
                } else {
                    n.setAttribute(k, v === true ? "" : String(v));
                }
            });
        }
        (kids || []).forEach((c) => {
            if (c !== null && c !== undefined && c !== false) {
                n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
            }
        });
        return n;
    }

    function ico(name) {
        const s = (typeof klIcon === "function") ? klIcon(name, 14) : null;
        if (!s) {
            return document.createTextNode("");
        }
        s.setAttribute("class", "klt-al-ic");
        return s;
    }

    function initialen(name) {
        return String(name || "?").split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
    }

    function meldung(text) {
        const alt = document.getElementById("__klt_al_meldung");
        if (alt) {
            alt.remove();
        }
        const m = el("div", { id: "__klt_al_meldung", class: "klt-scope klt-al-meldung", role: "status", text: text });
        document.body.appendChild(m);
        setTimeout(() => m.remove(), 6000);
    }

    // Feld "Bearbeiter" des aktiven Ticketfensters (Eintragsformular)
    function bearbeiterFeld() {
        const wurzel = (typeof klTicketRoot === "function") ? klTicketRoot() : document;
        for (const l of wurzel.querySelectorAll(SEL.label)) {
            if (!FELD_RX.test(String(l.textContent || "").replace(/[*:]/g, "").trim()) || l.getClientRects().length === 0) {
                continue;
            }
            let e = l.parentElement;
            for (let i = 0; e && i < 2; i++, e = e.parentElement) {
                const f = e.querySelector(SEL.feld);
                if (f) {
                    return f;
                }
            }
        }
        return null;
    }

    // Auswahl des Ticketsystems unsichtbar oeffnen (CSS-Klasse am <html>)
    async function oeffneStill(feld) {
        still = true;
        document.documentElement.classList.add("klt-al-still");
        if (!offeneListe()) {
            feld.click();
        }
        let root = null;
        let zuletzt = -1;
        for (let i = 0; i < 40; i++) {
            await warte(100);
            root = offeneListe();
            const n = root ? eintraege(root).length : 0;
            if (n > 0 && n === zuletzt) {
                return root;
            }
            zuletzt = n;
        }
        throw new Error("Die Bearbeiter-Auswahl des Ticketsystems hat sich nicht geöffnet.");
    }

    async function schliesseStill() {
        try {
            if (offeneListe()) {
                document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
                await warte(150);
                if (offeneListe()) {
                    console.warn("klToolbox Auslastung: Bearbeiter-Auswahl liess sich nicht schliessen.");
                }
            }
        } finally {
            document.documentElement.classList.remove("klt-al-still");
            still = false;
        }
    }

    function eintragName(it) {
        const z = it.el.querySelector(".one-liner") || it.el;
        for (const n of z.childNodes) {
            if (n.nodeType === 3 && String(n.textContent || "").trim()) {
                return String(n.textContent).trim();
            }
        }
        return it.mail;
    }

    function liesAuswahl(root) {
        const techs = [];
        const gewaehlt = [];
        const merk = {};
        const nimm = (it) => {
            if (!merk[it.mail]) {
                merk[it.mail] = true;
                techs.push({ name: eintragName(it), mail: it.mail });
            }
        };
        const sp = root.querySelector(SEL.gewaehlt);
        eintraege(sp || document.createElement("div")).forEach((it) => {
            nimm(it);
            if (gewaehlt.indexOf(it.mail) === -1) {
                gewaehlt.push(it.mail);
            }
        });
        const vf = root.querySelector(SEL.verfuegbar);
        eintraege(vf || document.createElement("div")).forEach(nimm);
        return { techs: techs, gewaehlt: gewaehlt };
    }

    // Feld auf genau die gewuenschten Adressen setzen (nur das Formularfeld)
    async function setzeBearbeiter(feld, mails) {
        const soll = {};
        mails.forEach((m) => {
            soll[m] = true;
        });
        try {
            const root = await oeffneStill(feld);
            const spalte = (sel) => eintraege(root.querySelector(sel) || document.createElement("div"));
            for (let i = 0; i < 60; i++) {
                const weg = spalte(SEL.gewaehlt).filter((it) => !soll[it.mail])[0];
                if (!weg) {
                    break;
                }
                weg.el.click();
                await warte(150);
            }
            for (let i = 0; i < 60; i++) {
                const ist = {};
                spalte(SEL.gewaehlt).forEach((it) => {
                    ist[it.mail] = true;
                });
                const neu = spalte(SEL.verfuegbar).filter((it) => soll[it.mail] && !ist[it.mail])[0];
                if (!neu) {
                    break;
                }
                neu.el.click();
                await warte(150);
            }
            const ist = spalte(SEL.gewaehlt).map((it) => it.mail).filter((m, i, a) => a.indexOf(m) === i);
            const passt = ist.length === mails.length && ist.every((m) => soll[m]);
            if (!passt) {
                throw new Error("Das Feld „Bearbeiter“ ließ sich nicht vollständig setzen – bitte im Ticket prüfen.");
            }
        } finally {
            await schliesseStill();
        }
    }

    function balken(m, now, alsKnopf, klick, titel) {
        const t = el(alsKnopf ? "button" : "span", {
            class: "klt-al-track", type: alsKnopf ? "button" : null, "aria-label": titel || null, title: titel || null,
            onclick: alsKnopf ? klick : null
        });
        if (m && !m.error) {
            t.appendChild(el("span", { class: "klt-al-work", style: "left:" + links(m.work[0]) + ";width:" + breite(m.work[0], m.work[1]) }));
            m.items.slice().sort((a, b) => (a.status === "workingElsewhere" ? 0 : 1) - (b.status === "workingElsewhere" ? 0 : 1))
                .forEach((i) => {
                    if (i.end <= T0 || i.start >= T1) {
                        return;
                    }
                    t.appendChild(el("span", { class: "klt-al-seg-b", "data-s": i.status, style: "left:" + links(i.start) + ";width:" + breite(i.start, i.end) }));
                });
            if (now >= T0 && now <= T1) {
                t.appendChild(el("span", { class: "klt-al-nowline", style: "left:" + links(now) }));
            }
        } else {
            t.appendChild(el("span", { class: "klt-al-track-msg", text: m === null ? "lädt …" : "keine Kalenderdaten" }));
        }
        return t;
    }

    // o: { techs, selected, onApply(mails) -> Promise, onCancel() }
    function mountPanel(container, o) {
        const state = { sel: {}, exp: null, sort: "verf", nurFrei: false, q: "", res: null, loading: true, arbeitet: false };
        (o.selected || []).forEach((m) => {
            state.sel[String(m).toLowerCase()] = true;
        });
        const mails = o.techs.map((t) => t.mail);

        const root = el("div", { class: "klt-al", role: "dialog", "aria-label": "Bearbeiter zuweisen" });
        const d0 = new Date();
        const head = el("div", { class: "klt-al-head" }, [
            ico("users"), el("b", { text: "Bearbeiter zuweisen" }),
            el("span", { text: "· Auslastung heute, " + d0.toLocaleDateString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit" }) }),
            el("button", { type: "button", class: "klt-al-close", "aria-label": "Schließen", onclick: abbrechen }, [ico("x")])
        ]);
        const search = el("input", { type: "text", placeholder: "Techniker suchen", "aria-label": "Techniker suchen", autocomplete: "off", spellcheck: "false" });
        search.addEventListener("input", () => {
            state.q = search.value.trim().toLowerCase();
            renderList();
        });
        const sortBtns = [["verf", "Verfügbarkeit"], ["abc", "A–Z"]].map((x) => el("button", {
            type: "button", "data-k": x[0], onclick: () => {
                state.sort = x[0];
                renderTools();
                renderList();
            }
        }, [x[1]]));
        const freiBtn = el("button", {
            type: "button", class: "klt-al-chip", onclick: () => {
                state.nurFrei = !state.nurFrei;
                renderTools();
                renderList();
            }
        }, [ico("circle-check"), "Jetzt frei"]);
        const tools = el("div", { class: "klt-al-tools" }, [
            el("label", { class: "klt-al-search" }, [ico("search"), search]),
            el("div", { class: "klt-al-seg", role: "group", "aria-label": "Sortierung" }, sortBtns),
            freiBtn
        ]);
        const scaleTime = el("div", { class: "klt-al-scale-time", "aria-hidden": "true" });
        const scale = el("div", { class: "klt-al-grid klt-al-scale" }, [el("span"), el("span", { text: "Techniker" }), el("span", { text: "Jetzt" }), scaleTime, el("span", { class: "klt-al-r", text: "Frei" })]);
        const banner = el("div", { class: "klt-al-banner", role: "alert", hidden: true });
        const list = el("div", { class: "klt-al-list" });
        const stamp = el("span");
        const refresh = el("button", { type: "button", class: "klt-al-refresh", title: "Kalender neu laden", onclick: () => hol(true) }, [ico("refresh-cw"), stamp]);
        const count = el("span", { class: "klt-al-count", "aria-live": "polite" });
        const legende = (s, t) => el("span", null, [el("span", { class: "klt-al-seg-b", "data-s": s }), t]);
        const uebernehmen = el("button", {
            type: "button", class: "klt-al-btn klt-al-btn-pri", onclick: anwenden,
            title: "Setzt das Feld „Bearbeiter“ im Ticket. Gespeichert wird erst mit „Speichern“."
        }, ["Übernehmen"]);
        const foot = el("div", { class: "klt-al-foot" }, [
            el("div", { class: "klt-al-legend" }, [legende("busy", "gebucht"), legende("tentative", "vorläufig"), legende("oof", "abwesend"), legende("workingElsewhere", "woanders tätig"), refresh]),
            count,
            el("button", { type: "button", class: "klt-al-btn klt-al-btn-sec", onclick: abbrechen }, ["Abbrechen"]),
            uebernehmen
        ]);
        [head, tools, banner, scale, list, foot].forEach((n) => root.appendChild(n));
        container.appendChild(root);

        function gewaehlt() {
            return Object.keys(state.sel).filter((k) => state.sel[k]);
        }
        function zeigeFehler(text) {
            banner.textContent = text;
            banner.hidden = !text;
        }
        function abbrechen() {
            if (!state.arbeitet) {
                o.onCancel();
            }
        }
        function anwenden() {
            if (state.arbeitet) {
                return;
            }
            state.arbeitet = true;
            uebernehmen.disabled = true;
            zeigeFehler("");
            Promise.resolve().then(() => o.onApply(gewaehlt())).catch((err) => {
                console.warn("klToolbox Auslastung: Zuweisen fehlgeschlagen:", err);
                state.arbeitet = false;
                uebernehmen.disabled = false;
                zeigeFehler(err && err.message ? err.message : "Zuweisen fehlgeschlagen.");
            });
        }

        function renderTools() {
            sortBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-k") === state.sort)));
            freiBtn.setAttribute("aria-pressed", String(state.nurFrei));
        }

        function renderScale() {
            const now = jetztStunde(new Date());
            scaleTime.textContent = "";
            [8, 10, 12, 14, 16].forEach((h) => scaleTime.appendChild(el("span", { style: "left:" + links(h), text: String(h) })));
            if (now >= T0 && now <= T1) {
                scaleTime.appendChild(el("span", { class: "klt-al-now-label", style: "left:" + links(now), text: S.fmt(now) }));
            }
        }

        function renderList() {
            const now = jetztStunde(new Date());
            let rows = o.techs.map((t) => {
                const m = state.loading ? null : ((state.res && state.res.models[t.mail]) || { error: "kein Postfach", items: [], work: S.DEFAULT_WORK });
                const a = m === null ? { tone: "loading", statusText: "lädt …", freeHours: null, summary: "Kalender wird geladen" } : S.analyse(m, now);
                return { t: t, mail: t.mail, m: m, a: a };
            });
            if (state.q) {
                rows = rows.filter((r) => r.t.name.toLowerCase().indexOf(state.q) !== -1 || r.mail.indexOf(state.q) !== -1);
            }
            if (state.nurFrei) {
                rows = rows.filter((r) => r.a.tone === "free");
            }
            const frei = (r) => (r.a.freeHours === null ? -1 : r.a.freeHours);
            if (state.sort === "verf") {
                rows.sort((x, y) => ((y.a.tone === "free") - (x.a.tone === "free")) || (frei(y) - frei(x)) || x.t.name.localeCompare(y.t.name, "de"));
            } else {
                rows.sort((x, y) => x.t.name.localeCompare(y.t.name, "de"));
            }
            const scroll = list.scrollTop;
            list.textContent = "";
            if (!rows.length) {
                list.appendChild(el("div", { class: "klt-al-empty", text: state.nurFrei ? "Gerade ist niemand frei." : "Keine Treffer." }));
            }
            rows.forEach((r) => {
                const sel = !!state.sel[r.mail];
                const exp = state.exp === r.mail;
                const cb = el("input", { type: "checkbox", "aria-label": r.t.name + " zuweisen" });
                cb.checked = sel;
                const toggle = () => {
                    state.sel[r.mail] = !state.sel[r.mail];
                    renderList();
                };
                cb.addEventListener("change", toggle);
                const stufe = (r.a.freeHours === null || r.a.restWeg) ? null : (r.a.freeHours >= FREI_VIEL ? "hi" : (r.a.freeHours < FREI_WENIG ? "lo" : "mid"));
                const hatTermine = !!(r.m && !r.m.error && r.m.items.length);
                const tr = balken(r.m, now, hatTermine, () => {
                    state.exp = exp ? null : r.mail;
                    renderList();
                }, "Termine von " + r.t.name + " heute: " + r.a.summary);
                if (hatTermine) {
                    tr.setAttribute("aria-expanded", String(exp));
                }
                const line = el("div", { class: "klt-al-grid" }, [
                    cb,
                    el("button", { type: "button", class: "klt-al-who", onclick: toggle, "aria-pressed": String(sel) }, [
                        el("span", { class: "klt-al-av", "aria-hidden": "true", text: initialen(r.t.name) }),
                        el("span", null, [el("span", { class: "klt-al-name", text: r.t.name }), el("span", { class: "klt-al-mail", text: r.mail })])
                    ]),
                    el("span", { class: "klt-al-pill", "data-tone": r.a.tone }, [ico(TON_ICON[r.a.tone] || "clock"), r.a.statusText]),
                    tr,
                    el("span", { class: "klt-al-free", "data-level": stufe, text: (r.a.freeHours === null || r.a.restWeg) ? "–" : S.fmtHours(r.a.freeHours) })
                ]);
                const row = el("div", { class: "klt-al-row", "data-selected": String(sel), "data-dim": String(r.a.restWeg === true || r.a.tone === "unknown") }, [line]);
                if (exp && hatTermine) {
                    const det = el("div", { class: "klt-al-detail" });
                    r.m.items.forEach((i) => {
                        det.appendChild(el("div", null, [
                            el("span", { class: "klt-al-t", text: S.fmt(i.start) + "–" + S.fmt(i.end) }),
                            el("span", { class: "klt-al-seg-b klt-al-sw", "data-s": i.status, "aria-hidden": "true" }),
                            el("span", { class: "klt-al-s", text: i.status === "free" ? "frei" : "Gebucht" }),
                            el("span", { class: "klt-al-k", text: ART[i.status] || "" })
                        ]));
                    });
                    row.appendChild(det);
                }
                list.appendChild(row);
            });
            list.scrollTop = scroll;
            const n = gewaehlt().length;
            count.textContent = n === 1 ? "1 ausgewählt" : n + " ausgewählt";
            stamp.textContent = state.res ? "Microsoft 365, Stand " + S.fmt(jetztStunde(state.res.at)) : (state.loading ? "Microsoft 365 wird abgefragt …" : "Microsoft 365");
        }

        function hol(force) {
            state.loading = !state.res;
            zeigeFehler("");
            renderList();
            lade(mails, force).then((res) => {
                state.res = res;
                state.loading = false;
                renderList();
            }).catch((err) => {
                console.warn("klToolbox Auslastung: Abruf fehlgeschlagen:", err);
                state.loading = false;
                zeigeFehler("Kalender konnten nicht geladen werden (" + (err && err.message ? err.message : "unbekannter Fehler") + "). Zuweisen geht trotzdem.");
                renderList();
            });
        }

        // "jetzt"-Marke jede Minute nachziehen, nach Ablauf des Zwischenspeichers neu holen
        const timer = setInterval(() => {
            renderScale();
            if (state.res && (new Date() - state.res.at) >= CACHE_MS) {
                hol(false);
            } else {
                renderList();
            }
        }, 60 * 1000);

        renderTools();
        renderScale();
        hol(false);
        search.focus();

        return {
            arbeitet: () => state.arbeitet,
            destroy: () => {
                clearInterval(timer);
                root.remove();
            }
        };
    }

    function schliessePanel() {
        if (!panel) {
            return;
        }
        const p = panel;
        panel = null;
        window.removeEventListener("keydown", p.taste, true);
        p.p.destroy();
        p.wrap.remove();
    }

    function zeigePanel(feld, d) {
        // Waehrend "Uebernehmen" laeuft, laesst sich nichts mehr abbrechen: das
        // Fenster bleibt offen und zeigt das Ergebnis
        const schliesseWennFrei = () => {
            if (panel && !panel.p.arbeitet()) {
                schliessePanel();
            }
        };
        const wrap = el("div", { id: "__klt_al_wrap", class: "klt-scope klt-al-wrap" });
        wrap.addEventListener("mousedown", (e) => {
            if (e.target === wrap) {
                schliesseWennFrei();
            }
        });
        document.body.appendChild(wrap);
        // Esc gehoert dem Panel - sonst schliesst das Ticketsystem das Ticket
        const taste = (e) => {
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                schliesseWennFrei();
            }
        };
        window.addEventListener("keydown", taste, true);
        const p = mountPanel(wrap, {
            techs: d.techs,
            selected: d.gewaehlt,
            onCancel: schliessePanel,
            onApply: (mails) => {
                if (!feld.isConnected) {
                    return Promise.reject(new Error("Das Ticket wurde inzwischen gewechselt – Fenster schließen und neu öffnen."));
                }
                return setzeBearbeiter(feld, mails).then(schliessePanel);
            }
        });
        panel = { wrap: wrap, p: p, taste: taste };
    }

    let oeffnet = false;
    function oeffnePanel() {
        if (panel) {
            schliessePanel();
            return;
        }
        if (!an() || oeffnet) {
            return;
        }
        const feld = bearbeiterFeld();
        if (!feld) {
            console.warn("klToolbox Auslastung: Feld „Bearbeiter“ nicht gefunden (" + SEL.label + " / " + SEL.feld + ").");
            meldung("Das Feld „Bearbeiter“ wurde im Ticket nicht gefunden.");
            return;
        }
        oeffnet = true;
        stoppe();
        oeffneStill(feld).then((root) => liesAuswahl(root)).then((d) => schliesseStill().then(() => d), (err) => schliesseStill().then(() => {
            throw err;
        })).then((d) => {
            oeffnet = false;
            if (d.techs.length === 0) {
                throw new Error("Die Bearbeiter-Auswahl enthält keine Einträge mit E-Mail-Adresse.");
            }
            zeigePanel(feld, d);
        }).catch((err) => {
            oeffnet = false;
            console.warn("klToolbox Auslastung: Fenster nicht geöffnet:", err);
            meldung(err && err.message ? err.message : "Bearbeiter-Auswahl nicht lesbar.");
        });
    }
    window.klAuslastungPanel = oeffnePanel;

    // ------------------------------------------------------ Ausloeser

    // Nach Klick/Taste auf einem Auswahlfeld: gehoert es zu "Bearbeiter" und
    // ist die Auswahl danach offen, wird sie ergaenzt; bei jedem anderen Feld
    // wird eine alte Anzeige entfernt (die Auswahl ist ein gemeinsames Element).
    function pruefe(feld) {
        if (!an()) {
            stoppe();
            return;
        }
        const name = feldName(feld);
        if (!FELD_RX.test(name)) {
            stoppe();
            return;
        }
        let versuche = 0;
        const suche = () => {
            const root = offeneListe();
            if (root) {
                starte(root);
            } else if (++versuche < 8) {
                setTimeout(suche, 150);
            } else if (!gewarnt && !document.querySelector(SEL.liste)) {
                gewarnt = true;
                console.warn("klToolbox Auslastung: Bearbeiter-Auswahl nicht gefunden (" + SEL.liste + ").");
            }
        };
        setTimeout(suche, 60);
    }

    function beiEreignis(ev) {
        const t = ev.target;
        if (still || !t || typeof t.closest !== "function") {
            return;
        }
        if (t.closest(SEL.liste)) {
            return;                     // Klick in der offenen Auswahl
        }
        const feld = t.closest(SEL.feld);
        if (!feld) {
            return;
        }
        if (ev.type === "keydown" && !/^(Enter| |ArrowDown|ArrowUp)$/.test(ev.key)) {
            return;
        }
        try {
            pruefe(feld);
        } catch (err) {
            console.warn("klToolbox Auslastung:", err);
        }
    }

    chrome.storage.local.get(DEFAULTS, (items) => {
        settings = items;
    });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") {
            return;
        }
        for (const k of Object.keys(changes)) {
            if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) {
                settings[k] = changes[k].newValue === undefined ? DEFAULTS[k] : changes[k].newValue;
            }
        }
        if (!an()) {
            stoppe();
            schliessePanel();
        }
    });
    document.addEventListener("click", beiEreignis, true);
    document.addEventListener("keydown", beiEreignis, true);
})();
