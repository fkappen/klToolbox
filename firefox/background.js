// Version
// version = "1.24.0"
// datum   = "2026-12-22"
// autor   = "FK"
//
// Service Worker: Kontextmenü, API-Aufrufe (DeutschlandGPT/InnoGPT/Azure OpenAI), Ergebnis-Injection.

const ACTIONS = {
    rewrite: {
        title: "Umformulieren (verbessern)",
        instruction: "Formuliere den Text besser: klarer, flüssiger und natürlicher. Behalte Inhalt, Ton und ungefähre Länge bei."
    },
    formal: {
        title: "Formeller",
        instruction: "Formuliere den Text formeller und professioneller, z. B. für geschäftliche E-Mails."
    },
    casual: {
        title: "Lockerer",
        instruction: "Formuliere den Text lockerer und freundlicher, ohne unprofessionell zu wirken."
    },
    shorter: {
        title: "Kürzer",
        instruction: "Kürze den Text deutlich, ohne wichtige Informationen zu verlieren."
    },
    fix: {
        title: "Rechtschreibung & Grammatik korrigieren",
        instruction: "Korrigiere ausschließlich Rechtschreibung, Grammatik und Zeichensetzung. Ändere Formulierungen nur, wenn sie sprachlich falsch sind."
    },
    to_de: {
        title: "Ins Deutsche übersetzen",
        instruction: "Übersetze den Text ins Deutsche. Gib nur die Übersetzung zurück."
    },
    to_en: {
        title: "Ins Englische übersetzen",
        instruction: "Übersetze den Text ins Englische. Gib nur die Übersetzung zurück."
    }
};

const SYSTEM_PROMPT =
    "Du bist ein Textassistent in einer Browser-Erweiterung. " +
    "Du erhältst einen markierten Text und eine Aufgabe. " +
    "Gib AUSSCHLIESSLICH den überarbeiteten Text zurück - ohne Anführungszeichen, " +
    "ohne Einleitung, ohne Erklärungen, ohne Markdown-Codeblöcke. " +
    "Behalte die Sprache des Originaltextes bei (außer bei Übersetzungsaufgaben). " +
    "Behalte vorhandene Zeilenumbrüche und Absatzstruktur sinnvoll bei.";

// Neutrale Auslieferung: guenstige Modelle vorbelegt, kein Kontext -
// firmenspezifische Vorgaben kommen erst per Settings-Import/GPO.
const DEFAULTS = {
    provider: "dgpt",
    // DeutschlandGPT: OpenAI-kompatibel, Server in DE/EU. Base-URL laut
    // www.deutschlandgpt.de/plattform/api (Stand 2026-09-08), in den
    // Optionen anpassbar, falls der Anbieter sie aendert.
    dgptApiKey: "",
    dgptModel: "claude-4.5-haiku",
    dgptBaseUrl: "https://apiv2.deutschlandgpt.de/platform-api/api/v2",
    innogptApiKey: "",
    innogptModel: "gpt-5",
    kiKontext: "",
    kiConsent: false,
    // Azure OpenAI ("Copilot for Business"-Weg: eigener Tenant, EU-Region)
    azureEndpoint: "",
    azureDeployment: "",
    azureApiKey: "",
    azureApiVersion: "2024-06-01"
};

// Azure OpenAI: gleiches Chat-Format wie OpenAI, aber Deployment-URL und
// "api-key"-Header. Endpoint/Deployment/Key kommen aus den Optionen.
async function azureChat(settings, system, messages) {
    const ep = (settings.azureEndpoint || "").trim().replace(/\/+$/, "");
    const dep = (settings.azureDeployment || "").trim();
    if (!ep || !dep || !settings.azureApiKey) {
        throw new Error("Azure OpenAI ist nicht vollständig konfiguriert (Endpoint, Deployment und API-Key in den Optionen).");
    }
    const url = ep + "/openai/deployments/" + encodeURIComponent(dep) +
        "/chat/completions?api-version=" + encodeURIComponent((settings.azureApiVersion || "2024-06-01").trim());
    const res = await fetch(url, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "api-key": settings.azureApiKey
        },
        body: JSON.stringify({
            messages: [{ role: "system", content: system }].concat(messages)
        })
    });
    if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error("Azure OpenAI API " + res.status + ": " + shorten(body));
    }
    const data = await res.json();
    if (data.usage) {
        recordUsage("azure", data.usage.prompt_tokens, data.usage.completion_tokens, dep);
    }
    const out = data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : "";
    if (!out) {
        throw new Error("Leere Antwort von der Azure OpenAI API.");
    }
    return out.trim();
}

// Token-Verbrauch protokollieren (nur LOKAL, fuer die Statistik in den
// Optionen): Roh-Events {ts, p(rovider), i(nput), o(utput)}, 1 Jahr
// Aufbewahrung, Obergrenze als Schutz.
function recordUsage(provider, tokIn, tokOut, model) {
    const i = Number(tokIn) || 0;
    const o = Number(tokOut) || 0;
    if (i === 0 && o === 0) {
        return;
    }
    chrome.storage.local.get({ kiUsage: [] }, (s) => {
        const cutoff = Date.now() - 370 * 24 * 3600 * 1000;
        const arr = (Array.isArray(s.kiUsage) ? s.kiUsage : []).filter((e) => e && e.ts >= cutoff);
        arr.push({ ts: Date.now(), p: provider, i: i, o: o, m: String(model || "") });
        if (arr.length > 20000) {
            arr.splice(0, arr.length - 20000);
        }
        chrome.storage.local.set({ kiUsage: arr });
    });
}

// CWS-Vorgabe: VOR der ersten Uebertragung an den KI-Anbieter braucht es
// eine sichtbare Offenlegung mit Zustimmung in der Oberflaeche - die steht
// in den Optionen (KI-Bereich). Ohne Zustimmung keine Uebertragung.
function requireConsent(settings) {
    if (settings.kiConsent !== true) {
        throw new Error("Bitte zuerst in den Optionen (Bereich KI) der Datenübertragung an den KI-Anbieter zustimmen.");
    }
}

// System-Prompt inkl. konfigurierbarem Kontext (Optionen)
function buildSystemPrompt(settings) {
    const kontext = (settings.kiKontext || "").trim();
    if (!kontext) {
        return SYSTEM_PROMPT;
    }
    return SYSTEM_PROMPT + "\n\nKontext zum Absender (bei Ton und Formulierung berücksichtigen): " + kontext;
}

// InnoGPT ist OpenAI-kompatibel (https://docs.innogpt.de -> Entwickler & API)
const INNOGPT_BASE_URL = "https://app.innogpt.de/api/ext/v1";

function dgptBaseUrl(settings) {
    return String(settings.dgptBaseUrl || DEFAULTS.dgptBaseUrl).trim().replace(/\/+$/, "");
}

// Migration (3.38.0): Claude und OpenAI als Anbieter entfernt - Anbieter
// umstellen (InnoGPT/Azure, wenn dort ein Key liegt, sonst DeutschlandGPT)
// und die alten Keys aus dem Speicher loeschen.
chrome.storage.local.get({ provider: "dgpt", innogptApiKey: "", azureApiKey: "", claudeApiKey: "", openaiApiKey: "" }, (s) => {
    if (s.provider === "claude" || s.provider === "openai") {
        const neu = s.innogptApiKey ? "innogpt" : (s.azureApiKey ? "azure" : "dgpt");
        chrome.storage.local.set({ provider: neu });
        console.info("klToolbox: KI-Anbieter '" + s.provider + "' wird nicht mehr unterstuetzt - umgestellt auf '" + neu + "'.");
    }
    if (s.claudeApiKey || s.openaiApiKey) {
        chrome.storage.local.remove(["claudeApiKey", "claudeModel", "openaiApiKey", "openaiModel"]);
    }
});

// ---------------------------------------------------------------- Kontextmenü

const DATEV_SEARCH_DEFAULT = "https://wissensplattform.apps.datev.de/help/search/helpcenter?q=%SUCHE%";

// Direkter Artikel-Aufruf der DATEV Wissensplattform ueber die 7-stellige
// Dokumentnummer (z. B. 1051175). Oeffentliche Hersteller-URL -> Default ok.
const DATEV_DOC_DEFAULT = "https://wissensplattform.apps.datev.de/help/document/%DOKNR%";

// Migration: alten (unverifizierten) Standard aus 2.10/2.11.0 ersetzen
chrome.storage.local.get({ datevSearchTemplate: "" }, (items) => {
    if (items.datevSearchTemplate === "https://apps.datev.de/knowledge/professional/search?q=%SUCHE%") {
        chrome.storage.local.set({ datevSearchTemplate: DATEV_SEARCH_DEFAULT });
    }
});

// Migration (3.27.0): Standard-Symbolliste ohne ● fuer die Normalzustaende -
// nur wenn noch exakt eine der alten Vorgaben gespeichert ist (eigene
// Anpassungen bleiben unberuehrt).
chrome.storage.local.get({ statusSymbole: null }, (items) => {
    const alteVorgaben = [
        "Offen = ●\nIn Bearbeitung = ▶\nWarten auf Kunde = ⏳",
        "Automatisch Angelegt = ●\nAufgenommen = ●\nTermin vereinbart = 📅\nIn Bearbeitung = ▶\nWarten auf = ⏳"
    ];
    // 3.46.0: Vorgabe nennt Icon-Namen statt Emoji (alte Emoji-Werte in
    // eigenen Listen werden beim Anzeigen weiter erkannt)
    alteVorgaben.push("Termin vereinbart = 📅\nIn Bearbeitung = ▶\nWarten auf = ⏳");
    if (typeof items.statusSymbole === "string" && alteVorgaben.indexOf(items.statusSymbole) !== -1) {
        chrome.storage.local.set({ statusSymbole: "Termin vereinbart = calendar\nIn Bearbeitung = play\nWarten auf = hourglass" });
    }
});

// Module (Optionen -> "Module"): abschaltbare Funktionsbereiche
const MODULE_DEFAULTS = {
    modKi: true,        // KI-Umformulierer (Kontextmenue)
    modSuche: true,     // Kontextmenue-Suchen (DATEV/Google/InnoGPT)
    modTicket: true,    // alle Ticketsystem-Erweiterungen (gebuendelt)
    modCleaner: true,   // MS Account Cleaner
    modChat: true,      // KI-Chat (Popup)
    modClipper: true    // Artikel-Clipper
};

// Migration (3.5.0): die frueheren Einzel-Module modVorlagen/modTermin
// wurden zu modTicket zusammengefasst - eine alte Abschaltung uebernehmen
chrome.storage.local.get(["modVorlagen", "modTermin", "modTicket"], (s) => {
    if (typeof s.modTicket === "undefined" && (s.modVorlagen === false || s.modTermin === false)) {
        chrome.storage.local.set({ modTicket: false });
    }
});

// Migration (3.6.0): die festen Listen quickLinks/m365Links/datevLinks
// wurden zu frei definierbaren Popup-Bereichen (sections). Alte Bestaende
// und Alt-Importe werden konvertiert; die frueheren Haken-Semantiken
// (Start default an, Privat default an) bleiben dabei erhalten.
const DATEV_FALLBACK_LINKS = [
    { name: "MyUpdates", url: "https://apps.datev.de/myupdates" },
    { name: "Tickets", url: "https://apps.datev.de/servicekontakt-online/contacts" },
    { name: "ServiceTAN", url: "https://apps.datev.de/servicekontakt-online/service-tan" },
    { name: "MyPartner", url: "https://apps.datev.de/xrm-mypartner/standorte" },
    { name: "PARTNERasp", url: "https://secure11.datev.de/partneraspkundenportal/" }
];

// Einmalige Reparatur: Installationen, deren sections durch die 3.6.0-
// Migration ohne DATEV entstanden sind, bekommen den Bereich nachgereicht.
// Nur EINMAL (Flag) - wer DATEV danach bewusst loescht, behaelt das so.
chrome.storage.local.get(["sections", "fixDatevSection1"], (s) => {
    if (s.fixDatevSection1) {
        return;
    }
    if (Array.isArray(s.sections) && !s.sections.some((sec) => sec && sec.name === "DATEV")) {
        s.sections.push({
            name: "DATEV",
            links: DATEV_FALLBACK_LINKS.map((l) => ({ name: l.name, url: l.url, start: false, privat: false }))
        });
        chrome.storage.local.set({ sections: s.sections, fixDatevSection1: true });
        console.log("klToolbox: DATEV-Bereich nachgereicht (Reparatur 3.7.0)");
    } else {
        chrome.storage.local.set({ fixDatevSection1: true });
    }
});

function migrateSections(force) {
    chrome.storage.local.get(["sections", "quickLinks", "m365Links", "datevLinks"], (s) => {
        if (!force && Array.isArray(s.sections)) {
            return;
        }
        const out = [];
        if (Array.isArray(s.quickLinks) && s.quickLinks.length > 0) {
            out.push({
                name: "Schnellzugriffe",
                links: s.quickLinks.filter((l) => l && l.url).map((l) => ({
                    name: l.name || "", url: l.url, start: l.start !== false, privat: false
                }))
            });
        }
        if (Array.isArray(s.m365Links) && s.m365Links.length > 0) {
            out.push({
                name: "M365 Admin",
                links: s.m365Links.filter((l) => l && l.url).map((l) => ({
                    name: l.name || "", url: l.url, start: false, privat: l.privat !== false
                }))
            });
        }
        // DATEV war bisher ein CODE-Default und stand daher meist NICHT im
        // Storage - ohne Fallback verschwand der Bereich bei der Migration.
        const datevSrc = (Array.isArray(s.datevLinks) && s.datevLinks.length > 0)
            ? s.datevLinks
            : DATEV_FALLBACK_LINKS;
        out.push({
            name: "DATEV",
            links: datevSrc.filter((l) => l && l.url).map((l) => ({
                name: l.name || "", url: l.url, start: false, privat: false
            }))
        });
        chrome.storage.local.set({ sections: out });
        console.log("klToolbox: Popup-Links zu Bereichen migriert (" + out.length + " Bereiche)");
    });
}
migrateSections(false);
chrome.storage.onChanged.addListener((changes, area) => {
    // Alt-Import (Settings-Datei mit quickLinks/m365Links) -> neu konvertieren
    if (area === "local" && (changes.quickLinks || changes.m365Links || changes.datevLinks) && !changes.sections) {
        migrateSections(true);
    }
});

function rebuildMenus() {
    chrome.storage.local.get(Object.assign({}, MODULE_DEFAULTS, { customKiActions: [] }), (mods) => {
        chrome.contextMenus.removeAll(() => {
            if (mods.modKi !== false) {
                chrome.contextMenus.create({
                    id: "ki_parent",
                    title: "KI: Text bearbeiten",
                    contexts: ["selection"]
                });
                for (const [id, action] of Object.entries(ACTIONS)) {
                    chrome.contextMenus.create({
                        id: "ki_" + id,
                        parentId: "ki_parent",
                        title: action.title,
                        contexts: ["selection"]
                    });
                }
                // Eigene Aktionen (Optionen -> KI -> Eigene Aktionen)
                const custom = Array.isArray(mods.customKiActions) ? mods.customKiActions : [];
                custom.forEach((a, i) => {
                    if (a && a.name && a.prompt) {
                        chrome.contextMenus.create({
                            id: "kic_" + i,
                            parentId: "ki_parent",
                            title: a.name,
                            contexts: ["selection"]
                        });
                    }
                });
            }
            if (mods.modClipper !== false) {
                chrome.contextMenus.create({
                    id: "clip_page",
                    title: "✂ Seite als Artikel exportieren (Clipper)",
                    contexts: ["page"]
                });
            }
            if (mods.modSuche !== false) {
                // Markierten Text (z. B. Fehlermeldung) in der DATEV Wissensplattform suchen
                chrome.contextMenus.create({
                    id: "datev_suche",
                    title: "In DATEV Wissensplattform suchen: „%s“",
                    contexts: ["selection"]
                });
                chrome.contextMenus.create({
                    id: "google_suche",
                    title: "In Google suchen: „%s“",
                    contexts: ["selection"]
                });
                chrome.contextMenus.create({
                    id: "innogpt_suche",
                    title: "Mit KI fragen: „%s“",
                    contexts: ["selection"]
                });
            }
        });
    });
}

