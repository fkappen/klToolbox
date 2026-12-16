// Attrappe der Browser-Erweiterungs-API fuer die Ticket-Testseite
// (dev/testseite/ticket.html). Spielt den Hintergrund-Dienst nach: Speicher im
// Arbeitsspeicher, Antworten auf die Nachrichten der Ticket-Module. Alle
// Daten sind erfunden (Muster GmbH, *.example) - nichts geht ins Netz.
//
// Steuerung ueber die Adresse, siehe README.md im selben Ordner.
(function () {
    const P = new URLSearchParams(location.search);
    const PROTOKOLL = { nachrichten: [], diagnose: [], fehler: [] };
    window.KLT_TEST = PROTOKOLL;

    window.addEventListener("error", (e) => PROTOKOLL.fehler.push(e.message + " @" + e.lineno));
    const warnAlt = console.warn;
    console.warn = function () {
        const text = Array.from(arguments).map((a) => (a && a.message) ? a.message : String(a)).join(" ");
        // Meldungen der Selbstpruefung sind gewollt und stehen unter "diagnose"
        if (text.indexOf("klToolbox Diagnose") !== 0) {
            PROTOKOLL.fehler.push(text);
        }
        warnAlt.apply(console, arguments);
    };

    // ------------------------------------------------------------ Speicher
    const DATA = {
        modTicket: true,
        linkTemplate: "https://tickets.example/tickets?id=%TICKETNR%",
        cockpitUrl: "https://monitoring.example/api",
        m365Tenant: "00000000-0000-0000-0000-000000000000",
        m365ClientId: "11111111-1111-1111-1111-111111111111"
    };
    // buchung = Anzahl hinterlegter Buchungslinks (0 bis 2)
    DATA.buchungslinks = [
        { name: "Fernwartung 30 Minuten", url: "https://buchung.example/seite?typ=30&a=b", text: "", textDu: "", ticket: true },
        { name: "Vor Ort", url: "https://buchung.example/vorort", text: "Für den Besuch vor Ort wählen Sie bitte hier einen Termin:", textDu: "", ticket: false }
    ].slice(0, Number(P.get("buchung") || 0));
    const horcher = [];
    const lies = (defs, cb) => {
        const out = {};
        if (defs === null || defs === undefined) {
            Object.assign(out, DATA);
        } else if (typeof defs === "string") {
            out[defs] = DATA[defs];
        } else if (Array.isArray(defs)) {
            defs.forEach((k) => { out[k] = DATA[k]; });
        } else {
            Object.keys(defs).forEach((k) => { out[k] = (k in DATA) ? DATA[k] : defs[k]; });
        }
        setTimeout(() => cb(out), 0);
    };
    const schreibe = (obj, cb) => {
        const changes = {};
        Object.keys(obj).forEach((k) => {
            changes[k] = { oldValue: DATA[k], newValue: obj[k] };
            DATA[k] = obj[k];
        });
        setTimeout(() => {
            horcher.forEach((h) => h(changes, "local"));
            if (cb) {
                cb();
            }
        }, 0);
    };

    // ------------------------------------------------------------ Microsoft 365
    // m365 = bereit | abgemeldet | abgelaufen | uneingerichtet | keinzugriff | ohneidentity | stumm
    let m365 = P.get("m365") || "bereit";
    const m365Status = () => ({
        ok: true,
        configured: m365 !== "uneingerichtet",
        permission: m365 !== "keinzugriff",
        connected: m365 === "bereit" || m365 === "abgelaufen",
        account: (m365 === "bereit" || m365 === "abgelaufen") ? { name: "Erika Muster", upn: "erika.muster@muster.example" } : null,
        scopeShared: true, scopeVerzeichnis: true, verzeichnisGewuenscht: true, scopeMail: false, mailGewuenscht: false,
        tokenScopes: "Calendars.ReadWrite, Calendars.ReadWrite.Shared, User.Read",
        seit: "2026-12-01T08:00:00.000Z",
        letzterFehler: m365 === "abgelaufen" ? { text: "Anmeldung abgelaufen - bitte neu anmelden.", zeit: new Date().toISOString() } : null,
        redirectUrl: "https://erweiterung.example/",
        identity: m365 !== "ohneidentity"
    });
    const LEUTE = ["Andrea Beispiel", "Bernd Muster", "Carla Probe", "Dieter Test", "Erika Muster", "Frank Demo"]
        .map((n) => ({ name: n, mail: n.toLowerCase().replace(" ", ".") + "@muster.example", readable: true }));

    function auslastung(req) {
        const tag = req.body.startTime.dateTime.slice(0, 10);
        const muster = [[], [["busy", "09:00", "11:30"], ["tentative", "14:00", "15:00"]], [["oof", "00:00", "23:59"]],
            [["busy", "08:00", "17:00"]], [["busy", "13:00", "13:30"]], null];
        return {
            ok: true,
            value: req.body.schedules.map((m, i) => {
                const p = muster[i % muster.length];
                if (p === null) {
                    return { scheduleId: m, error: { message: "nicht gefunden" } };
                }
                return {
                    scheduleId: m,
                    scheduleItems: p.map((x) => ({ status: x[0], start: { dateTime: tag + "T" + x[1] + ":00.0000000" }, end: { dateTime: tag + "T" + x[2] + ":00.0000000" } })),
                    workingHours: { daysOfWeek: ["monday", "tuesday", "wednesday", "thursday", "friday"], startTime: "08:00:00.0000000", endTime: "17:00:00.0000000" }
                };
            })
        };
    }

    // ------------------------------------------------------------ Monitoring
    // info = ansprechpartner | kunde | ohne | reauth | fehler | wackelt | stumm | aus
    const info = P.get("info") || "ansprechpartner";
    const geraet = (n, an, extra) => Object.assign({ name: n, online: an, lastContact: "2026-12-09T08:00:00", url: "https://rmm.example/d/" + n, remoteUrl: "https://fern.example/" + n }, extra || {});
    let tiAnfragen = 0;
    function ticketInfo() {
        tiAnfragen++;
        if (info === "wackelt" && tiAnfragen <= 2) {
            return { ok: false, error: "Monitoring-API nicht erreichbar." };
        }
        if (info === "aus") {
            return { ok: false, aus: true };
        }
        if (info === "reauth") {
            return { ok: false, error: "Anmeldung abgelaufen - bitte neu anmelden.", reauth: true };
        }
        if (info === "fehler") {
            return { ok: false, error: "Monitoring-API antwortet nicht (Zeitlimit)." };
        }
        if (info === "ohne") {
            // Kunde in keinem der Systeme angelegt
            return { ok: true, data: { ref: "10001", contact: "Erika Muster",
                ninja: { status: "ok", org: null, servers: [], clients: [], devices: [], initials: "", ambiguous: false, note: "Kunde nicht in NinjaOne" },
                rds: { status: "off", session: null, stand: "", alt: false, note: "" },
                cipp: { status: "ok", tenant: null, user: null, pending: false, note: "Kunde nicht in CIPP (kein Tenant mit dieser Kundennummer)" },
                prtg: { status: "ok", url: "", system: "", links: [], fehler: 0, items: [], devices: [], devicesStand: "", devicesNote: "" } } };
        }
        const kunde = info === "kunde";
        return {
            ok: true,
            data: {
                ref: "10001", contact: kunde ? "Benachrichtigung" : "Erika Muster",
                ninja: {
                    status: "ok", org: { name: "Muster GmbH", url: "https://rmm.example/org/1" }, initials: "", ambiguous: false,
                    note: kunde ? "kein Geraet zum Ansprechpartner" : "",
                    devices: kunde ? [] : [geraet("WS-MUSTER-02", true, { os: "Windows 11", matchedBy: "assignedDevice" })],
                    servers: kunde ? [] : [geraet("M1-SRV01", true), geraet("M1-RDS01", true), geraet("M1-DC01", false)],
                    clients: kunde ? [geraet("WS-MUSTER-01", true, { lastUser: "MUSTER\\anna" }), geraet("WS-MUSTER-02", true, { lastUser: "bernd" }),
                        geraet("WS-MUSTER-03", false, { lastUser: "carla", remoteUrl: "" }), geraet("NB-MUSTER-04", false, { lastUser: "" })] : []
                },
                rds: kunde ? { status: "none", session: null, stand: "", alt: false, note: "" }
                    : { status: "ok", stand: "2026-12-09T08:05:00", alt: false, note: "", session: { host: "M1-RDS01", state: "Aktiv", since: "2026-12-09T07:30:00", clientName: "WS-MUSTER-02", clientIp: "10.0.0.5", url: "https://rmm.example/d/M1-RDS01", remoteUrl: "https://fern.example/M1-RDS01" } },
                cipp: { status: "ok", tenant: { name: "Muster GmbH", domain: "muster.example", url: "https://cipp.example/?t=1" },
                    user: kunde ? null : { name: "Erika Muster", upn: "erika@muster.example", enabled: true, url: "https://cipp.example/u/1" }, pending: false, note: "" },
                prtg: { status: "ok", url: "https://mon.example/k/1", fehler: 1, links: [],
                    items: [{ geraet: "M1-SRV01", sensor: "Freier Speicher C:", text: "9 %", seit: "2 T", url: "https://mon.example/s/1" }],
                    devices: [{ system: "a", name: "M1-SRV01", host: "10.0.0.1", state: "down", down: 1, ack: 0, warn: 0, total: 12, url: "https://mon.example/d/1" },
                        { system: "a", name: "M1-DC01", host: "10.0.0.4", state: "ok", down: 0, ack: 0, warn: 0, total: 7, url: "https://mon.example/d/4" }],
                    devicesStand: "2026-12-09T08:04:00" }
            }
        };
    }

    // ------------------------------------------------------------ Kalender
    // kalender = leer | belegt | fehler (die zweite Anlage scheitert)
    const KALENDER = [];
    window.KLT_TEST.kalender = KALENDER;
    const tagPlus = (n, uhr) => {
        const d = new Date();
        d.setDate(d.getDate() + n);
        return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0") + "T" + uhr + ":00.0000000";
    };
    const eintrag = (id, n, von, bis, showAs, nBis) => KALENDER.push({ id: id, subject: "Termin " + id, start: tagPlus(n, von), end: tagPlus(nBis || n, bis), showAs: showAs, isAllDay: !!nBis });
    if (P.get("kalender") === "belegt") {
        eintrag("a", 1, "00:00", "00:00", "oof", 2);
        eintrag("b", 2, "08:00", "12:00", "busy");
        eintrag("c", 2, "13:00", "15:00", "tentative");
        eintrag("d", 5, "08:00", "17:00", "free");
        eintrag("e", 6, "08:00", "17:00", "workingElsewhere");
    }
    let anlagen = 0;
    function kalender(m) {
        if (m.type === "m365CreateEvent") {
            anlagen++;
            if (P.get("kalender") === "fehler" && anlagen === 2) {
                return { ok: false, error: "Microsoft Graph: Testfehler" };
            }
            const id = "TEST-" + anlagen;
            KALENDER.push({ id: id, subject: m.event.subject, body: m.event.body, start: m.event.start, end: m.event.end, showAs: m.event.tentative ? "tentative" : "busy", isAllDay: false });
            return { ok: true, id: id, webLink: "https://kalender.example/termin" };
        }
        const i = KALENDER.findIndex((e) => e.id === m.id);
        if (m.type === "m365DeleteEvent") {
            if (i >= 0) { KALENDER.splice(i, 1); }
            return { ok: true };
        }
        if (m.type === "m365UpdateEvent") {
            if (i >= 0) { Object.assign(KALENDER[i], { start: m.start, end: m.end }, m.showAs ? { showAs: m.showAs } : {}, m.subject ? { subject: m.subject } : {}); }
            return { ok: true, id: m.id, webLink: "" };
        }
        const von = new Date(m.start), bis = new Date(m.end);
        return { ok: true, events: KALENDER.filter((e) => new Date(e.start.slice(0, 19)) < bis && new Date(e.end.slice(0, 19)) > von) };
    }

    // ------------------------------------------------------------ Nachrichten
    let vornamen = null;
    function antwort(m) {
        const t = m && m.type;
        if (t === "m365Status") { return m365Status(); }
        if (t === "m365Login" || t === "m365Reauth") {
            m365 = "bereit";
            schreibe({ m365Auth: { stand: Date.now() } });
            return { ok: true, account: { name: "Erika Muster", upn: "erika.muster@muster.example" } };
        }
        if (t === "m365OpenOptions") { return { ok: true }; }
        if (t === "m365Kollegen") { return { ok: true, items: LEUTE, mePhone: "" }; }
        if (t === "m365CalendarView" || t === "m365GetSchedule") {
            if (m365 === "abgelaufen") { return { ok: false, error: "Anmeldung abgelaufen - bitte neu anmelden.", reauth: true }; }
            return kalender(m);
        }
        if (t === "m365CreateEvent") {
            if (m365 === "abgelaufen") { return { ok: false, error: "Anmeldung abgelaufen - bitte neu anmelden.", reauth: true }; }
            return kalender(m);
        }
        if (t === "m365UpdateEvent" || t === "m365DeleteEvent") { return kalender(m); }
        if (t === "m365SendMail") { return { ok: true }; }
        if (t === "m365Auslastung") { return auslastung(m.req); }
        if (t === "ticketInfo") { return ticketInfo(); }
        if (t === "neuOffen") { return { ok: true, version: "0.0.0", eintraege: [] }; }
        if (t === "neuGesehen" || t === "neuSeite") { return { ok: true }; }
        if (t === "diagMeld") {
            PROTOKOLL.diagnose.push(m.quelle + ": " + m.text);
            return { ok: true };
        }
        if (t === "kiDraft") { return { ok: false, error: "KI ist auf der Testseite nicht angebunden." }; }
        return undefined;
    }

    const runtime = {
        lastError: undefined,
        onMessage: { addListener() {} },
        getURL: (p) => "../../chromium/" + p,
        getManifest: () => ({ version: "0.0.0-test", permissions: [] }),
        sendMessage(m, cb) {
            PROTOKOLL.nachrichten.push(m && m.type);
            const liefere = (res, fehler) => {
                setTimeout(() => {
                    runtime.lastError = fehler ? { message: fehler } : undefined;
                    try {
                        if (cb) {
                            cb(res);
                        }
                    } finally {
                        runtime.lastError = undefined;
                    }
                }, 30);
            };
            // "stumm": der Hintergrund-Dienst antwortet auf M365-Anfragen nicht
            if (m365 === "stumm" && m && /^m365/.test(m.type || "")) {
                liefere(undefined, "Could not establish connection. Receiving end does not exist.");
                return;
            }
            // info=stumm: die Monitoring-Abfrage bleibt ohne Antwort
            if (P.get("info") === "stumm" && m && m.type === "ticketInfo") {
                return;
            }
            if (m && m.type === "vornamen") {
                const fertig = () => liefere({ ok: true, daten: vornamen });
                if (vornamen) {
                    fertig();
                } else {
                    fetch("../../chromium/vornamen.json").then((r) => r.json()).then((d) => { vornamen = d; fertig(); },
                        (err) => liefere({ ok: false, error: String(err) }));
                }
                return;
            }
            liefere(antwort(m));
        }
    };

    window.chrome = {
        storage: {
            local: { get: lies, set: schreibe, remove: (k, cb) => { delete DATA[k]; if (cb) { cb(); } } },
            onChanged: { addListener: (h) => horcher.push(h) }
        },
        runtime: runtime
    };
})();
