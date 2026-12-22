// Prueft Logik aus chromium/ ohne Browser: node dev/Test-Module.js
// (Auszuege der Module laufen mit einer Attrappe von chrome.storage)
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const dir = path.join(__dirname, "..", "chromium");
const lies = (f) => fs.readFileSync(path.join(dir, f), "utf8");
const bg = lies("background.js");
const opt = lies("options.js");
const vor = lies("content-vorlagen.js");
const chat = lies("chat.js");
let fehler = 0;
function ok(name, wahr) {
    console.log((wahr ? "OK      " : "FEHLER  ") + name);
    if (!wahr) { fehler++; }
}
function auszug(s, von, bis) {
    const a = s.indexOf(von);
    const b = s.indexOf(bis, a + von.length);
    if (a < 0 || b < 0) { throw new Error("Auszug nicht gefunden: " + von); }
    return s.slice(a, b);
}
const kopie = (x) => JSON.parse(JSON.stringify(x));
function umgebung(speicher, extra) {
    const local = {
        get: (k, cb) => {
            const vorgabe = (k && typeof k === "object") ? k : {};
            cb(kopie(k === null ? speicher : Object.assign({}, vorgabe, Object.fromEntries(Object.keys(vorgabe).filter((x) => x in speicher).map((x) => [x, speicher[x]])))));
        },
        set: (o, cb) => { Object.assign(speicher, kopie(o)); if (cb) { cb(); } },
        remove: (l, cb) => { [].concat(l).forEach((x) => delete speicher[x]); if (cb) { cb(); } }
    };
    const still = { log() {}, info() {}, warn() {}, error: console.error };
    return vm.createContext(Object.assign({ console: still, chrome: { runtime: {}, storage: { local: local } }, setTimeout: setTimeout }, extra));
}

// ---------------------------------------------------- Sicherung, Export, Import
const listen = (s) => {
    const c = umgebung({});
    return vm.runInContext(auszug(s, "const BACKUP_EXCLUDE", ";") + ";" + auszug(s, "const NIE_TEILEN", ";") + ";JSON.stringify([BACKUP_EXCLUDE, NIE_TEILEN])", c);
};
ok("Ausschlusslisten in background.js und options.js gleich", listen(bg) === listen(opt));

const alt = {
    m365Auth: { refreshToken: "GEHEIM" }, duKontakte: ["PERSON"], chatConversations: [{ t: "CHATTEXT" }], kiConsent: true, linkTemplate: "x",
    configBackups: [{ ts: Date.now(), data: { linkTemplate: "x", m365Auth: { refreshToken: "GEHEIM" } } }]
};
vm.runInContext(auszug(bg, "const BACKUP_EXCLUDE", "// ------------------------------------------------"), umgebung(alt));
ok("alte Sicherung wird von Tokens bereinigt", JSON.stringify(alt.configBackups).indexOf("GEHEIM") === -1 && alt.configBackups[0].data.linkTemplate === "x");
alt.configBackups = [];
vm.runInContext(auszug(bg, "const BACKUP_EXCLUDE", "// ------------------------------------------------"), umgebung(alt));
ok("neue Sicherung ohne Tokens", alt.configBackups.length === 1 && JSON.stringify(alt.configBackups).indexOf("GEHEIM") === -1);

let datei = "";
const optTeil = auszug(opt, "const BACKUP_EXCLUDE", "function renderBackups") + auszug(opt, "function flashStatus", "\n}\n") + "\n}\n" +
    auszug(opt, "function exportAllSettings", "// Host-Berechtigung fuer das") + auszug(opt, "function importAllSettings", "// ------------------------------------------------");
const optCtx = (speicher, inhalt) => umgebung(speicher, {
    Blob: function (t) { datei = t[0]; }, URL: { createObjectURL: () => "", revokeObjectURL() {} },
    document: { createElement: () => ({ click() {} }), getElementById: () => ({}) },
    confirm: () => true, alert: (t) => { throw new Error(t); }, loadAll() {}, updateHostPermissionUi() {},
    FileReader: function () { this.readAsText = () => { this.result = inhalt; this.onload(); }; }
});
vm.runInContext(optTeil + "exportAllSettings();", optCtx(alt));
ok("Export ohne Tokens, Chats, Personen, Zustimmung", !/GEHEIM|CHATTEXT|PERSON|kiConsent|configBackups/.test(datei) && /linkTemplate/.test(datei));
const fremd = JSON.stringify({ settings: { linkTemplate: "neu", kiConsent: true, m365Auth: { refreshToken: "FREMD" }, managedDefaultsApplied: "FREMD" } });
const ziel = { linkTemplate: "alt", brandName: "weg", m365Auth: { refreshToken: "EIGEN" }, chatConversations: [1], configBackups: [2], managedDefaultsApplied: "EIGEN" };
vm.runInContext(optTeil + "importAllSettings({}, 'replace');", optCtx(ziel, fremd));
ok("Ueberschreiben: Neues da, Altes weg, Eigenes bleibt", ziel.linkTemplate === "neu" && !("brandName" in ziel) && ziel.m365Auth.refreshToken === "EIGEN" &&
    ziel.chatConversations.length === 1 && ziel.configBackups.length === 1 && ziel.managedDefaultsApplied === "EIGEN" && !("kiConsent" in ziel));