chrome.runtime.onInstalled.addListener(rebuildMenus);
if (chrome.runtime.onStartup) {
    chrome.runtime.onStartup.addListener(rebuildMenus);
    // Browserstart: Microsoft-Anmeldung gleich still erneuern. Ueber Nacht
    // laeuft das Token ab - ohne das bekaeme der erste Klick im Ticket
    // ("Zuweisen", Termin, Monitoring) den Hinweis "neu anmelden" und muesste
    // auf den Wecker (alle 30 Min.) warten. Ist die Microsoft-Sitzung im
    // Browser weg, bleibt es wie bisher beim Hinweis.
    chrome.runtime.onStartup.addListener(() => {
        m365Voraberneuerung();
    });
}

// Modul-Schalter oder eigene Aktionen geaendert -> Menues sofort anpassen
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.modKi || changes.modSuche || changes.modClipper || changes.customKiActions)) {
        rebuildMenus();
    }
});

// ---------------------------------------------------------------- Clipper
//
// Extrahiert die aktive Seite als bereinigten Artikel (Mozilla Readability,
// im Paket enthalten) - nur auf Nutzeraktion via activeTab, alles lokal.
// Ergebnis (oder Fehler) landet in storage.local, die Vorschau-Seite
// clip.html zeigt es an und bietet die Export-/KI-Funktionen.
async function clipPage(tab) {
    let result = { ok: false, error: "Kein aktiver Tab gefunden." };
    if (tab && tab.id) {
        try {
            const results = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ["readability.js", "clipper-extract.js"]
            });
            result = (results && results[0] && results[0].result)
                ? results[0].result
                : { ok: false, error: "Extraktion lieferte kein Ergebnis." };
        } catch (err) {
            result = { ok: false, error: (err && err.message) ? err.message : String(err) };
        }
    }
    await chrome.storage.local.set({ clipResult: result });
    // Verlauf: erfolgreiche Clips der letzten 30 Tage (max. 100)
    if (result.ok) {
        const s = await new Promise((resolve) => {
            chrome.storage.local.get({ clipHistory: [] }, resolve);
        });
        const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
        const hist = [{ title: result.title, url: result.url, site: result.siteName, ts: Date.now() }]
            .concat((Array.isArray(s.clipHistory) ? s.clipHistory : [])
                .filter((h) => h && h.ts >= cutoff && h.url !== result.url))
            .slice(0, 100);
        await chrome.storage.local.set({ clipHistory: hist });
    }
    await chrome.tabs.create({ url: chrome.runtime.getURL("clip.html") });
}

// ---------------------------------------------------------------- Ticket-Modul (dynamisch)
//
// (Module: icons.js, content-vorlagen.js, content-termin.js, content-extras.js,
//  auslastung-modell.js, content-auslastung.js, slots-modell.js, content-slots.js)
// Das Ticketsystem steht NICHT im Manifest (neutrale Auslieferung, interne
// Hostnamen bleiben unsichtbar). Stattdessen: Die Ticket-URL kommt per
// Settings-Import (linkTemplate), die Optionsseite holt die optionale
// Host-Berechtigung ein, und hier werden die Content-Scripts zur Laufzeit
// fuer genau diesen Origin registriert.

const TICKET_SCRIPT_ID = "kltoolbox-ticket";
const TICKET_MAIN_ID = "kltoolbox-ticket-main";

function ticketOriginFromSettings(items) {
    try {
        return new URL(items.linkTemplate).origin;
    }
    catch (err) {
        return null;
    }
}

async function syncTicketContentScripts() {
    try {
        const items = await new Promise((resolve) => {
            chrome.storage.local.get({ linkTemplate: "" }, resolve);
        });
        const origin = ticketOriginFromSettings(items);
        const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [TICKET_SCRIPT_ID] })
            .catch(() => []);
        if (!origin) {
            if (existing.length > 0) {
                await chrome.scripting.unregisterContentScripts({ ids: [TICKET_SCRIPT_ID] });
                await chrome.scripting.unregisterContentScripts({ ids: [TICKET_MAIN_ID] }).catch(() => null);
            }
            return;
        }
        const match = origin + "/*";
        const granted = await chrome.permissions.contains({ origins: [match] });
        if (!granted) {
            console.warn("klToolbox: Host-Berechtigung fuer " + match +
                " fehlt - in den Optionen (Sicherung) erteilen, dann werden die Ticket-Module aktiv.");
            return;
        }
        const desired = {
            id: TICKET_SCRIPT_ID,
            matches: [match],
            // icons.js zuerst: stellt klIcon/klIconText fuer die Module bereit
            js: ["icons.js", "content-vorlagen.js", "content-termin.js", "content-extras.js", "auslastung-modell.js", "content-auslastung.js", "slots-modell.js", "content-slots.js"],
            css: ["content.css"],
            allFrames: true,
            runAt: "document_idle",
            persistAcrossSessions: true
        };
        if (existing.length > 0) {
            await chrome.scripting.updateContentScripts([desired]);
        } else {
            await chrome.scripting.registerContentScripts([desired]);
        }
        console.log("klToolbox: Ticket-Module registriert fuer " + match);

        // Passiver Datenhook im Seitenkontext (MAIN world, document_start):
        // liest die GraphQL-Antworten mit, die das Ticketsystem selbst laedt.
        // Braucht Chrome >= 102 / Firefox >= 128 - faellt die Registrierung
        // aus, bleibt der DOM-Weg (Kontaktmenue) als Rueckfall.
        const hook = {
            id: TICKET_MAIN_ID,
            matches: [match],
            js: ["content-ticket-main.js"],
            allFrames: true,
            runAt: "document_start",
            world: "MAIN",
            persistAcrossSessions: true
        };
        try {
            const hookExisting = await chrome.scripting.getRegisteredContentScripts({ ids: [TICKET_MAIN_ID] }).catch(() => []);
            if (hookExisting.length > 0) {
                await chrome.scripting.updateContentScripts([hook]);
            } else {
                await chrome.scripting.registerContentScripts([hook]);
            }
            console.log("klToolbox: Ticket-Datenhook (MAIN) registriert fuer " + match);
        } catch (err) {
            console.warn("klToolbox: Ticket-Datenhook nicht registrierbar (Browser zu alt?) - DOM-Weg bleibt:", err);
        }
    }
    catch (err) {
        console.error("klToolbox: Registrierung der Ticket-Module fehlgeschlagen:", err);
    }
}

syncTicketContentScripts();
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.linkTemplate) {
        syncTicketContentScripts();
    }
});
// Vornamensliste fuer die Anrede (vornamen.json im Paket, ~77 KB): erst bei
// Bedarf aus dem Vorlagen-Modul angefordert, hier im Speicher gehalten.
let vornamenCache = null;
async function ladeVornamenDaten() {
    if (!vornamenCache) {
        const res = await fetch(chrome.runtime.getURL("vornamen.json"));
        if (!res.ok) {
            throw new Error("vornamen.json nicht ladbar (HTTP " + res.status + ")");
        }
        const d = await res.json();
        vornamenCache = { w: String(d.w || ""), m: String(d.m || ""), n: String(d.n || "") };
    }
    return vornamenCache;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === "vornamen") {
        ladeVornamenDaten().then(
            (daten) => sendResponse({ ok: true, daten: daten }),
            (err) => sendResponse({ ok: false, error: String(err && err.message || err) })
        );
        return true;
    }
    if (msg && msg.type === "managedDefaultsCheck") {
        // Popup/Optionen geoeffnet: Vorgaben ggf. jetzt uebernehmen
        managedRetryIdx = 0;
        applyManagedDefaults();
        sendResponse({ ok: true });
        return false;
    }
    if (msg && msg.type === "syncTicketScripts") {
        syncTicketContentScripts().then(() => sendResponse({ ok: true }));
        return true;
    }
    if (msg && msg.type === "resetIncognito") {
        // Inkognito-Reset: Die private Sitzung wird nur verworfen, wenn
        // KURZ kein privates Fenster existiert. Also: alle schliessen,
        // dann sofort ein frisches oeffnen - fuer den Nutzer ein "Reset"
        // ohne manuelles Schliessen/Neuoeffnen. Laeuft hier im Background,
        // weil das Popup mit seinem Fenster stirbt.
        (async () => {
            try {
                const wins = await chrome.windows.getAll({});
                for (const w of wins.filter((x) => x.incognito)) {
                    try {
                        await chrome.windows.remove(w.id);
                    } catch (err) {
                        console.warn("klToolbox: Fenster schliessen fehlgeschlagen:", err);
                    }
                }
                await chrome.windows.create({ incognito: true });
                sendResponse({ ok: true });
            } catch (err) {
                console.error("klToolbox: Inkognito-Reset fehlgeschlagen:", err);
                sendResponse({ ok: false, error: String(err) });
            }
        })();
        return true;
    }
    return false;
});

// ---------------------------------------------------------------- Auto-Backup
//
// Taegliche Sicherung der Konfiguration (ohne volatile Daten wie Chat-
// Verlauf/Statistik) - 30 Tage / max. 30 Staende, Wiederherstellung in
// den Optionen unter Sicherung.
// Anmeldung (Tokens), Termin-Kennungen und Zwischenstaende gehoeren nicht
// hinein: ein alter Stand wuerde beim Wiederherstellen die gueltige Anmeldung
// und die Zuordnung neuerer Termine ueberschreiben.
// MUSS mit BACKUP_EXCLUDE in options.js uebereinstimmen (dev/Test-Module.js).
const BACKUP_EXCLUDE = ["configBackups", "kiUsage", "chatHistory", "chatConversations", "chatCurrentId", "clipResult", "clipHistory", "managedDefaultsApplied", "fixDatevSection1",
    "m365Auth", "m365Termine", "m365Slots", "m365KollegenCache", "m365LetzterFehler", "kltDiag", "faviconMerk", "faviconQuelle", "neuSeit"];

// Nie aus einer fremden Quelle uebernehmen (Datei, Richtlinie) und nie
// exportieren: alles aus BACKUP_EXCLUDE, dazu persoenliche Listen und die
// Zustimmung zur KI-Uebertragung, die jeder selbst geben muss.
const NIE_TEILEN = BACKUP_EXCLUDE.concat(["duKontakte", "buchungslinks", "m365KollegenAusgeblendet", "kiConsent"]);

function autoBackup() {
    chrome.storage.local.get(null, (all) => {
        const backups = Array.isArray(all.configBackups) ? all.configBackups : [];
        // Staende von vor 3.71.0 enthielten auch Tokens: nachtraeglich entfernen
        let bereinigt = false;
        for (const b of backups) {
            for (const k of BACKUP_EXCLUDE) {
                if (b && b.data && Object.prototype.hasOwnProperty.call(b.data, k)) {
                    delete b.data[k];
                    bereinigt = true;
                }
            }
        }
        const speichere = (liste, meldung) => {
            chrome.storage.local.set({ configBackups: liste }, () => {
                if (chrome.runtime.lastError) {
                    console.error("klToolbox: Konfigurations-Backup nicht gespeichert:", chrome.runtime.lastError.message);
                    return;
                }
                console.log(meldung);
            });
        };
        const lastTs = backups.length > 0 ? backups[0].ts : 0;
        if (Date.now() - lastTs < 24 * 3600 * 1000) {
            if (bereinigt) {
                speichere(backups, "klToolbox: Anmeldedaten aus den Sicherungen entfernt");
            }
            return;
        }
        const snap = {};
        for (const [k, v] of Object.entries(all)) {
            if (!BACKUP_EXCLUDE.includes(k)) {
                snap[k] = v;
            }
        }
        if (Object.keys(snap).length === 0) {
            return;
        }
        const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
        const next = [{ ts: Date.now(), data: snap }]
            .concat(backups.filter((b) => b && b.ts >= cutoff))
            .slice(0, 30);
        speichere(next, "klToolbox: Konfigurations-Backup erstellt (" + next.length + " Stände vorgehalten)");
    });
}
autoBackup();

// ---------------------------------------------------------------- Seitenleiste (optional)
//
// Option "Seitenleiste statt Popup" (Chromium): Klick aufs Toolbar-Icon
// oeffnet dann das dauerhafte Side Panel; dafuer muss das Action-Popup
// geleert werden (Popup haette sonst Vorrang). Firefox nutzt stattdessen
// sidebar_action (Menue -> Ansicht -> Sidebar), unabhaengig von der Option.

function applySidebarMode() {
    // Alias statt chrome.sidePanel.<fn>: Firefox kennt die API nicht (dort
    // uebernimmt sidebar_action), und der AMO-Linter flaggt den direkten
    // Aufruf - der Guard macht den Codepfad in Firefox ohnehin tot.
    const panelApi = chrome.sidePanel;
    if (!panelApi || typeof panelApi.setPanelBehavior !== "function") {
        return; // Firefox bzw. aeltere Chromium-Version
    }
    chrome.storage.local.get({ sidebarMode: false }, (s) => {
        const enable = s.sidebarMode === true;
        panelApi.setPanelBehavior({ openPanelOnActionClick: enable })
            .catch((err) => console.warn("klToolbox: sidePanel-Verhalten nicht setzbar:", err));
        chrome.action.setPopup({ popup: enable ? "" : "popup.html" });
    });
}

applySidebarMode();
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.sidebarMode) {
        applySidebarMode();
    }
});

// ---------------------------------------------------------------- Branding: Toolbar-Icon
//
// Das Manifest-Icon ist neutral (kT). Ist per Settings-Import ein brandIcon
// (Data-URL) hinterlegt, wird das Toolbar-Icon zur Laufzeit ersetzt. Der
// Browser merkt sich setIcon nicht ueber Neustarts - deshalb laeuft das hier
// bei jedem Start des Service Workers erneut.

function applyBrandActionIcon() {
    chrome.storage.local.get({ brandIcon: "" }, async (items) => {
        try {
            if (!items.brandIcon) {
                // Zurueck auf das neutrale Paket-Icon (z. B. nach Reset)
                await chrome.action.setIcon({
                    path: { 16: "icon16.png", 32: "icon32.png", 48: "icon48.png", 128: "icon128.png" }
                });
                return;
            }
            const blob = await (await fetch(items.brandIcon)).blob();
            const bmp = await createImageBitmap(blob);
            const imageData = {};
            for (const size of [16, 32, 48, 128]) {
                const canvas = new OffscreenCanvas(size, size);
                const ctx = canvas.getContext("2d");
                ctx.clearRect(0, 0, size, size);
                ctx.drawImage(bmp, 0, 0, size, size);
                imageData[size] = ctx.getImageData(0, 0, size, size);
            }
            await chrome.action.setIcon({ imageData: imageData });
        }
        catch (err) {
            console.warn("klToolbox: Toolbar-Icon konnte nicht gesetzt werden:", err);
        }
    });
}

applyBrandActionIcon();
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.brandIcon) {
        applyBrandActionIcon();
    }
});

