// Version
// version = "2.16.0"
// datum   = "2026-12-22"
// autor   = "FK"
//
// Kombinierte Options-Seite: KI-Umformulierer, Ticket-Termin, Ticket-Vorlagen.
// Die Storage-Keys entsprechen den frueheren Einzel-Extensions.

// Neutrale Auslieferung: guenstige Modelle, kein Kontext - firmenspezifische
// Vorgaben (kiKontext, Branding, Links) kommen erst per Settings-Import/GPO.
const KI_DEFAULTS = {
    provider: "dgpt",
    dgptApiKey: "",
    dgptModel: "claude-4.5-haiku",
    dgptBaseUrl: "https://apiv2.deutschlandgpt.de/platform-api/api/v2",
    innogptApiKey: "",
    innogptModel: "gpt-5",
    kiKontext: "",
    // Einmalige, ausdrueckliche Zustimmung zur Uebertragung an den
    // KI-Anbieter (CWS-Vorgabe: Offenlegung + Consent in der Oberflaeche)
    kiConsent: false,
    azureEndpoint: "",
    azureDeployment: "",
    azureApiKey: "",
    azureApiVersion: "2024-06-01"
};

// Modell-Auswahl: Dropdown mit Presets (Preisstufe relativ) + "Eigenes
// Modell..." fuer alles, was nicht in der Liste steht. Quelle der Wahrheit
// bleibt das (versteckte) Textfeld - saveKi liest weiterhin nur das Input.
const MODEL_PRESETS = {
    // DeutschlandGPT: Modell-IDs laut www.deutschlandgpt.de/plattform/api (09/2026)
    dgpt: ["claude-4.5-haiku", "gemini-2.5-flash", "mistral-small-latest", "llama-3.3-70b", "gpt-4o", "claude-4.5-sonnet", "gemini-2.5-pro", "mistral-large-latest", "gpt-5", "gpt-5.5", "claude-opus-5"],
    innogpt: ["claude-haiku-4-5", "claude-sonnet-5", "claude-opus-5", "claude-fable-5",
        "gpt-5-mini", "gpt-5", "gpt-5.5", "gpt-4o-mini", "gpt-4o",
        "gemini-2.5-flash", "gemini-2.5-pro", "deepseek-v3", "mistral-large-3"]
};

function initModelSelect(prefix) {
    const sel = document.getElementById(prefix + "ModelSel");
    const inp = document.getElementById(prefix + "Model");
    const current = (inp.value || "").trim();
    if (MODEL_PRESETS[prefix].includes(current)) {
        sel.value = current;
        inp.style.display = "none";
    } else {
        sel.value = "__custom";
        inp.style.display = "block";
    }
}

function wireModelSelect(prefix) {
    const sel = document.getElementById(prefix + "ModelSel");
    const inp = document.getElementById(prefix + "Model");
    sel.addEventListener("change", () => {
        if (sel.value === "__custom") {
            inp.style.display = "block";
            inp.focus();
        } else {
            inp.value = sel.value;
            inp.style.display = "none";
        }
    });
}

// Feinschalter fuer die Inline-Erweiterungen im Ticketsystem -
// Checkboxen speichern sofort (wie die Module)
const FT_DEFAULTS = {
    ftTermin: true,
    ftNichtErreicht: true,
    ftAbo: true,
    ftAnfahrt: true,
    ftMakros: true,
    ftWaitBadge: true,
    ftWaitList: true,
    ftVorlagenMail: true,
    ftAnrede: true,
    ftTerminSlots: true,
    ftKiAntwort: true,
    ftVorlagenEintrag: true,
    ftFehlercodes: true,
    ftKiBewertung: true,
    // neu in 3.46.0 - Kuerzel standardmaessig aus (einzelne Tasten loesen
    // Aktionen aus), Filter-Chips an
    ftTastatur: false,
    ftFilterChips: true,
    ftTeilen: true,
    ftRoulette: true,
    ftRouletteNurFrei: true,
    ftDu: true,
    ftCockpit: true,
    // neu in 3.62.0 - neue Ticket-Leiste, seit 3.65.0 Standard an
    ftTicketLeisteV2: true,
    // neu in 3.63.0 - Auslastung der Kollegen in der Bearbeiter-Auswahl, seit 3.65.0 Standard an
    ftAuslastung: true
};

// Wartezeit-Ampel: vier Stufen (gruen -> gelb -> rot -> lila). Schwellwerte
// UND Farben sind einstellbar; "hoch" priorisierte Tickets zaehlen Minuten,
// alle anderen Tage. Die Werte liest content-termin.js direkt aus dem Storage.
const AMPEL_DEFAULTS = {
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
    ampelFarbeErledigt: "#757575",
    erledigtStatus: "Erledigt",
    neutralStatus: "Warten auf",
    statusSymbole: "Termin vereinbart = calendar\nIn Bearbeitung = play\nWarten auf = hourglass"
};

// Bei diesen Feldern ist LEER eine gueltige Angabe (= Funktion aus) und darf
// nicht durch den Standardwert ersetzt werden.
const AMPEL_LEER_ERLAUBT = ["neutralStatus", "statusSymbole"];

const AMPEL_STUFEN = [
    ["ampelFarbeGruen", "frisch"],
    ["ampelFarbeGelb", "wird älter"],
    ["ampelFarbeRot", "überfällig"],
    ["ampelFarbeLila", "liegt lange"],
    ["ampelFarbeErledigt", "erledigt"]
];

function renderAmpelPreview() {
    const box = document.getElementById("ampelPreview");
    box.textContent = "";
    for (const [key, label] of AMPEL_STUFEN) {
        const chip = document.createElement("span");
        chip.textContent = label;
        chip.style.background = document.getElementById(key).value;
        box.appendChild(chip);
    }
}

function fillAmpel(items) {
    for (const key of Object.keys(AMPEL_DEFAULTS)) {
        const el = document.getElementById(key);
        const val = items[key];
        const leerOk = AMPEL_LEER_ERLAUBT.indexOf(key) !== -1;
        el.value = (val === undefined || val === null || (val === "" && !leerOk))
            ? AMPEL_DEFAULTS[key]
            : val;
    }
    renderAmpelPreview();
}

function saveAmpel() {
    const out = {};
    for (const key of Object.keys(AMPEL_DEFAULTS)) {
        const raw = document.getElementById(key).value;
        // Nur die Schwellwerte sind Zahlen - Farben und die Erledigt-Status
        // sind Text und wuerden sonst zu NaN und damit zurueckgesetzt.
        if (/(Min|Tage)$/.test(key)) {
            const n = Number(raw);
            out[key] = (isFinite(n) && n > 0) ? n : AMPEL_DEFAULTS[key];
        } else {
            const v = (raw || "").trim();
            out[key] = v || (AMPEL_LEER_ERLAUBT.indexOf(key) !== -1 ? "" : AMPEL_DEFAULTS[key]);
        }
    }
    // Reihenfolge erzwingen: gruen < gelb < rot, sonst waere eine Stufe tot
    if (out.ampelHochGelbMin <= out.ampelHochGruenMin || out.ampelHochRotMin <= out.ampelHochGelbMin ||
        out.ampelNormalGelbTage <= out.ampelNormalGruenTage || out.ampelNormalRotTage <= out.ampelNormalGelbTage) {
        alert("Die Werte müssen aufsteigend sein: grün < gelb < rot.\nBitte korrigieren.");
        return;
    }
    chrome.storage.local.set(out, () => {
        fillAmpel(out);
        flashStatus("statusAmpel");
    });
}

// ---------------------------------------------------------------- Microsoft 365
// Tenant + Client-ID der Entra-App-Registrierung (kommen per Import).
// Tokens (m365Auth) verwaltet der Hintergrund-Dienst; sie sind persoenlich
// und werden NICHT exportiert.
const M365_DEFAULTS = {
    m365Tenant: "",
    m365ClientId: "",
    m365Kategorie: "",
    m365ErinnerungMin: 15,
    m365Kollegen: "",
    m365VerzeichnisScope: false,
    m365MailScope: false,
    m365Rufnummer: "",
    cockpitUrl: "",
    cockpitScope: ""
};

function saveM365() {
    const erinnerung = Number(document.getElementById("m365ErinnerungMin").value);
    chrome.storage.local.set({
        m365Tenant: document.getElementById("m365Tenant").value.trim(),
        m365ClientId: document.getElementById("m365ClientId").value.trim(),
        m365Kategorie: document.getElementById("m365Kategorie").value.trim(),
        m365ErinnerungMin: (isFinite(erinnerung) && erinnerung >= 0) ? erinnerung : M365_DEFAULTS.m365ErinnerungMin,
        m365Kollegen: document.getElementById("m365Kollegen").value.trim(),
        m365VerzeichnisScope: document.getElementById("m365VerzeichnisScope").checked,
        m365MailScope: document.getElementById("m365MailScope").checked,
        m365Rufnummer: document.getElementById("m365Rufnummer").value.trim(),
        cockpitUrl: document.getElementById("cockpitUrl").value.trim(),
        cockpitScope: document.getElementById("cockpitScope").value.trim(),
        // Pflegeliste geaendert -> Kollegen-Cache verwerfen
        m365KollegenCache: null
    }, () => {
        flashStatus("statusM365");
        renderM365State();
        renderKolListe(false);
    });
}

// Uebersicht der "per Du"-Merkliste (duKontakte; gepflegt ueber den Knopf
// neben dem Ansprechpartner im Ticket). Hier nur ansehen und entfernen.
// Eintrag: { k: "armin mueller", name: "Armin Müller", kunde: "12345", seit: "2026-11-30" }
function renderDuListe() {
    const box = document.getElementById("duListe");
    if (!box) {
        return;
    }
    chrome.storage.local.get({ duKontakte: [] }, (s) => {
        const liste = (Array.isArray(s.duKontakte) ? s.duKontakte : [])
            .filter((e) => e && typeof e.k === "string" && e.k);
        box.textContent = "";
        if (liste.length === 0) {
            box.textContent = "Noch niemand gemerkt. Im Ticket neben dem Ansprechpartner auf „Sie“ klicken, um jemanden als per Du zu merken.";
            return;
        }
        liste.sort((a, b) => String(a.name || a.k).localeCompare(String(b.name || b.k), "de"));
        const table = document.createElement("table");
        table.style.cssText = "border-collapse:collapse; width:100%;";
        const kopf = document.createElement("tr");
        for (const t of ["Name", "Kundennr.", "Gemerkt am", ""]) {
            const th = document.createElement("th");
            th.style.cssText = "text-align:left; padding:2px 6px; font-weight:600;";
            th.textContent = t;
            kopf.appendChild(th);
        }
        table.appendChild(kopf);
        for (const e of liste) {
            const tr = document.createElement("tr");
            const zelle = (text) => {
                const td = document.createElement("td");
                td.style.cssText = "padding:2px 6px;";
                td.textContent = text;
                tr.appendChild(td);
                return td;
            };
            zelle(e.name || e.k);
            zelle(e.kunde || "–");
            let seit = "–";
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(e.seit || ""));
            if (m) {
                seit = m[3] + "." + m[2] + "." + m[1];
            }
            zelle(seit);
            const tdBtn = zelle("");
            tdBtn.style.cssText = "padding:2px 6px; width:1%; white-space:nowrap;";
            const btn = document.createElement("button");
            btn.type = "button";
            btn.textContent = "Entfernen";
            btn.title = "Wieder auf Sie stellen: " + (e.name || e.k);
            btn.addEventListener("click", () => {
                // frisch lesen: die Liste kann sich im Ticket inzwischen geaendert haben
                chrome.storage.local.get({ duKontakte: [] }, (s2) => {
                    const rest = (Array.isArray(s2.duKontakte) ? s2.duKontakte : [])
                        .filter((x) => !(x && x.k === e.k && String(x.kunde || "") === String(e.kunde || "")));
                    chrome.storage.local.set({ duKontakte: rest }, () => {
                        flashStatus("statusDu");
                        renderDuListe();
                    });
                });
            });
            tdBtn.appendChild(btn);
            table.appendChild(tr);
        }
        box.appendChild(table);
        const stand = document.createElement("div");
        stand.style.cssText = "margin-top:6px; color:#6b7880;";
        stand.textContent = liste.length + (liste.length === 1 ? " Kontakt" : " Kontakte");
        box.appendChild(stand);
    });
}

