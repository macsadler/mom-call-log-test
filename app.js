/* MOM Call Log — installable test app (v6: Korean + English calls). Test data only. */
(function () {
  "use strict";
  var CFG = window.MOM_CONFIG || {};
  var MAX_WHO = 200, MAX_NOTES = 4000, FUTURE_SLACK_MS = 10 * 60 * 1000;
  var TOKEN_KEY = "mom.calllog.v3.idtoken";
  var $ = function (id) { return document.getElementById(id); };
  var me = null, allEntries = [], editing = null, restoreFocusId = null, busy = false, toastTimer = 0, pendingRequestId = null, gisReady = false;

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
    $("gate").hidden = true; $("app").hidden = true; $("signin").hidden = false; setToolbar(false);
    $("me-avatar").hidden = true; $("menu").hidden = true;
    $("signin-msg").textContent = message || "";
    if (!clientIdSet()) { $("signin-msg").textContent = "Google sign-in is not set up yet (no client ID in config.js)."; return; }
    initGis().then(function () {
      var box = $("gis-button"); box.textContent = "";
      google.accounts.id.renderButton(box, { type: "standard", theme: "filled_blue", size: "large", shape: "pill", text: "signin_with", });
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
    clearToken(); me = null; allEntries = []; if (!$("log-panel").hidden) closeLog(false);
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
        if (/not on the call log list/i.test(msg)) msg = "This Google account isn't on the call log list. Try another account.";
        var authErr = /sign in|call log list|did not come from this app|not verified|not set up/i.test(msg);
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
  function cssEsc(v) { return (window.CSS && CSS.escape) ? CSS.escape(v) : String(v).replace(/["\\]/g, "\\$&"); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function toast(text, ms) { var t = $("toast"); t.textContent = text; t.hidden = false; $("live").textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, ms || 1800); }
  function resetWhen() { $("when").hidden = true; $("when").value = ""; $("when-now").hidden = false; }
  function check(who, notes) {
    if (!who && !notes) return "Please fill in who called and what happened.";
    if (!who) return "Please fill in who called.";
    if (!notes) return "Please fill in what happened.";
    if (who.length > MAX_WHO) return "That name is too long.";
    if (notes.length > MAX_NOTES) return "That note is too long.";
    return "";
  }
  function handleError(err, msgEl) {
    if (err && err.auth) { clearToken(); showSignIn(err.message); return; }
    msgEl.textContent = (err && err.message) || "Something went wrong. Try again.";
  }

  /* ---------- render ---------- */
  /* ---------- list: grouped by date, older calls load as you scroll ---------- */
  var PAGE = 50, LAZY_ABOVE = 300, visibleLimit = PAGE, shownList = [], renderedUpTo = 0, lastGroup = "", moreObserver = null;
  function groupLabel(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return "Earlier";
    var now = new Date();
    if (sameDay(d, now)) return "Today";
    if (sameDay(d, new Date(now.getTime() - 86400000))) return "Yesterday";
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  function isBi(e) { return !!(e && (e.notesKo || e.notesEn)); }
  function makeCard(e) {
    var li = el("li", ""), card = el("div", "card"); card.tabIndex = 0; card.setAttribute("role", "button");
    card.setAttribute("data-id", e.id); card.setAttribute("aria-label", "Edit call with " + e.who + ", " + formatWhen(e.at));
    var top = el("div", "card-top");
    top.appendChild(el("h4", "name", e.who));
    top.appendChild(el("span", "edit-btn", "Edit")); // looks like a button; the whole card is the one focus stop
    card.appendChild(top);
    card.appendChild(el("p", "when", formatWhen(e.at)));
    if (isBi(e)) {
      var bi = el("div", "bi");
      [["ko", "한국어 · Korean", e.notesKo], ["en", "English", e.notesEn]].forEach(function (x) {
        if (!x[2]) return;
        var blk = el("div", "lang lang-" + x[0]);
        blk.appendChild(el("p", "lang-label", x[1]));
        var t = el("p", "notes", x[2]); t.setAttribute("lang", x[0]); blk.appendChild(t);
        bi.appendChild(blk);
      });
      card.appendChild(bi);
    } else card.appendChild(el("p", "notes", e.notes));
    var foot = el("div", "card-foot"), a = assistantOf(e), by = el("p", "by");
    if (a) { by.appendChild(document.createTextNode("For ")); by.appendChild(el("b", "", e.writer)); by.appendChild(document.createTextNode(" \u00b7 ")); by.appendChild(el("span", "filed", "Filed by " + a)); }
    else { by.appendChild(document.createTextNode("Logged by ")); by.appendChild(el("b", "", e.writer)); }
    foot.appendChild(by);
    if (e.editedBy) foot.appendChild(el("p", "edited", "Edited by " + e.editedBy + (e.editedAt ? " \u00b7 " + formatWhen(e.editedAt) : "")));
    card.appendChild(foot);
    card.addEventListener("click", function () { openEditor(e); });
    card.addEventListener("keydown", function (ev) { if (ev.target === card && (ev.key === "Enter" || ev.key === " ")) { ev.preventDefault(); openEditor(e); } });
    li.appendChild(card); return li;
  }
  function appendCards(limit) {
    var list = $("cards");
    for (var i = renderedUpTo; i < limit; i++) {
      var e = shownList[i], g = groupLabel(e.at);
      if (g !== lastGroup) { lastGroup = g; var gh = el("li", "group-head"); gh.appendChild(el("h3", "", g)); list.appendChild(gh); }
      list.appendChild(makeCard(e));
    }
    renderedUpTo = limit;
    if (limit < shownList.length) {
      list.appendChild(el("li", "more", "Showing " + limit + " of " + shownList.length + " calls. Older calls load as you scroll."));
      watchMore();
    }
  }
  function watchMore() {
    if (moreObserver) { moreObserver.disconnect(); moreObserver = null; }
    var m = $("cards").querySelector(".more"); if (!m) return;
    if ("IntersectionObserver" in window) {
      moreObserver = new IntersectionObserver(function (entries) { if (entries.some(function (x) { return x.isIntersecting; })) loadMore(); }, { rootMargin: "800px 0px" });
      moreObserver.observe(m);
    } else { loadMore(true); }
  }
  function loadMore(all) {
    if (renderedUpTo >= shownList.length) return;
    var m = $("cards").querySelector(".more"); if (m) m.remove();
    visibleLimit = all ? shownList.length : Math.min(renderedUpTo + PAGE, shownList.length);
    appendCards(visibleLimit);
  }
  function renderCards() {
    var q = $("search").value.trim().toLowerCase();
    shownList = allEntries.slice().sort(byNewest).filter(function (e) {
      return !q || [e.who, e.notes, e.notesKo, e.notesEn, e.writer, e.editedBy].some(function (v) { return String(v || "").toLowerCase().indexOf(q) !== -1; });
    });
    $("count").textContent = allEntries.length === 1 ? "1 call" : allEntries.length + " calls";
    var list = $("cards"); list.textContent = ""; lastGroup = ""; renderedUpTo = 0;
    if (moreObserver) { moreObserver.disconnect(); moreObserver = null; }
    if (!shownList.length) { list.appendChild(el("li", "empty", q ? "Nothing matches \u201c" + $("search").value.trim() + "\u201d." : "No calls yet. Tap Log a call to add the first one.")); return; }
    appendCards(shownList.length > LAZY_ABOVE ? Math.min(Math.max(visibleLimit, PAGE), shownList.length) : shownList.length);
    if (restoreFocusId) { var back = list.querySelector('.card[data-id="' + cssEsc(restoreFocusId) + '"]'); restoreFocusId = null; if (back) back.focus({ preventScroll: true }); }
  }

  function showApp() {
    $("gate").hidden = true; $("signin").hidden = true; $("app").hidden = false; setToolbar(true);
    $("me-avatar").textContent = initials(me.name); $("me-avatar").hidden = false;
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
    $("form-msg").textContent = problem; if (problem) { if (!who) $("who").focus(); else if (!notes) $("notes").focus(); return; }
    if (!pendingRequestId) pendingRequestId = newRequestId();
    busy = true; $("save").disabled = true; $("save").textContent = "Saving…";
    api("add", { who: who, notes: notes, at: at, tz: tz(), requestId: pendingRequestId }).then(function (data) {
      var entry = data.entry;
      if (!allEntries.some(function (x) { return x.id === entry.id; })) allEntries.push(entry);
      pendingRequestId = null; closeLog(true); renderCards();
      toast("Call saved");
    }).catch(function (err) { handleError(err, $("form-msg")); })
      .then(function () { busy = false; $("save").disabled = false; $("save").textContent = "Save call"; });
  }

  function setToolbar(on) { $("toolbar").hidden = !on; $("stick-sentinel").hidden = !on; if (!on) $("toolbar").classList.remove("stuck"); }
  function openLog() {
    document.body.classList.add("logging"); window.scrollTo(0, 0);
    $("log-panel").hidden = false; $("open-log").hidden = true; $("open-log").setAttribute("aria-expanded", "true");
    $("who").focus();
  }
  function closeLog(toButton) {
    document.body.classList.remove("logging");
    $("who").value = ""; $("notes").value = ""; $("form-msg").textContent = ""; pendingRequestId = null; resetWhen();
    $("log-panel").hidden = true; $("open-log").hidden = false; $("open-log").setAttribute("aria-expanded", "false");
    if (toButton) { $("open-log").focus({ preventScroll: true }); window.scrollTo(0, 0); }
  }

  function openEditor(e) {
    editing = e;
    var a = assistantOf(e);
    $("edit-writer").textContent = (a ? "For " + e.writer + " \u00b7 Filed by " + a : "Logged by " + e.writer) + ". The writer can't be changed.";
    $("e-who").value = e.who; $("e-notes").value = e.notes;
    var bi = isBi(e); $("e-plain").hidden = bi; $("e-bi").hidden = !bi;
    $("e-ko").value = e.notesKo || ""; $("e-en").value = e.notesEn || "";
    var d = new Date(e.at); $("e-when").value = isNaN(d.getTime()) ? "" : toLocalInput(d);
    var may = canModify(e); $("delete-zone").hidden = !may; $("delete-note").hidden = may;
    $("edit-msg").textContent = ""; $("editor").hidden = false; document.body.style.overflow = "hidden"; $("sheet").scrollTop = 0;
    $("edit-title").focus({ preventScroll: true });
  }
  function closeEditor() {
    var id = editing && editing.id; editing = null; $("editor").hidden = true; document.body.style.overflow = "";
    if (id) { var c = document.querySelector('#cards .card[data-id="' + cssEsc(id) + '"]'); if (c) c.focus({ preventScroll: true }); else restoreFocusId = id; }
  }
  function topDialog() {
    if (!$("confirm").hidden) return { root: $("confirm-box"), first: $("confirm-box") };
    if (!$("deleted").hidden) return { root: $("deleted-sheet"), first: $("deleted-title") };
    if (!$("editor").hidden) return { root: $("sheet"), first: $("edit-title") };
    return null;
  }
  function trapTab(ev) {
    if (ev.key !== "Tab") return;
    var d = topDialog(); if (!d) return;
    var f = Array.prototype.filter.call(d.root.querySelectorAll("input, textarea, button"), function (n) { return !n.disabled && !n.hidden && n.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1], cur = document.activeElement;
    if (ev.shiftKey && (cur === first || cur === d.first || cur === d.root)) { ev.preventDefault(); last.focus(); }
    else if (!ev.shiftKey && cur === last) { ev.preventDefault(); first.focus(); }
    else if (!d.root.contains(cur)) { ev.preventDefault(); first.focus(); }
  }
  function onEscape(ev) {
    if (ev.key !== "Escape") return;
    if (!$("confirm").hidden) closeConfirm();
    else if (!$("deleted").hidden) closeDeleted();
    else if (!$("editor").hidden) closeEditor();
  }
  // Keep the field being typed in, and the Save button, above the on-screen keyboard.
  function keepVisible(ev) {
    var t = ev.target; if (!t || !/^(INPUT|TEXTAREA)$/.test(t.tagName)) return;
    setTimeout(function () { try { t.scrollIntoView({ block: "center", behavior: "auto" }); } catch (e) {} }, 300);
  }

  function onEditSave(ev) {
    ev.preventDefault(); if (busy || !editing) return;
    var bi = isBi(editing), who = $("e-who").value.trim(), notes = bi ? "" : $("e-notes").value.trim();
    var ko = bi ? $("e-ko").value.trim() : "", en = bi ? $("e-en").value.trim() : "";
    var problem = bi ? check(who, ko || en) : check(who, notes), at = editing.at;
    if (bi && !problem && (ko.length > MAX_NOTES || en.length > MAX_NOTES)) problem = "That note is too long.";
    if ($("e-when").value) {
      var d = fromLocalInput($("e-when").value);
      var orig = new Date(editing.at);
      var unchanged = !isNaN(orig.getTime()) && toLocalInput(orig) === $("e-when").value;
      if (!d) problem = problem || "Check the date and time.";
      else if (!unchanged && d.getTime() > Date.now() + FUTURE_SLACK_MS) problem = problem || "That time is in the future. Please check the date and time.";
      else if (!unchanged) at = d.toISOString();
    }
    $("edit-msg").textContent = problem; if (problem) { if (!who) $("e-who").focus(); else if (bi) $("e-ko").focus(); else if (!notes) $("e-notes").focus(); return; }
    busy = true; $("edit-save").disabled = true; $("edit-save").textContent = "Saving…";
    api("update", bi ? { id: editing.id, who: who, notesKo: ko, notesEn: en, at: at, tz: tz() } : { id: editing.id, who: who, notes: notes, at: at, tz: tz() }).then(function (data) {
      var saved = data.entry;
      allEntries = allEntries.map(function (x) { return x.id === saved.id ? saved : x; });
      var sid = saved.id; closeEditor(); restoreFocusId = sid; renderCards(); toast("Changes saved");
    }).catch(function (err) { if (err && err.auth) closeEditor(); handleError(err, $("edit-msg")); })
      .then(function () { busy = false; $("edit-save").disabled = false; $("edit-save").textContent = "Save changes"; });
  }

  /* ---------- delete this call (soft delete) and Recently deleted ---------- */
  var confirmTarget = null, confirmOpener = null, deletedOpener = null, deletedEntries = [];
  function canModify(e) {
    return !!me && (me.isAdmin === true || String(e.writerEmail || "").toLowerCase() === String(me.email || "").toLowerCase());
  }
  function fullWhen(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return String(iso || "");
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) + " at " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  }
  function openConfirm() {
    if (!editing || !canModify(editing)) return;
    confirmTarget = editing; confirmOpener = document.activeElement;
    $("confirm-text").textContent = "Delete the call from " + editing.who + " on " + fullWhen(editing.at) + "?";
    $("confirm-msg").textContent = ""; $("confirm").hidden = false;
    $("confirm-cancel").focus({ preventScroll: true });
  }
  function closeConfirm() {
    $("confirm").hidden = true; confirmTarget = null;
    if (confirmOpener && document.contains(confirmOpener)) confirmOpener.focus({ preventScroll: true });
    confirmOpener = null;
  }
  function doDelete() {
    if (busy || !confirmTarget) return;
    var target = confirmTarget;
    busy = true; $("confirm-delete").disabled = true; $("confirm-delete").textContent = "Deleting…";
    api("delete", { id: target.id }).then(function () {
      allEntries = allEntries.filter(function (x) { return x.id !== target.id; });
      confirmOpener = null; closeConfirm(); closeEditor(); restoreFocusId = null; renderCards();
      $("open-log").focus({ preventScroll: true });
      toast("Call deleted. You can restore it from Recently deleted.", 3600);
    }).catch(function (err) {
      if (err && err.auth) { confirmOpener = null; closeConfirm(); closeEditor(); }
      handleError(err, $("confirm-msg"));
    }).then(function () { busy = false; $("confirm-delete").disabled = false; $("confirm-delete").textContent = "Delete"; });
  }

  function renderDeleted() {
    var list = $("deleted-list"); list.textContent = "";
    if (!deletedEntries.length) { list.appendChild(el("li", "empty", "Nothing has been deleted in the last 30 days.")); return; }
    deletedEntries.forEach(function (e) {
      var li = el("li", "dcard");
      li.setAttribute("data-id", e.id);
      li.appendChild(el("h4", "name", e.who));
      li.appendChild(el("p", "when", "Call on " + fullWhen(e.at)));
      var by = el("p", "by"); by.appendChild(document.createTextNode("Deleted by ")); by.appendChild(el("b", "", e.deletedBy || "someone")); by.appendChild(document.createTextNode(" \u00b7 " + formatWhen(e.deletedAt)));
      li.appendChild(by);
      if (canModify(e)) {
        var b = el("button", "secondary restore", "Restore"); b.type = "button"; b.setAttribute("aria-label", "Restore the call from " + e.who);
        b.addEventListener("click", function () { doRestore(e, b); });
        li.appendChild(b);
      } else {
        li.appendChild(el("p", "by note", "Only the person who wrote this call, or an admin, can restore it."));
      }
      list.appendChild(li);
    });
  }
  function openDeleted(opener) {
    deletedOpener = opener || document.activeElement; $("menu").hidden = true;
    $("deleted-msg").textContent = ""; deletedEntries = [];
    var list = $("deleted-list"); list.textContent = ""; list.appendChild(el("li", "empty", "Loading…"));
    $("deleted").hidden = false; document.body.style.overflow = "hidden";
    $("deleted-title").focus({ preventScroll: true });
    api("list_deleted").then(function (data) {
      deletedEntries = data.entries || []; renderDeleted();
    }).catch(function (err) {
      if (err && err.auth) closeDeleted();
      list.textContent = ""; handleError(err, $("deleted-msg"));
    });
  }
  function closeDeleted() {
    $("deleted").hidden = true; document.body.style.overflow = ($("editor").hidden ? "" : "hidden");
    if (deletedOpener && document.contains(deletedOpener)) deletedOpener.focus({ preventScroll: true });
    deletedOpener = null;
  }
  function doRestore(e, btn) {
    if (busy) return;
    busy = true; btn.disabled = true; btn.textContent = "Restoring…"; $("deleted-msg").textContent = "";
    api("restore", { id: e.id }).then(function (data) {
      var back = data.entry;
      deletedEntries = deletedEntries.filter(function (x) { return x.id !== e.id; });
      if (!allEntries.some(function (x) { return x.id === back.id; })) allEntries.push(back);
      renderDeleted(); renderCards(); toast("Call restored");
      $("deleted-close").focus({ preventScroll: true });
    }).catch(function (err) {
      if (err && err.auth) closeDeleted();
      btn.disabled = false; btn.textContent = "Restore"; handleError(err, $("deleted-msg"));
    }).then(function () { busy = false; });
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
    const body = rows.map((r, ri) => '<row r="' + (ri + 1) + '">' + r.map((v, ci) => '<c r="' + colName(ci) + (ri + 1) + '" t="inlineStr" s="' + (ri === 0 ? 1 : 2) + '"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>').join("") + '</row>').join("");
    return zipStore([
      { name: "[Content_Types].xml", data: x + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { name: "_rels/.rels", data: x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { name: "xl/workbook.xml", data: x + '<workbook ' + ns + ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Calls" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { name: "xl/_rels/workbook.xml.rels", data: x + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: "xl/styles.xml", data: x + '<styleSheet ' + ns + '><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf fontId="0"/><xf fontId="1" applyFont="1"/><xf fontId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>' },
      { name: "xl/worksheets/sheet1.xml", data: x + '<worksheet ' + ns + '><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="18" customWidth="1"/><col min="2" max="2" width="28" customWidth="1"/><col min="3" max="3" width="60" customWidth="1"/><col min="4" max="5" width="55" customWidth="1"/><col min="6" max="6" width="26" customWidth="1"/><col min="7" max="7" width="36" customWidth="1"/><col min="8" max="8" width="18" customWidth="1"/></cols><sheetData>' + body + '</sheetData></worksheet>' }
    ]);
  }

  function sheetWhen(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? String(iso || "") : d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function downloadXlsx() {
    var rows = [["When", "Who called", "What happened", "What happened (Korean / 한국어)", "What happened (English)", "Written by", "Last edited", "Time zone"]];
    allEntries.slice().sort(byNewest).forEach(function (e) {
      rows.push([sheetWhen(e.at), e.who, e.notes, e.notesKo || "", e.notesEn || "", e.writer + (assistantOf(e) ? " (filed by " + assistantOf(e) + ")" : ""), e.editedBy ? e.editedBy + ", " + sheetWhen(e.editedAt) : "", e.tz || ""]);
    });
    var url = URL.createObjectURL(makeXlsx(rows)), a = document.createElement("a");
    a.href = url; a.download = "MOM-call-log.xlsx"; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  /* ---------- wire up ---------- */
  $("form").addEventListener("submit", onSave);
  $("open-log").addEventListener("click", openLog);
  $("log-cancel").addEventListener("click", function () { closeLog(true); });
  document.addEventListener("keydown", trapTab);
  document.addEventListener("focusin", keepVisible);
  $("edit-form").addEventListener("submit", onEditSave);
  $("edit-cancel").addEventListener("click", closeEditor);
  $("editor").addEventListener("click", function (ev) { if (ev.target === $("editor")) closeEditor(); });
  document.addEventListener("keydown", onEscape);
  $("delete-call").addEventListener("click", openConfirm);
  $("confirm-cancel").addEventListener("click", closeConfirm);
  $("confirm-delete").addEventListener("click", doDelete);
  $("confirm").addEventListener("click", function (ev) { if (ev.target === $("confirm")) closeConfirm(); });
  $("open-deleted").addEventListener("click", function () { openDeleted($("open-deleted")); });
  $("menu-deleted").addEventListener("click", function () { openDeleted($("me-avatar")); });
  $("deleted-close").addEventListener("click", closeDeleted);
  $("deleted").addEventListener("click", function (ev) { if (ev.target === $("deleted")) closeDeleted(); });
  $("change-time").addEventListener("click", function () { $("when").value = toLocalInput(new Date()); $("when").max = toLocalInput(new Date(Date.now() + FUTURE_SLACK_MS)); $("when-now").hidden = true; $("when").hidden = false; $("when").focus(); });
  $("search").addEventListener("input", function () { visibleLimit = PAGE; renderCards(); });
  $("download").addEventListener("click", downloadXlsx);
  ["who", "notes"].forEach(function (id) { $(id).addEventListener("input", function () { $("form-msg").textContent = ""; pendingRequestId = null; }); });
  $("me-avatar").addEventListener("click", function (ev) { ev.stopPropagation(); $("menu").hidden = !$("menu").hidden; });
  document.addEventListener("click", function (ev) { if (!$("menu").hidden && !$("menu").contains(ev.target)) $("menu").hidden = true; });
  $("sign-out").addEventListener("click", signOut);
  function onlineState() { $("offline").hidden = navigator.onLine !== false; }
  window.addEventListener("online", function () { onlineState(); if (me) load(); });
  window.addEventListener("offline", onlineState);
  document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible" && me && !busy && $("editor").hidden && $("deleted").hidden && $("confirm").hidden) load(); });
  onlineState();
  if ("IntersectionObserver" in window) {
    new IntersectionObserver(function (es) { var e = es[es.length - 1]; $("toolbar").classList.toggle("stuck", !e.isIntersecting && e.boundingClientRect.top < 0); }).observe($("stick-sentinel"));
  }

  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  }
  window.MOM_APP = { load: load, signOut: signOut, state: function () { return { me: me, count: allEntries.length, pendingRequestId: pendingRequestId }; } };
  load();
})();