// ---------------------------------------------------------------- Managed Storage (GPO)
//
// Administratoren koennen per Richtlinie den Schluessel "defaultsJson"
// setzen (Chromium: 3rdparty-Extension-Policy, Firefox: 3rdparty-Policy;
// siehe gpo/ im Repo). Inhalt: JSON im Format der Defaults-JSON (interne Verteilung)
// (komplette Datei oder nur das settings-Objekt). Die Vorgaben werden in
// storage.local uebernommen, sobald sich der Richtlinienwert aendert -
// danach darf der Benutzer weiter anpassen, bis der Admin eine neue
// Version der Vorgaben verteilt (Verhalten wie der Settings-Import).

// Beim allerersten Start nach einer Richtlinien-Installation liefert
// storage.managed oft noch NICHTS - der Browser laedt die 3rdparty-Richtlinie
// fuer die frisch registrierte Erweiterung erst kurz danach, und ein
// onChanged("managed") kommt dafuer nicht zuverlaessig. Folge (Praxis
// 2026-09-09): Popup zeigt neutrale Defaults, bis der Hintergrund-Dienst das
// naechste Mal startet. Deshalb: bei leerem Ergebnis gestaffelt nachfragen,
// und Popup/Optionen stossen die Pruefung beim Oeffnen zusaetzlich an.
const MANAGED_RETRY_MS = [2000, 8000, 30000, 120000];
let managedRetryIdx = 0;

function applyManagedDefaults() {
    if (!chrome.storage.managed) {
        return;
    }
    chrome.storage.managed.get(null, (items) => {
        // Firefox wirft hier einen Fehler, wenn keine Richtlinie existiert
        if (chrome.runtime.lastError) {
            return;
        }
        const raw = items && items.defaultsJson;
        if (!raw || typeof raw !== "string") {
            if (managedRetryIdx < MANAGED_RETRY_MS.length) {
                setTimeout(applyManagedDefaults, MANAGED_RETRY_MS[managedRetryIdx++]);
            }
            return;
        }
        managedRetryIdx = MANAGED_RETRY_MS.length;
        let parsed = null;
        try {
            parsed = JSON.parse(raw);
        } catch (err) {
            console.error("[Toolbox] GPO-defaultsJson ist kein gueltiges JSON:", err);
            return;
        }
        const settings = (parsed && typeof parsed === "object" && parsed.settings && typeof parsed.settings === "object")
            ? parsed.settings
            : parsed;
        if (!settings || typeof settings !== "object") {
            return;
        }
        chrome.storage.local.get({ managedDefaultsApplied: "" }, (st) => {
            if (st.managedDefaultsApplied === raw) {
                return; // dieser Richtlinien-Stand wurde schon uebernommen
            }
            const update = Object.assign({}, settings);
            for (const k of NIE_TEILEN) {
                delete update[k];
            }
            update.managedDefaultsApplied = raw;
            chrome.storage.local.set(update, () => {
                if (chrome.runtime.lastError) {
                    console.error("[Toolbox] GPO-Vorgaben nicht gespeichert:", chrome.runtime.lastError.message);
                    return;
                }
                console.log("[Toolbox] GPO-Vorgaben uebernommen (" + Object.keys(settings).length + " Schluessel)");
            });
        });
    });
}

applyManagedDefaults();
chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "managed") {
        applyManagedDefaults();
    }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    // Clipper: aktive Seite als Artikel exportieren
    if (info.menuItemId === "clip_page") {
        clipPage(tab);
        return;
    }
    // DATEV-Suche: markierten Text an die Wissensplattform uebergeben
    if (info.menuItemId === "datev_suche") {
        const term = (info.selectionText || "").replace(/\s+/g, " ").trim().slice(0, 255);
        if (!term) {
            return;
        }
        chrome.storage.local.get({ datevSearchTemplate: DATEV_SEARCH_DEFAULT }, (items) => {
            const tpl = items.datevSearchTemplate || DATEV_SEARCH_DEFAULT;
            chrome.tabs.create({ url: tpl.replace(/%SUCHE%/g, encodeURIComponent(term)) });
        });
        return;
    }

    // Google-Suche mit markiertem Text
    if (info.menuItemId === "google_suche") {
        const term = (info.selectionText || "").replace(/\s+/g, " ").trim();
        if (term) {
            chrome.tabs.create({ url: "https://www.google.com/search?q=" + encodeURIComponent(term) });
        }
        return;
    }

    // "Mit KI fragen": Frage im eigenen KI-Chat mit dem konfigurierten
    // Anbieter stellen, wird automatisch gesendet.
    if (info.menuItemId === "innogpt_suche") {
        const term = (info.selectionText || "").replace(/\s+/g, " ").trim();
        if (term) {
            chrome.tabs.create({
                url: chrome.runtime.getURL("chat.html") + "?q=" + encodeURIComponent(term)
            });
        }
        return;
    }

    // Anweisung ermitteln: eingebaute Aktion (ki_*) oder eigene (kic_<index>)
    let instruction = null;
    if (String(info.menuItemId).startsWith("kic_")) {
        const idx = parseInt(String(info.menuItemId).slice(4), 10);
        const stored = await new Promise((resolve) => {
            chrome.storage.local.get({ customKiActions: [] }, (s) => resolve(s.customKiActions));
        });
        if (Array.isArray(stored) && stored[idx] && stored[idx].prompt) {
            instruction = stored[idx].prompt;
        }
    } else {
        const action = ACTIONS[String(info.menuItemId).replace(/^ki_/, "")];
        if (action) {
            instruction = action.instruction;
        }
    }
    if (!instruction || !tab || !tab.id) {
        return;
    }

    try {
        // Selektion direkt aus der Seite holen (info.selectionText verliert Zeilenumbrüche)
        const selection = await getSelectionFromPage(tab.id);
        const text = (selection && selection.trim().length > 0) ? selection : (info.selectionText || "");

        if (!text || text.trim().length === 0) {
            await showToast(tab.id, "Kein Text markiert.", true);
            return;
        }
        if (text.length > 50000) {
            await showToast(tab.id, "Markierter Text ist zu lang (max. 50.000 Zeichen).", true);
            return;
        }

        await showToast(tab.id, "KI formuliert um…", false);

        const settings = await getSettings();
        const result = await callProvider(settings, instruction, text);

        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: replaceSelectionInPage,
            args: [result, text]
        });
    } catch (err) {
        const msg = (err && err.message) ? err.message : String(err);
        try {
            await showToast(tab.id, "Fehler: " + msg, true);
        } catch (e) {
            console.error("Toast fehlgeschlagen:", e);
        }
        console.error("KI Text-Umformulierer:", err);
    }
});

// ---------------------------------------------------------------- KI-Chat (chat.html)

const CHAT_SYSTEM =
    "Du bist ein hilfreicher KI-Assistent. " +
    "Antworte auf Deutsch, präzise und praxisnah.";

function buildChatSystem(settings) {
    const kontext = (settings.kiKontext || "").trim();
    return kontext ? CHAT_SYSTEM + "\n\nKontext: " + kontext : CHAT_SYSTEM;
}

async function chatProvider(settings, messages, systemOverride) {
    requireConsent(settings);
    let system = systemOverride || buildChatSystem(settings);
    if (!systemOverride && settings.provider === "innogpt") {
        // Laut InnoGPT-Doku wird die Websuche per Prompt aktiviert
        system += "\nNutze bei Bedarf die Websuche für aktuelle Informationen.";
    }

    if (settings.provider === "azure") {
        return azureChat(settings, system, messages);
    }

    // OpenAI-kompatibel (DeutschlandGPT / InnoGPT)
    const isInno = settings.provider === "innogpt";
    const apiKey = isInno ? settings.innogptApiKey : settings.dgptApiKey;
    if (!apiKey) {
        throw new Error("Kein " + (isInno ? "InnoGPT" : "DeutschlandGPT") + " API-Key hinterlegt (Optionen).");
    }
    const baseUrl = isInno ? INNOGPT_BASE_URL : dgptBaseUrl(settings);
    const model = isInno
        ? (settings.innogptModel || DEFAULTS.innogptModel)
        : (settings.dgptModel || DEFAULTS.dgptModel);

    const res = await fetch(baseUrl + "/chat/completions", {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "authorization": "Bearer " + apiKey
        },
        body: JSON.stringify({
            model: model,
            messages: [{ role: "system", content: system }].concat(messages)
        })
    });
    if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error((isInno ? "InnoGPT" : "DeutschlandGPT") + " API " + res.status + ": " + shorten(body));
    }
    const data = await res.json();
    if (data.usage) {
        recordUsage(isInno ? "innogpt" : "dgpt", data.usage.prompt_tokens, data.usage.completion_tokens, model);
    }
    const out = data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : "";
    if (!out) {
        throw new Error("Leere Antwort von der API.");
    }
    return out.trim();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // KI-Antwortentwurf: Ticketverlauf rein, E-Mail-Entwurf raus.
    // Anrede/Grussformel macht das Content-Script bzw. die Signatur im Feld.
    if (msg && msg.type === "kiDraft" && typeof msg.history === "string") {
        (async () => {
            try {
                const settings = await getSettings();
                const kontext = (settings.kiKontext || "").trim();
                let system =
                    "Du bist Assistent für Kundenservice-E-Mails eines IT-Dienstleisters. " +
                    "Verfasse aus dem gegebenen Ticketverlauf einen Antwortentwurf an den Kunden: " +
                    "deutsch, freundlich, professionell, präzise, keine Floskeln. " +
                    "Gehe auf den letzten offenen Punkt ein; erfinde keine Fakten oder Zusagen. " +
                    "Gib AUSSCHLIESSLICH den E-Mail-Text zurück - OHNE Anrede am Anfang und " +
                    "OHNE Grußformel/Signatur am Ende (beides wird automatisch ergänzt). " +
                    "Keine Markdown-Formatierung.";
                if (msg.du === true) {
                    system += " Der Absender ist mit dem Empfänger per Du: Sprich ihn durchgehend mit „du“ an, nicht mit „Sie“.";
                }
                if (kontext) {
                    system += "\n\nKontext zum Absender: " + kontext;
                }
                const text = await chatProvider(settings, [{
                    role: "user",
                    content: "Ticketverlauf (Reihenfolge wie im Ticket angezeigt):\n\n" + msg.history +
                        "\n\nBitte verfasse jetzt den Antwortentwurf an den Kunden."
                }], system);
                sendResponse({ ok: true, text: text });
            } catch (err) {
                sendResponse({ ok: false, error: (err && err.message) ? err.message : String(err) });
            }
        })();
        return true;
    }
    // Clipper aus dem Popup ausloesen
    if (msg && msg.type === "clipPage") {
        (async () => {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            await clipPage(tabs && tabs[0] ? tabs[0] : null);
            sendResponse({ ok: true });
        })();
        return true;
    }
    // KI-Transformation fuer den Clipper: zusammenfassen oder uebersetzen
    if (msg && msg.type === "kiTransform" && typeof msg.text === "string") {
        (async () => {
            try {
                const settings = await getSettings();
                const lang = msg.lang === "en" ? "Englisch" : "Deutsch";
                let system;
                if (msg.task === "translate") {
                    system = "Du bist ein professioneller Übersetzer. Übersetze den folgenden Text vollständig nach " + lang + ". " +
                        "Behalte Absatzstruktur und Aufzählungen bei. Gib AUSSCHLIESSLICH die Übersetzung zurück, ohne Kommentare.";
                } else {
                    system = "Fasse den folgenden Artikel auf " + lang + " zusammen: zuerst 3-6 Kernpunkte als Aufzählung (- ), " +
                        "danach ein kurzer Absatz mit Einordnung/Fazit. Erfinde nichts hinzu. Gib nur die Zusammenfassung zurück.";
                }
                const text = await chatProvider(settings, [{
                    role: "user",
                    content: String(msg.text).slice(0, 24000)
                }], system);
                sendResponse({ ok: true, text: text });
            } catch (err) {
                sendResponse({ ok: false, error: (err && err.message) ? err.message : String(err) });
            }
        })();
        return true;
    }
    if (msg && msg.type === "kiChat" && Array.isArray(msg.messages)) {
        (async () => {
            try {
                const settings = await getSettings();
                // Provider-Override (z. B. Kontextmenue "In InnoGPT fragen")
                if (msg.provider === "dgpt" || msg.provider === "innogpt") {
                    settings.provider = msg.provider;
                }
                const text = await chatProvider(settings, msg.messages);
                sendResponse({ ok: true, text: text, provider: settings.provider });
            } catch (err) {
                sendResponse({ ok: false, error: (err && err.message) ? err.message : String(err) });
            }
        })();
        return true; // asynchrone Antwort
    }
    return false;
});

// ---------------------------------------------------------------- Einstellungen

function getSettings() {
    return new Promise((resolve) => {
        chrome.storage.local.get(DEFAULTS, (items) => resolve(items));
    });
}

// ---------------------------------------------------------------- API-Aufrufe

async function callProvider(settings, instruction, text) {
    requireConsent(settings);
    if (settings.provider === "azure") {
        return azureChat(settings, buildSystemPrompt(settings), [
            { role: "user", content: "Aufgabe: " + instruction + "\n\nText:\n" + text }
        ]);
    }
    if (settings.provider === "innogpt") {
        if (!settings.innogptApiKey) {
            throw new Error("Kein InnoGPT API-Key hinterlegt (Erweiterungs-Optionen öffnen).");
        }
        return callOpenAICompatible({
            baseUrl: INNOGPT_BASE_URL,
            apiKey: settings.innogptApiKey,
            model: settings.innogptModel || DEFAULTS.innogptModel,
            label: "InnoGPT",
            provider: "innogpt",
            system: buildSystemPrompt(settings)
        }, instruction, text);
    }
    // Standard: DeutschlandGPT (auch fuer noch nicht migrierte Alt-Werte)
    if (!settings.dgptApiKey) {
        throw new Error("Kein DeutschlandGPT API-Key hinterlegt (Erweiterungs-Optionen öffnen).");
    }
    return callOpenAICompatible({
        baseUrl: dgptBaseUrl(settings),
        apiKey: settings.dgptApiKey,
        model: settings.dgptModel || DEFAULTS.dgptModel,
        label: "DeutschlandGPT",
        provider: "dgpt",
        system: buildSystemPrompt(settings)
    }, instruction, text);
}

// Gemeinsamer Aufruf fuer alle OpenAI-kompatiblen Endpunkte (DeutschlandGPT, InnoGPT)
async function callOpenAICompatible(cfg, instruction, text) {
    const res = await fetch(cfg.baseUrl + "/chat/completions", {
        method: "POST",
        headers: {
            "content-type": "application/json",
            "authorization": "Bearer " + cfg.apiKey
        },
        body: JSON.stringify({
            model: cfg.model,
            messages: [
                { role: "system", content: cfg.system || SYSTEM_PROMPT },
                { role: "user", content: "Aufgabe: " + instruction + "\n\nText:\n" + text }
            ]
        })
    });

    if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(cfg.label + " API " + res.status + ": " + shorten(body));
    }

    const data = await res.json();
    if (data.usage) {
        recordUsage(cfg.provider || "dgpt", data.usage.prompt_tokens, data.usage.completion_tokens, cfg.model);
    }
    const out = data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content
        : "";
    if (!out) {
        throw new Error("Leere Antwort von der " + cfg.label + " API.");
    }
    return out.trim();
}

function shorten(s) {
    return s && s.length > 300 ? s.slice(0, 300) + "…" : s;
}

// ---------------------------------------------------------------- Seiten-Injection

async function getSelectionFromPage(tabId) {
    const results = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
            const el = document.activeElement;
            if (el && (el.tagName === "TEXTAREA" || el.tagName === "INPUT")) {
                const start = el.selectionStart, end = el.selectionEnd;
                if (typeof start === "number" && typeof end === "number" && start !== end) {
                    return el.value.substring(start, end);
                }
            }
            const sel = window.getSelection();
            return sel ? sel.toString() : "";
        }
    });
    return results && results[0] ? results[0].result : "";
}