// Gefundene Kollegen-Kalender mit Zugriffsstufe und Haken "anzeigen".
// Ausgeblendete Adressen liegen in m365KollegenAusgeblendet.
function renderKolListe(erzwingen) {
    const box = document.getElementById("m365KolListe");
    const btn = document.getElementById("m365KolReload");
    chrome.runtime.sendMessage({ type: "m365Status" }, (st) => {
        if (chrome.runtime.lastError || !st || !st.ok || !st.configured || !st.connected) {
            box.textContent = "Erst mit Microsoft 365 verbinden - dann werden die Kalender ermittelt.";
            return;
        }
        box.textContent = erzwingen ? "Kollegen werden ermittelt (Freigaben, Berechtigungen, Einzelprüfung)…" : "Lade…";
        btn.disabled = true;
        chrome.storage.local.get({ m365KollegenAusgeblendet: [] }, (s) => {
            const hidden = new Set((Array.isArray(s.m365KollegenAusgeblendet) ? s.m365KollegenAusgeblendet : [])
                .map((m) => String(m).toLowerCase()));
            chrome.runtime.sendMessage({ type: "m365Kollegen", erzwingen: erzwingen === true }, (res) => {
                btn.disabled = false;
                if (chrome.runtime.lastError || !res || !res.ok) {
                    box.textContent = "Kollegen nicht abrufbar: " +
                        (chrome.runtime.lastError ? chrome.runtime.lastError.message : ((res && res.error) || "keine Antwort"));
                    return;
                }
                const items = Array.isArray(res.items) ? res.items : [];
                box.textContent = "";
                if (items.length === 0) {
                    box.textContent = "Keine Kollegen-Kalender gefunden. Freigaben in Outlook prüfen oder Adressen in der Pflegeliste eintragen.";
                    return;
                }
                const table = document.createElement("table");
                table.style.cssText = "border-collapse:collapse; width:100%;";
                for (const k of items) {
                    const tr = document.createElement("tr");
                    const tdCheck = document.createElement("td");
                    tdCheck.style.cssText = "width:28px; padding:2px 4px;";
                    const cb = document.createElement("input");
                    cb.type = "checkbox";
                    cb.style.width = "auto";
                    cb.checked = !hidden.has(String(k.mail).toLowerCase());
                    cb.title = "Im Termin-Fenster anzeigen";
                    cb.addEventListener("change", () => {
                        chrome.storage.local.get({ m365KollegenAusgeblendet: [] }, (s2) => {
                            const arr = (Array.isArray(s2.m365KollegenAusgeblendet) ? s2.m365KollegenAusgeblendet : [])
                                .filter((m) => String(m).toLowerCase() !== String(k.mail).toLowerCase());
                            if (!cb.checked) {
                                arr.push(k.mail);
                            }
                            chrome.storage.local.set({ m365KollegenAusgeblendet: arr }, () => flashStatus("statusKol"));
                        });
                    });
                    tdCheck.appendChild(cb);
                    const tdName = document.createElement("td");
                    tdName.style.cssText = "padding:2px 4px;";
                    tdName.textContent = k.name + (k.name !== k.mail ? " (" + k.mail + ")" : "");
                    const tdRecht = document.createElement("td");
                    tdRecht.style.cssText = "padding:2px 4px; width:170px; white-space:nowrap;";
                    tdRecht.textContent = k.canEdit ? "✎ Schreibrecht" : (k.readable ? "👁 nur lesen" : "○ keine Freigabe");
                    tdRecht.title = "Quelle: " + ({ liste: "Pflegeliste", freigabe: "in Outlook hinzugefügte Freigabe", geprueft: "Kalenderrechte / Einzelprüfung" }[k.quelle] || k.quelle || "");
                    tr.appendChild(tdCheck);
                    tr.appendChild(tdName);
                    tr.appendChild(tdRecht);
                    table.appendChild(tr);
                }
                box.appendChild(table);
                const stand = document.createElement("div");
                stand.style.cssText = "margin-top:6px; color:#6b7880;";
                stand.textContent = items.length + " Kalender" + (res.ts ? " · Stand " + new Date(res.ts).toLocaleString("de-DE") : "") +
                    (res.cached ? " (zwischengespeichert - „Kollegen neu ermitteln“ prüft frisch)" : "");
                box.appendChild(stand);
                // Diagnose: woher kamen die Kandidaten, woran scheiterte die Pruefung?
                const st2 = res.stats;
                if (st2) {
                    const diag = document.createElement("div");
                    diag.style.cssText = "margin-top:4px; color:#6b7880;";
                    diag.textContent = "Quellen: " + st2.liste + " aus der Pflegeliste, " + st2.freigaben + " Outlook-Freigaben, " +
                        st2.berechtigte + " mit Rechten an meinem Kalender" +
                        (typeof st2.verzeichnis === "number" && st2.verzeichnis >= 0 ? ", " + st2.verzeichnis + " aus dem Verzeichnis" : "") +
                        " · " + st2.geprueft + " einzeln geprüft, davon " + st2.mitZugriff + " mit Zugriff.";
                    box.appendChild(diag);
                    if (Array.isArray(st2.berechtigteRoh)) {
                        const roh = document.createElement("details");
                        roh.style.cssText = "margin-top:4px; color:#6b7880;";
                        const sum = document.createElement("summary");
                        sum.textContent = "Rohdaten „Rechte an meinem Kalender“ (" + st2.berechtigteRoh.length + " Einträge laut Graph)";
                        roh.appendChild(sum);
                        const pre = document.createElement("div");
                        pre.style.cssText = "white-space:pre-line; font-family:monospace; font-size:11px;";
                        pre.textContent = st2.berechtigteRoh.length ? st2.berechtigteRoh.join(String.fromCharCode(10)) : "(leer)";
                        roh.appendChild(pre);
                        box.appendChild(roh);
                    }
                    if (Array.isArray(st2.fehler) && st2.fehler.length > 0) {
                        const fl = document.createElement("div");
                        fl.style.cssText = "margin-top:4px; color:#b3261e; white-space:pre-line;";
                        fl.textContent = "Ohne Zugriff / Fehler:" + String.fromCharCode(10) + st2.fehler.map((f) => (f.mail ? f.mail + ": " : f.quelle + ": ") + f.msg).join(String.fromCharCode(10));
                        box.appendChild(fl);
                    }
                }
            });
        });
    });
}

function renderM365State() {
    const el = document.getElementById("m365State");
    chrome.runtime.sendMessage({ type: "m365Status" }, (st) => {
        if (chrome.runtime.lastError || !st || !st.ok) {
            el.textContent = "Status nicht abrufbar.";
            return;
        }
        document.getElementById("m365Redirect").textContent = st.redirectUrl || "(identity-API nicht verfügbar)";
        if (!st.identity) {
            el.textContent = "✗ Dieser Browser stellt die identity-API nicht bereit - Microsoft 365 direkt ist hier nicht möglich.";
        } else if (!st.configured) {
            el.textContent = "✗ Nicht eingerichtet: Tenant und Client-ID eintragen (oder Einstellungen importieren) und speichern.";
        } else if (!st.connected) {
            el.textContent = "✗ Nicht verbunden - „Verbinden“ klicken (Microsoft-Anmeldung im Popup).";
        } else {
            const acc = st.account || {};
            el.textContent = "✓ Verbunden als " + (acc.name ? acc.name + " (" + acc.upn + ")" : (acc.upn || "unbekanntes Konto")) +
                (st.seit ? " - seit " + new Date(st.seit).toLocaleString("de-DE") : "") +
                (st.permission ? "" : " - Achtung: Host-Zugriff fehlt, bitte erneut „Verbinden“.") +
                (st.tokenScopes ? " · Berechtigungen im Token: " + st.tokenScopes : "");
            if (st.verzeichnisGewuenscht && !st.scopeVerzeichnis) {
                el.textContent += " · ✗ Verzeichnis-Berechtigung (User.ReadBasic.All) FEHLT im Token: erst im Tenant freigeben (Script mit -MitVerzeichnis), dann „Trennen“ und „Verbinden“.";
            }
            if (!st.scopeShared) {
                el.textContent += " · ✗ Calendars.ReadWrite.Shared fehlt im Token - „Trennen“ und „Verbinden“.";
            }
            if (st.letzterFehler && st.letzterFehler.text) {
                el.textContent += " · Letzte Erneuerung: " + st.letzterFehler.text +
                    " (" + new Date(st.letzterFehler.zeit).toLocaleString("de-DE") + ")";
            }
            if (st.mailGewuenscht && !st.scopeMail) {
                el.textContent += " · ✗ Mail-Berechtigung (Mail.Send) FEHLT im Token: erst im Tenant freigeben (Script mit -MitMail), dann „Trennen“ und „Verbinden“.";
            }
        }
    });
}

