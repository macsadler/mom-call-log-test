/* MOM Call Log — installable test app (v3 engine). Test data only. */
(function () {
  "use strict";
  var CFG = window.MOM_CONFIG || {};
  var MAX_WHO = 200, MAX_NOTES = 4000, FUTURE_SLACK_MS = 10 * 60 * 1000;
  var TOKEN_KEY = "mom.calllog.v3.idtoken";
  var $ = function (id) { return document.getElementById(id); };
  var me = null, allEntries = [], editing = null, busy = false, toastTimer = 0, pendingRequestId = null, gisReady = false;

  /* ---------- sign-in (Google Identity Services) ---------- */
  function clientIdSet() { return CFG.GOOGLE_CLIENT_ID && CFG.GOOGLE_CLIENT_ID.indexOf("PASTE") !== 0; }
  function decodeJwt(t) {
    try {
      var p = t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      p += "===".slice((p.length + 3) % 4);
      return JSON.parse(decodeURIComponent(Array.prototype.map.call(atob(p), function (c) { return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2); }).join("")));
    } catch (e) { return null; }
  }
  function savedToken() {
    try {
      var t = localStorage.getItem(TOKEN_KEY); if (!t) return null;
      var p = decodeJwt(t); if (!p || !p.exp || p.exp * 1000 < Date.now() + 60000) return null;
      return t;
    } catch (e) { return null; }
  }
  function saveToken(t) { try { localStorage.setItem(TOKEN_KEY, t); } catch (e) {} }
  function clearToken() { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

  function loadGis() {
    return new Promise(function (resolve, reject) {
      if (window.google && google.accounts && google.accounts.id) return resolve();
      var s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client"; s.async = true;
      s.onload = function () { resolve(); }; s.onerror = function () { reject(new Error("Google sign-in could not load. Check your connection.")); };
      document.head.appendChild(s);
    });
  }
  function initGis() {
    if (gisReady) return Promise.resolve();
    return loadGis().then(function () {
      google.accounts.id.initialize({
        client_id: CFG.GOOGLE_CLIENT_ID,
        callback: function (resp) { onCredential(resp && resp.credential); },
        auto_select: true,
        cancel_on_tap_outside: false,
        use_fedcm_for_prompt: true
      });
      gisReady = true;
    });
  }
  function showSignIn(message) {
    $("gate").hidden = true; $("app").hidden = true; $("signin").hidden = false;
    $("me-avatar").hidden = true; $("menu").hidden = true;
    $("signin-msg").textContent = message || "";
    if (!clientIdSet()) { $("signin-msg").textContent = "Google sign-in is not set up yet (no client ID in config.js)."; return; }
    initGis().then(function () {
      var box = $("gis-button"); box.textContent = "";
      google.accounts.id.renderButton(box, { type: "standard", theme: "filled_blue", size: "large", shape: "pill", text: "signin_with", width: 280 });
      if (!message) google.accounts.id.prompt();
    }).catch(function (err) { $("signin-msg").textContent = err.message; });
  }
  function onCredential(token) {
    if (!token) return;
    saveToken(token);
    $("signin-msg").textContent = "Checking…";
    load();
  }
  function signOut() {
    clearToken(); me = null; allEntries = [];
    try { if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect(); } catch (e) {}
    showSignIn("You're signed out.");
  }

  /* ---------- backend ---------- */
  function api(action, payload, attempt) {
    var token = savedToken();
    if (!token) return Promise.reject(Object.assign(new Error("Sign in again."), { auth: true }));
    var body = Object.assign({ action: action, idToken: token }, payload || {});
    return fetch(CFG.BACKEND_URL, {
      method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body), redirect: "follow", cache: "no-store"
    }).then(function (r) { return r.text(); }, function (err) {
      // Network failure: retry once with the same request (and same requestId).
      if (!attempt) return new Promise(function (res) { setTimeout(res, 1200); }).then(function () { return api(action, payload, 1); }).then(function (d) { return JSON.stringify(d); });
      throw new Error(navigator.onLine === false ? "You're offline. Try again when you're back online." : "Could not reach the call log. Try again.");
    }).then(function (text) {
      if (typeof text !== "string") return text;
      var data; try { data = JSON.parse(text); } catch (e) { throw new Error("Could not read the call log's answer."); }
      if (!data || !data.ok) {
        var msg = (data && data.error) || "Something went wrong.";
        var authErr = /sign in|not on the call log list|did not come from this app|not verified|not set up/i.test(msg);
        throw Object.assign(new Error(msg), { auth: authErr });
      }
      return data;
    });
  }

  /* ---------- helpers ---------- */
  var pad = function (v) { return String(v).padStart(2, "0"); };
  function toLocalInput(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + "T" + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function fromLocalInput(v) { var d = new Date(v); return isNaN(d.getTime()) ? null : d; }
  function sameDay(a, b) { return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate(); }
  function formatWhen(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return String(iso || "");
    var time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    var now = new Date(), y = new Date(now.getTime() - 86400000);
    if (sameDay(d, now)) return "Today · " + time;
    if (sameDay(d, y)) return "Yesterday · " + time;
    var opts = { weekday: "short", month: "short", day: "numeric" };
    if (d.getFullYear() !== now.getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString(undefined, opts) + " · " + time;
  }
  function tz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; } }
  function newRequestId() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2); }
  function initials(name) { return String(name || "").split(/\s+/).filter(Boolean).filter(function (w) { return w !== "Elder"; }).slice(0, 2).map(function (w) { return w[0].toUpperCase(); }).join(""); }
  function byNewest(a, b) { return a.at === b.at ? 0 : (a.at < b.at ? 1 : -1); }
  function assistantOf(e) { var s = String(e.source || ""); return s.indexOf("assistant:") === 0 ? s.slice(10) : ""; }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function toast(text) { var t = $("toast"); t.textContent = text; t.hidden = false; $("live").textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 1800); }
  function resetWhen() { $("when").hidden = true; $("when").value = ""; $("when-now").hidden = false; }
  function check(who, notes) {
    if (!who || !notes) return "Add who called and what happened.";
    if (who.length > MAX_WHO) return "That name is too long.";
    if (notes.length > MAX_NOTES) return "That note is too long.";
    return "";
  }
  function handleError(err, msgEl) {
    if (err && err.auth) { clearToken(); showSignIn(err.message); return; }
    msgEl.textContent = (err && err.message) || "Something went wrong. Try again.";
  }

  /* ---------- render ---------- */
  function renderCards() {
    var q = $("search").value.trim().toLowerCase();
    var shown = allEntries.slice().sort(byNewest).filter(function (e) {
      return !q || [e.who, e.notes, e.writer, e.editedBy].some(function (v) { return String(v || "").toLowerCase().indexOf(q) !== -1; });
    });
    $("count").textContent = allEntries.length === 1 ? "1 call" : allEntries.length + " calls";
    var list = $("cards"); list.textContent = "";
    if (!shown.length) { list.appendChild(el("li", "empty", q ? "Nothing matches \u201c" + $("search").value.trim() + "\u201d." : "No calls yet.")); return; }
    shown.forEach(function (e) {
      var li = el("li", "card"); li.tabIndex = 0; li.setAttribute("role", "button"); li.setAttribute("aria-label", "Open call with " + e.who);
      var top = el("div", "card-top"), head = el("div");
      head.appendChild(el("h3", "", e.who)); head.appendChild(el("p", "when", formatWhen(e.at)));
      top.appendChild(head); li.appendChild(top);
      li.appendChild(el("p", "notes", e.notes));
      if (e.editedBy) li.appendChild(el("p", "edited", "Edited by " + e.editedBy + (e.editedAt ? " · " + formatWhen(e.editedAt) : "")));
      var foot = el("div", "card-foot");
      foot.appendChild(el("div", "avatar sm", initials(e.writer)));
      var by = el("div", "by"); by.appendChild(document.createTextNode("Written by ")); by.appendChild(el("b", "", e.writer));
      var a = assistantOf(e); if (a) by.appendChild(el("span", "chip", "filed by " + a));
      foot.appendChild(by);
      var edit = el("button", "edit-btn", "Edit"); edit.type = "button";
      edit.addEventListener("click", function (ev) { ev.stopPropagation(); openEditor(e); });
      foot.appendChild(edit); li.appendChild(foot);
      li.addEventListener("click", function () { openEditor(e); });
      li.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); openEditor(e); } });
      list.appendChild(li);
    });
  }

  function showApp() {
    $("gate").hidden = true; $("signin").hidden = true; $("app").hidden = false;
    $("me-name").textContent = me.name; $("me-avatar").textContent = initials(me.name); $("me-avatar").hidden = false;
    $("menu-name").textContent = me.name; $("menu-email").textContent = me.email;
    renderCards();
  }

  function load() {
    if (!savedToken()) { showSignIn(); return Promise.resolve(); }
    return api("list").then(function (data) {
      me = data.person; allEntries = data.entries || []; showApp();
    }).catch(function (err) {
      if (err && err.auth) { clearToken(); showSignIn(err.message); return; }
      if ($("app").hidden) { $("gate").hidden = false; $("gate").querySelector("h2").textContent = err.message || "Could not open the call log."; }
      else $("form-msg").textContent = err.message;
    });
  }

  /* ---------- save (clock fix + retry protection) ---------- */
  function onSave(ev) {
    ev.preventDefault(); if (busy) return;
    var who = $("who").value.trim(), notes = $("notes").value.trim();
    var problem = check(who, notes);
    var at;
    if (!$("when").hidden && $("when").value) {
      var d = fromLocalInput($("when").value);
      if (!d) problem = problem || "Check the date and time.";
      else if (d.getTime() > Date.now() + FUTURE_SLACK_MS) problem = problem || "That time is in the future. Please check the date and time.";
      else at = d.toISOString();
    } else {
      at = new Date().toISOString(); // untouched: the moment Save is tapped
    }
    $("form-msg").textContent = problem; if (problem) return;
    if (!pendingRequestId) pendingRequestId = newRequestId();
    busy = true; $("save").disabled = true; $("save").textContent = "Saving…";
    api("add", { who: who, notes: notes, at: at, tz: tz(), requestId: pendingRequestId }).then(function (data) {
      var entry = data.entry;
      if (!allEntries.some(function (x) { return x.id === entry.id; })) allEntries.push(entry);
      pendingRequestId = null; $("who").value = ""; $("notes").value = ""; resetWhen(); renderCards();
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      toast("Call saved");
    }).catch(function (err) { handleError(err, $("form-msg")); })
      .then(function () { busy = false; $("save").disabled = false; $("save").textContent = "Save call"; });
  }

  function openEditor(e) {
    editing = e;
    $("edit-writer").textContent = "Written by " + e.writer + (assistantOf(e) ? " (filed by " + assistantOf(e) + ")" : "") + ". The writer can't be changed.";
    $("e-who").value = e.who; $("e-notes").value = e.notes;
    var d = new Date(e.at); $("e-when").value = isNaN(d.getTime()) ? "" : toLocalInput(d);
    $("edit-msg").textContent = ""; $("editor").hidden = false; document.body.style.overflow = "hidden";
  }
  function closeEditor() { editing = null; $("editor").hidden = true; document.body.style.overflow = ""; }

  function onEditSave(ev) {
    ev.preventDefault(); if (busy || !editing) return;
    var who = $("e-who").value.trim(), notes = $("e-notes").value.trim();
    var problem = check(who, notes), at = editing.at;
    if ($("e-when").value) {
      var d = fromLocalInput($("e-when").value);
      var orig = new Date(editing.at);
      var unchanged = !isNaN(orig.getTime()) && toLocalInput(orig) === $("e-when").value;
      if (!d) problem = problem || "Check the date and time.";
      else if (!unchanged && d.getTime() > Date.now() + FUTURE_SLACK_MS) problem = problem || "That time is in the future. Please check the date and time.";
      else if (!unchanged) at = d.toISOString();
    }
    $("edit-msg").textContent = problem; if (problem) return;
    busy = true; $("edit-save").disabled = true; $("edit-save").textContent = "Saving…";
    api("update", { id: editing.id, who: who, notes: notes, at: at, tz: tz() }).then(function (data) {
      var saved = data.entry;
      allEntries = allEntries.map(function (x) { return x.id === saved.id ? saved : x; });
      closeEditor(); renderCards(); toast("Changes saved");
    }).catch(function (err) { if (err && err.auth) closeEditor(); handleError(err, $("edit-msg")); })
      .then(function () { busy = false; $("edit-save").disabled = false; $("edit-save").textContent = "Save changes"; });
  }

  /* ---------- Excel ---------- */