async function showToast(tabId, message, isError) {
    await chrome.scripting.executeScript({
        target: { tabId },
        func: (msg, error) => {
            let toast = document.getElementById("__ki_rewrite_toast");
            if (!toast) {
                toast = document.createElement("div");
                toast.id = "__ki_rewrite_toast";
                toast.style.cssText =
                    "position:fixed;bottom:20px;right:20px;z-index:2147483647;" +
                    "padding:10px 16px;border-radius:8px;font:13px/1.4 system-ui,sans-serif;" +
                    "box-shadow:0 4px 16px rgba(0,0,0,.25);max-width:360px;color:#fff;";
                document.documentElement.appendChild(toast);
            }
            toast.style.background = error ? "#b3261e" : "#1a1a2e";
            toast.textContent = msg;
            clearTimeout(toast.__hideTimer);
            toast.__hideTimer = setTimeout(() => toast.remove(), error ? 8000 : 30000);
        },
        args: [message, !!isError]
    });
}

// Wird als Funktion in die Seite injiziert - muss vollständig self-contained sein.
// Ersetzt nur, wenn noch derselbe Text markiert ist: waehrend die KI arbeitet,
// kann laengst etwas anderes markiert sein - dann erscheint das Ergebnis im Overlay.
function replaceSelectionInPage(newText, altText) {
    const gleich = (s) => String(s).replace(/\s+/g, " ").trim() === String(altText).replace(/\s+/g, " ").trim();
    const toast = document.getElementById("__ki_rewrite_toast");
    if (toast) {
        toast.remove();
    }

    // Fall 1: Input / Textarea
    const el = document.activeElement;
    if (el && (el.tagName === "TEXTAREA" ||
        (el.tagName === "INPUT" && /^(text|search|url|tel|email)$/i.test(el.type)))) {
        const start = el.selectionStart, end = el.selectionEnd;
        if (typeof start === "number" && typeof end === "number" && start !== end && gleich(el.value.substring(start, end))) {
            el.setRangeText(newText, start, end, "end");
            el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return;
        }
    }

    // Fall 2: contenteditable (Outlook Web, Teams, Gmail, ...)
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && !sel.isCollapsed && gleich(sel.toString())) {
        const range = sel.getRangeAt(0);
        const container = range.commonAncestorContainer;
        const host = (container.nodeType === Node.ELEMENT_NODE ? container : container.parentElement);
        const editable = host ? host.closest('[contenteditable="true"], [contenteditable=""]') : null;
        if (editable) {
            range.deleteContents();
            const lines = newText.split("\n");
            const frag = document.createDocumentFragment();
            lines.forEach((line, i) => {
                if (i > 0) {
                    frag.appendChild(document.createElement("br"));
                }
                frag.appendChild(document.createTextNode(line));
            });
            range.insertNode(frag);
            sel.collapseToEnd();
            editable.dispatchEvent(new InputEvent("input", { bubbles: true }));
            return;
        }
    }

    // Fall 3: nicht editierbarer Text -> Overlay mit Kopieren-Button
    const old = document.getElementById("__ki_rewrite_overlay");
    if (old) {
        old.remove();
    }
    const box = document.createElement("div");
    box.id = "__ki_rewrite_overlay";
    box.style.cssText =
        "position:fixed;bottom:20px;right:20px;z-index:2147483647;width:420px;max-width:90vw;" +
        "background:#1a1a2e;color:#fff;border-radius:10px;box-shadow:0 8px 32px rgba(0,0,0,.35);" +
        "font:13px/1.5 system-ui,sans-serif;padding:14px;";

    const label = document.createElement("div");
    label.textContent = "Umformulierter Text:";
    label.style.cssText = "font-weight:600;margin-bottom:8px;";

    const content = document.createElement("div");
    content.textContent = newText;
    content.style.cssText =
        "white-space:pre-wrap;max-height:40vh;overflow:auto;background:rgba(255,255,255,.08);" +
        "border-radius:6px;padding:10px;user-select:text;";

    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;gap:8px;margin-top:10px;justify-content:flex-end;";

    const copyBtn = document.createElement("button");
    copyBtn.textContent = "Kopieren";
    copyBtn.style.cssText =
        "background:#4f6ef7;border:0;color:#fff;padding:6px 14px;border-radius:6px;cursor:pointer;font:inherit;";
    copyBtn.addEventListener("click", () => {
        navigator.clipboard.writeText(newText).then(() => {
            copyBtn.textContent = "Kopiert ✓";
            setTimeout(() => box.remove(), 1200);
        }).catch(() => {
            copyBtn.textContent = "Fehler beim Kopieren";
        });
    });

    const closeBtn = document.createElement("button");
    closeBtn.textContent = "Schließen";
    closeBtn.style.cssText =
        "background:transparent;border:1px solid rgba(255,255,255,.4);color:#fff;" +
        "padding:6px 14px;border-radius:6px;cursor:pointer;font:inherit;";
    closeBtn.addEventListener("click", () => box.remove());

    bar.appendChild(copyBtn);
    bar.appendChild(closeBtn);
    box.appendChild(label);
    box.appendChild(content);
    box.appendChild(bar);
    document.documentElement.appendChild(box);
}

// ---------------------------------------------------------------- Omnibox
//
// Adressleiste als "immer sichtbares" Suchfeld: Stichwort "kl", Leertaste,
// dann Nummer oder Suchbegriff. Ein echtes Eingabefeld in der Browserleiste
// duerfen Erweiterungen nicht anlegen - die Omnibox ist der naechstliegende
// Ersatz und braucht KEINE zusaetzliche Berechtigung (nur den Manifest-
// Schluessel "omnibox"). Die Erkennung entspricht dem Suchfeld im Popup
// (siehe classifyQuery in popup.js): 5 Ziffern = Kunde, 6 = Ticket,
// 7 = DATEV-Dokument, sonst Freitext - nur bei vorhandener Link-Vorlage.

const OMNI_DEFAULTS = {
    linkTemplate: "",
    kundenLinkTemplate: "",
    datevSearchTemplate: DATEV_SEARCH_DEFAULT,
    datevDocTemplate: DATEV_DOC_DEFAULT,
    defaultSearch: "datev"
};

const OMNI_TARGET_LABEL = {
    datev: "Wissensdatenbank",
    google: "Google",
    innogpt: "KI-Chat"
};

if (chrome.omnibox) {
    // Einstellungen gepuffert halten: onInputChanged muss synchron
    // antworten, ein Storage-Read pro Tastendruck waere zu langsam.
    let omni = Object.assign({}, OMNI_DEFAULTS);
    chrome.storage.local.get(OMNI_DEFAULTS, (items) => { omni = items; });
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") {
            return;
        }
        for (const k of Object.keys(OMNI_DEFAULTS)) {
            if (changes[k]) {
                omni[k] = changes[k].newValue;
            }
        }
    });

    // Chrome interpretiert die Beschreibung als XML-Fragment
    const omniEscape = (s) => String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");

    const omniClassify = (t) => {
        // GENAU 7 Ziffern = Dokumentnummer der DATEV Wissensplattform
        // (Ticket = genau 6 Ziffern, Kunde = genau 5)
        if (/^\d{7}$/.test(t) && omni.datevDocTemplate) {
            return "datevdoc";
        }
        if (/^\d{6}$/.test(t) && omni.linkTemplate) {
            return "ticket";
        }
        if (/^\d{5}$/.test(t) && omni.kundenLinkTemplate) {
            return "kunde";
        }
        return "web";
    };

    chrome.omnibox.setDefaultSuggestion({
        description: "klToolbox – Nummer oder Suchbegriff eingeben"
    });

    chrome.omnibox.onInputChanged.addListener((text, suggest) => {
        const t = (text || "").trim();
        if (!t) {
            chrome.omnibox.setDefaultSuggestion({
                description: "klToolbox – Nummer oder Suchbegriff eingeben"
            });
            suggest([]);
            return;
        }
        const esc = omniEscape(t);
        const mode = omniClassify(t);
        if (mode === "ticket") {
            chrome.omnibox.setDefaultSuggestion({ description: "Ticket " + esc + " öffnen" });
            suggest([]);
            return;
        }
        if (mode === "kunde") {
            chrome.omnibox.setDefaultSuggestion({ description: "Kunde " + esc + " öffnen" });
            suggest([]);
            return;
        }
        if (mode === "datevdoc") {
            chrome.omnibox.setDefaultSuggestion({ description: "DATEV-Dokument " + esc + " öffnen" });
            suggest([]);
            return;
        }
        const std = OMNI_TARGET_LABEL[omni.defaultSearch] || OMNI_TARGET_LABEL.datev;
        chrome.omnibox.setDefaultSuggestion({ description: std + ": " + esc });
        // Die uebrigen Ziele als waehlbare Vorschlaege darunter
        const alt = [];
        for (const key of ["datev", "google", "innogpt"]) {
            if (key === omni.defaultSearch) {
                continue;
            }
            alt.push({
                content: key + " " + t,
                description: OMNI_TARGET_LABEL[key] + ": " + esc
            });
        }
        suggest(alt);
    });

    chrome.omnibox.onInputEntered.addListener((text) => {
        const raw = (text || "").trim();
        if (!raw) {
            return;
        }
        // Vorschlaege liefern "<ziel> <begriff>" zurueck
        const m = /^(datev|google|innogpt)\s+(.+)$/.exec(raw);
        if (m) {
            omniOpen(m[1], m[2].trim());
            return;
        }
        const mode = omniClassify(raw);
        if (mode === "datevdoc") {
            chrome.tabs.create({
                url: (omni.datevDocTemplate || DATEV_DOC_DEFAULT).replace(/%DOKNR%/g, encodeURIComponent(raw))
            });
            return;
        }
        if (mode === "ticket") {
            chrome.tabs.create({ url: omni.linkTemplate.replace(/%TICKETNR%/g, raw) });
            return;
        }
        if (mode === "kunde") {
            chrome.tabs.create({ url: omni.kundenLinkTemplate.replace(/%KDNR%/g, raw) });
            return;
        }
        omniOpen(omni.defaultSearch, raw);
    });

    function omniOpen(target, term) {
        if (target === "google") {
            chrome.tabs.create({ url: "https://www.google.com/search?q=" + encodeURIComponent(term) });
            return;
        }
        if (target === "innogpt") {
            chrome.tabs.create({
                url: chrome.runtime.getURL("chat.html") + "?q=" + encodeURIComponent(term)
            });
            return;
        }
        const tpl = omni.datevSearchTemplate || DATEV_SEARCH_DEFAULT;
        chrome.tabs.create({ url: tpl.replace(/%SUCHE%/g, encodeURIComponent(term)) });
    }
}

// ---------------------------------------------------------------- Microsoft 365 (Graph)
// Termin direkt in den EIGENEN Outlook-Kalender des angemeldeten Benutzers:
// OAuth2 Auth-Code + PKCE ueber identity.launchWebAuthFlow (nutzt die
// bestehende Browser-Anmeldung bei Microsoft), Tokens in storage.local.
// Delegierte Berechtigung Calendars.ReadWrite = nur der Kalender des
// jeweils angemeldeten Kontos - kein Zugriff auf fremde Kalender.
// Die App-Registrierung (Tenant + Client-ID) kommt per Settings-Import;
// Plattformtyp muss "Single-Page Application" sein, weil der Browser beim
// Token-Abruf einen Origin-Header mitsendet (Entra verlangt dann SPA).
// SPA-Refresh-Tokens laufen nach 24 h ab - danach stille Neuanmeldung
// (prompt=none) ueber die Browser-Sitzung, erst zuletzt interaktiv.

// Calendars.ReadWrite.Shared: Termine in Kalendern anlegen/lesen, die dem
// Nutzer freigegeben wurden (Techniker-Kalender) - nicht mehr.
const M365_SCOPES = "openid profile offline_access https://graph.microsoft.com/Calendars.ReadWrite https://graph.microsoft.com/Calendars.ReadWrite.Shared";
// Optional (Optionen -> "Kollegen aus dem Verzeichnis"): Nutzerliste des
// Tenants lesen, um alle Kollegen-Kalender pruefen zu koennen. Nur anfordern,
// wenn im Tenant konsentiert - sonst scheitert jede Token-Erneuerung.
const M365_SCOPE_VERZEICHNIS = "https://graph.microsoft.com/User.ReadBasic.All";
// Optional (Optionen -> "Terminbestaetigung direkt senden"): Mail im Namen
// des Nutzers verschicken (Terminbestaetigung an den Ansprechpartner).
const M365_SCOPE_MAIL = "https://graph.microsoft.com/Mail.Send";

async function m365Scopes() {
    const s = await m365Storage({ m365VerzeichnisScope: false, m365MailScope: false });
    return M365_SCOPES +
        (s.m365VerzeichnisScope === true ? " " + M365_SCOPE_VERZEICHNIS : "") +
        (s.m365MailScope === true ? " " + M365_SCOPE_MAIL : "");
}

// Pfadpraefix: eigener Kalender oder (freigegebener) Kalender eines Kollegen
function m365UserPath(owner) {
    const o = String(owner || "").trim();
    if (!o) {
        return "/me";
    }
    if (!/^[^\s@\/]+@[^\s@\/]+\.[^\s@\/]+$/.test(o)) {
        throw new Error("Ungültige Kalender-Adresse: " + o);
    }
    return "/users/" + encodeURIComponent(o);
}
const M365_ORIGINS = ["https://login.microsoftonline.com/*", "https://graph.microsoft.com/*"];

function m365Storage(keys) {
    return new Promise((resolve) => chrome.storage.local.get(keys, resolve));
}

function m365StorageSet(obj) {
    return new Promise((resolve) => chrome.storage.local.set(obj, resolve));
}

// Letzter Grund, warum die Erneuerung nicht klappte - erscheint im Status
// der Optionen. Enthaelt nur die Fehlermeldung von Microsoft, keine Tokens.
async function m365MerkeFehler(text) {
    await m365StorageSet({
        m365LetzterFehler: text ? { text: String(text).slice(0, 300), zeit: new Date().toISOString() } : null
    });
    if (text) {
        diagMerke("Microsoft 365", text);
    }
}

function m365RedirectUrl() {
    if (!chrome.identity || typeof chrome.identity.getRedirectURL !== "function") {
        return "";
    }
    return chrome.identity.getRedirectURL();
}

async function m365Config() {
    const s = await m365Storage({ m365Tenant: "", m365ClientId: "" });
    return {
        tenant: String(s.m365Tenant || "").trim(),
        clientId: String(s.m365ClientId || "").trim()
    };
}

function b64url(bytes) {
    let bin = "";
    for (const b of new Uint8Array(bytes)) {
        bin += String.fromCharCode(b);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function m365Pkce() {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    return { verifier: verifier, challenge: b64url(digest) };
}

// identity.launchWebAuthFlow: Chrome per Callback, Firefox liefert ein
// Promise - beides abgedeckt.
function m365LaunchAuth(url, interactive) {
    return new Promise((resolve, reject) => {
        if (!chrome.identity || typeof chrome.identity.launchWebAuthFlow !== "function") {
            reject(new Error("Die identity-API steht in diesem Browser nicht zur Verfügung."));
            return;
        }
        if (interactive !== true) {
            // Die stille Anmeldung hat kein eigenes Zeitlimit. Bleibt sie
            // haengen, bekaeme jede wartende Abfrage (Monitoring, Kalender)
            // nie eine Antwort - nach 20 s gilt sie als gescheitert.
            setTimeout(() => reject(new Error("Stille Anmeldung ohne Antwort (Zeitlimit 20 s).")), 20000);
        }
        try {
            const ret = chrome.identity.launchWebAuthFlow({ url: url, interactive: interactive === true }, (redirect) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message || "Anmeldung abgebrochen."));
                    return;
                }
                if (!redirect) {
                    reject(new Error("Anmeldung abgebrochen."));
                    return;
                }
                resolve(redirect);
            });
            if (ret && typeof ret.then === "function") {
                ret.then((redirect) => {
                    if (!redirect) {
                        reject(new Error("Anmeldung abgebrochen."));
                        return;
                    }
                    resolve(redirect);
                }, reject);
            }
        } catch (err) {
            reject(err);
        }
    });
}