// Monitoring-API (Geraet + Monitoring-Fehler im Ticket): Eingaben sichern,
// Host-Berechtigung fuer die Adresse holen (Nutzer-Klick noetig), dann meldet
// sich der Hintergrund-Dienst probeweise an. Angezeigt wird nur ok/Fehlertext.
function cockpitTest() {
    const btn = document.getElementById("cockpitTest");
    const out = document.getElementById("statusCockpit");
    const zeige = (text) => {
        btn.disabled = false;
        out.textContent = text;
    };
    const url = document.getElementById("cockpitUrl").value.trim();
    const scope = document.getElementById("cockpitScope").value.trim();
    let origin = "";
    try {
        const u = new URL(url);
        if (u.protocol !== "https:") {
            throw new Error("kein https");
        }
        origin = u.origin;
    } catch (err) {
        out.textContent = "Adresse fehlt oder beginnt nicht mit https://";
        return;
    }
    if (!scope) {
        out.textContent = "Berechtigungs-Bereich fehlt.";
        return;
    }
    btn.disabled = true;
    out.textContent = "prüfe …";
    // Abfrage ZUERST und direkt im Klick (Firefox lehnt sie nach einem
    // asynchronen Schritt ab), dann erst speichern
    chrome.permissions.request({ origins: [origin + "/*"] }, (granted) => {
        if (chrome.runtime.lastError || !granted) {
            zeige("Der Browser hat den Zugriff auf " + origin + " nicht erteilt – bitte erneut klicken und „Erlauben“ wählen.");
            return;
        }
        chrome.storage.local.set({ cockpitUrl: url, cockpitScope: scope }, () => {
            chrome.runtime.sendMessage({ type: "ticketInfoTest" }, (res) => {
                if (chrome.runtime.lastError || !res) {
                    zeige("Keine Antwort vom Hintergrund-Dienst.");
                } else if (!res.ok) {
                    zeige("Fehlgeschlagen: " + (res.error || "unbekannter Fehler"));
                } else {
                    const bis = new Date(res.bis);
                    zeige("Verbunden – Sitzung gültig bis " +
                        (isNaN(bis.getTime()) ? "?" : bis.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })) + " Uhr.");
                    renderStatus();
                }
            });
        });
    });
}

// Verbinden: ZUERST die optionalen Host-Berechtigungen, und zwar direkt im
// Klick - Firefox lehnt die Abfrage ab, sobald davor ein asynchroner Schritt
// (hier frueher: Speichern) liegt. Danach Eingaben sichern, dann die
// Anmeldung im Hintergrund-Dienst.
function m365Connect() {
    const btn = document.getElementById("m365Connect");
    btn.disabled = true;
    const origins = ["https://login.microsoftonline.com/*", "https://graph.microsoft.com/*"];
    chrome.permissions.request({ origins: origins }, (granted) => {
        if (chrome.runtime.lastError || !granted) {
            btn.disabled = false;
            alert("Der Browser hat den Zugriff auf login.microsoftonline.com und graph.microsoft.com nicht erteilt.\n\n" +
                "Bitte erneut „Verbinden“ klicken und die Abfrage des Browsers mit „Erlauben“ bestätigen – oder oben den Einrichtungsassistenten starten.");
            return;
        }
        // Eingaben (Tenant, Client-ID, Verzeichnis-Schalter) sichern - sonst
        // meldet sich der Hintergrund-Dienst mit dem alten Stand an
        const erinnerung = Number(document.getElementById("m365ErinnerungMin").value);
        chrome.storage.local.set({
            m365Tenant: document.getElementById("m365Tenant").value.trim(),
            m365ClientId: document.getElementById("m365ClientId").value.trim(),
            m365Kategorie: document.getElementById("m365Kategorie").value.trim(),
            m365ErinnerungMin: (isFinite(erinnerung) && erinnerung >= 0) ? erinnerung : M365_DEFAULTS.m365ErinnerungMin,
            m365Kollegen: document.getElementById("m365Kollegen").value.trim(),
            m365VerzeichnisScope: document.getElementById("m365VerzeichnisScope").checked,
            m365MailScope: document.getElementById("m365MailScope").checked,
            m365Rufnummer: document.getElementById("m365Rufnummer").value.trim(),
            m365KollegenCache: null
        }, () => m365ConnectWeiter(btn));
    });
}

function m365ConnectWeiter(btn) {
    chrome.runtime.sendMessage({ type: "m365Login" }, (res) => {
        btn.disabled = false;
        const err = chrome.runtime.lastError ? chrome.runtime.lastError.message : (res && res.ok ? "" : ((res && res.error) || "keine Antwort"));
        if (err) {
            alert("Anmeldung fehlgeschlagen:\n\n" + err +
                (/consent|AADSTS65001|AADSTS90008|admin approval/i.test(err)
                    ? "\n\nHinweis: Eine angeforderte Berechtigung ist im Tenant nicht freigegeben. Bei eingeschaltetem Verzeichnis-Schalter das Script New-KlToolboxEntraApp.ps1 mit -MitVerzeichnis ausführen oder den Schalter abwählen."
                    : ""));
        } else {
            flashStatus("statusM365");
        }
        renderM365State();
        renderStatus();
        renderKolListe(false);
    });
}

function m365Disconnect() {
    chrome.runtime.sendMessage({ type: "m365Logout" }, () => {
        renderM365State();
        renderStatus();
    });
}

// Eigene Vornamen fuer die Anrede-Erkennung (haben Vorrang vor den
// eingebauten Listen in content-vorlagen.js)
const NAMEN_DEFAULTS = {
    eigeneVornamenW: "",
    eigeneVornamenM: "",
    eigeneVornamenNeutral: ""
};

function saveKiBewertung() {
    chrome.storage.local.set({
        kiBewertungAutor: document.getElementById("kiBewertungAutor").value.trim(),
        kiBewertungTagGruppe: document.getElementById("kiBewertungTagGruppe").value.trim()
    }, () => flashStatus("statusKiBew"));
}

function saveNamen() {
    const out = {};
    for (const key of Object.keys(NAMEN_DEFAULTS)) {
        // Einheitlich als Komma-Liste ablegen, egal wie eingegeben
        out[key] = document.getElementById(key).value
            .split(/[\s,;]+/)
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
            .join(", ");
    }
    chrome.storage.local.set(out, () => {
        for (const key of Object.keys(NAMEN_DEFAULTS)) {
            document.getElementById(key).value = out[key];
        }
        flashStatus("statusNamen");
    });
}

function resetAmpel() {
    fillAmpel(AMPEL_DEFAULTS);
    chrome.storage.local.set(AMPEL_DEFAULTS, () => flashStatus("statusAmpel"));
}

// Branding (Name + zwei Farben) kommt per Settings-Import; ohne Import
// bleibt der neutrale Look. Dunkle Variante wird automatisch abgeleitet.
const BRAND_DEFAULTS = { brandName: "", brandPrimary: "", brandAccent: "", brandIcon: "", brandIconDark: "" };

function shadeColor(hex, pct) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) {
        return hex;
    }
    const n = parseInt(m[1], 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v * (1 + pct))));
    const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
    return "#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
}

function applyBrand(items) {
    // Symmetrisch: leere Werte setzen den neutralen Zustand wieder her
    // (wichtig fuer "Alles zuruecksetzen", solange die Seite offen ist).
    const root = document.documentElement;
    if (items.brandPrimary) {
        root.style.setProperty("--klt-p", items.brandPrimary);
        root.style.setProperty("--klt-pd", shadeColor(items.brandPrimary, -0.2));
    } else {
        root.style.removeProperty("--klt-p");
        root.style.removeProperty("--klt-pd");
    }
    if (items.brandAccent) {
        root.style.setProperty("--klt-a", items.brandAccent);
    } else {
        root.style.removeProperty("--klt-a");
    }
    const t = document.getElementById("brandTitle");
    if (t) {
        t.textContent = (items.brandName ? items.brandName : "klToolbox") + " – Optionen";
    }
    const img = document.querySelector("h1 img");
    if (img) {
        img.src = items.brandIcon ? items.brandIcon : "icon32.png";
    }
}

// Kompletter Reset in den neutralen Auslieferungszustand - inkl. Widerruf
// der Ticketsystem-Berechtigung. Hinweis: Sind GPO-Vorgaben (Managed
// Storage) aktiv, werden diese beim naechsten Browserstart neu uebernommen.
function resetAllSettings() {
    if (!confirm("Wirklich ALLE Einstellungen zurücksetzen?\n\nEntfernt werden: API-Keys, Links, Vorlagen, Branding und die Ticketsystem-Konfiguration samt Website-Berechtigung. Die Extension ist danach wieder im neutralen Auslieferungszustand.")) {
        return;
    }
    chrome.storage.local.get({ linkTemplate: "" }, (items) => {
        let origin = null;
        try {
            origin = new URL(items.linkTemplate).origin;
        } catch (err) {
            origin = null;
        }
        const finish = () => {
            chrome.storage.local.clear(() => {
                // background raeumt auf: Ticket-Scripts deregistrieren,
                // Toolbar-Icon zurueck auf neutral (via storage.onChanged)
                chrome.runtime.sendMessage({ type: "syncTicketScripts" }, () => {
                    flashStatus("statusSettings");
                    loadAll();
                    updateHostPermissionUi();
                });
            });
        };
        if (origin) {
            chrome.permissions.remove({ origins: [origin + "/*"] }, finish);
        } else {
            finish();
        }
    });
}

const TERMIN_DEFAULTS = {
    subjectTemplate: "%KUNDE% - %TICKETNR% - %BEZEICHNUNG%",
    bodyTemplate: "Ansprechpartner: %ANSPRECHPARTNER%\nTelefon: %TELEFON%\nE-Mail: %EMAIL%\n\nTicket: %TICKETLINK%",
    linkTemplate: "",
    kundenLinkTemplate: "",
    // Kundenkontext im Popup: "Name = URL" je Zeile, {kundennr}/{kunde}
    kundenZiele: "",
    datevSearchTemplate: "https://wissensplattform.apps.datev.de/help/search/helpcenter?q=%SUCHE%",
    datevDocTemplate: "https://wissensplattform.apps.datev.de/help/document/%DOKNR%",
    selBezeichnung: "input.css-uzb1jv",
    selAnsprechpartner: "input.css-4utdaq",
    defaultDurationMin: 60,
    autoStatus: true,
    nichtErreichtText: "Nicht erreicht.",
    terminEintragText: "Termin vereinbart: %DATUM% um %ZEIT% Uhr (%ART%, %DAUER%)",
    terminMailBetreff: "Terminbestätigung: Ticket %TICKETNR% - %KUNDE%",
    terminMailText: "Guten Tag %ANSPRECHPARTNER%,\n\nhiermit bestätigen wir Ihren Termin am %DATUM% um %ZEIT% Uhr (%ART%, %DAUER%).\n%MELDUNG%\n\nTicket %TICKETNR%: %BEZEICHNUNG%\n\nMit freundlichen Grüßen",
    terminMailWeg: "mailto",
    terminMailStandard: false,
    firmenAdresse: "",
    defaultTerminart: "telefon",
    kiBewertungAutor: "",
    kiBewertungTagGruppe: ""
};

// Module (abschaltbare Funktionsbereiche) - Checkboxen speichern sofort
const MODULE_DEFAULTS = {
    modKi: true,
    modSuche: true,
    modTicket: true,
    modCleaner: true,
    modChat: true,
    modClipper: true
};

// Popup-Bereiche: frei definierbar (Name + Links mit Start-/Privat-Haken).
// Neutrale Auslieferung: nur die oeffentlichen DATEV-Portale - Firmen-
// Bereiche kommen per Settings-Import.
const DEFAULT_SECTIONS = [
    {
        name: "DATEV",
        links: [
            { name: "MyUpdates", url: "https://apps.datev.de/myupdates" },
            { name: "Tickets", url: "https://apps.datev.de/servicekontakt-online/contacts" },
            { name: "ServiceTAN", url: "https://apps.datev.de/servicekontakt-online/service-tan" },
            { name: "MyPartner", url: "https://apps.datev.de/xrm-mypartner/standorte" },
            { name: "PARTNERasp", url: "https://secure11.datev.de/partneraspkundenportal/" }
        ]
    }
];

