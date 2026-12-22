// Version
// version = "2.2.0"  (Modul KI-Chat, klToolbox)
// datum   = "2026-12-22"
// autor   = "FK"
//
// Chat-Seite mit Unterhaltungs-Verlauf (wie ChatGPT): mehrere Chats in der
// Seitenleiste, automatische Titel, 30 Tage lokale Aufbewahrung
// (chatConversations), aktueller Chat via chatCurrentId. Bei Uebergabe per
// ?q= startet immer eine frische Unterhaltung.

let convos = [];        // [{id, title, ts, messages: [{role, content}]}]
let currentId = null;
let conversation = [];  // Nachrichten der aktuellen Unterhaltung (Referenz!)
let busy = false;

const RETENTION_MS = 30 * 24 * 3600 * 1000;
const MAX_CONVOS = 50;
const MAX_MSGS = 60;

// URL-Parameter: ?q=<Frage> (wird automatisch gesendet),
// ?provider=dgpt|innogpt (Override, z. B. "In InnoGPT fragen")
const urlParams = new URLSearchParams(location.search);
const providerOverride = ["dgpt", "innogpt"].includes(urlParams.get("provider"))
    ? urlParams.get("provider")
    : "";
const initialQuery = (urlParams.get("q") || "").trim();

function el(id) {
    return document.getElementById(id);
}

// ---------------------------------------------------------------- Markdown
// Bewusst als echte DOM-Knoten statt innerHTML (AMO-konform):
// ```bloecke``` -> <pre>, `inline` -> <code>, **fett** -> <b>.
function renderMarkdownInto(target, text) {
    const blockRe = /```[a-z0-9]*\n?([\s\S]*?)```/gi;
    const src = String(text);
    let last = 0;
    let m;
    while ((m = blockRe.exec(src)) !== null) {
        if (m.index > last) {
            appendInlineMd(target, src.slice(last, m.index));
        }
        const pre = document.createElement("pre");
        pre.textContent = m[1].replace(/\n$/, "");
        target.appendChild(pre);
        last = m.index + m[0].length;
    }
    if (last < src.length) {
        appendInlineMd(target, src.slice(last));
    }
}

function appendInlineMd(target, text) {
    const re = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
        if (m.index > last) {
            target.appendChild(document.createTextNode(text.slice(last, m.index)));
        }
        const tok = m[0];
        if (tok.charAt(0) === "*") {
            const b = document.createElement("b");
            b.textContent = tok.slice(2, -2);
            target.appendChild(b);
        } else {
            const c = document.createElement("code");
            c.textContent = tok.slice(1, -1);
            target.appendChild(c);
        }
        last = m.index + m[0].length;
    }
    if (last < text.length) {
        target.appendChild(document.createTextNode(text.slice(last)));
    }
}

function addBubble(cls, text) {
    const wrap = document.createElement("div");
    wrap.className = "msg " + cls;
    const bubble = document.createElement("div");
    bubble.className = "bubble";
    if (cls === "assistant") {
        renderMarkdownInto(bubble, text);
    } else {
        bubble.textContent = text;
    }
    wrap.appendChild(bubble);
    el("messages").appendChild(wrap);
    wrap.scrollIntoView({ behavior: "smooth", block: "end" });
    return wrap;
}

// ---------------------------------------------------------------- Verlauf

// Der Chat kann mehrfach offen sein (Tabs, Seitenleiste). Vor dem Schreiben
// deshalb den gespeicherten Stand einarbeiten, sonst gingen die Unterhaltungen
// der anderen Fenster verloren.
let bekannt = new Set();      // Kennungen, die zuletzt im Speicher standen
const geloescht = new Set();  // hier geloescht
let persistKette = Promise.resolve();

function einarbeiten(gespeichert) {
    const dort = new Map(gespeichert.filter((c) => c && c.id && Array.isArray(c.messages)).map((c) => [c.id, c]));
    // anderswo geloescht
    convos = convos.filter((c) => dort.has(c.id) || !bekannt.has(c.id) || c.id === currentId);
    for (const [id, c] of dort) {
        if (geloescht.has(id)) {
            continue;
        }
        const hier = convos.find((x) => x.id === id);
        if (!hier) {
            convos.push(c);
        } else if (c.ts > hier.ts) {
            // Inhalt tauschen, nicht das Array: "conversation" verweist darauf
            hier.ts = c.ts;
            hier.title = c.title;
            hier.messages.splice(0, hier.messages.length, ...c.messages);
        }
    }
}