// Nur die Anzeige-Claims des ID-Tokens (Name, Konto) - keine Validierung,
// keine Autorisierung daraus.
function m365ParseIdToken(idToken) {
    try {
        const part = String(idToken || "").split(".")[1];
        if (!part) {
            return null;
        }
        const padded = part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice(0, (4 - part.length % 4) % 4);
        const c = JSON.parse(atob(padded));
        return { name: c.name || "", upn: c.preferred_username || "", tid: c.tid || "" };
    } catch (err) {
        console.warn("klToolbox M365: ID-Token nicht lesbar:", err);
        return null;
    }
}

// scopeOverride: nur fuer den Rueckfall auf die Basis-Berechtigungen, wenn
// eine optionale Berechtigung die Erneuerung kippt.
async function m365TokenRequest(cfg, params, scopeOverride) {
    const body = new URLSearchParams(Object.assign({ client_id: cfg.clientId, scope: scopeOverride || await m365Scopes() }, params));
    const res = await fetch("https://login.microsoftonline.com/" + encodeURIComponent(cfg.tenant) + "/oauth2/v2.0/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString()
    });
    let data = {};
    try {
        data = await res.json();
    } catch (err) {
        data = {};
    }
    if (!res.ok || !data.access_token) {
        const desc = String(data.error_description || data.error || ("HTTP " + res.status)).split("\r\n")[0];
        const e = new Error(desc);
        e.oauthError = data.error || "";
        throw e;
    }
    const prev = (await m365Storage({ m365Auth: null })).m365Auth || {};
    const auth = {
        accessToken: data.access_token,
        scopeGeprueft: prev.scopeGeprueft || "",
        refreshToken: data.refresh_token || prev.refreshToken || "",
        expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60000,
        account: m365ParseIdToken(data.id_token) || prev.account || null,
        // vom Token-Endpunkt bestaetigte Scopes (Erkennung, ob ein nach dem
        // Login hinzugekommener Scope schon im Token steckt)
        scope: String(data.scope || prev.scope || ""),
        seit: prev.seit || new Date().toISOString()
    };
    await m365StorageSet({ m365Auth: auth });
    return auth;
}

// interactive=true: Login-Fenster (mit forcePicker Kontoauswahl).
// interactive=false: prompt=none - klappt nur mit bestehender Browser-Sitzung.
async function m365Authorize(cfg, interactive, loginHint, forcePicker) {
    const redirect = m365RedirectUrl();
    if (!redirect) {
        throw new Error("Die identity-API steht in diesem Browser nicht zur Verfügung.");
    }
    const pk = await m365Pkce();
    const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
    const p = new URLSearchParams({
        client_id: cfg.clientId,
        response_type: "code",
        redirect_uri: redirect,
        response_mode: "query",
        scope: await m365Scopes(),
        state: state,
        code_challenge: pk.challenge,
        code_challenge_method: "S256"
    });
    if (!interactive) {
        p.set("prompt", "none");
    } else if (forcePicker) {
        p.set("prompt", "select_account");
    }
    if (loginHint) {
        p.set("login_hint", loginHint);
    }
    const url = "https://login.microsoftonline.com/" + encodeURIComponent(cfg.tenant) + "/oauth2/v2.0/authorize?" + p.toString();
    const back = await m365LaunchAuth(url, interactive);
    const q = new URL(back).searchParams;
    if (q.get("error")) {
        const e = new Error(String(q.get("error_description") || q.get("error")).split("\r\n")[0]);
        e.oauthError = q.get("error");
        throw e;
    }
    if (q.get("state") !== state) {
        throw new Error("Anmeldeantwort passt nicht zur Anfrage (state).");
    }
    const code = q.get("code");
    if (!code) {
        throw new Error("Kein Autorisierungscode erhalten.");
    }
    return m365TokenRequest(cfg, {
        grant_type: "authorization_code",
        code: code,
        redirect_uri: redirect,
        code_verifier: pk.verifier
    });
}

async function m365HostPermission() {
    try {
        return await chrome.permissions.contains({ origins: M365_ORIGINS });
    } catch (err) {
        console.warn("klToolbox M365: Berechtigungsprüfung fehlgeschlagen:", err);
        return false;
    }
}

// Gueltiges Access-Token: Cache -> Refresh -> stille Neuanmeldung ->
// interaktiv (nur wenn erlaubt, z. B. nach Klick im Termin-Panel).
async function m365AccessToken(allowInteractive) {
    const cfg = await m365Config();
    if (!cfg.tenant || !cfg.clientId) {
        throw new Error("Microsoft 365 ist nicht eingerichtet (Optionen → Microsoft 365: Tenant und Client-ID).");
    }
    if (!(await m365HostPermission())) {
        throw new Error("Zugriff auf login.microsoftonline.com/graph.microsoft.com fehlt - in den Optionen → Microsoft 365 „Verbinden“ klicken.");
    }
    let auth = (await m365Storage({ m365Auth: null })).m365Auth;
    if (!auth) {
        throw new Error("Nicht mit Microsoft 365 verbunden - in den Optionen → Microsoft 365 „Verbinden“ klicken.");
    }
    // Fehlt dem gespeicherten Token ein inzwischen benoetigter Scope (z. B.
    // Calendars.ReadWrite.Shared nach einem Update), einmal sofort erneuern -
    // der Admin-Consent im Tenant reicht, der Nutzer merkt nichts.
    // Auch Anmeldungen VOR 3.32 (ohne gespeichertes scope-Feld) einmal erneuern
    const wollen = await m365Scopes();
    const hatScope = (name) => new RegExp("\\b" + name.replace(/\./g, "\\.") + "\\b").test(String(auth.scope || ""));
    const scopeFehlt = !hatScope("Calendars.ReadWrite.Shared") ||
        (wollen.indexOf(M365_SCOPE_VERZEICHNIS) !== -1 && !hatScope("User.ReadBasic.All")) ||
        (wollen.indexOf(M365_SCOPE_MAIL) !== -1 && !hatScope("Mail.Send"));
    // je angefordertem Scope-Satz nur EINMAL erneuern (sonst Schleife, wenn
    // der Tenant den Scope nicht kennt)
    const erneuern = scopeFehlt && auth.scopeGeprueft !== wollen;
    if (auth.accessToken && Number(auth.expiresAt) > Date.now() && !erneuern) {
        return auth.accessToken;
    }
    if (erneuern) {
        auth.scopeGeprueft = wollen;
        await m365StorageSet({ m365Auth: auth });
    }
    const hint = auth.account && auth.account.upn ? auth.account.upn : "";
    let grund = "";
    if (auth.refreshToken) {
        try {
            auth = await m365TokenRequest(cfg, { grant_type: "refresh_token", refresh_token: auth.refreshToken });
            await m365MerkeFehler("");
            return auth.accessToken;
        } catch (err) {
            grund = err.message;
            console.warn("klToolbox M365: Token-Refresh fehlgeschlagen (" + err.message + ").");
            // Eine optionale Berechtigung (Verzeichnis/Mail), die der Tenant
            // nicht (mehr) freigibt, laesst JEDE Erneuerung scheitern. Dann
            // einmal nur mit den Basis-Berechtigungen erneuern, damit
            // Kalender und Terminanlage weiterlaufen.
            if (wollen !== M365_SCOPES) {
                try {
                    auth = await m365TokenRequest(cfg, { grant_type: "refresh_token", refresh_token: auth.refreshToken }, M365_SCOPES);
                    await m365MerkeFehler("Erneuerung nur mit den Basis-Berechtigungen möglich (" + err.message +
                        ") - optionale Berechtigungen im Tenant prüfen.");
                    return auth.accessToken;
                } catch (err2) {
                    console.warn("klToolbox M365: Erneuerung auch mit Basis-Berechtigungen fehlgeschlagen (" + err2.message + ").");
                }
            }
        }
    }
    try {
        auth = await m365Authorize(cfg, false, hint, false);
        await m365MerkeFehler("");
        return auth.accessToken;
    } catch (err) {
        console.warn("klToolbox M365: stille Anmeldung fehlgeschlagen (" + err.message + ").");
        await m365MerkeFehler((grund || err.message) + " (stille Anmeldung: " + err.message + ")");
        if (!allowInteractive) {
            const e = new Error("Anmeldung abgelaufen - bitte neu anmelden.");
            e.m365Expired = true;
            throw e;
        }
    }
    auth = await m365Authorize(cfg, true, hint, false);
    await m365MerkeFehler("");
    return auth.accessToken;
}

// ---------------------------------------------------------------- Ticket-Info (Monitoring-API)
// Zeigt im Ticket das Geraet des Ansprechpartners und offene Monitoring-
// Fehler des Kunden. Quelle ist eine eigene API des Betreibers (Endpunkt
// /ticketinfo); Adresse und Berechtigungs-Bereich kommen per Settings-Import
// (cockpitUrl, cockpitScope) - nichts davon steht im Code.
// Ablauf: Entra-Token fuer den Bereich (ueber die bestehende M365-Anmeldung,
// die App ist dort vorautorisiert) -> GET /session -> Sitzungsschluessel ->
// GET /ticketinfo. Nur lesend. Abfragen laufen ausschliesslich hier im
// Hintergrund-Dienst, nie im Content-Script. Der Sitzungsschluessel liegt
// nur in storage.session (bzw. im Speicher), nie in storage.local.
const TI_CACHE_MS = 5 * 60000;
const TI_FEHLER_MS = 60000;
const TI_TIMEOUT_MS = 8000;
let tiSitzung = null;          // { key, expiresAt (ms), basis }
let tiSitzungLaeuft = null;
const tiCache = new Map();     // basis|ref|contact -> { at, data | fehler }

async function tiConfig() {
    const s = await m365Storage({ cockpitUrl: "", cockpitScope: "" });
    const roh = String(s.cockpitUrl || "").trim();
    const scope = String(s.cockpitScope || "").trim();
    if (!roh || !scope) {
        return null;
    }
    let u = null;
    try {
        u = new URL(roh);
    } catch (err) {
        throw new Error("Adresse der Monitoring-API ist ungültig.");
    }
    if (u.protocol !== "https:") {
        throw new Error("Die Monitoring-API muss über https:// erreichbar sein.");
    }
    if (/\s/.test(scope)) {
        throw new Error("Der Berechtigungs-Bereich darf keine Leerzeichen enthalten.");
    }
    return { basis: u.origin + u.pathname.replace(/\/+$/, ""), origin: u.origin + "/*", scope: scope };
}

function tiFetch(url, headers) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TI_TIMEOUT_MS);
    return fetch(url, { method: "GET", headers: headers, cache: "no-store", credentials: "omit", signal: ac.signal })
        .then((res) => { clearTimeout(timer); return res; }, (err) => {
            clearTimeout(timer);
            throw new Error(err && err.name === "AbortError" ? "Monitoring-API antwortet nicht (Zeitlimit)." : "Monitoring-API nicht erreichbar.");
        });
}

// Token fuer den Bereich der Monitoring-API. Die gespeicherte M365-Anmeldung
// (m365Auth) bleibt unberuehrt - dort liegt weiter das Graph-Token.
async function tiTokenAbruf(m, scope) {
    const auth = (await m365Storage({ m365Auth: null })).m365Auth;
    if (!auth || !auth.refreshToken) {
        throw new Error("Nicht mit Microsoft 365 verbunden.");
    }
    const body = new URLSearchParams({ client_id: m.clientId, scope: scope, grant_type: "refresh_token", refresh_token: auth.refreshToken });
    // mit Zeitlimit: eine haengende Anmeldung wuerde sonst jede weitere
    // Abfrage mit aufhalten (tiSitzungLaeuft)
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), TI_TIMEOUT_MS);
    let res = null;
    try {
        res = await fetch("https://login.microsoftonline.com/" + encodeURIComponent(m.tenant) + "/oauth2/v2.0/token", {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: body.toString(),
            signal: ac.signal
        });
    } catch (err) {
        throw new Error(err && err.name === "AbortError" ? "Microsoft-Anmeldung antwortet nicht (Zeitlimit)." : "Microsoft-Anmeldung nicht erreichbar.");
    } finally {
        clearTimeout(timer);
    }
    let data = {};
    try {
        data = await res.json();
    } catch (err) {
        data = {};
    }
    if (!res.ok || !data.access_token) {
        const e = new Error(String(data.error_description || data.error || ("HTTP " + res.status)).split("\r\n")[0]);
        e.oauthError = data.error || "";
        throw e;
    }
    return data.access_token;
}

async function tiToken(cfg) {
    const m = await m365Config();
    if (!m.tenant || !m.clientId) {
        throw new Error("Microsoft 365 ist nicht eingerichtet (Tenant und Client-ID).");
    }
    await m365AccessToken(false);
    try {
        return await tiTokenAbruf(m, cfg.scope);
    } catch (err) {
        if (err.oauthError !== "invalid_grant") {
            throw err;
        }
        // Erneuerungs-Token abgelaufen: einmal still neu anmelden, dann wiederholen
        const auth = (await m365Storage({ m365Auth: null })).m365Auth;
        await m365Authorize(m, false, auth && auth.account && auth.account.upn ? auth.account.upn : "", false);
        return await tiTokenAbruf(m, cfg.scope);
    }
}

async function tiSitzungLesen() {
    if (!tiSitzung && chrome.storage.session) {
        const s = await new Promise((resolve) => chrome.storage.session.get({ tiSitzung: null }, resolve));
        tiSitzung = s && s.tiSitzung ? s.tiSitzung : null;
    }
    return tiSitzung;
}

// Abmelden oder anderes Konto: Sitzung und Antworten der Monitoring-API sowie
// die gemerkten Kalenderrechte gehoeren zum bisherigen Konto
async function m365KontoGewechselt() {
    tiSitzung = null;
    tiCache.clear();
    if (chrome.storage.session) {
        await new Promise((resolve) => chrome.storage.session.remove("tiSitzung", resolve));
    }
    await m365StorageSet({ m365KollegenCache: null });
}

async function tiAnmelden(cfg, neu) {
    if (!neu) {
        const s = await tiSitzungLesen();
        if (s && s.basis === cfg.basis && s.key && Number(s.expiresAt) - 60000 > Date.now()) {
            return s;
        }
    }
    if (!tiSitzungLaeuft) {
        tiSitzungLaeuft = (async () => {
            const token = await tiToken(cfg);
            const res = await tiFetch(cfg.basis + "/session", { "Authorization": "Bearer " + token, "Accept": "application/json" });
            let data = {};
            try {
                data = await res.json();
            } catch (err) {
                data = {};
            }
            if (!res.ok || typeof data.key !== "string" || !data.key) {
                const grund = typeof data.error === "string" ? data.error.slice(0, 150) : ("HTTP " + res.status);
                throw new Error("Anmeldung an der Monitoring-API abgelehnt: " + grund);
            }
            const bis = Date.parse(data.expiresAt);
            const s = { key: data.key, expiresAt: isFinite(bis) ? bis : Date.now() + 3600000, basis: cfg.basis };
            tiSitzung = s;
            if (chrome.storage.session) {
                chrome.storage.session.set({ tiSitzung: s });
            }
            return s;
        })();
        tiSitzungLaeuft.then(() => { tiSitzungLaeuft = null; }, () => { tiSitzungLaeuft = null; });
    }
    return tiSitzungLaeuft;
}