let templates = [];
let buchungslinks = [];
let sections = [];
let kiActions = [];
let makros = [];
let entryTemplates = [];

// ---------------------------------------------------------------- Laden

function loadAll() {
    try {
        chrome.runtime.sendMessage({ type: "managedDefaultsCheck" }, () => { void chrome.runtime.lastError; });
    } catch (err) {
        console.warn("klToolbox: Vorgaben-Pruefung nicht angestossen:", err);
    }
    chrome.storage.local.get(Object.assign({}, KI_DEFAULTS, TERMIN_DEFAULTS, MODULE_DEFAULTS, BRAND_DEFAULTS, FT_DEFAULTS, AMPEL_DEFAULTS, NAMEN_DEFAULTS, M365_DEFAULTS, {
        sidebarMode: false,
        defaultSearch: "datev",
        theme: "auto",
        faviconExtern: true,
        templates: [],
        buchungslinks: [],
        entryTemplates: [],
        sections: null,
        cleanerWhitelist: [],
        customKiActions: [],
        makros: []
    }), (items) => {
        applyBrand(items);
        fillAmpel(items);
        for (const key of Object.keys(NAMEN_DEFAULTS)) {
            document.getElementById(key).value = items[key] || "";
        }
        for (const key of Object.keys(M365_DEFAULTS)) {
            const v = items[key];
            const el = document.getElementById(key);
            if (el.type === "checkbox") {
                el.checked = v === true;
            } else {
                el.value = (v === undefined || v === null) ? M365_DEFAULTS[key] : v;
            }
        }
        renderM365State();
        renderKolListe(false);
        kiActions = Array.isArray(items.customKiActions) ? items.customKiActions : [];
        renderKiActions();
        makros = Array.isArray(items.makros) ? items.makros : [];
        renderMakros();
        entryTemplates = Array.isArray(items.entryTemplates) ? items.entryTemplates : [];
        renderEntryTemplates();
        renderStatus();
        // Module + Feinschalter
        for (const key of Object.keys(MODULE_DEFAULTS)) {
            document.getElementById(key).checked = items[key] !== false;
        }
        for (const key of Object.keys(FT_DEFAULTS)) {
            document.getElementById(key).checked = items[key] !== false;
        }
        document.getElementById("sidebarMode").checked = items.sidebarMode === true;
        document.getElementById("defaultSearch").value = ["datev", "google", "innogpt"].includes(items.defaultSearch) ? items.defaultSearch : "datev";
        document.getElementById("theme").value = ["auto", "light", "dark"].includes(items.theme) ? items.theme : "auto";
        document.getElementById("faviconExtern").checked = items.faviconExtern !== false;
        // Cleaner-Whitelist (Array -> eine Zeile pro Eintrag)
        document.getElementById("cleanerWhitelist").value =
            (Array.isArray(items.cleanerWhitelist) ? items.cleanerWhitelist : []).join("\n");
        // KI
        const provRadio = document.querySelector('input[name="provider"][value="' + items.provider + '"]')
            || document.querySelector('input[name="provider"][value="dgpt"]');
        provRadio.checked = true;
        document.getElementById("dgptApiKey").value = items.dgptApiKey;
        document.getElementById("dgptModel").value = items.dgptModel;
        document.getElementById("dgptBaseUrl").value = items.dgptBaseUrl || KI_DEFAULTS.dgptBaseUrl;
        document.getElementById("innogptApiKey").value = items.innogptApiKey;
        document.getElementById("innogptModel").value = items.innogptModel;
        initModelSelect("dgpt");
        initModelSelect("innogpt");
        document.getElementById("azureEndpoint").value = items.azureEndpoint;
        document.getElementById("azureDeployment").value = items.azureDeployment;
        document.getElementById("azureApiKey").value = items.azureApiKey;
        document.getElementById("azureApiVersion").value = items.azureApiVersion;
        renderUsage();
        renderBackups();
        document.getElementById("kiKontext").value = items.kiKontext;
        document.getElementById("kiConsent").checked = items.kiConsent === true;
        // Buchungslinks
        buchungslinks = (Array.isArray(items.buchungslinks) ? items.buchungslinks : []).filter((b) => b && typeof b === "object");
        renderBuchungslinks();
        // Termin
        document.getElementById("subjectTemplate").value = items.subjectTemplate;
        document.getElementById("bodyTemplate").value = items.bodyTemplate;
        document.getElementById("linkTemplate").value = items.linkTemplate;
        document.getElementById("kundenLinkTemplate").value = items.kundenLinkTemplate;
        document.getElementById("kundenZiele").value = items.kundenZiele || "";
        document.getElementById("datevSearchTemplate").value = items.datevSearchTemplate;
        document.getElementById("datevDocTemplate").value = items.datevDocTemplate;
        document.getElementById("selBezeichnung").value = items.selBezeichnung;
        document.getElementById("selAnsprechpartner").value = items.selAnsprechpartner;
        document.getElementById("defaultDurationMin").value = String(items.defaultDurationMin);
        document.getElementById("autoStatus").checked = items.autoStatus !== false;
        document.getElementById("nichtErreichtText").value = items.nichtErreichtText;
        document.getElementById("terminEintragText").value = items.terminEintragText;
        document.getElementById("terminMailBetreff").value = items.terminMailBetreff || TERMIN_DEFAULTS.terminMailBetreff;
        document.getElementById("terminMailText").value = items.terminMailText || TERMIN_DEFAULTS.terminMailText;
        document.getElementById("terminMailWeg").value = items.terminMailWeg || "mailto";
        document.getElementById("terminMailStandard").checked = items.terminMailStandard === true;
        document.getElementById("firmenAdresse").value = items.firmenAdresse;
        document.getElementById("defaultTerminart").value = items.defaultTerminart;
        document.getElementById("kiBewertungAutor").value = items.kiBewertungAutor || "";
        document.getElementById("kiBewertungTagGruppe").value = items.kiBewertungTagGruppe || "";
        // Vorlagen
        templates = Array.isArray(items.templates) ? items.templates : [];
        renderTemplates();
        // Popup-Bereiche
        sections = Array.isArray(items.sections)
            ? items.sections
            : JSON.parse(JSON.stringify(DEFAULT_SECTIONS));
        renderSections();
    });
}

// Aus dem Rueckruf von storage.local.set aufrufen: nur dort ist ein
// Speicherfehler (z. B. Speicher voll) noch abfragbar.
function flashStatus(id) {
    const el = document.getElementById(id);
    const err = chrome.runtime.lastError;
    if (err) {
        console.error("klToolbox Optionen: Speichern fehlgeschlagen:", err.message);
        el.textContent = "NICHT gespeichert: " + err.message;
        return;
    }
    el.textContent = "Gespeichert ✓";
    setTimeout(() => { el.textContent = ""; }, 2000);
}

// ---------------------------------------------------------------- KI

function saveKi() {
    const consent = document.getElementById("kiConsent").checked;
    const anyKey = document.getElementById("dgptApiKey").value.trim() ||
        document.getElementById("innogptApiKey").value.trim() ||
        document.getElementById("azureApiKey").value.trim();
    if (anyKey && !consent) {
        alert("Bitte zuerst der Datenübertragung an den KI-Anbieter zustimmen (Häkchen oben im KI-Bereich) - ohne Zustimmung bleiben die KI-Funktionen deaktiviert.");
    }
    const cleanActions = kiActions
        .map((a) => ({ name: (a.name || "").trim(), prompt: (a.prompt || "").trim() }))
        .filter((a) => a.name.length > 0 && a.prompt.length > 0);
    kiActions = cleanActions;
    chrome.storage.local.set({
        kiConsent: consent,
        provider: document.querySelector('input[name="provider"]:checked').value,
        dgptApiKey: document.getElementById("dgptApiKey").value.trim(),
        dgptModel: document.getElementById("dgptModel").value.trim() || KI_DEFAULTS.dgptModel,
        dgptBaseUrl: document.getElementById("dgptBaseUrl").value.trim().replace(/\/+$/, "") || KI_DEFAULTS.dgptBaseUrl,
        innogptApiKey: document.getElementById("innogptApiKey").value.trim(),
        innogptModel: document.getElementById("innogptModel").value.trim() || KI_DEFAULTS.innogptModel,
        azureEndpoint: document.getElementById("azureEndpoint").value.trim(),
        azureDeployment: document.getElementById("azureDeployment").value.trim(),
        azureApiKey: document.getElementById("azureApiKey").value.trim(),
        azureApiVersion: document.getElementById("azureApiVersion").value.trim() || KI_DEFAULTS.azureApiVersion,
        kiKontext: document.getElementById("kiKontext").value.trim(),
        customKiActions: cleanActions
    }, () => {
        flashStatus("statusKi");
        renderKiActions();
    });
}

// ---------------------------------------------------------------- Auto-Backup / Restore

// Beide Listen MUESSEN mit background.js uebereinstimmen (dev/Test-Module.js)
const BACKUP_EXCLUDE = ["configBackups", "kiUsage", "chatHistory", "chatConversations", "chatCurrentId", "clipResult", "clipHistory", "managedDefaultsApplied", "fixDatevSection1",
    "m365Auth", "m365Termine", "m365Slots", "m365KollegenCache", "m365LetzterFehler", "kltDiag", "faviconMerk", "faviconQuelle", "neuSeit"];
const NIE_TEILEN = BACKUP_EXCLUDE.concat(["duKontakte", "buchungslinks", "m365KollegenAusgeblendet", "kiConsent"]);

function ohneSchluessel(obj, liste) {
    const out = Object.assign({}, obj);
    for (const k of liste) {
        delete out[k];
    }
    return out;
}

function renderBackups() {
    chrome.storage.local.get({ configBackups: [] }, (s) => {
        const sel = document.getElementById("backupSel");
        sel.textContent = "";
        const backups = Array.isArray(s.configBackups) ? s.configBackups : [];
        if (backups.length === 0) {
            const opt = document.createElement("option");
            opt.value = "";
            opt.textContent = "Noch keine automatische Sicherung vorhanden";
            sel.appendChild(opt);
            document.getElementById("backupRestore").disabled = true;
            return;
        }
        document.getElementById("backupRestore").disabled = false;
        backups.forEach((b) => {
            const opt = document.createElement("option");
            opt.value = String(b.ts);
            opt.textContent = new Date(b.ts).toLocaleString("de-DE", {
                day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit"
            }) + " Uhr (" + Object.keys(b.data || {}).length + " Einstellungen)";
            sel.appendChild(opt);
        });
    });
}

