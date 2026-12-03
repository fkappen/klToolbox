// Version
// version = "1.0.0"  (Modul Seitenmenue, klToolbox)
// datum   = "2026-12-01"
// autor   = "FK"
//
// Baut fuer Optionen und Hilfe ein Menue aus den Ueberschriften der Seite:
//   Hauptpunkte = <h2>, Unterpunkte = <h3> bzw. <fieldset><legend> darunter.
// Der aktuelle Abschnitt wird beim Scrollen markiert, das Suchfeld grenzt
// die Menuepunkte ein (Enter springt zum ersten Treffer). Die Seiten selbst
// bleiben unveraendert - Ueberschriften ohne id bekommen nur eine id als
// Sprungziel. Braucht keine chrome-API. Aussehen: seitenmenue.css.

(function () {
    "use strict";

    function slug(text, vergeben) {
        let s = String(text).toLowerCase()
            .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
            .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
        if (!s) {
            s = "abschnitt";
        }
        let id = "m-" + s;
        let n = 2;
        while (vergeben.has(id) || document.getElementById(id)) {
            id = "m-" + s + "-" + n;
            n++;
        }
        vergeben.add(id);
        return id;
    }

    // Menuetext: Klammerzusaetze kuerzen die Zeile ("Ticket-Termin (Outlook-…)")
    function kurz(el) {
        const t = (el.textContent || "").replace(/\s+/g, " ").trim();
        const ohne = t.replace(/\s*\([^)]*\)\s*$/, "").trim();
        return { voll: t, text: ohne || t };
    }

    function baue() {
        if (document.querySelector(".klt-menue")) {
            return;
        }
        const ziele = Array.from(document.querySelectorAll("body > h2, body > h3, body > fieldset > legend"));
        if (ziele.filter((z) => z.tagName === "H2").length < 3) {
            return;
        }
        const vergeben = new Set();
        const eintraege = [];
        for (const z of ziele) {
            // Sprungziel: bei <legend> das ganze <fieldset>
            const anker = z.tagName === "LEGEND" ? z.parentElement : z;
            if (!anker.id) {
                anker.id = slug(z.textContent, vergeben);
            }
            const k = kurz(z);
            const a = document.createElement("a");
            a.href = "#" + anker.id;
            a.textContent = k.text;
            a.title = k.voll;
            if (z.tagName !== "H2") {
                a.className = "sub";
            }
            eintraege.push({ a: a, anker: anker, haupt: z.tagName === "H2", suche: k.voll.toLowerCase() });
        }

        const nav = document.createElement("nav");
        nav.className = "klt-menue";
        nav.setAttribute("aria-label", "Abschnitte dieser Seite");
        const feld = document.createElement("input");
        feld.type = "search";
        feld.placeholder = "Abschnitt suchen …";
        feld.setAttribute("aria-label", "Abschnitt suchen");
        const liste = document.createElement("div");
        liste.className = "klt-menue-liste";
        for (const e of eintraege) {
            liste.appendChild(e.a);
        }
        const leer = document.createElement("div");
        leer.className = "klt-menue-leer";
        leer.textContent = "Kein Abschnitt gefunden.";
        leer.hidden = true;
        liste.appendChild(leer);
        nav.appendChild(feld);
        nav.appendChild(liste);

        // Breite des Inhalts fuer die gemeinsame Zentrierung (Optionen 760,
        // Hilfe 860) - vor dem Umbau messen
        const max = parseFloat(getComputedStyle(document.body).maxWidth);
        if (max > 0) {
            document.body.style.setProperty("--klt-menue-inhalt", max + "px");
        }
        const h1 = document.querySelector("body > h1");
        if (h1 && h1.nextSibling) {
            document.body.insertBefore(nav, h1.nextSibling);
        } else {
            document.body.insertBefore(nav, document.body.firstChild);
        }
        document.body.classList.add("klt-hat-menue");

        // ---- Suche: Treffer im Hauptpunkt zeigt auch dessen Unterpunkte;
        // Treffer im Unterpunkt zeigt den Hauptpunkt dazu
        function filtere() {
            const q = feld.value.trim().toLowerCase();
            let hauptTrifft = false;
            let letzterHaupt = null;
            let sichtbar = 0;
            for (const e of eintraege) {
                const trifft = !q || e.suche.indexOf(q) !== -1;
                if (e.haupt) {
                    hauptTrifft = trifft;
                    letzterHaupt = e;
                    e.a.hidden = !trifft;
                } else {
                    e.a.hidden = !(trifft || hauptTrifft);
                    if (trifft && letzterHaupt) {
                        letzterHaupt.a.hidden = false;
                    }
                }
            }
            for (const e of eintraege) {
                if (!e.a.hidden) {
                    sichtbar++;
                }
            }
            leer.hidden = sichtbar > 0;
        }
        feld.addEventListener("input", filtere);
        feld.addEventListener("keydown", (ev) => {
            if (ev.key === "Enter") {
                const q = feld.value.trim().toLowerCase();
                const erster = eintraege.find((e) => !e.a.hidden && (!q || e.suche.indexOf(q) !== -1));
                if (erster) {
                    erster.a.click();
                }
            } else if (ev.key === "Escape" && feld.value) {
                feld.value = "";
                filtere();
            }
        });

        // ---- aktuellen Abschnitt markieren: letzte Ueberschrift oberhalb der
        // Lesemarke; am Seitenende der letzte Abschnitt
        let aktiv = null;
        let geplant = false;
        function markiere() {
            geplant = false;
            const marke = 120;
            let treffer = null;
            for (const e of eintraege) {
                // ausgeblendete Abschnitte haben keine Lage
                if (e.anker.getClientRects().length === 0) {
                    continue;
                }
                if (e.anker.getBoundingClientRect().top <= marke) {
                    treffer = e;
                } else {
                    break;
                }
            }
            if (!treffer) {
                treffer = eintraege[0];
            }
            if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) {
                treffer = eintraege[eintraege.length - 1];
            }
            if (treffer === aktiv) {
                return;
            }
            if (aktiv) {
                aktiv.a.classList.remove("aktiv");
            }
            aktiv = treffer;
            aktiv.a.classList.add("aktiv");
            // Eintrag im Menue sichtbar halten, ohne die Seite zu bewegen
            const lr = liste.getBoundingClientRect();
            const ar = aktiv.a.getBoundingClientRect();
            if (ar.top < lr.top || ar.bottom > lr.bottom) {
                liste.scrollTop += ar.top - lr.top - lr.height / 2;
            }
            if (ar.left < lr.left || ar.right > lr.right) {
                liste.scrollLeft += ar.left - lr.left - lr.width / 2;
            }
        }
        function plane() {
            if (!geplant) {
                geplant = true;
                requestAnimationFrame(markiere);
            }
        }
        window.addEventListener("scroll", plane, { passive: true });
        window.addEventListener("resize", plane);
        // Listen der Optionen (Vorlagen, Bereiche …) entstehen erst nach dem
        // Laden der Einstellungen und verschieben die Abschnitte
        setTimeout(plane, 600);
        plane();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", baue);
    } else {
        baue();
    }
})();
