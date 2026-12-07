// Version
// version = "1.0.0"  (Modul Auslastung, klToolbox)
// datum   = "2026-12-07"
// autor   = "FK"
//
// Content-Script: Auslastung der Kollegen in der Bearbeiter-Auswahl des
// Ticketsystems (Design-Handoff C.14, Variante 3a - Ergaenzung der
// bestehenden Auswahl "Verfuegbar / Ausgewaehlt"). Je Eintrag: Status jetzt
// ("frei bis 14:00", "belegt bis 11:30", "abwesend") und ein Mini-Balken des
// Tages. Schalter ftAuslastung (Optionen -> Ticketsystem-Funktionen einzeln),
// Standard aus.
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
        mail: "span.weak"
    };
    const FELD_RX = /^Bearbeiter\b/i;
    const MAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const T0 = 7, T1 = 18;              // sichtbarer Tagesausschnitt des Balkens
    const CACHE_MS = 5 * 60 * 1000;
    const WARTE_MS = 20000;

    const DEFAULTS = { modTicket: true, ftAuslastung: false };
    let settings = Object.assign({}, DEFAULTS);
    let cache = {};                     // Schluessel Datum|Adressen -> { at, models }
    let aktiv = null;                   // { root, res, fehler, laedt, gefragt, timer, beob }
    let gewarnt = false;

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

    function lade(mails) {
        const now = new Date();
        const datum = heuteISO(now);
        const liste = mails.slice().sort();
        const key = datum + "|" + liste.join(",");
        const hit = cache[key];
        if (hit && (now - hit.at) < CACHE_MS) {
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
        if (a.tone === "oof") {
            return "abwesend";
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
        if (!t || typeof t.closest !== "function") {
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
                settings[k] = changes[k].newValue;
            }
        }
        if (!an()) {
            stoppe();
        }
    });
    document.addEventListener("click", beiEreignis, true);
    document.addEventListener("keydown", beiEreignis, true);
})();