function restoreBackup() {
    const ts = Number(document.getElementById("backupSel").value);
    if (!ts) {
        return;
    }
    chrome.storage.local.get({ configBackups: [] }, (s) => {
        const backup = (Array.isArray(s.configBackups) ? s.configBackups : []).find((b) => b && b.ts === ts);
        if (!backup || !backup.data) {
            alert("Sicherung nicht gefunden.");
            return;
        }
        const when = new Date(backup.ts).toLocaleString("de-DE");
        if (!confirm("Konfiguration auf den Stand vom " + when + " zurücksetzen?\n\nDie aktuellen Einstellungen werden mit der Sicherung überschrieben (Microsoft-Anmeldung, Chat-Verlauf und Statistik bleiben unberührt).")) {
            return;
        }
        chrome.storage.local.set(ohneSchluessel(backup.data, BACKUP_EXCLUDE), () => {
            flashStatus("statusBackup");
            loadAll();
            updateHostPermissionUi();
        });
    });
}

// ---------------------------------------------------------------- Token-Statistik

// Preisliste in EUR je 1 Mio. Tokens [Eingabe, Ausgabe] - Richtwerte
// (Stand 08/2026, Basis InnoGPT-Preisliste; die APIs liefern keine Preise).
// Match: exakte Modell-ID oder als Teilstring (deckt Azure-Deployment-Namen
// wie "gpt-4o-mini-prod" ab).
const PRICE_TABLE = {
    "claude-haiku-4-5": [1.11, 5.57],
    "claude-sonnet-5": [3.34, 16.70],
    "claude-opus-5": [5.57, 27.83],
    "claude-fable-5": [11.13, 55.66],
    "gpt-4o-mini": [0.17, 0.65],
    "gpt-4o": [2.98, 11.94],
    "gpt-5.5": [4.68, 28.05],
    "gpt-5-mini": [0.26, 2.06],
    "gpt-5": [1.29, 10.29],
    "gemini-2.5-flash": [0.47, 2.82],
    "gemini-2.5-pro": [1.18, 9.37],
    "deepseek-v3": [0.20, 1.01],
    "mistral-large-3": [0.51, 1.52]
};

// Azure OpenAI: verifizierte EUR-Listenpreise aus der Azure Retail Prices API
// (prices.azure.com, Global-Standard-Deployment, Region Sweden Central, Stand 08/2026).
const AZURE_PRICE_TABLE = {
    "gpt-4o-mini": [0.10, 0.50],
    "gpt-4o": [2.20, 8.78],
    "gpt-4.1-mini": [0.40, 1.40],
    "gpt-4.1-nano": [0.10, 0.40],
    "gpt-4.1": [1.80, 7.00],
    "gpt-5-mini": [0.22, 1.76],
    "gpt-5-nano": [0.04, 0.35],
    "gpt-5-chat": [1.10, 8.78],
    "gpt-5.1": [1.10, 8.78],
    "gpt-5.2": [1.54, 12.29],
    "gpt-5.5": [4.39, 26.33],
    "gpt-5": [1.10, 8.78],
    "o3": [1.80, 7.00],
    "o4-mini": [1.00, 3.90]
};

function matchPrice(table, m) {
    if (table[m]) {
        return table[m];
    }
    // Teilstring-Match: laengste passende ID gewinnt (gpt-4o-mini vor gpt-4o;
    // deckt Azure-Deployment-Namen wie "gpt-4o-mini-prod"). Kurze Keys (<4
    // Zeichen, z. B. "o3") nur exakt, sonst falsche Treffer in anderen Namen.
    let best = null;
    for (const key of Object.keys(table)) {
        if (key.length >= 4 && m.indexOf(key) !== -1 && (!best || key.length > best.length)) {
            best = key;
        }
    }
    return best ? table[best] : null;
}

function priceFor(model, provider) {
    const m = String(model || "").toLowerCase();
    if (!m) {
        return null;
    }
    if (provider === "azure") {
        const p = matchPrice(AZURE_PRICE_TABLE, m);
        if (p) {
            return p;
        }
    }
    return matchPrice(PRICE_TABLE, m);
}

function renderUsage() {
    chrome.storage.local.get({
        kiUsage: [],
        dgptModel: "claude-4.5-haiku",
        innogptModel: "gpt-5", azureDeployment: ""
    }, (s) => {
        const events = Array.isArray(s.kiUsage) ? s.kiUsage : [];
        // Alt-Events ohne Modellangabe: aktuelles Modell des Anbieters als Schaetzung
        // (claude/openai = Alt-Eintraege vor 3.38.0, Modell unbekannt)
        const providerModel = { dgpt: s.dgptModel, innogpt: s.innogptModel, azure: s.azureDeployment, claude: "", openai: "" };
        const now = Date.now();
        const fmt = (n) => n.toLocaleString("de-DE");
        const fmtEur = (v) => (v > 0 && v < 0.005)
            ? "< 0,01 €"
            : v.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
        const windows = [
            ["24 Stunden", 1],
            ["7 Tage", 7],
            ["30 Tage", 30],
            ["1 Jahr", 365]
        ];
        const body = document.getElementById("usageBody");
        body.textContent = "";
        for (const [label, days] of windows) {
            const cutoff = now - days * 24 * 3600 * 1000;
            let calls = 0;
            let tokIn = 0;
            let tokOut = 0;
            let cost = 0;
            for (const e of events) {
                if (e && e.ts >= cutoff) {
                    calls++;
                    tokIn += e.i || 0;
                    tokOut += e.o || 0;
                    const price = priceFor(e.m || providerModel[e.p] || "", e.p);
                    if (price) {
                        cost += (e.i || 0) / 1e6 * price[0] + (e.o || 0) / 1e6 * price[1];
                    }
                }
            }
            const tr = document.createElement("tr");
            const cells = [label, fmt(calls), fmt(tokIn), fmt(tokOut), fmt(tokIn + tokOut), fmtEur(cost)];
            cells.forEach((text, i) => {
                const td = document.createElement("td");
                td.textContent = text;
                td.style.cssText = i === 0
                    ? "padding:4px 8px 4px 0; font-weight:600;"
                    : "padding:4px 8px; text-align:right;" + (i === 5 ? " font-weight:600;" : "");
                tr.appendChild(td);
            });
            body.appendChild(tr);
        }
    });
}

// ---------------------------------------------------------------- Eigene KI-Aktionen

function renderKiActions() {
    const list = document.getElementById("kiActionList");
    list.textContent = "";
    kiActions.forEach((a, i) => {
        const box = document.createElement("div");
        box.className = "tpl";

        const name = document.createElement("input");
        name.type = "text";
        name.placeholder = "Name im Kontextmenü, z. B. „In Stichpunkte“";
        name.value = a.name || "";
        name.addEventListener("input", () => { kiActions[i].name = name.value; });

        const prompt = document.createElement("textarea");
        prompt.style.minHeight = "60px";
        prompt.placeholder = "Aufgabe für die KI, z. B. „Fasse den Text in knappen Stichpunkten zusammen.“";
        prompt.value = a.prompt || "";
        prompt.addEventListener("input", () => { kiActions[i].prompt = prompt.value; });

        const row = document.createElement("div");
        row.className = "row";
        const del = document.createElement("button");
        del.className = "danger";
        del.textContent = "Löschen";
        del.addEventListener("click", () => {
            kiActions.splice(i, 1);
            renderKiActions();
        });
        row.appendChild(del);

        box.appendChild(name);
        box.appendChild(prompt);
        box.appendChild(row);
        list.appendChild(box);
    });
}

// ---------------------------------------------------------------- Eintrags-Vorlagen

function renderEntryTemplates() {
    const list = document.getElementById("entryTplList");
    list.textContent = "";
    entryTemplates.forEach((t, i) => {
        const box = document.createElement("div");
        box.className = "tpl";

        const name = document.createElement("input");
        name.type = "text";
        name.placeholder = "Name der Eintrags-Vorlage";
        name.value = t.name || "";
        name.addEventListener("input", () => { entryTemplates[i].name = name.value; });

        const text = document.createElement("textarea");
        text.style.minHeight = "60px";
        text.placeholder = "Eintragstext… ({datum}/{zeit} möglich)";
        text.value = t.text || "";
        text.addEventListener("input", () => { entryTemplates[i].text = text.value; });

        const row = document.createElement("div");
        row.className = "row";
        const del = document.createElement("button");
        del.className = "danger";
        del.textContent = "Löschen";
        del.addEventListener("click", () => {
            entryTemplates.splice(i, 1);
            renderEntryTemplates();
        });
        row.appendChild(del);

        box.appendChild(name);
        box.appendChild(text);
        box.appendChild(row);
        list.appendChild(box);
    });
}

function saveEntryTemplates() {
    const clean = entryTemplates
        .map((t) => ({ name: (t.name || "").trim(), text: (t.text || "").trim() }))
        .filter((t) => t.name.length > 0 && t.text.length > 0);
    entryTemplates = clean;
    // Leere Liste speichern = beim naechsten Oeffnen laden die Defaults neu
    chrome.storage.local.set({ entryTemplates: clean }, () => {
        flashStatus("statusEntryTpl");
        renderEntryTemplates();
    });
}

// ---------------------------------------------------------------- Aktions-Makros

function renderMakros() {
    const list = document.getElementById("makroList");
    list.textContent = "";
    makros.forEach((m, i) => {
        const box = document.createElement("div");
        box.className = "tpl";

        const name = document.createElement("input");
        name.type = "text";
        name.placeholder = "Makro-Name, z. B. „Nicht erreicht + wiedervorlegen“";
        name.value = m.name || "";
        name.addEventListener("input", () => { makros[i].name = name.value; });

        const eintrag = document.createElement("textarea");
        eintrag.style.minHeight = "60px";
        eintrag.placeholder = "Eintragstext (optional, {datum}/{zeit} möglich)";
        eintrag.value = m.eintrag || "";
        eintrag.addEventListener("input", () => { makros[i].eintrag = eintrag.value; });

        const row = document.createElement("div");
        row.className = "mk-row";

        const status = document.createElement("input");
        status.type = "text";
        status.style.flex = "1";
        status.placeholder = "Status setzen (optional, exakter Dropdown-Text)";
        status.value = m.status || "";
        status.addEventListener("input", () => { makros[i].status = status.value; });

        const aboLabel = document.createElement("label");
        const abo = document.createElement("input");
        abo.type = "checkbox";
        abo.checked = m.abonnieren === true;
        abo.addEventListener("change", () => { makros[i].abonnieren = abo.checked; });
        aboLabel.appendChild(abo);
        aboLabel.appendChild(document.createTextNode(" Abonnieren"));

        const closeLabel = document.createElement("label");
        const closeCb = document.createElement("input");
        closeCb.type = "checkbox";
        closeCb.checked = m.schliessen === true;
        closeCb.addEventListener("change", () => { makros[i].schliessen = closeCb.checked; });
        closeLabel.appendChild(closeCb);
        closeLabel.appendChild(document.createTextNode(" Ticket-Fenster danach schließen"));

        const del = document.createElement("button");
        del.className = "danger";
        del.textContent = "Löschen";
        del.addEventListener("click", () => {
            makros.splice(i, 1);
            renderMakros();
        });

        row.appendChild(status);
        row.appendChild(aboLabel);
        row.appendChild(closeLabel);
        row.appendChild(del);

        box.appendChild(name);
        box.appendChild(eintrag);
        box.appendChild(row);
        list.appendChild(box);
    });
}

