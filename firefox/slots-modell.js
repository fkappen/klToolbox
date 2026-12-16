// Version
// version = "1.1.0"  (Terminslots, Datenmodell, klToolbox)
// datum   = "2026-12-16"
// autor   = "FK"
//
// Reine Rechenlogik fuer "Terminslots finden" (content-slots.js): aus
// belegten Zeiten freie Vorschlaege bilden. Ohne DOM und ohne Browser-API,
// damit sie sich mit Node pruefen laesst (dev/Test-Slots.js).
(function (root) {
    "use strict";

    const RASTER_MIN = 30;      // Vorschlaege beginnen im 30-Minuten-Raster
    const VORLAUF_MIN = 60;     // heute fruehestens in einer Stunde
    const WEITERE = 6;          // zusaetzliche Zeiten zum Austauschen
    const NACHMITTAG = 13 * 60;

    function tagOhneZeit(d) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }

    function plusTage(d, n) {
        return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
    }

    // Ostersonntag (Gauss/Meeus, gregorianisch)
    function ostern(jahr) {
        const a = jahr % 19, b = Math.floor(jahr / 100), c = jahr % 100;
        const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
        const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
        const m = Math.floor((a + 11 * h + 22 * l) / 451);
        const x = h + l - 7 * m + 114;
        return new Date(jahr, Math.floor(x / 31) - 1, (x % 31) + 1);
    }

    // Nur bundesweite Feiertage - regionale kennt die Erweiterung nicht
    function istFeiertag(d) {
        const fest = [[1, 1], [5, 1], [10, 3], [12, 25], [12, 26]];
        if (fest.some((f) => f[0] === d.getMonth() + 1 && f[1] === d.getDate())) {
            return true;
        }
        const o = ostern(d.getFullYear());
        const t = tagOhneZeit(d).getTime();
        return [-2, 1, 39, 50].some((n) => plusTage(o, n).getTime() === t);
    }

    function ueberlappt(a, b) {
        return a.start < b.end && b.start < a.end;
    }

    function istFrei(slot, belegt) {
        return !belegt.some((b) => ueberlappt(slot, b));
    }

    // Kalendereintrag blockiert: gebucht, vorlaeufig, abwesend. "Frei" und
    // "woanders taetig" nicht. Unbekannter Status gilt als belegt.
    function blockiert(showAs) {
        return showAs !== "free" && showAs !== "workingElsewhere";
    }

    // Alle freien Startzeiten eines Tages
    function kandidaten(tag, o) {
        const out = [];
        const ab = o.jetzt.getTime() + VORLAUF_MIN * 60000;
        const zeit = (min) => new Date(tag.getFullYear(), tag.getMonth(), tag.getDate(), Math.floor(min / 60), min % 60);
        const belegt = o.mittag ? o.belegt.concat([{ start: zeit(12 * 60), end: zeit(13 * 60) }]) : o.belegt;
        for (let m = o.tagVon; m + o.dauer <= o.tagBis; m += RASTER_MIN) {
            const slot = { start: zeit(m), end: zeit(m + o.dauer), min: m };
            if (slot.start.getTime() >= ab && istFrei(slot, belegt)) {
                out.push(slot);
            }
        }
        return out;
    }

    // o: { belegt:[{start,end}], von, bis (Tage), tagVon, tagBis (Minuten),
    //      dauer (Minuten), anzahl, mittag, jetzt }
    // Erst je Tag ein Vorschlag, im Wechsel vormittags und nachmittags;
    // reichen die Tage nicht, kommt je Tag ein weiterer dazu.
    function suche(o) {
        const tage = [];
        for (let t = tagOhneZeit(o.von); t <= o.bis; t = plusTage(t, 1)) {
            if (t.getDay() !== 0 && t.getDay() !== 6 && !istFeiertag(t)) {
                const k = kandidaten(t, o);
                if (k.length > 0) {
                    tage.push({ frei: k, gewaehlt: [] });
                }
            }
        }
        const alle = [];
        const ziel = o.anzahl + WEITERE;
        for (let runde = 0, neu = true; neu && alle.length < ziel; runde++) {
            neu = false;
            for (let i = 0; i < tage.length && alle.length < ziel; i++) {
                const tag = tage[i];
                const offen = tag.frei.filter((s) => istFrei(s, tag.gewaehlt));
                if (offen.length === 0) {
                    continue;
                }
                const nachmittags = (i + runde) % 2 === 1;
                const s = offen.find((x) => (x.min >= NACHMITTAG) === nachmittags) || offen[0];
                tag.gewaehlt.push(s);
                alle.push(s);
                neu = true;
            }
        }
        const sortiert = (l) => l.sort((a, b) => a.start - b.start);
        return { wahl: sortiert(alle.slice(0, o.anzahl)), weitere: sortiert(alle.slice(o.anzahl)) };
    }

    // ---------------------------------------------------------- Buchungslinks
    // Eintrag (Optionen, Schluessel buchungslinks):
    // { name, url, text, textDu, ticket } - text/textDu leer = Standardsatz,
    // ticket = um Angabe der Ticketnummer bitten

    const LINK_TEXT = "Einen passenden Termin können Sie hier direkt buchen:";
    const LINK_TEXT_DU = "Einen passenden Termin kannst du hier direkt buchen:";

    function linkOk(url) {
        return /^https:\/\/[^\s\/]+\.[^\s<>"]+$/i.test(String(url || "").trim());
    }

    // Nur brauchbare Eintraege, in der Reihenfolge der Optionen
    function buchungslinks(liste) {
        return (Array.isArray(liste) ? liste : [])
            .filter((x) => x && typeof x === "object" && linkOk(x.url))
            .map((x, i) => ({
                name: String(x.name || "").trim() || "Buchungslink " + (i + 1),
                url: String(x.url).trim(),
                text: String(x.text || "").trim(),
                textDu: String(x.textDu || "").trim(),
                ticket: x.ticket !== false
            }));
    }

    // Der Link steht in einer eigenen Zeile, damit er klickbar eingefuegt wird
    function buchungstext(link, nr, du) {
        return (du ? (link.textDu || LINK_TEXT_DU) : (link.text || LINK_TEXT)) +
            "\n\n" + link.url + "\n" +
            (link.ticket && nr
                ? "\nBitte " + (du ? "gib" : "geben Sie") + " bei der Buchung die Ticketnummer #" + nr + " an.\n"
                : "");
    }

    const api = {
        linkOk: linkOk, buchungslinks: buchungslinks, buchungstext: buchungstext, LINK_TEXT: LINK_TEXT, LINK_TEXT_DU: LINK_TEXT_DU,
        suche: suche, istFrei: istFrei, istFeiertag: istFeiertag, blockiert: blockiert, plusTage: plusTage
    };
    if (typeof module !== "undefined" && module.exports) {
        module.exports = api;
    } else {
        root.KltSlots = api;
    }
})(typeof window !== "undefined" ? window : this);