/* ---- Real .xlsx writer: a stored ZIP of SpreadsheetML, no outside library ---- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zipStore(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    const u16 = (v) => [v & 255, (v >>> 8) & 255], u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    files.forEach((f) => {
      const name = enc.encode(f.name), data = enc.encode(f.data), crc = crc32(data);
      const local = [].concat([0x50,0x4B,3,4], u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0));
      parts.push(new Uint8Array(local), name, data);
      central.push(new Uint8Array([].concat([0x50,0x4B,1,2], u16(20), u16(20), u16(0x0800), u16(0), u16(0), u16(0x21), u32(crc), u32(data.length), u32(data.length), u16(name.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(off))), name);
      off += local.length + name.length + data.length;
    });
    const size = central.reduce((s, p) => s + p.length, 0);
    const end = new Uint8Array([].concat([0x50,0x4B,5,6], u16(0), u16(0), u16(files.length), u16(files.length), u32(size), u32(off), u16(0)));
    return new Blob(parts.concat(central, [end]), { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }
  function xmlEsc(s) { return String(s == null ? "" : s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function colName(i) { let s = ""; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function makeXlsx(rows) {
    const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const body = rows.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, ci) => '<c r="' + colName(ci) + (ri + 1) + '" t="inlineStr"' + (ri === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>').join("") + '</row>').join("");
    return zipStore([
      { name: "[Content_Types].xml", data: x + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: "_rels/.rels", data: x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: "xl/workbook.xml", data: x + '<workbook ' + ns + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Calls" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: "xl/_rels/workbook.xml.rels", data: x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: "xl/styles.xml", data: x + '<styleSheet ' + ns + '><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>' },
      { name: "xl/worksheets/sheet1.xml", data: x + '<worksheet ' + ns + '><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="2" width="28" customWidth="1"/><col min="3" max="3" width="70" customWidth="1"/><col min="4" max="4" width="26" customWidth="1"/><col min="5" max="5" width="36" customWidth="1"/></cols><sheetData>' + body + '</sheetData></worksheet>' }
    ]);
  }

  function sheetWhen(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? String(iso || "") : d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function downloadXlsx() {
    var rows = [["When", "Who called", "What happened", "Written by", "Last edited", "Time zone"]];
    allEntries.slice().sort(byNewest).forEach(function (e) {
      rows.push([sheetWhen(e.at), e.who, e.notes, e.writer + (assistantOf(e) ? " (filed by " + assistantOf(e) + ")" : ""), e.editedBy ? e.editedBy + ", " + sheetWhen(e.editedAt) : "", e.tz || ""]);
    });
    var url = URL.createObjectURL(makeXlsx(rows)), a = document.createElement("a");
    a.href = url; a.download = "MOM-call-log.xlsx"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  /* ---------- wire up ---------- */
  $("form").addEventListener("submit", onSave);
  $("edit-form").addEventListener("submit", onEditSave);
  $("edit-cancel").addEventListener("click", closeEditor);
  $("editor").addEventListener("click", function (ev) { if (ev.target === $("editor")) closeEditor(); });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && !$("editor").hidden) closeEditor(); });
  $("change-time").addEventListener("click", function () { $("when").value = toLocalInput(new Date()); $("when").max = toLocalInput(new Date(Date.now() + FUTURE_SLACK_MS)); $("when-now").hidden = true; $("when").hidden = false; $("when").focus(); });
  $("search").addEventListener("input", renderCards);
  $("download").addEventListener("click", downloadXlsx);
  ["who", "notes"].forEach(function (id) { $(id).addEventListener("input", function () { $("form-msg").textContent = ""; pendingRequestId = null; }); });
  $("me-avatar").addEventListener("click", function (ev) { ev.stopPropagation(); $("menu").hidden = !$("menu").hidden; });
  document.addEventListener("click", function (ev) { if (!$("menu").hidden && !$("menu").contains(ev.target)) $("menu").hidden = true; });
  $("sign-out").addEventListener("click", signOut);
  function onlineState() { $("offline").hidden = navigator.onLine !== false; }
  window.addEventListener("online", function () { onlineState(); if (me) load(); });
  window.addEventListener("offline", onlineState);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && me && !busy && $("editor").hidden) load(); });
  onlineState();

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
  window.MOM_APP = { load: load, signOut: signOut, state: function () { return { me: me, count: allEntries.length, pendingRequestId: pendingRequestId }; } };
  load();
})();