function saveMakros() {
    const clean = makros
        .map((m) => ({
            name: (m.name || "").trim(),
            eintrag: (m.eintrag || "").trim(),
            status: (m.status || "").trim(),
            abonnieren: m.abonnieren === true,
            schliessen: m.schliessen === true
        }))
        .filter((m) => m.name.length > 0 && (m.eintrag.length > 0 || m.status.length > 0 || m.abonnieren || m.schliessen));
    makros = clean;
    chrome.storage.local.set({ makros: clean }, () => {
        flashStatus("statusMakro");
        renderMakros();
    });
}

// ---------------------------------------------------------------- Status-Uebersicht

function renderStatus() {
    const list = document.getElementById("statusList");
    const row = (ok, label, detail) => {
        const d = document.createElement("div");
        const mark = document.createElement("span");
        mark.className = ok ? "ok" : "warn";
        mark.textContent = ok ? "✓" : "✗";
        d.appendChild(mark);
        d.appendChild(document.createTextNode(label + (detail ? " – " + detail : "")));
        list.appendChild(d);
    };
    list.textContent = "";

    chrome.storage.local.get(Object.assign({}, KI_DEFAULTS, MODULE_DEFAULTS, {
        linkTemplate: "", brandName: ""
    }), (s) => {
        const version = chrome.runtime.getManifest().version;
        row(true, "klToolbox v" + version);

        const keyMap = { dgpt: s.dgptApiKey, innogpt: s.innogptApiKey, azure: s.azureApiKey };
        const provName = { dgpt: "DeutschlandGPT", innogpt: "InnoGPT", azure: "Azure OpenAI" }[s.provider] || s.provider;
        const hasKey = !!(keyMap[s.provider] || "").trim();
        row(hasKey, "KI-Anbieter: " + provName, hasKey ? "API-Key hinterlegt" : "kein API-Key hinterlegt");
        row(s.kiConsent === true, "KI-Datenübertragung", s.kiConsent === true ? "Zustimmung erteilt" : "Zustimmung fehlt (KI-Funktionen deaktiviert)");

        let origin = null;
        try {
            origin = new URL(s.linkTemplate).origin;
        } catch (err) {
            origin = null;
        }
        if (!origin) {
            row(false, "Ticketsystem", "nicht konfiguriert (Einstellungen importieren)");
            finishStatus(list, row, s);
        } else {
            chrome.permissions.contains({ origins: [origin + "/*"] }, (granted) => {
                row(granted, "Ticketsystem: " + new URL(origin).hostname,
                    granted ? "Zugriff erteilt, Module aktiv" : "Zugriff NICHT erteilt (Button unter Sicherung)");
                finishStatus(list, row, s);
            });
        }
    });
}

function finishStatus(list, row, s) {
    const modKeys = Object.keys(MODULE_DEFAULTS);
    const active = modKeys.filter((k) => s[k] !== false).length;
    row(active > 0, "Module: " + active + " von " + modKeys.length + " aktiv");
    row(!!s.brandName, "Branding", s.brandName ? "„" + s.brandName + "“ importiert" : "neutral (keine Vorgaben importiert)");
    // GPO-Vorgaben (Managed Storage) - Firefox wirft ohne Richtlinie einen Fehler
    try {
        chrome.storage.managed.get(null, (items) => {
            const hasGpo = !chrome.runtime.lastError && items && typeof items.defaultsJson === "string" && items.defaultsJson.length > 0;
            row(true, "GPO-Vorgaben: " + (hasGpo ? "aktiv (Managed Storage)" : "keine"));
        });
    } catch (err) {
        row(true, "GPO-Vorgaben: keine");
    }
    chrome.runtime.sendMessage({ type: "m365Status" }, (st) => {
        if (chrome.runtime.lastError || !st || !st.ok) {
            return;
        }
        if (!st.configured) {
            row(true, "Microsoft 365: nicht eingerichtet (optional - Termine dann per ICS/Outlook Web)");
        } else {
            row(st.connected && st.permission, "Microsoft 365",
                st.connected && st.permission
                    ? "verbunden als " + ((st.account && st.account.upn) || "?")
                    : "nicht verbunden (Optionen → Microsoft 365 → Verbinden)");
        }
        // Monitoring-API (Geraet + Monitoring im Ticket): Die Adresse kommt per
        // Import/GPO, den Zugriff darauf muss aber jeder Benutzer einmal selbst
        // erteilen - das zeigt diese Zeile.
        chrome.storage.local.get({ cockpitUrl: "", cockpitScope: "" }, (c) => {
            const titel = "Gerät und Monitoring im Ticket";
            if (!String(c.cockpitUrl || "").trim() || !String(c.cockpitScope || "").trim()) {
                row(true, titel + ": nicht eingerichtet (optional)");
                return;
            }
            let origin = "";
            try {
                const u = new URL(String(c.cockpitUrl).trim());
                origin = u.protocol === "https:" ? u.origin : "";
            } catch (err) {
                origin = "";
            }
            if (!origin) {
                row(false, titel, "Adresse ungültig (muss mit https:// beginnen)");
                return;
            }
            chrome.permissions.contains({ origins: [origin + "/*"] }, (granted) => {
                const host = new URL(origin).hostname;
                if (chrome.runtime.lastError || !granted) {
                    row(false, titel + ": " + host, "Zugriff NICHT erteilt (Microsoft 365 → „Zugriff erlauben und testen“)");
                } else if (!(st.configured && st.connected && st.permission)) {
                    row(false, titel + ": " + host, "Zugriff erteilt, aber Microsoft 365 nicht verbunden");
                } else {
                    row(true, titel + ": " + host, "Zugriff erteilt");
                }
            });
        });
    });
}

// ---------------------------------------------------------------- Termin

function saveTermin() {
    chrome.storage.local.set({
        subjectTemplate: document.getElementById("subjectTemplate").value.trim() || TERMIN_DEFAULTS.subjectTemplate,
        bodyTemplate: document.getElementById("bodyTemplate").value || TERMIN_DEFAULTS.bodyTemplate,
        linkTemplate: document.getElementById("linkTemplate").value.trim(),
        kundenLinkTemplate: document.getElementById("kundenLinkTemplate").value.trim(),
        kundenZiele: document.getElementById("kundenZiele").value.trim(),
        datevSearchTemplate: document.getElementById("datevSearchTemplate").value.trim() || TERMIN_DEFAULTS.datevSearchTemplate,
        datevDocTemplate: document.getElementById("datevDocTemplate").value.trim(),
        selBezeichnung: document.getElementById("selBezeichnung").value.trim() || TERMIN_DEFAULTS.selBezeichnung,
        selAnsprechpartner: document.getElementById("selAnsprechpartner").value.trim() || TERMIN_DEFAULTS.selAnsprechpartner,
        defaultDurationMin: Number(document.getElementById("defaultDurationMin").value) || TERMIN_DEFAULTS.defaultDurationMin,
        autoStatus: document.getElementById("autoStatus").checked,
        nichtErreichtText: document.getElementById("nichtErreichtText").value.trim() || TERMIN_DEFAULTS.nichtErreichtText,
        terminEintragText: document.getElementById("terminEintragText").value.trim(),
        terminMailBetreff: document.getElementById("terminMailBetreff").value.trim() || TERMIN_DEFAULTS.terminMailBetreff,
        terminMailText: document.getElementById("terminMailText").value || TERMIN_DEFAULTS.terminMailText,
        terminMailWeg: document.getElementById("terminMailWeg").value,
        terminMailStandard: document.getElementById("terminMailStandard").checked,
        firmenAdresse: document.getElementById("firmenAdresse").value.trim(),
        defaultTerminart: document.getElementById("defaultTerminart").value,
        kiBewertungAutor: document.getElementById("kiBewertungAutor").value.trim(),
        kiBewertungTagGruppe: document.getElementById("kiBewertungTagGruppe").value.trim()
    }, () => flashStatus("statusTermin"));
}

// ---------------------------------------------------------------- Buchungslinks
// Auswahl im Fenster "Terminslots" (content-slots.js). Aufbau und Standardtexte:
// slots-modell.js (window.KltSlots).

function renderBuchungslinks() {
    const list = document.getElementById("buchungListe");
    list.textContent = "";

    buchungslinks.forEach((b, i) => {
        const box = document.createElement("div");
        box.className = "tpl";

        const feld = (titel, art, key, platzhalter) => {
            const l = document.createElement("label");
            l.textContent = titel;
            const e = document.createElement(art);
            if (art === "input") {
                e.type = "text";
            } else {
                e.style.minHeight = "44px";
            }
            e.id = "buchung_" + key + "_" + i;
            l.htmlFor = e.id;
            e.placeholder = platzhalter;
            e.value = b[key] || "";
            e.addEventListener("input", () => { buchungslinks[i][key] = e.value; });
            box.appendChild(l);
            box.appendChild(e);
        };
        feld("Name in der Auswahl", "input", "name", "z. B. Fernwartung 30 Minuten");
        feld("Link", "input", "url", "https://…");
        feld("Einleitung (leer = Standardsatz)", "textarea", "text", KltSlots.LINK_TEXT);
        feld("Einleitung für Per-Du-Kontakte (leer = Standardsatz)", "textarea", "textDu", KltSlots.LINK_TEXT_DU);

        const hl = document.createElement("label");
        hl.style.cssText = "font-weight:400; display:flex; align-items:center; gap:8px; margin-top:8px;";
        const haken = document.createElement("input");
        haken.type = "checkbox";
        haken.style.width = "auto";
        haken.checked = b.ticket !== false;
        haken.addEventListener("change", () => { buchungslinks[i].ticket = haken.checked; });
        hl.appendChild(haken);
        hl.appendChild(document.createTextNode("Um Angabe der Ticketnummer bei der Buchung bitten"));
        box.appendChild(hl);

        const row = document.createElement("div");
        row.className = "row";
        const moveWrap = document.createElement("div");
        [["↑", -1, "Nach oben"], ["↓", 1, "Nach unten"]].forEach((r, n) => {
            const m = document.createElement("button");
            m.className = "secondary";
            m.textContent = r[0];
            m.title = r[2];
            m.style.marginLeft = n ? "6px" : "0";
            m.addEventListener("click", () => {
                const j = i + r[1];
                if (j >= 0 && j < buchungslinks.length) {
                    buchungslinks.splice(j, 0, buchungslinks.splice(i, 1)[0]);
                    renderBuchungslinks();
                }
            });
            moveWrap.appendChild(m);
        });
        const del = document.createElement("button");
        del.className = "danger";
        del.textContent = "Löschen";
        del.addEventListener("click", () => {
            buchungslinks.splice(i, 1);
            renderBuchungslinks();
        });
        row.appendChild(moveWrap);
        row.appendChild(del);
        box.appendChild(row);
        list.appendChild(box);
    });
}

