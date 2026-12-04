// Version
// version = "1.0.0"  (Einrichtungsassistent, klToolbox)
// datum   = "2026-12-04"
// autor   = "FK"
//
// Fuehrt Anwender der Reihe nach durch alles, was nach dem Import bzw. der
// Unternehmensrichtlinie noch von Hand noetig ist:
//   1. Einstellungen vorhanden?
//   2. Zugriffe erlauben (eine Browser-Abfrage fuer alle benoetigten Seiten)
//   3. Bei Microsoft anmelden
//   4. Pruefen (Ticket-Module, Kalender, Monitoring)
// WICHTIG: chrome.permissions.request steht immer DIREKT im Klick-Handler.
// Firefox lehnt die Abfrage ab, sobald davor ein asynchroner Schritt liegt.

(function () {
    const host = document.getElementById("schritte");
    const MS_ORIGINS = ["https://login.microsoftonline.com/*", "https://graph.microsoft.com/*"];

    let lage = null;          // ermittelter Stand
    let meldung = {};         // Schritt -> Text (Fehler/Hinweis)
    let beschaeftigt = "";    // Schritt, der gerade laeuft
    let pruefung = null;      // Ergebnis der Monitoring-Pruefung { ok, text }
    let pruefungLaeuft = false;

    function speicher(keys) {
        return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
    }

    function nachricht(msg) {
        return new Promise((resolve) => {
            try {
                chrome.runtime.sendMessage(msg, (res) => {
                    if (chrome.runtime.lastError) {
                        resolve({ ok: false, error: chrome.runtime.lastError.message });
                    } else {
                        resolve(res || { ok: false, error: "keine Antwort" });
                    }
                });
            } catch (err) {
                resolve({ ok: false, error: String(err && err.message || err) });
            }
        });
    }

    function erlaubt(origins) {
        return new Promise((resolve) => {
            chrome.permissions.contains({ origins: origins }, (granted) => {
                resolve(!chrome.runtime.lastError && granted === true);
            });
        });
    }

    function httpsOrigin(url) {
        try {
            const u = new URL(String(url || "").trim());
            return u.protocol === "https:" ? u.origin : "";
        } catch (err) {
            return "";
        }
    }

    async function ermittle() {
        const s = await speicher({ linkTemplate: "", cockpitUrl: "", cockpitScope: "" });
        const st = await nachricht({ type: "m365Status" });
        const ziele = [];
        const ticket = httpsOrigin(s.linkTemplate);
        if (ticket) {
            ziele.push({
                art: "ticket",
                name: "Ticketsystem",
                seiten: new URL(ticket).hostname,
                zweck: "Vorlagen, Termin und Wartezeit direkt im Ticket",
                origins: [ticket + "/*"]
            });
        }
        const m365 = st && st.ok && st.configured === true;
        if (m365) {
            ziele.push({
                art: "m365",
                name: "Microsoft 365",
                seiten: "login.microsoftonline.com und graph.microsoft.com",
                zweck: "Anmeldung und Termine im eigenen Kalender",
                origins: MS_ORIGINS
            });
        }
        const monitor = httpsOrigin(s.cockpitUrl);
        const monitorAn = !!(monitor && String(s.cockpitScope || "").trim());
        if (monitorAn) {
            ziele.push({
                art: "monitor",
                name: "Geräte- und Monitoring-Anzeige",
                seiten: new URL(monitor).hostname,
                zweck: "zeigt im Ticket das Gerät des Ansprechpartners und den Überwachungsstatus des Kunden",
                origins: [monitor + "/*"]
            });
        }
        for (const z of ziele) {
            z.erteilt = await erlaubt(z.origins);
        }
        // "Verbunden" heisst nur: es liegt eine Anmeldung vor. Ob sie noch
        // gilt (Microsoft begrenzt sie), zeigt erst ein echter Token-Abruf.
        let gueltig = false;
        if (m365 && st.connected && st.permission) {
            const c = await nachricht({ type: "m365Check" });
            gueltig = c.ok === true;
        }
        // Technischer Grund der gescheiterten Erneuerung (fuer die IT), falls vorhanden
        let grund = "";
        if (m365 && !gueltig && st.connected) {
            const st2 = await nachricht({ type: "m365Status" });
            if (st2 && st2.ok && st2.letzterFehler && st2.letzterFehler.text) {
                grund = String(st2.letzterFehler.text).slice(0, 300);
            }
        }
        lage = { st: (st && st.ok) ? st : null, ziele: ziele, ticket: !!ticket, m365: m365, monitorAn: monitorAn, gueltig: gueltig, grund: grund };
    }

    function ziel(art) {
        return lage.ziele.find((z) => z.art === art) || null;
    }

    function el(tag, klasse, text) {
        const e = document.createElement(tag);
        if (klasse) {
            e.className = klasse;
        }
        if (text !== undefined && text !== null) {
            e.textContent = String(text);
        }
        return e;
    }

    function knopf(text, primaer, aktion, gesperrt) {
        const b = el("button", primaer ? "primaer" : "", text);
        b.type = "button";
        b.disabled = gesperrt === true;
        b.addEventListener("click", aktion);
        return b;
    }

    // Zeile "✓ Name – Erklaerung"
    function zeile(ok, name, text) {
        const z = el("div", "zeile " + (ok === true ? "ok" : (ok === false ? "offen" : "neutral")));
        z.appendChild(el("span", "marke", ok === true ? "✓" : (ok === false ? "○" : "–")));
        const t = el("span", "");
        t.appendChild(el("b", "", name));
        if (text) {
            t.appendChild(document.createTextNode(" – " + text));
        }
        z.appendChild(t);
        return z;
    }

    // zustand: "fertig" | "aktiv" | "wartet" | "entfaellt"
    function karte(nr, titel, zustand, inhalt) {
        const k = el("section", "schritt " + zustand);
        const kopf = el("div", "kopf");
        kopf.appendChild(el("span", "nr", zustand === "fertig" ? "✓" : String(nr)));
        kopf.appendChild(el("h2", "", titel));
        const lbl = { fertig: "erledigt", aktiv: "jetzt", wartet: "danach", entfaellt: "nicht nötig" }[zustand];
        kopf.appendChild(el("span", "stand", lbl));
        k.appendChild(kopf);
        const body = el("div", "inhalt");
        for (const i of inhalt) {
            if (i) {
                body.appendChild(i);
            }
        }
        k.appendChild(body);
        return k;
    }

    function hinweis(schritt) {
        return meldung[schritt] ? el("p", "meldung", meldung[schritt]) : null;
    }

    // ------------------------------------------------------------ Aktionen

    // Eine Abfrage fuer alle noch fehlenden Seiten. Die fehlenden Adressen
    // stehen schon fest (lage) - dadurch laeuft die Abfrage direkt im Klick.
    function zugriffeErlauben() {
        const fehlend = [];
        for (const z of lage.ziele) {
            if (!z.erteilt) {
                for (const o of z.origins) {
                    fehlend.push(o);
                }
            }
        }
        if (fehlend.length === 0) {
            return;
        }
        meldung.zugriff = "";
        chrome.permissions.request({ origins: fehlend }, (granted) => {
            const fehler = chrome.runtime.lastError ? chrome.runtime.lastError.message : "";
            if (fehler || !granted) {
                meldung.zugriff = "Der Browser hat den Zugriff nicht erteilt. Bitte noch einmal auf „Zugriffe erlauben“ klicken und die Abfrage des Browsers mit „Erlauben“ bestätigen." +
                    (fehler ? " (Meldung des Browsers: " + fehler + ")" : "");
            }
            // Ticket-Module fuer das Ticketsystem jetzt anmelden
            nachricht({ type: "syncTicketScripts" }).then(aktualisiere);
        });
    }

    async function anmelden() {
        beschaeftigt = "anmelden";
        meldung.anmelden = "";
        render();
        const res = await nachricht({ type: "m365Login" });
        beschaeftigt = "";
        if (!res.ok) {
            const err = String(res.error || "unbekannter Fehler");
            meldung.anmelden = "Die Anmeldung hat nicht geklappt: " + err +
                (/consent|AADSTS65001|AADSTS90008|admin approval/i.test(err)
                    ? " – Eine angeforderte Berechtigung ist in der Organisation noch nicht freigegeben. Bitte die IT-Administration informieren."
                    : " – Bitte erneut versuchen und im Anmeldefenster das eigene Firmenkonto wählen.");
        }
        pruefung = null;
        await aktualisiere();
    }

    async function pruefeMonitoring() {
        if (pruefungLaeuft) {
            return;
        }
        pruefungLaeuft = true;
        render();
        const res = await nachricht({ type: "ticketInfoTest" });
        pruefungLaeuft = false;
        if (res.ok) {
            pruefung = { ok: true, text: "verbunden" };
        } else {
            pruefung = { ok: false, text: String(res.error || "keine Verbindung") };
        }
        render();
    }

    function oeffne(seite) {
        chrome.tabs.create({ url: chrome.runtime.getURL(seite) });
    }

    // ------------------------------------------------------------ Anzeige

    function render() {
        host.textContent = "";
        if (!lage) {
            host.appendChild(el("p", "", "Stand wird ermittelt …"));
            return;
        }
        const st = lage.st;
        const hatEinstellungen = lage.ziele.length > 0;
        const alleErteilt = hatEinstellungen && lage.ziele.every((z) => z.erteilt);
        const zm = ziel("m365");
        const angemeldet = !!(st && st.connected && st.permission && lage.gueltig);
        const abgelaufen = !!(st && st.connected && st.permission && !lage.gueltig);
        const brauchtAnmeldung = lage.m365;

        // 1. Einstellungen
        const e1 = [
            zeile(lage.ticket, "Ticketsystem", lage.ticket ? "Adresse ist hinterlegt" : "keine Adresse hinterlegt"),
            zeile(lage.m365, "Microsoft 365", lage.m365 ? "Zugangsdaten der Organisation sind hinterlegt" : "nicht hinterlegt (Termine direkt im Kalender sind dann nicht möglich)"),
            zeile(lage.monitorAn ? true : null, "Geräte- und Monitoring-Anzeige", lage.monitorAn ? "Adresse ist hinterlegt" : "nicht hinterlegt (optional)")
        ];
        if (!hatEinstellungen) {
            e1.unshift(el("p", "", "Es sind noch keine Einstellungen vorhanden. Sie kommen normalerweise automatisch von der Organisation oder als Einstellungsdatei von der IT-Administration."));
            e1.push(knopf("Optionen öffnen (Einstellungsdatei importieren)", true, () => oeffne("options.html")));
            e1.push(knopf("Erneut prüfen", false, aktualisiere));
        } else {
            e1.unshift(el("p", "", "Die Einstellungen sind vorhanden – hier ist nichts zu tun."));
        }
        host.appendChild(karte(1, "Einstellungen", hatEinstellungen ? "fertig" : "aktiv", e1));

        // 2. Zugriffe
        const e2 = [];
        if (!hatEinstellungen) {
            e2.push(el("p", "", "Folgt, sobald Einstellungen vorhanden sind."));
        } else {
            e2.push(el("p", "", alleErteilt
                ? "Die Erweiterung darf auf alle benötigten Seiten zugreifen."
                : "Die Erweiterung darf nur auf Seiten zugreifen, die du ausdrücklich erlaubst. Ein Klick genügt – der Browser fragt einmal nach, dort bitte „Erlauben“ wählen."));
            for (const z of lage.ziele) {
                e2.push(zeile(z.erteilt, z.name + " (" + z.seiten + ")", z.zweck));
            }
            if (!alleErteilt) {
                e2.push(knopf("Zugriffe erlauben", true, zugriffeErlauben));
            }
            e2.push(hinweis("zugriff"));
        }
        host.appendChild(karte(2, "Zugriffe erlauben", !hatEinstellungen ? "wartet" : (alleErteilt ? "fertig" : "aktiv"), e2));

        // 3. Anmeldung
        const e3 = [];
        let z3 = "wartet";
        if (!brauchtAnmeldung) {
            z3 = "entfaellt";
            e3.push(el("p", "", "Microsoft 365 ist nicht hinterlegt – eine Anmeldung ist nicht nötig."));
        } else if (st && st.identity === false) {
            z3 = "aktiv";
            e3.push(el("p", "meldung", "Dieser Browser unterstützt die Anmeldung aus der Erweiterung nicht."));
        } else if (!zm || !zm.erteilt) {
            e3.push(el("p", "", "Folgt nach Schritt 2."));
        } else if (angemeldet) {
            z3 = "fertig";
            const acc = st.account || {};
            e3.push(el("p", "", "Angemeldet als " + (acc.name ? acc.name + " (" + (acc.upn || "") + ")" : (acc.upn || "unbekanntes Konto")) + "."));
            e3.push(knopf(beschaeftigt === "anmelden" ? "Anmeldung läuft …" : "Mit anderem Konto anmelden", false, anmelden, beschaeftigt === "anmelden"));
            e3.push(hinweis("anmelden"));
        } else {
            z3 = "aktiv";
            if (abgelaufen) {
                e3.push(el("p", "meldung", "Die frühere Anmeldung ist abgelaufen – Microsoft verlangt nach längerer Pause eine neue. Bitte einmal neu anmelden."));
                if (lage.grund) {
                    e3.push(el("p", "klein", "Technischer Grund (für die IT): " + lage.grund));
                }
            }
            e3.push(el("p", "", "Es öffnet sich das Anmeldefenster von Microsoft. Bitte das eigene Firmenkonto wählen. Ein Kennwort gibst du nur dort ein, nie in der Erweiterung."));
            e3.push(knopf(beschaeftigt === "anmelden" ? "Anmeldung läuft …" : "Bei Microsoft anmelden", true, anmelden, beschaeftigt === "anmelden"));
            e3.push(hinweis("anmelden"));
        }
        host.appendChild(karte(3, "Bei Microsoft anmelden", z3, e3));

        // 4. Pruefen
        const e4 = [];
        const bereit = alleErteilt && (!brauchtAnmeldung || angemeldet);
        let z4 = "wartet";
        if (!bereit) {
            e4.push(el("p", "", "Folgt, sobald die Schritte davor erledigt sind."));
        } else {
            let allesGut = true;
            if (lage.ticket) {
                e4.push(zeile(true, "Ticketsystem", "die Knöpfe erscheinen im Ticket"));
            }
            if (lage.m365) {
                e4.push(zeile(true, "Kalender", "Termine landen direkt im eigenen Kalender"));
            }
            if (lage.monitorAn) {
                if (!pruefung) {
                    allesGut = false;
                    e4.push(zeile(null, "Geräte- und Monitoring-Anzeige", pruefungLaeuft ? "wird geprüft …" : "noch nicht geprüft"));
                } else if (pruefung.ok) {
                    e4.push(zeile(true, "Geräte- und Monitoring-Anzeige", "verbunden – im Ticket stehen das Gerät des Ansprechpartners und der Überwachungsstatus des Kunden"));
                } else {
                    allesGut = false;
                    e4.push(zeile(false, "Geräte- und Monitoring-Anzeige", "keine Verbindung: " + pruefung.text));
                    // Hinweis passend zur Ursache: nur ein Netzfehler spricht fuer "nicht im Firmennetz"
                    const netz = /failed to fetch|networkerror|zeit|timeout|abort|load failed/i.test(pruefung.text);
                    e4.push(el("p", "meldung", (netz
                        ? "Der Dienst dahinter ist nur im Firmennetz bzw. per VPN erreichbar – bitte dort erneut prüfen."
                        : "Bitte die IT-Administration mit dieser Meldung informieren.") +
                        " Vorlagen, Termine und Kalender funktionieren auch ohne diese Anzeige."));
                }
                e4.push(knopf(pruefungLaeuft ? "Prüfung läuft …" : "Erneut prüfen", false, pruefeMonitoring, pruefungLaeuft));
            }
            z4 = allesGut ? "fertig" : "aktiv";
            if (allesGut) {
                const fertig = el("div", "fertigbox");
                fertig.appendChild(el("b", "", "Fertig – alles ist eingerichtet."));
                fertig.appendChild(el("div", "", "Bereits geöffnete Tabs des Ticketsystems bitte einmal neu laden (F5). Diese Seite kannst du schließen."));
                e4.push(fertig);
            }
        }
        host.appendChild(karte(4, "Prüfen", z4, e4));

        // Monitoring automatisch pruefen, sobald alles davor steht
        if (bereit && lage.monitorAn && !pruefung && !pruefungLaeuft) {
            pruefeMonitoring();
        }
    }

    async function aktualisiere() {
        try {
            await ermittle();
        } catch (err) {
            console.warn("klToolbox: Stand der Einrichtung nicht ermittelbar:", err);
        }
        render();
    }

    document.getElementById("zuOptionen").addEventListener("click", (e) => {
        e.preventDefault();
        oeffne("options.html");
    });
    document.getElementById("zuHilfe").addEventListener("click", (e) => {
        e.preventDefault();
        oeffne("help.html");
    });

    // Vorgaben der Organisation ggf. jetzt uebernehmen, dann Stand zeigen
    nachricht({ type: "managedDefaultsCheck" }).then(aktualisiere);
    // Aenderungen von aussen (Import, Richtlinie, Anmeldung in den Optionen)
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && (changes.linkTemplate || changes.m365Tenant || changes.m365ClientId ||
            changes.cockpitUrl || changes.cockpitScope || changes.m365Auth)) {
            if (!beschaeftigt) {
                aktualisiere();
            }
        }
    });
    render();
})();