function persist() {
    persistKette = persistKette.then(() => new Promise((resolve) => {
        chrome.storage.local.get({ chatConversations: [] }, (s) => {
            einarbeiten(Array.isArray(s.chatConversations) ? s.chatConversations : []);
            pruneConvos();
            chrome.storage.local.set({ chatConversations: convos, chatCurrentId: currentId }, () => {
                if (chrome.runtime.lastError) {
                    console.error("klToolbox Chat: Verlauf nicht gespeichert:", chrome.runtime.lastError.message);
                } else {
                    bekannt = new Set(convos.map((c) => c.id));
                }
                renderConvList();
                resolve();
            });
        });
    }));
}

function pruneConvos() {
    const cutoff = Date.now() - RETENTION_MS;
    convos = convos.filter((c) => c && c.ts >= cutoff && Array.isArray(c.messages));
    convos.sort((a, b) => b.ts - a.ts);
    if (convos.length > MAX_CONVOS) {
        convos.length = MAX_CONVOS;
    }
}

function currentConvo() {
    return convos.find((c) => c.id === currentId) || null;
}

function renderConvList() {
    const list = el("convList");
    list.textContent = "";
    if (convos.length === 0) {
        const empty = document.createElement("div");
        empty.className = "conv-empty";
        empty.textContent = "Noch keine Unterhaltungen.";
        list.appendChild(empty);
        return;
    }
    for (const c of convos) {
        const item = document.createElement("div");
        item.className = "conv" + (c.id === currentId ? " active" : "");
        const title = document.createElement("div");
        title.className = "conv-title";
        title.textContent = c.title || "Neue Unterhaltung";
        const date = document.createElement("div");
        date.className = "conv-date";
        const d = new Date(c.ts);
        date.textContent = d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" }) +
            ", " + d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) + " Uhr";
        const del = document.createElement("button");
        del.className = "conv-del";
        del.textContent = "✕";
        del.title = "Unterhaltung löschen";
        del.addEventListener("click", (e) => {
            e.stopPropagation();
            geloescht.add(c.id);
            convos = convos.filter((x) => x.id !== c.id);
            if (currentId === c.id) {
                startNew(false);
            }
            persist();
            renderConvList();
        });
        item.appendChild(title);
        item.appendChild(date);
        item.appendChild(del);
        item.addEventListener("click", () => openConvo(c.id));
        list.appendChild(item);
    }
}

function renderMessages() {
    el("messages").textContent = "";
    for (const m of conversation) {
        if (m && typeof m.content === "string" && (m.role === "user" || m.role === "assistant")) {
            addBubble(m.role, m.content);
        }
    }
}

function openConvo(id) {
    const c = convos.find((x) => x.id === id);
    if (!c) {
        return;
    }
    currentId = id;
    conversation = c.messages;
    persist();
    renderConvList();
    renderMessages();
    if (window.innerWidth <= 640) {
        el("sidebar").classList.remove("open");
    }
    el("input").focus();
}

function startNew(focus) {
    currentId = null;
    conversation = [];
    el("messages").textContent = "";
    renderConvList();
    persist();
    if (focus !== false) {
        el("input").focus();
    }
}

// Unterhaltung wird erst beim ersten Senden angelegt (Titel = erste Frage)
function ensureConvo(firstText) {
    if (currentId && currentConvo()) {
        return;
    }
    const c = {
        id: "c" + Date.now() + "-" + Math.floor(Math.random() * 10000),
        title: firstText.slice(0, 42) + (firstText.length > 42 ? "…" : ""),
        ts: Date.now(),
        messages: conversation
    };
    convos.unshift(c);
    currentId = c.id;
}

// ---------------------------------------------------------------- Meta/Branding
// Farbschema und Marke wie im Popup: Tokens haengen an --brand-*, hell/
// dunkel entscheidet color-scheme ueber html[data-theme].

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

function tintColor(hex, pct) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
    if (!m) {
        return hex;
    }
    const n = parseInt(m[1], 16);
    const f = (v) => Math.max(0, Math.min(255, Math.round(v + (255 - v) * pct)));
    const r = f((n >> 16) & 255), g = f((n >> 8) & 255), b = f(n & 255);
    return "#" + ((r << 16) | (g << 8) | b).toString(16).padStart(6, "0");
}

function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === "light" || theme === "dark") {
        root.dataset.theme = theme;
    } else {
        delete root.dataset.theme;
    }
}
try {
    chrome.storage.local.get({ theme: "auto" }, (s) => applyTheme(s.theme));
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes.theme) {
            applyTheme(changes.theme.newValue);
        }
    });
} catch (err) {
    console.warn("klToolbox: Farbschema nicht gesetzt:", err);
}