function saveBuchungslinks() {
    const clean = buchungslinks
        .map((b) => ({
            name: (b.name || "").trim(), url: (b.url || "").trim(), text: (b.text || "").trim(),
            textDu: (b.textDu || "").trim(), ticket: b.ticket !== false
        }))
        .filter((b) => b.name || b.url || b.text || b.textDu);
    const falsch = clean.find((b) => !b.name || !KltSlots.linkOk(b.url));
    if (falsch) {
        alert("Nicht gespeichert: Der Buchungslink „" + (falsch.name || falsch.url || "ohne Namen") + "“ braucht einen Namen und eine vollständige Adresse, die mit https:// beginnt.");
        return;
    }
    buchungslinks = clean;
    chrome.storage.local.set({ buchungslinks: clean }, () => {
        flashStatus("statusBuchung");
        renderBuchungslinks();
    });
}

// ---------------------------------------------------------------- Vorlagen

function renderTemplates() {
    const list = document.getElementById("tplList");
    list.textContent = "";

    templates.forEach((t, i) => {
        const box = document.createElement("div");
        box.className = "tpl";

        const name = document.createElement("input");
        name.type = "text";
        name.placeholder = "Name der Vorlage";
        name.value = t.name || "";
        name.addEventListener("input", () => { templates[i].name = name.value; });

        const text = document.createElement("textarea");
        text.placeholder = "Vorlagentext…";
        text.value = t.text || "";
        text.addEventListener("input", () => { templates[i].text = text.value; });

        const row = document.createElement("div");
        row.className = "row";

        const moveWrap = document.createElement("div");
        const up = document.createElement("button");
        up.className = "secondary";
        up.textContent = "↑";
        up.addEventListener("click", () => { moveTemplate(i, -1); });
        const down = document.createElement("button");
        down.className = "secondary";
        down.textContent = "↓";
        down.style.marginLeft = "6px";
        down.addEventListener("click", () => { moveTemplate(i, 1); });
        moveWrap.appendChild(up);
        moveWrap.appendChild(down);

        const del = document.createElement("button");
        del.className = "danger";
        del.textContent = "Löschen";
        del.addEventListener("click", () => {
            templates.splice(i, 1);
            renderTemplates();
        });

        row.appendChild(moveWrap);
        row.appendChild(del);
        box.appendChild(name);
        box.appendChild(text);
        box.appendChild(row);
        list.appendChild(box);
    });
}

function moveTemplate(i, dir) {
    const j = i + dir;
    if (j < 0 || j >= templates.length) {
        return;
    }
    const tmp = templates[i];
    templates[i] = templates[j];
    templates[j] = tmp;
    renderTemplates();
}

function saveTemplates() {
    const clean = templates
        .map((t) => ({ name: (t.name || "").trim(), text: t.text || "" }))
        .filter((t) => t.name.length > 0 || t.text.trim().length > 0);
    templates = clean;
    chrome.storage.local.set({ templates: clean }, () => {
        flashStatus("statusTpl");
        renderTemplates();
    });
}