// ---------------------------------------------------- Anrede
const anrede = vm.runInContext("(function () { const VORNAMEN_W = new Set(['anna', 'maria']), VORNAMEN_M = new Set(['thomas', 'karl']), VORNAMEN_UNISEX = new Set(['kim']);" +
    "const eigenN = new Set(), eigenW = new Set(), eigenM = new Set(); const duVonRaw = () => '';" +
    auszug(vor, "function normalizeVorname", "// Vorname des ersten Empfaengers") + auszug(vor, "const TITEL", "function buildAnrede") +
    auszug(vor, "function anredeInfo", "// Grusszeilen bei mehreren") + "return (n) => anredeInfo(null, n); })()", umgebung({}));
const sicher = (n, soll) => { const a = anrede(n); ok(n + " -> " + a.text, a.sicher && a.text === soll); };
sicher("Anna Schmidt", "Frau Schmidt");
sicher("Schmidt, Anna", "Frau Schmidt");
sicher("Anna von Berg", "Frau von Berg");
sicher("von der Berg, Thomas", "Herr von der Berg");
sicher("Dr. Thomas Müller", "Herr Müller");
sicher("Karl-Heinz Muster (WB)", "Herr Muster");
for (const [n, soll] of [["Anna Schmidt | Kanzlei Meier", "Frau Schmidt"], ["Thomas Müller - Muster GmbH", "Herr Müller"], ["Muster GmbH - Thomas Müller", "Herr Müller"]]) {
    const a = anrede(n);
    ok(n + " -> Auswahl mit " + soll, !a.sicher && a.wahl.indexOf(soll) !== -1);
}
ok("Muster GmbH bleibt neutral", !anrede("Muster GmbH").sicher && anrede("Muster GmbH").text === "Muster GmbH");

// ---------------------------------------------------- Auslastung
const S = require("../chromium/auslastung-modell.js");
const tag = (items, jetzt) => S.analyse({ items: items, work: [8, 17], workday: true }, jetzt);
let a = tag([{ start: 10, end: 10.5, status: "oof" }], 10.1);
ok("kurz abwesend: " + a.summary, a.statusText === "abwesend bis 10:30" && !a.restWeg && a.freeHours > 6);
ok("Urlaub ganztaegig", tag([{ start: 0, end: 24, status: "oof" }], 10).summary === "ganztägig abwesend");
ok("ab Mittag weg", tag([{ start: 12, end: 24, status: "oof" }], 13).summary === "abwesend bis Dienstende");
const teilzeit = S.parseResponse({ value: [{ scheduleId: "a@b.de", scheduleItems: [], workingHours: { daysOfWeek: ["monday"], startTime: "08:00:00", endTime: "12:00:00", timeZone: { name: "Customized Time Zone" } } }] }, "2026-12-22");
ok("Arbeitstage gelten auch bei anderer Zone", teilzeit["a@b.de"].workday === false);

// ---------------------------------------------------- Kalender-Fehler, Chat (asynchron)
(async () => {
    const graph = (status, code) => vm.runInContext(auszug(bg, "async function m365Graph", "// Terminobjekt aus dem") + auszug(bg, "async function m365DeleteEvent", "// Freigegebene Kalender des") + "m365DeleteEvent({ id: 'x' })",
        umgebung({}, {
            m365AccessToken: async () => "t", m365UserPath: () => "/me",
            fetch: async () => ({ ok: false, status: status, json: async () => ({ error: { code: code, message: "The specified object was not found in the store." } }) })
        }));
    ok("Absagen: Termin schon geloescht gilt als erledigt", (await graph(404, "ErrorItemNotFound")).fehlte === true);
    ok("Absagen: fehlendes Postfach bleibt ein Fehler", await graph(404, "ErrorInvalidUser").then(() => false, () => true));
    ok("Absagen: kein Zugriff bleibt ein Fehler", await graph(403, "ErrorAccessDenied").then(() => false, () => true));

    const jetzt = Date.now();
    const v = (id, ts, n) => ({ id: id, title: id, ts: ts, messages: new Array(n).fill({ role: "user", content: "x" }) });
    const sp = { chatConversations: [v("a", jetzt - 5, 1), v("neu", jetzt, 2)] };   // "neu" kam aus einem anderen Fenster, "c" wurde dort geloescht
    const cc = umgebung(sp, { renderConvList() {} });
    await vm.runInContext("const RETENTION_MS = 1e9, MAX_CONVOS = 50; let currentId = 'b'; let convos = [];" + auszug(chat, "let bekannt", "function currentConvo") +
        "convos = " + JSON.stringify([v("a", jetzt - 5, 1), v("b", jetzt - 1, 3), v("c", jetzt - 9, 1)]) + "; bekannt = new Set(['a', 'c']); persist(); persistKette", cc);
    ok("Chat: fremde Unterhaltung bleibt, eigene kommt dazu, geloeschte bleibt weg", sp.chatConversations.map((c) => c.id).join() === "neu,b,a");

    console.log(fehler ? fehler + " FEHLER" : "ALLE OK");
    process.exit(fehler ? 1 : 0);
})();