async function tiZugriff(cfg) {
    try {
        return await chrome.permissions.contains({ origins: [cfg.origin] });
    } catch (err) {
        return false;
    }
}

// erneut = der Anwender hat am Hinweis "Monitoring nicht erreichbar" geklickt
// (oder die Seite fragt nach der Wartezeit von selbst nach): ein gemerkter
// FEHLER gilt dann nicht - sonst kaeme eine Minute lang dieselbe Antwort und
// der Klick saehe wirkungslos aus (Meldung 2026-12-09). Gute Antworten
// bleiben gemerkt.
async function tiHolen(ref, contact, erneut) {
    const cfg = await tiConfig();
    if (!cfg) {
        return { aus: true };
    }
    if (!/^\d{3,8}$/.test(ref)) {
        throw new Error("Kundennummer fehlt.");
    }
    if (!(await tiZugriff(cfg))) {
        throw new Error("Zugriff auf die Monitoring-API fehlt - in den Optionen „Zugriff erlauben und testen“ klicken.");
    }
    const ck = cfg.basis + "|" + ref + "|" + contact.toLowerCase();
    const alt = tiCache.get(ck);
    if (alt && !(erneut && alt.fehler) && Date.now() - alt.at < (alt.fehler ? TI_FEHLER_MS : TI_CACHE_MS)) {
        if (alt.fehler) {
            const e = new Error(alt.fehler);
            e.m365Expired = alt.abgelaufen === true;
            throw e;
        }
        return { data: alt.data };
    }
    if (tiCache.size > 200) {
        tiCache.clear();
    }
    // dieselbe Abfrage laeuft schon (Vorab-Abfrage aus der Ticketliste):
    // auf deren Antwort warten statt ein zweites Mal zu fragen
    const offen = tiLaeuft.get(ck);
    if (offen) {
        return offen;
    }
    const lauf = tiAbruf(cfg, ck, ref, contact);
    tiLaeuft.set(ck, lauf);
    const fertig = () => { tiLaeuft.delete(ck); };
    lauf.then(fertig, fertig);
    return lauf;
}

const tiLaeuft = new Map();    // basis|ref|contact -> laufende Abfrage

async function tiAbruf(cfg, ck, ref, contact) {
    try {
        const url = cfg.basis + "/ticketinfo?ref=" + encodeURIComponent(ref) + (contact ? "&contact=" + encodeURIComponent(contact) : "");
        let s = await tiAnmelden(cfg, false);
        let res = await tiFetch(url, { "X-Cockpit-Key": s.key, "Accept": "application/json" });
        if (res.status === 401) {
            // Sitzung abgelaufen oder API neu gestartet: einmal neu anmelden
            s = await tiAnmelden(cfg, true);
            res = await tiFetch(url, { "X-Cockpit-Key": s.key, "Accept": "application/json" });
        }
        if (!res.ok) {
            throw new Error("Monitoring-API: HTTP " + res.status);
        }
        const data = await res.json();
        // unfertige Antwort (Benutzerliste wird in der API noch geladen)
        // nicht merken - die Seite fragt gleich noch einmal
        if (data && data.cipp && data.cipp.pending === true) {
            tiCache.delete(ck);
        } else {
            tiCache.set(ck, { at: Date.now(), data: data });
        }
        return { data: data };
    } catch (err) {
        // Fehler kurz merken: kein Wiederholen im Sekundentakt
        tiCache.set(ck, { at: Date.now(), fehler: String(err && err.message || err), abgelaufen: !!(err && err.m365Expired) });
        throw err;
    }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || (msg.type !== "ticketInfo" && msg.type !== "ticketInfoTest")) {
        return false;
    }
    const tiStart = Date.now();
    const tiDauer = (ausgang) => {
        const sek = Math.round((Date.now() - tiStart) / 1000);
        if (sek >= 10) {
            diagMerke("Monitoring", "Abfrage brauchte " + sek + " s (" + ausgang + ")");
        }
    };
    (async () => {
        try {
            if (msg.type === "ticketInfoTest") {
                const cfg = await tiConfig();
                if (!cfg) {
                    throw new Error("Adresse und Berechtigungs-Bereich eintragen.");
                }
                if (!(await tiZugriff(cfg))) {
                    throw new Error("Zugriff auf die Adresse wurde nicht erteilt.");
                }
                tiCache.clear();
                const s = await tiAnmelden(cfg, true);
                sendResponse({ ok: true, bis: new Date(s.expiresAt).toISOString() });
                return;
            }
            const r = await tiHolen(String(msg.ref || "").trim(), String(msg.contact || "").trim().slice(0, 120), msg.erneut === true);
            tiDauer("mit Antwort");
            sendResponse(r.aus ? { ok: false, aus: true } : { ok: true, data: r.data });
        } catch (err) {
            // reauth: die Microsoft-Anmeldung ist abgelaufen - die Ticket-Leiste
            // bietet dann "neu anmelden" statt "Monitoring nicht erreichbar"
            diagMerke("Monitoring", err && err.message || err);
            tiDauer("mit Fehler");
            sendResponse({ ok: false, error: String(err && err.message || err), reauth: !!(err && err.m365Expired) });
        }
    })();
    return true;
});

// Vorab-Erneuerung: Microsoft gibt Single-Page-Anwendungen nur 24 h lange
// Erneuerungs-Tokens; danach ist eine neue Anmeldung noetig. Laeuft der
// Browser, holt dieser Wecker die Erneuerung im Hintergrund - solange die
// Microsoft-Sitzung im Browser steht, klappt sie ohne Zutun, und der
// Kalender ist beim Oeffnen des Termin-Fensters sofort da.
const M365_ALARM = "m365Refresh";

async function m365Voraberneuerung() {
    try {
        const cfg = await m365Config();
        if (!cfg.tenant || !cfg.clientId || !(await m365HostPermission())) {
            return;
        }
        const auth = (await m365Storage({ m365Auth: null })).m365Auth;
        if (!auth || !auth.refreshToken) {
            return;
        }
        // Nur kurz vor Ablauf erneuern - ein gueltiges Token bleibt gueltig
        if (Number(auth.expiresAt) - Date.now() > 20 * 60000) {
            return;
        }
        await m365AccessToken(false);
        console.info("klToolbox M365: Anmeldung im Hintergrund erneuert.");
    } catch (err) {
        console.info("klToolbox M365: Vorab-Erneuerung nicht möglich:", err && err.message ? err.message : err);
    }
}

if (chrome.alarms) {
    // Nicht bei jedem Start des Hintergrund-Dienstes neu anlegen - das wuerde
    // den Zeitgeber immer wieder zuruecksetzen und er kaeme nie zum Zug.
    chrome.alarms.get(M365_ALARM, (a) => {
        if (!a) {
            chrome.alarms.create(M365_ALARM, { periodInMinutes: 30 });
        }
    });
    chrome.alarms.onAlarm.addListener((a) => {
        if (a && a.name === M365_ALARM) {
            m365Voraberneuerung();
        }
    });
}

async function m365Graph(path, method, body, allowInteractive, extraHeaders) {
    const token = await m365AccessToken(allowInteractive);
    const headers = Object.assign({
        "Authorization": "Bearer " + token,
        "Content-Type": "application/json",
        "Accept": "application/json"
    }, extraHeaders || {});
    const res = await fetch("https://graph.microsoft.com/v1.0" + path, {
        method: method || "GET",
        headers: headers,
        body: body ? JSON.stringify(body) : undefined
    });
    let data = {};
    try {
        data = await res.json();
    } catch (err) {
        data = {};
    }
    if (!res.ok) {
        const msg = (data.error && data.error.message) ? data.error.message : ("HTTP " + res.status);
        const e = new Error("Microsoft Graph: " + msg);
        e.status = res.status;
        e.graphCode = String((data.error && data.error.code) || "");
        throw e;
    }
    return data;
}

// Der Termin selbst fehlt (in Outlook geloescht) - am Fehlercode erkannt, nicht
// am Text. Ein fehlendes Postfach liefert auch 404, zaehlt hier aber nicht.
function m365TerminFehlt(err) {
    return !!err && (err.graphCode === "ErrorItemNotFound" ||
        (err.status === 404 && !/user|mailbox/i.test(String(err.graphCode || ""))));
}

// Terminobjekt aus dem Termin-Panel -> Graph-Event. Erwartet lokale
// Zeiten ohne Offset ("2026-09-28T09:00:00") plus IANA-Zeitzone.
function m365EventBody(ev) {
    const body = {
        subject: String(ev.subject || "Termin"),
        body: { contentType: "text", content: String(ev.body || "") },
        start: { dateTime: ev.start, timeZone: ev.timeZone || "Europe/Berlin" },
        end: { dateTime: ev.end, timeZone: ev.timeZone || "Europe/Berlin" },
        showAs: ev.tentative === true ? "tentative" : "busy",
        reminderMinutesBeforeStart: Number.isFinite(Number(ev.reminderMin)) ? Number(ev.reminderMin) : 15
    };
    if (ev.location) {
        body.location = { displayName: String(ev.location) };
    }
    if (Array.isArray(ev.categories) && ev.categories.length > 0) {
        body.categories = ev.categories.map(String);
    }
    if (ev.teams === true) {
        body.isOnlineMeeting = true;
        body.onlineMeetingProvider = "teamsForBusiness";
    }
    const attendees = (Array.isArray(ev.attendees) ? ev.attendees : [])
        .filter((a) => a && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(a.address || "")))
        .map((a) => ({ emailAddress: { address: String(a.address), name: String(a.name || a.address) }, type: "required" }));
    if (attendees.length > 0) {
        body.attendees = attendees;
    }
    return body;
}

async function m365CreateEvent(ev) {
    if (!ev || !ev.start || !ev.end) {
        throw new Error("Termin ohne Start/Ende.");
    }
    const created = await m365Graph(m365UserPath(ev.owner) + "/events", "POST", m365EventBody(ev), true);
    return {
        id: created.id || "",
        webLink: created.webLink || "",
        joinUrl: (created.onlineMeeting && created.onlineMeeting.joinUrl) ? created.onlineMeeting.joinUrl : ""
    };
}

