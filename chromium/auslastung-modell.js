/* klToolbox – Auslastung aus Microsoft 365 (Datenmodell, ohne DOM)
 *
 * Reine Funktionen, im Browser (window.KltSchedule) und in Node (module.exports) nutzbar.
 *  - buildRequest():  Request für POST /me/calendar/getSchedule
 *  - parseResponse(): Graph-Antwort → Modell je Postfach
 *  - analyse():       Modell + Uhrzeit → Status „jetzt“, freie Zeit, Auslastung
 *
 * Zeiten werden intern als Dezimalstunden des abgefragten Tages geführt (10.5 = 10:30).
 * Graph liefert Zeiten in der Zone aus dem Prefer-Header (sonst UTC). Deshalb immer mit
 * Prefer: outlook.timezone="W. Europe Standard Time" abfragen und die Uhrzeit direkt aus dem
 * String lesen – kein new Date(), das würde die Zone des Browsers dazwischenschieben.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KltSchedule = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var GRAPH_URL = 'https://graph.microsoft.com/v1.0/me/calendar/getSchedule';
  var TZ = 'W. Europe Standard Time';
  var DEFAULT_WORK = [8, 17];            // falls workingHours fehlt oder in anderer Zone steht
  var BLOCKING = { busy: true, tentative: true, oof: true };
  var WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function addDays(dateISO, days) {
    var p = dateISO.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }

  function weekday(dateISO) {
    var p = dateISO.split('-').map(Number);
    return WEEKDAYS[new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay()];
  }

  /** Request für einen ganzen Tag. mails: SMTP-Adressen, dateISO: 'YYYY-MM-DD'. */
  function buildRequest(mails, dateISO, opts) {
    opts = opts || {};
    var tz = opts.timeZone || TZ;
    var uniq = [];
    (mails || []).forEach(function (m) {
      var x = String(m || '').trim().toLowerCase();
      if (x && uniq.indexOf(x) === -1) uniq.push(x);
    });
    return {
      url: GRAPH_URL,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Prefer': 'outlook.timezone="' + tz + '"' },
      body: {
        schedules: uniq,
        startTime: { dateTime: dateISO + 'T00:00:00', timeZone: tz },
        endTime: { dateTime: addDays(dateISO, 1) + 'T00:00:00', timeZone: tz },
        availabilityViewInterval: opts.interval || 15
      }
    };
  }

  /** '2026-12-07T09:30:00.0000000' → Dezimalstunde relativ zu dateISO (vorheriger Tag → <0, Folgetag → >24) */
  function toHour(dt, dateISO) {
    if (!dt || typeof dt.dateTime !== 'string') return null;
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(dt.dateTime);
    if (!m) return null;
    var h = Number(m[2]) + Number(m[3]) / 60;
    if (m[1] === dateISO) return h;
    if (m[1] < dateISO) return h - 24 * dayDiff(m[1], dateISO);
    return h + 24 * dayDiff(dateISO, m[1]);
  }
  function dayDiff(a, b) {
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 864e5);
  }

  function parseTime(s) { // '08:00:00.0000000' → 8
    var m = /^(\d{2}):(\d{2})/.exec(s || '');
    return m ? Number(m[1]) + Number(m[2]) / 60 : null;
  }

  /**
   * Graph-Antwort → { [mailLowercase]: { items, work, workday, workFromDefault, error } }
   * Defensiv: fehlende Felder oder ein Fehlereintrag pro Postfach führen zu error, nie zu einer Ausnahme.
   */
  function parseResponse(json, dateISO, opts) {
    opts = opts || {};
    var tz = opts.timeZone || TZ;
    var defWork = opts.defaultWork || DEFAULT_WORK;
    var out = {};
    var list = json && Array.isArray(json.value) ? json.value : [];
    list.forEach(function (si) {
      var id = String((si && si.scheduleId) || '').toLowerCase();
      if (!id) return;
      if (si.error || !Array.isArray(si.scheduleItems)) {
        var msg = si.error && (si.error.message || si.error.responseCode) || 'keine Kalenderdaten';
        out[id] = { items: [], work: defWork.slice(), workday: true, workFromDefault: true, error: String(msg) };
        return;
      }
      var items = [];
      si.scheduleItems.forEach(function (it) {
        var s = toHour(it.start, dateISO), e = toHour(it.end, dateISO);
        if (s === null || e === null || e <= 0 || s >= 24 || e <= s) return;
        items.push({
          start: Math.max(0, s), end: Math.min(24, e),
          status: String(it.status || 'busy'),
          subject: it.subject || null, location: it.location || null, isPrivate: !!it.isPrivate
        });
      });
      items.sort(function (a, b) { return a.start - b.start; });

      var work = defWork.slice(), workday = true, fromDefault = true;
      var wh = si.workingHours;
      var whTz = wh && wh.timeZone && wh.timeZone.name;
      if (wh && whTz === tz) {
        var ws = parseTime(wh.startTime), we = parseTime(wh.endTime);
        if (ws !== null && we !== null && we > ws) { work = [ws, we]; fromDefault = false; }
      }
      // Die Arbeitstage gelten unabhaengig von der Zone
      if (wh && Array.isArray(wh.daysOfWeek) && wh.daysOfWeek.length) workday = wh.daysOfWeek.indexOf(weekday(dateISO)) !== -1;
      // Andere Zone (z. B. customTimeZone): Uhrzeiten nicht umrechnen, Standardzeit nehmen.
      out[id] = { items: items, work: work, workday: workday, workFromDefault: fromDefault, error: null };
    });
    return out;
  }

  function blockedAt(items, t) {
    var best = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!BLOCKING[it.status] || !(it.start <= t && t < it.end)) continue;
      if (!best || it.status === 'oof' || (it.status === 'busy' && best.status === 'tentative')) best = it;
    }
    return best;
  }

  function fmt(h) {
    var m = Math.round(h * 60);
    return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  }

  function fmtHours(h) {
    var r = Math.round(h * 2) / 2;
    return r.toLocaleString('de-DE', { minimumFractionDigits: r % 1 ? 1 : 0, maximumFractionDigits: 1 }) + ' h';
  }

  /**
   * Status für den Zeitpunkt now (Dezimalstunde).
   * tone: 'free' | 'busy' | 'oof' | 'off' (außer Dienst / kein Arbeitstag) | 'unknown'
   */
  function analyse(m, now) {
    if (!m || m.error) {
      return { tone: 'unknown', statusText: 'kein Kalender', freeHours: null, bookedHours: null, load: null, summary: 'keine Kalenderdaten' };
    }
    var ws = m.work[0], we = m.work[1], step = 1 / 12;
    var booked = 0, free = 0;
    for (var x = ws; x < we - 1e-9; x += step) {
      var mid = x + step / 2;
      if (blockedAt(m.items, mid)) booked += step;
      else if (mid >= now) free += step;
    }
    var span = we - ws;
    var cur = blockedAt(m.items, now);
    var tone, text, until = null, restWeg = false;
    if (cur && cur.status === 'oof') {
      // Nur bis Dienstende abwesend heisst "abwesend"; sonst mit Uhrzeit
      tone = 'oof';
      until = cur.end;
      for (var g = 0; g < 50; g++) { var nx = blockedAt(m.items, until + 1e-6); if (!nx || nx.status !== 'oof') break; until = nx.end; }
      restWeg = until >= we - 1e-9;
      text = restWeg ? 'abwesend' : 'abwesend bis ' + fmt(until);
    }
    else if (!m.workday) { tone = 'off'; text = 'kein Arbeitstag'; }
    else if (cur) {
      until = cur.end;
      for (var guard = 0; guard < 50; guard++) { var n = blockedAt(m.items, until + 1e-6); if (!n) break; until = n.end; }
      tone = 'busy';
      text = (cur.status === 'tentative' ? 'vorläufig belegt bis ' : 'im Termin bis ') + fmt(until);
    } else if (now < ws || now >= we) { tone = 'off'; text = now < ws ? 'Dienstbeginn ' + fmt(ws) : 'außer Dienst'; }
    else {
      var next = null;
      m.items.forEach(function (i) { if (BLOCKING[i.status] && i.start > now && (next === null || i.start < next)) next = i.start; });
      tone = 'free';
      text = next !== null && next < we ? 'frei bis ' + fmt(next) : 'frei bis Dienstende';
      until = next;
    }
    if (!m.workday) free = 0;
    var load = span > 0 ? booked / span : null;
    var summary = restWeg ? (cur.start <= ws + 1e-9 ? 'ganztägig abwesend' : 'abwesend bis Dienstende')
      : text + ', heute noch ' + fmtHours(free) + ' frei' + (load !== null ? ', ' + Math.round(load * 100) + ' % gebucht' : '');
    return { tone: tone, statusText: text, until: until, freeHours: free, bookedHours: booked, load: load, summary: summary, restWeg: restWeg };
  }

  return {
    GRAPH_URL: GRAPH_URL, TZ: TZ, DEFAULT_WORK: DEFAULT_WORK,
    buildRequest: buildRequest, parseResponse: parseResponse, analyse: analyse,
    fmt: fmt, fmtHours: fmtHours, _toHour: toHour
  };
});
