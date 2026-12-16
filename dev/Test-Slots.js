// Prueft chromium/slots-modell.js: node dev/Test-Slots.js
const S = require("../chromium/slots-modell.js");
let fehler = 0;
function ok(name, wahr) {
    console.log((wahr ? "OK      " : "FEHLER  ") + name);
    if (!wahr) { fehler++; }
}
const d = (t, h, m) => new Date(2026, 11, t, h || 0, m || 0);
const basis = { belegt: [], von: d(17), bis: d(31), tagVon: 480, tagBis: 1020, dauer: 120, anzahl: 3, mittag: true, jetzt: d(16, 10) };
const mit = (x) => S.suche(Object.assign({}, basis, x));
const text = (l) => l.map((s) => s.start.getDate() + "@" + s.start.getHours() + ":" + s.start.getMinutes()).join(" ");

let r = mit({});
ok("drei Vorschlaege auf drei Tagen, Wechsel vormittags/nachmittags: " + text(r.wahl), text(r.wahl) === "17@8:0 18@13:0 21@8:0");
ok("sechs weitere", r.weitere.length === 6);
r = mit({ anzahl: 20 });
const alle = r.wahl.concat(r.weitere);
ok("kein Wochenende", alle.every((s) => s.start.getDay() > 0 && s.start.getDay() < 6));
ok("keine Weihnachtsfeiertage", alle.every((s) => [25, 26].indexOf(s.start.getDate()) === -1));
ok("keine Ueberschneidung untereinander", alle.every((a, i) => alle.every((b, j) => i === j || a.end <= b.start || b.end <= a.start)));
ok("Mittag frei", alle.every((s) => s.end <= new Date(s.start).setHours(12, 0) || s.start >= new Date(s.start).setHours(13, 0)));
ok("Ende innerhalb der Tageszeit", alle.every((s) => s.end.getHours() * 60 + s.end.getMinutes() <= 1020));
r = mit({ belegt: [{ start: d(17), end: d(18) }, { start: d(18, 12), end: d(18, 18) }], anzahl: 2 });
ok("ganzer Tag belegt, Nachmittag belegt: " + text(r.wahl), text(r.wahl) === "18@8:0 21@13:0");
r = mit({ belegt: [{ start: d(17, 8), end: d(17, 9) }], bis: d(17), anzahl: 1 });
ok("schliesst direkt an einen Termin an: " + text(r.wahl), text(r.wahl) === "17@9:0");
r = mit({ von: d(16), bis: d(16), dauer: 60, mittag: false, anzahl: 1 });
ok("heute mit einer Stunde Vorlauf: " + text(r.wahl), text(r.wahl) === "16@11:0");
ok("nichts frei", mit({ belegt: [{ start: d(1), end: d(31, 23) }] }).wahl.length === 0);
ok("Dauer laenger als der Tag", mit({ dauer: 600 }).wahl.length === 0);
ok("Feiertage 2027 (Karfreitag, Ostermontag, Himmelfahrt, Pfingstmontag)",
    [[2, 26], [2, 29], [4, 6], [4, 17]].every((x) => S.istFeiertag(new Date(2027, x[0], x[1]))) && !S.istFeiertag(new Date(2027, 2, 25)));
ok("Status: frei und woanders taetig blockieren nicht", !S.blockiert("free") && !S.blockiert("workingElsewhere") && S.blockiert("tentative") && S.blockiert("oof") && S.blockiert(""));
const links = S.buchungslinks([{ name: " A ", url: " https://b.example/x?a=b&c=d " }, { name: "B", url: "http://b.example/x" }, null, { url: "https://b.example/y", text: "Hier:", ticket: false }, { name: "C", url: "https://b.example/x\" y" }]);
ok("Buchungslinks: nur https, Namen ergaenzt", links.length === 2 && links[0].name === "A" && links[0].url === "https://b.example/x?a=b&c=d" && links[1].name === "Buchungslink 2");
ok("Buchungstext Sie/Du mit Ticketnummer", /können Sie[^]*\nhttps:\/\/b\.example\/x\?a=b&c=d\n[^]*geben Sie[^]*#123456 an/.test(S.buchungstext(links[0], "123456", false)) && /kannst du[^]*gib bei/.test(S.buchungstext(links[0], "123456", true)));
ok("Buchungstext ohne Nummer und mit eigenem Satz", S.buchungstext(links[1], "123456", false) === "Hier:\n\nhttps://b.example/y\n" && S.buchungstext(links[0], "", false).indexOf("Ticketnummer") === -1);
console.log(fehler ? fehler + " FEHLER" : "ALLE OK");
process.exitCode = fehler ? 1 : 0;
