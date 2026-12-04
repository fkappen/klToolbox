// Version
// version = "1.0.0"  (Seite "Was ist neu?", klToolbox)
// datum   = "2026-12-04"
// autor   = "FK"
//
// Zeigt alle Eintraege aus neu.json (neueste zuerst). Das Oeffnen der Seite
// gilt als gelesen: Der Hinweis im Ticketsystem und im Popup verschwindet.

(function () {
    const liste = document.getElementById("liste");
    const stand = document.getElementById("stand");
    stand.textContent = "Installierte Version: " + chrome.runtime.getManifest().version;

    fetch(chrome.runtime.getURL("neu.json")).then((res) => {
        if (!res.ok) {
            throw new Error("HTTP " + res.status);
        }
        return res.json();
    }).then((daten) => {
        const eintraege = (daten && Array.isArray(daten.eintraege)) ? daten.eintraege : [];
        liste.textContent = "";
        for (const e of eintraege) {
            if (!e || typeof e.v !== "string" || !Array.isArray(e.p)) {
                continue;
            }
            const h = document.createElement("h2");
            h.textContent = "Version " + e.v + (e.d ? " · " + e.d : "");
            liste.appendChild(h);
            const ul = document.createElement("ul");
            for (const p of e.p) {
                const li = document.createElement("li");
                li.textContent = String(p);
                ul.appendChild(li);
            }
            liste.appendChild(ul);
        }
        if (!liste.firstChild) {
            liste.textContent = "Keine Einträge vorhanden.";
        }
    }).catch((err) => {
        console.warn("klToolbox: neu.json nicht ladbar:", err);
        liste.textContent = "Die Liste der Neuerungen konnte nicht geladen werden.";
    });

    try {
        chrome.runtime.sendMessage({ type: "neuGesehen" }, () => {
            if (chrome.runtime.lastError) {
                console.warn("klToolbox: Lesebestätigung nicht gespeichert:", chrome.runtime.lastError.message);
            }
        });
    } catch (err) {
        console.warn("klToolbox: Lesebestätigung nicht gespeichert:", err);
    }
})();