function exportTemplates() {
    const blob = new Blob([JSON.stringify(templates, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "ticket-vorlagen.json";
    a.click();
    URL.revokeObjectURL(a.href);
}

function importTemplates(file) {
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const data = JSON.parse(String(reader.result));
            if (!Array.isArray(data)) {
                throw new Error("JSON muss ein Array sein.");
            }
            const valid = data.filter((t) => t && typeof t.name === "string" && typeof t.text === "string");
            if (valid.length === 0) {
                throw new Error("Keine gültigen Vorlagen gefunden (erwartet: [{name, text}, …]).");
            }
            templates = valid;
            renderTemplates();
            saveTemplates();
        } catch (err) {
            alert("Import fehlgeschlagen: " + err.message);
        }
    };
    reader.readAsText(file, "utf-8");
}

// ---------------------------------------------------------------- Popup-Bereiche

function sectionLinkRow(links, i) {
    const row = document.createElement("div");
    row.style.cssText = "display:flex; gap:6px; margin-bottom:6px; align-items:center;";

    const name = document.createElement("input");
    name.type = "text";
    name.placeholder = "Name";
    name.value = links[i].name || "";
    name.style.flex = "1";
    name.addEventListener("input", () => { links[i].name = name.value; });

    const url = document.createElement("input");
    url.type = "text";
    url.placeholder = "https://…";
    url.value = links[i].url || "";
    url.style.flex = "2";
    url.addEventListener("input", () => { links[i].url = url.value; });

    // Eigenes Symbol (Lucide, icons.js) statt Favicon - leer = automatisch
    const sym = document.createElement("select");
    sym.title = "Symbol der Kachel – „automatisch“ nimmt das Favicon der Seite";
    sym.style.cssText = "flex:none; width:130px;";
    const symAuto = document.createElement("option");
    symAuto.value = "";
    symAuto.textContent = "Symbol: automatisch";
    sym.appendChild(symAuto);
    for (const [wert, text] of KL_LINK_ICONS) {
        const o = document.createElement("option");
        o.value = wert;
        o.textContent = text;
        sym.appendChild(o);
    }
    sym.value = links[i].icon || "";
    const symBild = document.createElement("span");
    symBild.style.cssText = "flex:none; width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center;";
    const zeigeSymbol = () => {
        symBild.textContent = "";
        const svg = klIcon(sym.value, 18);
        if (svg) {
            symBild.appendChild(svg);
        }
    };
    zeigeSymbol();
    sym.addEventListener("change", () => {
        links[i].icon = sym.value;
        zeigeSymbol();
    });

    const cbBox = (label, key) => {
        const cbLabel = document.createElement("label");
        cbLabel.style.cssText = "display:flex; align-items:center; gap:4px; font-weight:400; margin:0; white-space:nowrap;";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.style.width = "auto";
        cb.checked = links[i][key] === true;
        cb.addEventListener("change", () => { links[i][key] = cb.checked; });
        cbLabel.appendChild(cb);
        cbLabel.appendChild(document.createTextNode(label));
        return cbLabel;
    };

    const del = document.createElement("button");
    del.className = "danger";
    del.textContent = "✕";
    del.title = "Link löschen";
    del.addEventListener("click", () => {
        links.splice(i, 1);
        renderSections();
    });

    row.appendChild(name);
    row.appendChild(url);
    row.appendChild(symBild);
    row.appendChild(sym);
    row.appendChild(cbBox("Start", "start"));
    row.appendChild(cbBox("Privat", "privat"));
    row.appendChild(del);
    return row;
}

function renderSections() {
    const host = document.getElementById("sectionList");
    host.textContent = "";
    sections.forEach((sec, si) => {
        if (!Array.isArray(sec.links)) {
            sec.links = [];
        }
        const box = document.createElement("div");
        box.className = "tpl";

        const head = document.createElement("div");
        head.style.cssText = "display:flex; gap:6px; align-items:center; margin-bottom:8px;";

        const name = document.createElement("input");
        name.type = "text";
        name.placeholder = "Bereichs-Name, z. B. „Schnellzugriffe“";
        name.value = sec.name || "";
        name.style.cssText = "flex:1; font-weight:600;";
        name.addEventListener("input", () => { sections[si].name = name.value; });

        const up = document.createElement("button");
        up.className = "secondary";
        up.textContent = "↑";
        up.title = "Nach oben";
        up.disabled = si === 0;
        up.addEventListener("click", () => {
            const t = sections[si - 1];
            sections[si - 1] = sections[si];
            sections[si] = t;
            renderSections();
        });

        const down = document.createElement("button");
        down.className = "secondary";
        down.textContent = "↓";
        down.title = "Nach unten";
        down.disabled = si === sections.length - 1;
        down.addEventListener("click", () => {
            const t = sections[si + 1];
            sections[si + 1] = sections[si];
            sections[si] = t;
            renderSections();
        });

        const del = document.createElement("button");
        del.className = "danger";
        del.textContent = "Bereich löschen";
        del.addEventListener("click", () => {
            if (sec.links.length === 0 || confirm("Bereich „" + (sec.name || "ohne Name") + "“ mit " + sec.links.length + " Link(s) löschen?")) {
                sections.splice(si, 1);
                renderSections();
            }
        });

        head.appendChild(name);
        head.appendChild(up);
        head.appendChild(down);
        head.appendChild(del);
        box.appendChild(head);

        sec.links.forEach((l, li) => box.appendChild(sectionLinkRow(sec.links, li)));

        const addLink = document.createElement("button");
        addLink.className = "secondary";
        addLink.textContent = "+ Link";
        addLink.addEventListener("click", () => {
            sec.links.push({ name: "", url: "", start: false, privat: false });
            renderSections();
        });
        box.appendChild(addLink);

        host.appendChild(box);
    });
}

function saveSections() {
    const clean = sections
        .map((sec) => ({
            name: (sec.name || "").trim(),
            links: (Array.isArray(sec.links) ? sec.links : [])
                .map((l) => {
                    const link = {
                        name: (l.name || "").trim(),
                        url: (l.url || "").trim(),
                        start: l.start === true,
                        privat: l.privat === true
                    };
                    // Symbol nur speichern, wenn eines gewaehlt ist
                    if (typeof l.icon === "string" && l.icon.trim()) {
                        link.icon = l.icon.trim();
                    }
                    return link;
                })
                .filter((l) => l.url.length > 0)
        }))
        .filter((sec) => sec.name.length > 0 && sec.links.length > 0);
    sections = clean;
    chrome.storage.local.set({ sections: clean }, () => {
        flashStatus("statusLinks");
        renderSections();
    });
}

// ---------------------------------------------------------------- Sicherung (alle Einstellungen)

function exportAllSettings() {
    chrome.storage.local.get(null, (items) => {
        // Die Datei geht an Kollegen oder in eine Richtlinie: Anmeldung,
        // Sicherungen, Chats und persoenliche Listen bleiben hier
        items = ohneSchluessel(items, NIE_TEILEN);
        const payload = {
            _extension: "klToolbox",
            _exportiert: new Date().toISOString(),
            settings: items
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "kltoolbox-settings.json";
        a.click();
        URL.revokeObjectURL(a.href);
    });
}

// Host-Berechtigung fuer das (per Import konfigurierte) Ticketsystem: Das
// Ticketsystem steht bewusst NICHT im Manifest - erst die optionale
// Berechtigung (Nutzer-Klick) aktiviert die Ticket-Module dort.
function updateHostPermissionUi(highlight) {
    chrome.storage.local.get({ linkTemplate: "" }, (items) => {
        let origin = null;
        try {
            origin = new URL(items.linkTemplate).origin;
        } catch (err) {
            origin = null;
        }
        const row = document.getElementById("grantHostRow");
        ticketHostOrigin = origin;
        if (!origin) {
            row.style.display = "none";
            return;
        }
        const match = origin + "/*";
        chrome.permissions.contains({ origins: [match] }, (granted) => {
            row.style.display = granted ? "none" : "flex";
            if (!granted) {
                const host = new URL(origin).hostname;
                document.getElementById("grantHost").textContent = "Zugriff auf " + host + " erlauben";
                if (highlight) {
                    // Nach dem Import unuebersehbar machen: Die Browser-
                    // Berechtigungsabfrage darf erst auf einen echten Klick
                    // folgen (User-Geste), automatisch geht es nicht.
                    row.scrollIntoView({ behavior: "smooth", block: "center" });
                    row.style.outline = "3px solid #b58900";
                    row.style.outlineOffset = "4px";
                    setTimeout(() => {
                        row.style.outline = "";
                        row.style.outlineOffset = "";
                    }, 6000);
                    alert("Fast fertig!\n\nDamit die Ticket-Module (Vorlagen, Termin, Wartezeit) aktiv werden, bitte jetzt den markierten Button\n\n„Zugriff auf " + host + " erlauben“\n\nklicken und die Abfrage des Browsers bestätigen.");
                }
            }
        });
    });
}

// Adresse des Ticketsystems, von updateHostPermissionUi gemerkt: damit kann
// die Berechtigungsabfrage DIREKT im Klick laufen (Firefox lehnt sie nach
// einem asynchronen Schritt ab).
let ticketHostOrigin = null;

function grantTicketHostPermission() {
    const fertig = (granted) => {
        if (chrome.runtime.lastError || !granted) {
            return;
        }
        chrome.runtime.sendMessage({ type: "syncTicketScripts" }, () => {
            flashStatus("statusSettings");
            updateHostPermissionUi();
            renderStatus();
            alert("Zugriff erteilt - die Ticket-Module sind jetzt aktiv.\n\nBereits geöffnete Ticket-Tabs bitte einmal neu laden (F5).");
        });
    };
    if (ticketHostOrigin) {
        chrome.permissions.request({ origins: [ticketHostOrigin + "/*"] }, fertig);
        return;
    }
    // Rueckfall (Adresse noch nicht gemerkt): erst lesen, dann fragen
    chrome.storage.local.get({ linkTemplate: "" }, (items) => {
        let origin = null;
        try {
            origin = new URL(items.linkTemplate).origin;
        } catch (err) {
            return;
        }
        chrome.permissions.request({ origins: [origin + "/*"] }, fertig);
    });
}

// mode: "merge" = aktualisieren (zusammenfuehren), "replace" = ueberschreiben
function importAllSettings(file, mode) {
    const reader = new FileReader();
    reader.onload = () => {
        try {
            const data = JSON.parse(String(reader.result));
            // Akzeptiert das Export-Format ({settings: {...}}) und rohe Objekte
            let settings = (data && typeof data === "object" && data.settings && typeof data.settings === "object")
                ? data.settings
                : data;
            if (!settings || typeof settings !== "object" || Array.isArray(settings)) {
                throw new Error("JSON muss ein Einstellungs-Objekt sein.");
            }
            // Fremde Anmeldung, Chats, Listen und KI-Zustimmung nie uebernehmen
            settings = ohneSchluessel(settings, NIE_TEILEN);
            const keys = Object.keys(settings).join(", ");
            if (mode === "replace") {
                if (!confirm("ÜBERSCHREIBEN: Sämtliche vorhandenen Einstellungen werden GELÖSCHT und durch den Dateiinhalt ersetzt.\n\nNicht in der Datei enthaltene Einstellungen (z. B. API-Keys) gehen dabei verloren! Microsoft-Anmeldung, Chats, automatische Sicherungen und persönliche Listen bleiben erhalten.\n\nDie Datei enthält:\n" + keys + "\n\nWirklich fortfahren?")) {
                    return;
                }
                // Erst schreiben, dann Uebriges entfernen: schlaegt das Schreiben
                // fehl, ist noch alles da
                chrome.storage.local.get(null, (alt) => {
                    chrome.storage.local.set(settings, () => {
                        if (chrome.runtime.lastError) {
                            flashStatus("statusSettings");
                            return;
                        }
                        const weg = Object.keys(alt).filter((k) => !NIE_TEILEN.includes(k) &&
                            !Object.prototype.hasOwnProperty.call(settings, k));
                        chrome.storage.local.remove(weg, () => {
                            flashStatus("statusSettings");
                            loadAll();
                            updateHostPermissionUi(true);
                        });
                    });
                });
                return;
            }
            if (!confirm("AKTUALISIEREN: Folgende Einstellungen werden aus der Datei übernommen (vorhandene gleichnamige werden ersetzt, alle übrigen - z. B. API-Keys - bleiben erhalten):\n\n" + keys + "\n\nFortfahren?")) {
                return;
            }
            chrome.storage.local.set(settings, () => {
                flashStatus("statusSettings");
                loadAll();
                updateHostPermissionUi(true);
            });
        } catch (err) {
            alert("Import fehlgeschlagen: " + err.message);
        }
    };
    reader.readAsText(file, "utf-8");
}

// ---------------------------------------------------------------- Init

document.addEventListener("DOMContentLoaded", () => {
    loadAll();
    document.getElementById("saveKi").addEventListener("click", saveKi);
    wireModelSelect("dgpt");
    wireModelSelect("innogpt");
    document.getElementById("saveTermin").addEventListener("click", saveTermin);
    document.getElementById("saveAmpel").addEventListener("click", saveAmpel);
    document.getElementById("saveNamen").addEventListener("click", saveNamen);
    document.getElementById("saveKiBew").addEventListener("click", saveKiBewertung);
    document.getElementById("saveM365").addEventListener("click", saveM365);
    document.getElementById("m365Connect").addEventListener("click", m365Connect);
    document.getElementById("setupStart").addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("setup.html") });
    });
    document.getElementById("setupStart2").addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("setup.html") });
    });
    document.getElementById("neuZeigen").addEventListener("click", () => {
        chrome.tabs.create({ url: chrome.runtime.getURL("neu.html") });
    });
    document.getElementById("cockpitTest").addEventListener("click", cockpitTest);
    document.getElementById("m365Disconnect").addEventListener("click", m365Disconnect);
    document.getElementById("m365KolReload").addEventListener("click", () => renderKolListe(true));
    document.getElementById("resetAmpel").addEventListener("click", resetAmpel);
    for (const [key] of AMPEL_STUFEN) {
        document.getElementById(key).addEventListener("input", renderAmpelPreview);
    }
    document.getElementById("tplAdd").addEventListener("click", () => {
        templates.push({ name: "", text: "" });
        renderTemplates();
        window.scrollTo(0, document.body.scrollHeight);
    });
    document.getElementById("tplSave").addEventListener("click", saveTemplates);
    document.getElementById("buchungNeu").addEventListener("click", () => {
        buchungslinks.push({ name: "", url: "", text: "", textDu: "", ticket: true });
        renderBuchungslinks();
        document.getElementById("buchung_name_" + (buchungslinks.length - 1)).focus();
    });
    document.getElementById("buchungSpeichern").addEventListener("click", saveBuchungslinks);
    document.getElementById("tplExport").addEventListener("click", exportTemplates);
    document.getElementById("tplImport").addEventListener("click", () => {
        document.getElementById("tplImportFile").click();
    });
    document.getElementById("tplImportFile").addEventListener("change", (e) => {
        if (e.target.files && e.target.files[0]) {
            importTemplates(e.target.files[0]);
            e.target.value = "";
        }
    });
    document.getElementById("sectionAdd").addEventListener("click", () => {
        sections.push({ name: "", links: [{ name: "", url: "", start: false, privat: false }] });
        renderSections();
        window.scrollTo(0, document.body.scrollHeight / 2);
    });
    document.getElementById("sectionsSave").addEventListener("click", saveSections);
    document.getElementById("settingsExport").addEventListener("click", exportAllSettings);
    document.getElementById("backupRestore").addEventListener("click", restoreBackup);
    document.getElementById("grantHost").addEventListener("click", grantTicketHostPermission);
    document.getElementById("settingsReset").addEventListener("click", resetAllSettings);
    document.getElementById("kiActionAdd").addEventListener("click", () => {
        kiActions.push({ name: "", prompt: "" });
        renderKiActions();
    });
    document.getElementById("makroAdd").addEventListener("click", () => {
        makros.push({ name: "", eintrag: "", status: "", abonnieren: false });
        renderMakros();
    });
    document.getElementById("makroSave").addEventListener("click", saveMakros);
    updateHostPermissionUi();
    // Falls die Ticket-URL erst spaeter ankommt (z. B. GPO-Vorgaben)
    chrome.storage.onChanged.addListener((ch, area) => {
        if (area === "local" && ch.linkTemplate) {
            updateHostPermissionUi();
        }
        // im Ticket gemerkt/entfernt, waehrend die Optionen offen sind
        if (area === "local" && ch.duKontakte) {
            renderDuListe();
        }
    });
    renderDuListe();
    let importMode = "merge";
    document.getElementById("settingsImport").addEventListener("click", () => {
        importMode = "merge";
        document.getElementById("settingsImportFile").click();
    });
    document.getElementById("settingsImportReplace").addEventListener("click", () => {
        importMode = "replace";
        document.getElementById("settingsImportFile").click();
    });
    document.getElementById("settingsImportFile").addEventListener("change", (e) => {
        if (e.target.files && e.target.files[0]) {
            importAllSettings(e.target.files[0], importMode);
            e.target.value = "";
        }
    });
    // Module + Feinschalter: Checkboxen speichern sofort
    for (const key of Object.keys(MODULE_DEFAULTS)) {
        document.getElementById(key).addEventListener("change", (e) => {
            const update = {};
            update[key] = e.target.checked;
            chrome.storage.local.set(update, () => flashStatus("statusModule"));
        });
    }
    for (const key of Object.keys(FT_DEFAULTS)) {
        document.getElementById(key).addEventListener("change", (e) => {
            const update = {};
            update[key] = e.target.checked;
            chrome.storage.local.set(update, () => flashStatus("statusFt"));
        });
    }
    document.getElementById("sidebarMode").addEventListener("change", (e) => {
        chrome.storage.local.set({ sidebarMode: e.target.checked }, () => flashStatus("statusView"));
    });
    document.getElementById("defaultSearch").addEventListener("change", (e) => {
        chrome.storage.local.set({ defaultSearch: e.target.value }, () => flashStatus("statusView"));
    });
    document.getElementById("theme").addEventListener("change", (e) => {
        chrome.storage.local.set({ theme: e.target.value }, () => flashStatus("statusView"));
    });
    document.getElementById("faviconExtern").addEventListener("change", (e) => {
        // Quellen-Gedaechtnis verwerfen, damit die Kette neu durchlaufen wird
        chrome.storage.local.set({ faviconExtern: e.target.checked, faviconMerk: {} }, () => flashStatus("statusView"));
    });
    document.getElementById("entryTplAdd").addEventListener("click", () => {
        entryTemplates.push({ name: "", text: "" });
        renderEntryTemplates();
    });
    document.getElementById("entryTplSave").addEventListener("click", saveEntryTemplates);
    document.getElementById("saveCleaner").addEventListener("click", saveCleaner);
});

// ---------------------------------------------------------------- Cleaner

function saveCleaner() {
    const list = document.getElementById("cleanerWhitelist").value
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    chrome.storage.local.set({ cleanerWhitelist: list }, () => {
        flashStatus("statusCleaner");
    });
}