// Eigene Termine eines Zeitraums fuer die Kalenderansicht im Termin-Panel.
// start/end = ISO-Zeitpunkte (UTC), Antwortzeiten in der uebergebenen
// IANA-Zeitzone als lokale Wandzeit (Prefer: outlook.timezone). $top ist
// noetig - ohne liefert calendarView nur 10 Eintraege.
async function m365CalendarView(q) {
    const start = String((q && q.start) || "");
    const end = String((q && q.end) || "");
    if (!/^\d{4}-\d{2}-\d{2}T/.test(start) || !/^\d{4}-\d{2}-\d{2}T/.test(end)) {
        throw new Error("Zeitraum fehlt.");
    }
    const tz = String((q && q.timeZone) || "Europe/Berlin").replace(/["\\]/g, "");
    const path = m365UserPath(q.owner) + "/calendarView?startDateTime=" + encodeURIComponent(start) +
        "&endDateTime=" + encodeURIComponent(end) +
        "&$select=id,subject,start,end,showAs,isAllDay&$orderby=start/dateTime&$top=250";
    const data = await m365Graph(path, "GET", null, false, { "Prefer": 'outlook.timezone="' + tz + '"' });
    return {
        events: (Array.isArray(data.value) ? data.value : []).map((e) => ({
            id: e.id || "",
            subject: e.subject || "",
            start: (e.start && e.start.dateTime) || "",
            end: (e.end && e.end.dateTime) || "",
            showAs: e.showAs || "",
            isAllDay: e.isAllDay === true
        }))
    };
}

// Frei/Belegt eines Kollegen (getSchedule) - geht mit Calendars.Read fuer
// jeden Nutzer des Tenants; Betreff nur, wenn dessen Freigabestufe das
// erlaubt. Zeiten hin und zurueck als lokale Wandzeit in der IANA-Zone.
async function m365GetSchedule(q) {
    const mail = String((q && q.mail) || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
        throw new Error("Ungültige E-Mail-Adresse des Kollegen.");
    }
    if (!/^\d{4}-\d{2}-\d{2}T/.test(String(q.start || "")) || !/^\d{4}-\d{2}-\d{2}T/.test(String(q.end || ""))) {
        throw new Error("Zeitraum fehlt.");
    }
    const tz = String((q && q.timeZone) || "Europe/Berlin").replace(/["\\]/g, "");
    const body = {
        schedules: [mail],
        startTime: { dateTime: q.start, timeZone: tz },
        endTime: { dateTime: q.end, timeZone: tz },
        availabilityViewInterval: 15
    };
    const data = await m365Graph("/me/calendar/getSchedule", "POST", body, false, { "Prefer": 'outlook.timezone="' + tz + '"' });
    const v = (Array.isArray(data.value) && data.value[0]) ? data.value[0] : {};
    if (v.error) {
        throw new Error((v.error.message || "Kalender des Kollegen nicht abrufbar") + " (" + mail + ")");
    }
    return {
        events: (Array.isArray(v.scheduleItems) ? v.scheduleItems : []).map((i) => ({
            subject: i.subject || "",
            start: (i.start && i.start.dateTime) || "",
            end: (i.end && i.end.dateTime) || "",
            showAs: i.status || "busy",
            location: i.location || "",
            isAllDay: false
        }))
    };
}

// Auslastung heute fuer die Bearbeiter-Auswahl (content-auslastung.js):
// Frei/Belegt mehrerer Kollegen fuer einen Tag. req = Ergebnis von
// KltSchedule.buildRequest (auslastung-modell.js); hier wird es nur geprueft
// und weitergereicht. Zurueck gehen ausschliesslich Zeiten und Status -
// Betreff und Ort bleiben im Hintergrund (Datensparsamkeit). In Bloecken zu
// 20 Adressen, damit eine lange Liste nicht an einer Obergrenze scheitert.
const AUSLASTUNG_MAX = 100;
const AUSLASTUNG_BLOCK = 20;
async function m365Auslastung(q) {
    const b = (q && q.body) || {};
    const mails = (Array.isArray(b.schedules) ? b.schedules : [])
        .map((m) => String(m || "").trim().toLowerCase())
        .filter((m, i, a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m) && a.indexOf(m) === i)
        .slice(0, AUSLASTUNG_MAX);
    const start = String((b.startTime && b.startTime.dateTime) || "");
    const end = String((b.endTime && b.endTime.dateTime) || "");
    if (mails.length === 0) {
        throw new Error("Keine E-Mail-Adressen in der Auswahl.");
    }
    if (!/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(start) || !/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(end)) {
        throw new Error("Zeitraum fehlt.");
    }
    const tz = String((b.startTime && b.startTime.timeZone) || "W. Europe Standard Time").replace(/["\\]/g, "");
    const value = [];
    for (let i = 0; i < mails.length; i += AUSLASTUNG_BLOCK) {
        const body = {
            schedules: mails.slice(i, i + AUSLASTUNG_BLOCK),
            startTime: { dateTime: start, timeZone: tz },
            endTime: { dateTime: end, timeZone: tz },
            availabilityViewInterval: 15
        };
        const data = await m365Graph("/me/calendar/getSchedule", "POST", body, false, { "Prefer": 'outlook.timezone="' + tz + '"' });
        (Array.isArray(data.value) ? data.value : []).forEach((v) => {
            if (!v || !v.scheduleId) {
                return;
            }
            const e = { scheduleId: String(v.scheduleId) };
            if (v.error) {
                e.error = { message: String(v.error.message || v.error.responseCode || "keine Kalenderdaten") };
            } else {
                e.scheduleItems = (Array.isArray(v.scheduleItems) ? v.scheduleItems : []).map((it) => ({
                    status: String(it.status || "busy"),
                    start: { dateTime: String((it.start && it.start.dateTime) || "") },
                    end: { dateTime: String((it.end && it.end.dateTime) || "") }
                }));
                if (v.workingHours) {
                    e.workingHours = {
                        daysOfWeek: Array.isArray(v.workingHours.daysOfWeek) ? v.workingHours.daysOfWeek.map(String) : [],
                        startTime: String(v.workingHours.startTime || ""),
                        endTime: String(v.workingHours.endTime || ""),
                        timeZone: { name: String((v.workingHours.timeZone && v.workingHours.timeZone.name) || "") }
                    };
                }
            }
            value.push(e);
        });
    }
    return { value: value };
}

// Termin verschieben (Start/Ende) - PATCH auf das eigene Event. Optional
// showAs "busy" und subject: macht aus einer Vormerkung einen festen Termin
async function m365UpdateEvent(q) {
    const id = String((q && q.id) || "");
    if (!id || !q.start || !q.end) {
        throw new Error("Termin-ID oder Zeit fehlt.");
    }
    const tz = String(q.timeZone || "Europe/Berlin");
    const felder = {
        start: { dateTime: q.start, timeZone: tz },
        end: { dateTime: q.end, timeZone: tz }
    };
    if (q.showAs === "busy") {
        felder.showAs = "busy";
    }
    if (q.subject) {
        felder.subject = String(q.subject);
    }
    let data = {};
    try {
        data = await m365Graph(m365UserPath(q.owner) + "/events/" + encodeURIComponent(id), "PATCH", felder, true);
    } catch (err) {
        if (m365TerminFehlt(err)) {
            throw new Error("Der Termin ist im Kalender nicht mehr vorhanden.");
        }
        throw err;
    }
    return { id: data.id || id, webLink: data.webLink || "" };
}

// Termin absagen: mit Teilnehmern per /cancel (Outlook verschickt die
// Absage), sonst loeschen. Ein bereits fehlender Termin gilt als erledigt.
async function m365DeleteEvent(q) {
    const id = String((q && q.id) || "");
    if (!id) {
        throw new Error("Termin-ID fehlt.");
    }
    const base = m365UserPath(q.owner) + "/events/" + encodeURIComponent(id);
    try {
        if (q.cancel === true) {
            await m365Graph(base + "/cancel", "POST", { comment: String(q.comment || "Termin abgesagt.") }, true);
        } else {
            await m365Graph(base, "DELETE", null, true);
        }
    } catch (err) {
        if (m365TerminFehlt(err)) {
            return { ok: true, fehlte: true };
        }
        throw err;
    }
    return { ok: true };
}

// Freigegebene Kalender des Nutzers (erscheinen in /me/calendars mit
// Besitzer und canEdit) - Grundlage fuer die automatische Kollegenliste.
async function m365Calendars() {
    const auth = (await m365Storage({ m365Auth: null })).m365Auth || {};
    const me = String(auth.account && auth.account.upn ? auth.account.upn : "").toLowerCase();
    const data = await m365Graph("/me/calendars?$select=id,name,owner,canEdit,isDefaultCalendar&$top=100", "GET", null, false);
    const shared = [];
    for (const c of (Array.isArray(data.value) ? data.value : [])) {
        const mail = String(c.owner && c.owner.address ? c.owner.address : "").trim();
        if (!mail || mail.toLowerCase() === me) {
            continue;
        }
        if (shared.some((x) => x.mail.toLowerCase() === mail.toLowerCase())) {
            continue;
        }
        shared.push({
            mail: mail,
            name: String((c.owner && c.owner.name) || mail),
            calendarName: String(c.name || ""),
            canEdit: c.canEdit === true
        });
    }
    return { shared: shared, me: me };
}

// Wer hat Rechte auf MEINEM Kalender? Im Betrieb sind Kalenderrechte meist
// gegenseitig vergeben (Ordnerberechtigung "Autor" fuer alle Kollegen) -
// diese Personen sind daher die Kandidaten, deren Kalender wir einzeln auf
// Zugriff pruefen. /me/calendars kennt solche Freigaben nicht.
async function m365CalendarPermissions() {
    const auth = (await m365Storage({ m365Auth: null })).m365Auth || {};
    const me = String(auth.account && auth.account.upn ? auth.account.upn : "").toLowerCase();
    const data = await m365Graph("/me/calendar/calendarPermissions?$top=100", "GET", null, false);
    const out = [];
    const roh = [];
    for (const p of (Array.isArray(data.value) ? data.value : [])) {
        const mail = String(p.emailAddress && p.emailAddress.address ? p.emailAddress.address : "").trim();
        if (roh.length < 40) {
            roh.push(((p.emailAddress && p.emailAddress.name) || "?") + " <" + (mail || "-") + "> " + String(p.role || ""));
        }
        if (!mail || mail.toLowerCase() === me || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
            continue; // "Standard"/"Anonym" haben keine Adresse
        }
        if (out.some((x) => x.mail.toLowerCase() === mail.toLowerCase())) {
            continue;
        }
        out.push({ mail: mail, name: String((p.emailAddress && p.emailAddress.name) || mail), role: String(p.role || "") });
    }
    return { personen: out, roh: roh, anzahl: Array.isArray(data.value) ? data.value.length : 0 };
}

// Alle aktiven Nutzer des Tenants (nur mit User.ReadBasic.All) - Kandidaten,
// deren Kalender einzeln auf Zugriff geprueft werden.
async function m365Verzeichnis() {
    const auth = (await m365Storage({ m365Auth: null })).m365Auth || {};
    const me = String(auth.account && auth.account.upn ? auth.account.upn : "").toLowerCase();
    const out = [];
    let url = "/users?$select=displayName,mail,userPrincipalName,accountEnabled,businessPhones,mobilePhone&$top=200";
    for (let seite = 0; seite < 10 && url; seite++) {
        const data = await m365Graph(url, "GET", null, false);
        for (const u of (Array.isArray(data.value) ? data.value : [])) {
            const mail = String(u.mail || "").trim();
            if (!mail || u.accountEnabled === false || mail.toLowerCase() === me || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) {
                continue;
            }
            out.push({ name: String(u.displayName || mail), mail: mail, phone: m365Phone(u) });
        }
        const next = String(data["@odata.nextLink"] || "");
        url = next ? next.replace(/^https:\/\/graph\.microsoft\.com\/v1\.0/, "") : "";
    }
    return { personen: out };
}

// "Name = mail" je Zeile (auch nur "mail") -> [{name, mail}]
function m365ParseKollegen(text) {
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

function m365Phone(u) {
    const b = Array.isArray(u && u.businessPhones) ? u.businessPhones.filter((x) => x) : [];
    return String(b[0] || (u && u.mobilePhone) || "").trim();
}

// Gesamtliste der Kollegen-Kalender fuer Termin-Panel UND Optionen:
// Pflegeliste + in Outlook hinzugefuegte Freigaben (/me/calendars) +
// Personen mit Rechten auf meinem Kalender (gegenseitige Ordnerrechte),
// jeder Kandidat einzeln auf Zugriff geprueft. Ergebnis 12 h gecacht
// (m365KollegenCache) - viele Einzelanfragen.
async function m365Kollegen(q) {
    const erzwingen = !!(q && q.erzwingen);
    const st = await m365Storage({ m365Kollegen: "", m365KollegenCache: null, m365VerzeichnisScope: false });
    const cache = st.m365KollegenCache;
    if (!erzwingen && cache && Array.isArray(cache.items) && (Date.now() - Number(cache.ts)) < 12 * 3600000) {
        return { items: cache.items, ts: cache.ts, cached: true, stats: cache.stats || null, mePhone: cache.mePhone || "" };
    }
    const kollegen = m365ParseKollegen(st.m365Kollegen)
        .map((k) => ({ name: k.name, mail: k.mail, phone: k.phone || "", canEdit: false, readable: false, quelle: "liste" }));
    // Diagnose je Quelle (Optionen zeigen sie an - "warum nur 3 von 20?")
    const stats = { liste: kollegen.length, freigaben: 0, berechtigte: 0, berechtigteRoh: [], verzeichnis: -1, geprueft: 0, mitZugriff: 0, fehler: [] };
    const finde = (mail) => kollegen.find((k) => k.mail.toLowerCase() === String(mail).toLowerCase());
    const merge = (c, quelle, nurWennVorhanden) => {
        const v = finde(c.mail);
        if (v) {
            v.canEdit = c.canEdit === true;
            v.readable = c.readable === true || c.canEdit === true;
            v.quelle = quelle;
            if (c.name && v.name === v.mail) {
                v.name = c.name;
            }
            if (c.phone && !v.phone) {
                v.phone = c.phone;
            }
        } else if (!nurWennVorhanden) {
            kollegen.push({ name: c.name || c.mail, mail: c.mail, phone: c.phone || "", canEdit: c.canEdit === true,
                readable: c.readable === true || c.canEdit === true, quelle: quelle });
        }
    };
    let mePhone = "";
    try {
        for (const c of (await m365Calendars()).shared) {
            stats.freigaben++;
            merge({ mail: c.mail, name: c.name, canEdit: c.canEdit, readable: true }, "freigabe", false);
        }
    } catch (err) {
        console.warn("klToolbox M365: freigegebene Kalender nicht abrufbar:", err);
        stats.fehler.push({ quelle: "freigaben", mail: "", msg: String(err && err.message) });
    }
    const kandidaten = [];
    try {
        const perm = await m365CalendarPermissions();
        stats.berechtigteRoh = perm.roh;
        for (const p of perm.personen) {
            stats.berechtigte++;
            if (!finde(p.mail)) {
                kandidaten.push({ name: p.name, mail: p.mail, liste: false });
            }
        }
    } catch (err) {
        console.warn("klToolbox M365: Kalenderberechtigungen nicht abrufbar:", err);
        stats.fehler.push({ quelle: "berechtigungen", mail: "", msg: String(err && err.message) });
    }
    if (st.m365VerzeichnisScope === true) {
        try {
            const vz = await m365Verzeichnis();
            stats.verzeichnis = vz.personen.length;
            for (const p of vz.personen) {
                const v = finde(p.mail);
                if (v) {
                    if (p.phone && !v.phone) {
                        v.phone = p.phone;
                    }
                } else if (!kandidaten.some((k) => k.mail.toLowerCase() === p.mail.toLowerCase())) {
                    kandidaten.push({ name: p.name, mail: p.mail, phone: p.phone, liste: false });
                }
            }
            // eigene Rufnummer (fuer "%RUFNUMMER%" in der Terminbestaetigung)
            try {
                const auth = (await m365Storage({ m365Auth: null })).m365Auth || {};
                const upn = auth.account && auth.account.upn ? auth.account.upn : "";
                if (upn) {
                    mePhone = m365Phone(await m365Graph(m365UserPath(upn) + "?$select=businessPhones,mobilePhone", "GET", null, false));
                }
            } catch (err) {
                console.warn("klToolbox M365: eigene Rufnummer nicht lesbar:", err && err.message);
            }
        } catch (err) {
            console.warn("klToolbox M365: Verzeichnis nicht abrufbar:", err);
            stats.fehler.push({ quelle: "verzeichnis", mail: "", msg: String(err && err.message) });
        }
    }
    for (const k of kollegen) {
        if (k.quelle === "liste") {
            kandidaten.push({ name: k.name, mail: k.mail, liste: true });
        }
    }
    const liste = kandidaten.slice(0, 150);
    for (let i = 0; i < liste.length; i += 6) {
        await Promise.all(liste.slice(i, i + 6).map(async (k) => {
            let pr = { readable: false, canEdit: false, name: "" };
            try {
                pr = await m365ProbeCalendar({ mail: k.mail });
            } catch (err) {
                console.warn("klToolbox M365: Kalenderpruefung " + k.mail + ": " + err.message);
                pr.fehler = String(err && err.message);
            }
            stats.geprueft++;
            if (pr.readable || pr.canEdit) {
                stats.mitZugriff++;
            } else if (stats.fehler.length < 8) {
                stats.fehler.push({ quelle: "pruefung", mail: k.mail, msg: String(pr.fehler || "kein Zugriff").slice(0, 160) });
            }
            // Ohne Zugriff nur behalten, wer in der Pflegeliste steht
            merge({ mail: k.mail, name: pr.name || k.name, phone: k.phone || "", readable: pr.readable, canEdit: pr.canEdit }, "geprueft",
                !(pr.readable || pr.canEdit || k.liste));
        }));
    }
    const items = kollegen
        .map((k) => ({ mail: k.mail, name: k.name, phone: k.phone || "", canEdit: k.canEdit === true, readable: k.readable === true, quelle: k.quelle }))
        .sort((a, b) => a.name.localeCompare(b.name, "de"));
    const ts = Date.now();
    console.info("klToolbox M365: Kollegen ermittelt", stats);
    await m365StorageSet({ m365KollegenCache: { ts: ts, items: items, stats: stats, mePhone: mePhone } });
    return { items: items, ts: ts, cached: false, stats: stats, mePhone: mePhone };
}

// Terminbestaetigung im Namen des Nutzers senden (Mail.Send, landet in
// "Gesendete Elemente"). Nur Text, ein Empfaenger.
async function m365SendMail(q) {
    const to = String((q && q.to) || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        throw new Error("Ungültige Empfängeradresse.");
    }
    const subject = String((q && q.subject) || "").trim();
    const text = String((q && q.text) || "");
    if (!subject || !text.trim()) {
        throw new Error("Betreff oder Text fehlt.");
    }
    await m365Graph("/me/sendMail", "POST", {
        message: {
            subject: subject,
            body: { contentType: "Text", content: text },
            toRecipients: [{ emailAddress: { address: to, name: String((q && q.name) || to) } }]
        },
        saveToSentItems: true
    }, true);
    return { gesendet: true };
}

// Zugriff auf den Standardkalender eines bestimmten Kollegen pruefen
// (auch fuer Freigaben, die nur per Ordnerberechtigung gesetzt wurden).
async function m365ProbeCalendar(q) {
    const mail = String((q && q.mail) || "").trim();
    try {
        const c = await m365Graph(m365UserPath(mail) + "/calendar?$select=id,name,canEdit,owner", "GET", null, false);
        return { readable: true, canEdit: c.canEdit === true, name: String((c.owner && c.owner.name) || "") };
    } catch (err) {
        const msg = String(err && err.message || "");
        if (err && (err.status === 403 || err.status === 404 || /ErrorAccessDenied|ErrorItemNotFound|ErrorInvalidUser|MailboxNotEnabled/i.test(err.graphCode))) {
            return { readable: false, canEdit: false, name: "", fehler: msg };
        }
        throw err;
    }
}

async function m365Status() {
    const cfg = await m365Config();
    const auth = (await m365Storage({ m365Auth: null })).m365Auth;
    return {
        ok: true,
        configured: !!(cfg.tenant && cfg.clientId),
        permission: await m365HostPermission(),
        connected: !!(auth && (auth.refreshToken || (auth.accessToken && Number(auth.expiresAt) > Date.now()))),
        account: auth && auth.account ? auth.account : null,
        scopeShared: !!(auth && /\bCalendars\.ReadWrite\.Shared\b/.test(String(auth.scope || ""))),
        scopeVerzeichnis: !!(auth && /\bUser\.ReadBasic\.All\b/.test(String(auth.scope || ""))),
        verzeichnisGewuenscht: (await m365Storage({ m365VerzeichnisScope: false })).m365VerzeichnisScope === true,
        scopeMail: !!(auth && /\bMail\.Send\b/.test(String(auth.scope || ""))),
        mailGewuenscht: (await m365Storage({ m365MailScope: false })).m365MailScope === true,
        // Nur Kurznamen der Graph-Scopes, keine Token
        tokenScopes: String(auth && auth.scope || "").split(/\s+/).filter((x) => x).map((x) => x.replace(/^https:\/\/graph\.microsoft\.com\//, "")).join(", "),
        seit: auth && auth.seit ? auth.seit : "",
        letzterFehler: (await m365Storage({ m365LetzterFehler: null })).m365LetzterFehler || null,
        redirectUrl: m365RedirectUrl(),
        identity: !!(chrome.identity && typeof chrome.identity.launchWebAuthFlow === "function")
    };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string" || msg.type.indexOf("m365") !== 0) {
        return false;
    }
    (async () => {
        try {
            if (msg.type === "m365Status") {
                sendResponse(await m365Status());
            } else if (msg.type === "m365Login") {
                const cfg = await m365Config();
                if (!cfg.tenant || !cfg.clientId) {
                    throw new Error("Bitte zuerst Tenant und Client-ID speichern.");
                }
                if (!(await m365HostPermission())) {
                    throw new Error("Zugriff auf login.microsoftonline.com und graph.microsoft.com wurde nicht erteilt.");
                }
                await m365StorageSet({ m365Auth: null });
                await m365KontoGewechselt();
                const auth = await m365Authorize(cfg, true, "", true);
                sendResponse({ ok: true, account: auth.account });
            } else if (msg.type === "m365Reauth") {
                // Neuanmeldung nach Ablauf: bekanntes Konto, KEINE erzwungene
                // Kontoauswahl und die bestehende Anmeldung bleibt bis zum
                // Erfolg stehen. Mit aktiver Microsoft-Sitzung im Browser
                // laeuft das Fenster ohne Klick wieder zu.
                const cfg = await m365Config();
                if (!cfg.tenant || !cfg.clientId) {
                    throw new Error("Microsoft 365 ist nicht eingerichtet (Optionen → Microsoft 365).");
                }
                if (!(await m365HostPermission())) {
                    throw new Error("Zugriff auf login.microsoftonline.com und graph.microsoft.com wurde nicht erteilt.");
                }
                const alt = (await m365Storage({ m365Auth: null })).m365Auth;
                const neu = await m365Authorize(cfg, true, (alt && alt.account && alt.account.upn) ? alt.account.upn : "", false);
                await m365MerkeFehler("");
                // gemerkte Fehler der Monitoring-Abfrage verwerfen: sie soll
                // nach der Anmeldung sofort wieder laufen, nicht erst nach
                // Ablauf der Fehler-Merkzeit
                tiCache.clear();
                sendResponse({ ok: true, account: neu.account });
            } else if (msg.type === "m365Check") {
                // Einrichtungsassistent: gilt die Anmeldung noch? (Token-Abruf
                // ohne Fenster; Fehler = abgelaufen bzw. nicht verbunden)
                await m365AccessToken(false);
                sendResponse({ ok: true });
            } else if (msg.type === "m365Logout") {
                await chrome.storage.local.remove("m365Auth");
                await m365KontoGewechselt();
                sendResponse({ ok: true });
            } else if (msg.type === "m365CreateEvent") {
                sendResponse(Object.assign({ ok: true }, await m365CreateEvent(msg.event)));
            } else if (msg.type === "m365CalendarView") {
                sendResponse(Object.assign({ ok: true }, await m365CalendarView(msg)));
            } else if (msg.type === "m365GetSchedule") {
                sendResponse(Object.assign({ ok: true }, await m365GetSchedule(msg)));
            } else if (msg.type === "m365Auslastung") {
                sendResponse(Object.assign({ ok: true }, await m365Auslastung(msg.req)));
            } else if (msg.type === "m365Calendars") {
                sendResponse(Object.assign({ ok: true }, await m365Calendars()));
            } else if (msg.type === "m365CalendarPermissions") {
                sendResponse(Object.assign({ ok: true }, await m365CalendarPermissions()));
            } else if (msg.type === "m365Kollegen") {
                sendResponse(Object.assign({ ok: true }, await m365Kollegen(msg)));
            } else if (msg.type === "m365SendMail") {
                sendResponse(Object.assign({ ok: true }, await m365SendMail(msg)));
            } else if (msg.type === "m365ProbeCalendar") {
                sendResponse(Object.assign({ ok: true }, await m365ProbeCalendar(msg)));
            } else if (msg.type === "m365UpdateEvent") {
                sendResponse(Object.assign({ ok: true }, await m365UpdateEvent(msg)));
            } else if (msg.type === "m365DeleteEvent") {
                sendResponse(Object.assign({ ok: true }, await m365DeleteEvent(msg)));
            } else if (msg.type === "m365OpenOptions") {
                // Aus dem Ticket heraus zur Einrichtung springen (Anker = Abschnitt)
                const anchor = /^[a-z0-9]+$/i.test(String(msg.anchor || "")) ? "#" + msg.anchor : "";
                await chrome.tabs.create({ url: chrome.runtime.getURL("options.html") + anchor });
                sendResponse({ ok: true });
            } else {
                sendResponse({ ok: false, error: "Unbekannte Anfrage: " + msg.type });
            }
        } catch (err) {
            console.warn("klToolbox M365 (" + msg.type + "):", err);
            diagMerke("Microsoft 365 (" + String(msg.type).replace(/^m365/, "") + ")", err && err.message || err);
            sendResponse({
                ok: false,
                error: (err && err.message) ? err.message : String(err),
                reauth: !!(err && err.m365Expired)
            });
        }
    })();
    return true;
});

// ---------------------------------------------------------------- Diagnose
//
// "Diagnose kopieren" im Popup: Version, Anmeldestand und die letzten
// Meldungen als Text fuer die Zwischenablage - damit ein Kollege bei
// "geht nicht" etwas Belegbares weitergeben kann. Die Meldungen liegen als
// Ringpuffer in storage.local (kltDiag, hoechstens DIAG_MAX), weil der
// Hintergrund-Dienst zwischendurch beendet wird. Es steht nur drin, was
// diagSauber durchlaesst: keine Adressen, keine Links, keine Tokens. Der
// Puffer wird nicht exportiert (options.js, exportAllSettings).
const DIAG_MAX = 30;
let diagKette = Promise.resolve();

function diagSauber(text) {
    return String(text === null || text === undefined ? "" : text)
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<Adresse>")
        .replace(/https?:\/\/[^\s"'<>)]+/g, "<Link>")
        .replace(/[A-Za-z0-9_-]{32,}(\.[A-Za-z0-9_-]{8,})*/g, "<gekürzt>")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 220);
}

// Gleiche Meldung direkt hintereinander zaehlt hoch statt den Puffer zu fuellen
function diagMerke(quelle, text) {
    const neu = { zeit: new Date().toISOString(), quelle: diagSauber(quelle).slice(0, 40), text: diagSauber(text) };
    if (!neu.text) {
        return diagKette;
    }
    diagKette = diagKette.then(() => new Promise((resolve) => {
        chrome.storage.local.get({ kltDiag: [] }, (s) => {
            const liste = Array.isArray(s.kltDiag) ? s.kltDiag : [];
            const letzter = liste.length > 0 ? liste[liste.length - 1] : null;
            if (letzter && letzter.quelle === neu.quelle && letzter.text === neu.text) {
                letzter.zeit = neu.zeit;
                letzter.anzahl = (Number(letzter.anzahl) || 1) + 1;
            } else {
                liste.push(neu);
            }
            chrome.storage.local.set({ kltDiag: liste.slice(-DIAG_MAX) }, () => {
                void chrome.runtime.lastError;
                resolve();
            });
        });
    })).catch((err) => {
        console.warn("klToolbox: Diagnose nicht speicherbar:", err);
    });
    return diagKette;
}

async function diagText() {
    const z = [];
    const ja = (b) => (b ? "ja" : "nein");
    const zeit = (wert) => {
        const d = new Date(wert);
        return isNaN(d.getTime()) ? "?" : d.toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    };
    const ua = String(navigator.userAgent || "");
    const br = /Edg\/(\d+)/.exec(ua) ? "Edge " + /Edg\/(\d+)/.exec(ua)[1]
        : (/Firefox\/(\d+)/.exec(ua) ? "Firefox " + /Firefox\/(\d+)/.exec(ua)[1]
            : (/Chrome\/(\d+)/.exec(ua) ? "Chrome " + /Chrome\/(\d+)/.exec(ua)[1] : "unbekannt"));
    z.push("klToolbox " + chrome.runtime.getManifest().version + " – Diagnose vom " + zeit(Date.now()) + " Uhr");
    z.push("Browser: " + br);

    try {
        const s = await new Promise((resolve) => chrome.storage.local.get({ linkTemplate: "" }, resolve));
        const origin = ticketOriginFromSettings(s);
        let zugriff = false;
        let reg = 0;
        if (origin) {
            zugriff = await chrome.permissions.contains({ origins: [origin + "/*"] });
            reg = (await chrome.scripting.getRegisteredContentScripts({ ids: [TICKET_SCRIPT_ID, TICKET_MAIN_ID] }).catch(() => [])).length;
        }
        z.push("Ticketsystem: eingerichtet " + ja(!!origin) + ", Zugriff " + ja(zugriff) + ", Module registriert " + reg + " von 2");
    } catch (err) {
        z.push("Ticketsystem: nicht prüfbar (" + diagSauber(err && err.message || err) + ")");
    }

    try {
        const st = await m365Status();
        const auth = (await m365Storage({ m365Auth: null })).m365Auth;
        let token = "keins";
        if (auth && auth.expiresAt) {
            const min = Math.round((Number(auth.expiresAt) - Date.now()) / 60000);
            token = min > 0 ? "gültig noch " + min + " Min." : "abgelaufen seit " + (-min) + " Min.";
        }
        z.push("Microsoft 365: eingerichtet " + ja(st.configured) + ", Zugriff " + ja(st.permission) + ", angemeldet " + ja(st.connected) +
            ", Anmeldefenster möglich " + ja(st.identity));
        z.push("  Zugriffstoken: " + token + ", Erneuerung hinterlegt " + ja(!!(auth && auth.refreshToken)) +
            (st.seit ? ", angemeldet seit " + zeit(st.seit) : ""));
        z.push("  Berechtigungen: " + (st.tokenScopes || "keine"));
        if (st.letzterFehler && st.letzterFehler.text) {
            z.push("  Letzter Fehler (" + zeit(st.letzterFehler.zeit) + "): " + diagSauber(st.letzterFehler.text));
        }
    } catch (err) {
        z.push("Microsoft 365: nicht prüfbar (" + diagSauber(err && err.message || err) + ")");
    }

    try {
        const cfg = await tiConfig();
        if (!cfg) {
            z.push("Monitoring-API: nicht eingerichtet");
        } else {
            const sitz = await tiSitzungLesen();
            const gueltig = !!(sitz && sitz.basis === cfg.basis && Number(sitz.expiresAt) > Date.now());
            z.push("Monitoring-API: eingerichtet ja, Zugriff " + ja(await tiZugriff(cfg)) + ", Sitzung " +
                (gueltig ? "gültig bis " + zeit(Number(sitz.expiresAt)) : "keine"));
        }
    } catch (err) {
        z.push("Monitoring-API: " + diagSauber(err && err.message || err));
    }

    const alle = await new Promise((resolve) => chrome.storage.local.get(null, resolve));
    const aus = Object.keys(alle || {}).filter((k) => /^(ft|mod)[A-Z]/.test(k) && alle[k] === false).sort();
    z.push("Abgeschaltet: " + (aus.length > 0 ? aus.join(", ") : "nichts"));

    const liste = (alle && Array.isArray(alle.kltDiag)) ? alle.kltDiag : [];
    z.push("");
    z.push("Letzte Meldungen (" + liste.length + "):");
    if (liste.length === 0) {
        z.push("  keine");
    }
    for (const e of liste.slice().reverse()) {
        z.push("  " + zeit(e.zeit) + "  " + diagSauber(e.quelle) + ": " + diagSauber(e.text) + (Number(e.anzahl) > 1 ? " (" + e.anzahl + "×)" : ""));
    }
    return z.join("\n");
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || (msg.type !== "diagMeld" && msg.type !== "diagHole")) {
        return false;
    }
    if (msg.type === "diagMeld") {
        // aus den Ticket-Modulen (klDiag): Selbstpruefung der Seiten-Anker
        diagMerke(msg.quelle, msg.text);
        sendResponse({ ok: true });
        return false;
    }
    (async () => {
        try {
            await diagKette;
            sendResponse({ ok: true, text: await diagText() });
        } catch (err) {
            sendResponse({ ok: false, error: String(err && err.message || err) });
        }
    })();
    return true;
});

// ---------------------------------------------------------------- Was ist neu
//
// Nach einem Update merkt sich die Erweiterung die zuvor installierte Version
// (neuSeit). Ticket-Modul und Popup fragen "neuOffen" und zeigen einmalig alle
// Eintraege aus neu.json, die neuer sind. "neuGesehen" raeumt den Merker ab.
// Updates ohne passenden Eintrag bleiben stumm.
chrome.runtime.onInstalled.addListener((details) => {
    if (!details || details.reason !== "update" || !details.previousVersion) {
        return;
    }
    chrome.storage.local.get({ neuSeit: "" }, (s) => {
        // aeltesten Stand behalten, falls mehrere Updates ungelesen bleiben
        if (!s.neuSeit) {
            chrome.storage.local.set({ neuSeit: String(details.previousVersion) });
        }
    });
});

function neuVergleich(a, b) {
    const x = String(a).split(".");
    const y = String(b).split(".");
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
        if (d !== 0) {
            return d;
        }
    }
    return 0;
}

let neuCache = null;
async function neuDaten() {
    if (!neuCache) {
        const res = await fetch(chrome.runtime.getURL("neu.json"));
        if (!res.ok) {
            throw new Error("neu.json nicht ladbar (HTTP " + res.status + ")");
        }
        const d = await res.json();
        neuCache = (d && Array.isArray(d.eintraege) ? d.eintraege : [])
            .filter((e) => e && typeof e.v === "string" && Array.isArray(e.p));
    }
    return neuCache;
}

async function neuOffen() {
    const s = await new Promise((resolve) => chrome.storage.local.get({ neuSeit: "" }, resolve));
    const version = chrome.runtime.getManifest().version;
    if (!s.neuSeit) {
        return { ok: true, version: version, eintraege: [] };
    }
    const eintraege = (await neuDaten()).filter((e) => neuVergleich(e.v, s.neuSeit) > 0);
    if (eintraege.length === 0) {
        await chrome.storage.local.remove("neuSeit");
    }
    return { ok: true, version: version, eintraege: eintraege };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || (msg.type !== "neuOffen" && msg.type !== "neuGesehen" && msg.type !== "neuSeite")) {
        return false;
    }
    (async () => {
        try {
            if (msg.type === "neuOffen") {
                sendResponse(await neuOffen());
                return;
            }
            await chrome.storage.local.remove("neuSeit");
            if (msg.type === "neuSeite") {
                await chrome.tabs.create({ url: chrome.runtime.getURL("neu.html") });
            }
            sendResponse({ ok: true });
        } catch (err) {
            console.warn("klToolbox: Was ist neu:", err);
            sendResponse({ ok: false, error: String(err && err.message || err) });
        }
    })();
    return true;
});