function updateMeta() {
    chrome.storage.local.get({
        provider: "dgpt", dgptModel: "claude-4.5-haiku",
        innogptModel: "gpt-5", azureDeployment: "",
        brandPrimary: "", brandAccent: "", brandIcon: "", brandIconDark: ""
    }, (s) => {
        const root = document.documentElement;
        if (s.brandIcon) {
            const light = document.querySelector(".brand-light");
            const dark = document.querySelector(".brand-dark");
            if (light) {
                light.src = s.brandIcon;
            }
            if (dark) {
                dark.src = s.brandIconDark || s.brandIcon;
            }
            const fav = document.querySelector("link[rel='icon']");
            if (fav) {
                fav.href = s.brandIcon;
            }
        }
        if (s.brandPrimary) {
            root.style.setProperty("--brand-p", s.brandPrimary);
            root.style.setProperty("--brand-p-100", tintColor(s.brandPrimary, 0.9));
            root.style.setProperty("--brand-p-300", tintColor(s.brandPrimary, 0.4));
            root.style.setProperty("--brand-p-600", shadeColor(s.brandPrimary, -0.15));
            root.style.setProperty("--brand-p-700", shadeColor(s.brandPrimary, -0.3));
        }
        if (s.brandAccent) {
            root.style.setProperty("--brand-a", s.brandAccent);
            root.style.setProperty("--brand-a-600", shadeColor(s.brandAccent, -0.14));
        }
        const provider = providerOverride || s.provider;
        const model = provider === "innogpt" ? s.innogptModel
            : (provider === "azure" ? (s.azureDeployment || "Deployment") : s.dgptModel);
        const provName = { dgpt: "DeutschlandGPT", innogpt: "InnoGPT", azure: "Azure OpenAI" }[provider] || provider;
        el("meta").textContent = provName + " · " + model;
    });
}

// ---------------------------------------------------------------- Senden

async function send() {
    if (busy) {
        return;
    }
    const input = el("input");
    const text = input.value.trim();
    if (!text) {
        return;
    }
    input.value = "";
    busy = true;
    el("send").disabled = true;

    ensureConvo(text);
    // Ziel festhalten: waehrend der Antwort kann eine andere Unterhaltung offen sein
    const verlauf = conversation;
    const ziel = currentConvo();
    conversation.push({ role: "user", content: text });
    addBubble("user", text);
    const loading = addBubble("assistant loading", "denkt nach…");

    const payload = { type: "kiChat", messages: conversation.filter((m) => m.role === "user" || m.role === "assistant") };
    if (providerOverride) {
        payload.provider = providerOverride;
    }
    chrome.runtime.sendMessage(payload, (resp) => {
        const weg = chrome.runtime.lastError;
        loading.remove();
        busy = false;
        el("send").disabled = false;
        el("input").focus();

        const nochOffen = conversation === verlauf;
        if (weg || !resp || !resp.ok) {
            verlauf.pop(); // User-Nachricht zuruecknehmen, damit Retry sauber ist
            const err = weg ? weg.message : (resp && resp.error ? resp.error : "keine Antwort");
            addBubble("error", (nochOffen ? "Fehler: " : "Fehler in „" + ((ziel && ziel.title) || "anderer Unterhaltung") + "“: ") + err);
            return;
        }
        verlauf.push({ role: "assistant", content: resp.text });
        if (nochOffen) {
            addBubble("assistant", resp.text);
        }
        const c = ziel;
        if (c) {
            c.ts = Date.now();
            if (c.messages.length > MAX_MSGS) {
                c.messages.splice(0, c.messages.length - MAX_MSGS);
            }
        }
        pruneConvos();
        persist();
        renderConvList();
    });
}

// ---------------------------------------------------------------- Init

document.addEventListener("DOMContentLoaded", () => {
    updateMeta();
    el("send").addEventListener("click", send);
    el("input").addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            send();
        }
    });
    el("newChat").addEventListener("click", () => startNew(true));
    el("convToggle").addEventListener("click", () => {
        el("sidebar").classList.toggle("open");
    });

    chrome.storage.local.get({ chatConversations: null, chatHistory: null, chatCurrentId: null }, (s) => {
        convos = Array.isArray(s.chatConversations) ? s.chatConversations : [];
        bekannt = new Set(convos.map((c) => c && c.id));
        // Migration: alter Einzel-Verlauf (chatHistory) -> eigene Unterhaltung
        if (!Array.isArray(s.chatConversations) && Array.isArray(s.chatHistory) && s.chatHistory.length > 0) {
            convos = [{ id: "c-migration", title: "Bisheriger Verlauf", ts: Date.now(), messages: s.chatHistory }];
            chrome.storage.local.remove("chatHistory");
        }
        pruneConvos();
        if (initialQuery) {
            // Uebergebene Frage: frische Unterhaltung, dann automatisch senden
            startNew(true);
            renderConvList();
            el("input").value = initialQuery;
            send();
            return;
        }
        const target = convos.find((c) => c.id === s.chatCurrentId) || convos[0];
        if (target) {
            openConvo(target.id);
        } else {
            startNew(true);
        }
    });
});
