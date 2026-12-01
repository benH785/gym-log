/* Stretch/Contraction Log — app logic. All data lives on this phone (localStorage), with JSON backup/restore. */
(function () {
"use strict";
const APP_VERSION = "1.6.0";
const P = window.SC_PLAN;
const { PLAN, EXT, TIER, TIER_H } = P;
const DEFAULT_START = P.DEFAULT_START;
const WORK_S = 45; // seconds per working set, for time estimates

const SLOT = {}, SESS_OF = {};
PLAN.forEach(sess => {
  let n = 0; const gi = {};
  sess.slots.forEach(s => {
    SLOT[s.id] = s; SESS_OF[s.id] = sess;
    s.seq = s.g ? s.g + (gi[s.g] = (gi[s.g] || 0) + 1) : String(++n);
  });
});

/* ================= helpers ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const parseISO = s => { const p = String(s).split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const mondayOf = d => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return x; };
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const num = v => { if (v == null) return null; const t = String(v).trim().replace(",", "."); if (t === "") return null; const n = Number(t); return isFinite(n) ? n : null; };
const fmtW = n => n == null ? "" : String(Math.round(n * 100) / 100);
const roundW = x => { const step = x >= 20 ? 2.5 : 0.5; return Math.round(x / step) * step; };
const fmtMin = s => { const m = Math.max(0, Math.round(s / 60)); return m >= 60 ? Math.floor(m / 60) + " h " + (m % 60) + " min" : m + " min"; };
const fmtRest = s => Math.floor(s / 60) + ":" + pad(s % 60);
const dayShort = s => s ? DOW[parseISO(s).getDay()] : "";
const dateShort = s => { const d = parseISO(s); return d.getDate() + " " + MON[d.getMonth()]; };
const todayISO = () => iso(new Date());
const daysSince = isoTs => isoTs ? Math.floor((Date.now() - new Date(isoTs).getTime()) / 864e5) : null;
const isStandalone = () => (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const ICON_TICK = '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 10.5 3.5 3.5 7.5-8"/></svg>';
const ICON_CHEV = '<svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg>';
const LOCN = { work: "Work", home: "Home" }, LOCL = { work: "work", home: "home" };
const otherLoc = l => l === "work" ? "home" : "work";
// Machines and cable stacks are calibrated differently at each gym; free weights are the same everywhere.
const isMachineKit = k => (k || []).some(t => t.split("|").some(x => x === "machines" || x === "cable"));

/* ================= storage (this phone) ================= */
const KEY = "sc44:data", UIKEY = "sc44:ui", V1KEY = "sc44:data-v1";
const isoRe = /^\d{4}-\d{2}-\d{2}$/;
const nKeys = o => Object.keys(o).map(Number).filter(n => isFinite(n));
const deloadNo = n => n === 6 || n === 12;
// Is "slotId_i" a set that week n asks for? (Deloads ask for the top set only.)
function fitsWeek(key, n){
  const cut = key.lastIndexOf("_"), slot = SLOT[key.slice(0, cut)], i = Number(key.slice(cut + 1));
  return !!slot && i >= 0 && i < (deloadNo(n) ? 1 : slot.w.length);
}
// 1.0–1.5 filed sets under the Monday of the calendar week. From 1.6 a week is numbered and runs until
// every set in it is logged, so each old calendar week becomes the week number it showed at the time.
function migrateWeeks(old, blockStart){
  const start = mondayOf(parseISO(blockStart || DEFAULT_START)), out = {};
  Object.keys(old || {}).forEach(k => {
    const w = old[k]; if (!w || typeof w !== "object") return;
    const n = isoRe.test(k) ? Math.round((mondayOf(parseISO(k)) - start) / 864e5 / 7) + 1 : Number(k);
    if (!isFinite(n)) return;
    const sets = Object.assign((out[n] && out[n].sets) || {}, w.sets || {});
    out[n] = Object.assign({}, w, { sets });
  });
  return out;
}
function normalise(d){
  if (!d || typeof d !== "object") d = {};
  const settings = Object.assign({ blockStart: DEFAULT_START }, d.settings || {});
  // your own exercises per slot: { slotId: [{ n, machine }] }
  settings.custom = (settings.custom && typeof settings.custom === "object") ? settings.custom : {};
  // the exercise you picked in Swap, per slot: { slotId: { v: name, loc: "work" | "home" | null } }
  settings.choice = (settings.choice && typeof settings.choice === "object") ? settings.choice : {};
  // 1.1–1.2 kept per-gym defaults: carry them over as your current pick
  if (settings.defaults && typeof settings.defaults === "object") {
    const w = settings.defaults.work || {}, h = settings.defaults.home || {};
    Object.keys(Object.assign({}, h, w)).forEach(id => {
      if (!settings.choice[id]) settings.choice[id] = w[id] ? { v: w[id], loc: "work" } : { v: h[id], loc: "home" };
    });
    delete settings.defaults;
  }
  delete settings.homeKit;
  const rawWeeks = (d.weeks && typeof d.weeks === "object") ? d.weeks : {};
  const fromV1 = d.v !== 2;
  const weeks = fromV1 ? migrateWeeks(rawWeeks, settings.blockStart) : rawWeeks;
  Object.keys(weeks).forEach(k => {
    const w = weeks[k]; if (!w || typeof w !== "object") { delete weeks[k]; return; }
    w.sets = (w.sets && typeof w.sets === "object") ? w.sets : {};
    if (w.skip != null && (typeof w.skip !== "object" || !Object.keys(w.skip).length)) delete w.skip;
  });
  const logged = nKeys(weeks).filter(n => Object.keys(weeks[n].sets).length || weeks[n].skip);
  let cur = Number(d.cur);
  // Carry on from the latest week with anything logged, never behind it.
  if (!isFinite(cur) || cur < 1) cur = logged.length ? Math.max(1, Math.max.apply(null, logged)) : 1;
  if (logged.length) cur = Math.max(cur, Math.max.apply(null, logged));
  if (fromV1 && logged.length && !settings.carry) {
    // If the week before has gaps that sets in this one would fill, the calendar probably cut it short: offer to move them back.
    const prev = weeks[cur - 1];
    if (prev && Object.keys(weeks[cur] ? weeks[cur].sets : {}).some(k => fitsWeek(k, cur - 1) && !prev.sets[k])) settings.carry = { from: cur, into: cur - 1 };
  }
  return { v: 2, cur, weeks, settings, lastBackup: d.lastBackup || null };
}
function loadData(){
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  // keep an untouched copy of a 1.x log before it's converted, in case anything needs recovering
  try { if (raw && raw.v !== 2 && raw.weeks && Object.keys(raw.weeks).length && !localStorage.getItem(V1KEY)) localStorage.setItem(V1KEY, JSON.stringify(raw)); } catch (e) {}
  return normalise(raw);
}
let D = loadData();
function save(){
  try { localStorage.setItem(KEY, JSON.stringify(D)); }
  catch (e) { toast("Couldn't save on this phone. Export a backup from Settings now."); }
}
const UI = Object.assign({ tab: "week", show: "all", budget: 0, range: "all", collapsed: {}, installHidden: false },
  (() => { try { return JSON.parse(localStorage.getItem(UIKEY)) || {}; } catch (e) { return {}; } })());
["loc", "exLoc", "lastGym", "variant", "keepFiled"].forEach(k => delete UI[k]); // gym switches from 1.1–1.2; calendar-week fixes from 1.4–1.5
const saveUI = () => { try { localStorage.setItem(UIKEY, JSON.stringify(UI)); } catch (e) {} };
saveUI();
save();
let persistAsked = false;
function askPersist(){
  if (persistAsked) return; persistAsked = true;
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); } catch (e) {}
}

const S = { week: D.cur, drafts: {}, nav: false }; // week: the one on screen; nav: you moved to another week on purpose
let HIST = {}, PICK = {};

/* ================= derived ================= */
// Weeks are numbered (week 1 = first week of the block). The list stays until every exercise in it is logged
// or skipped, however many days that takes; then a fresh week starts straight away.
const isDeload = wk => deloadNo(wk);
const target = (slot, wk) => isDeload(wk == null ? S.week : wk) ? 1 : slot.w.length;
const setsOf = wk => (D.weeks[wk] && D.weeks[wk].sets) || {};
const skipsOf = wk => (D.weeks[wk] && D.weeks[wk].skip) || {};
const isSkipped = (slot, wk) => !!skipsOf(wk == null ? S.week : wk)[slot.id];
function doneCount(slot, sets, wk){
  let c = 0; const t = target(slot, wk);
  for (let i = 0; i < t; i++) if (sets[slot.id + "_" + i]) c++;
  return c;
}
// sets still wanted: none once the exercise is skipped
const remaining = (slot, sets, wk) => isSkipped(slot, wk) ? 0 : target(slot, wk) - doneCount(slot, sets, wk);
// sets passed over by skipping
const skippedCount = (slot, sets, wk) => isSkipped(slot, wk) ? target(slot, wk) - doneCount(slot, sets, wk) : 0;
const slotSecs = (slot, sets) => remaining(slot, sets) * (WORK_S + slot.rest);
// Sets still to log in week wk, per session: [{ sess, left }]
function leftIn(wk){
  const sets = setsOf(wk);
  return PLAN.map(sess => ({ sess, left: sess.slots.reduce((a, s) => a + remaining(s, sets, wk), 0) })).filter(x => x.left > 0);
}
const leftCount = wk => leftIn(wk).reduce((a, x) => a + x.left, 0);
const isComplete = wk => leftCount(wk) === 0;
const leftList = wk => leftIn(wk).map(x => x.left + " in " + x.sess.name).join(", ");
const plural = (n, w) => n + " " + w + (n === 1 ? "" : "s");
// first and last day anything was logged in week wk
function spanOf(wk){
  let a = null, b = null;
  Object.values(setsOf(wk)).forEach(e => { if (e && e.d) { if (!a || e.d < a) a = e.d; if (!b || e.d > b) b = e.d; } });
  return { first: a, last: b };
}
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 864e5);

// Exercises available for a slot: the plan's, its built-in swaps, then your own.
function variantsFor(slot){
  return [{ n: slot.name, machine: isMachineKit(slot.kit), primary: true }]
    .concat((slot.swaps || []).map(s => ({ n: s.n, machine: isMachineKit(s.k), note: s.note })),
      (D.settings.custom[slot.id] || []).map(c => ({ n: c.n, machine: c.machine == null ? isMachineKit(slot.kit) : !!c.machine, custom: true })));
}
// What Swap offers: machines and cables once per gym, everything else once.
function optionsFor(slot){
  const out = [];
  variantsFor(slot).forEach(v => {
    if (v.machine) ["work", "home"].forEach(loc => out.push({ v: v.n, loc, primary: !!v.primary, note: v.note }));
    else out.push({ v: v.n, loc: null, primary: !!v.primary, note: v.note });
  });
  return out;
}
const optKey = o => (o.loc || "") + "|" + o.v;
function latestLog(slot){
  let best = null;
  Object.keys(D.weeks).forEach(wk => {
    const sets = setsOf(wk);
    for (let i = 0; i < slot.w.length; i++) {
      const e = sets[slot.id + "_" + i];
      if (e && e.v && (!best || (e.d || "") + (e.t || "") > (best.d || "") + (best.t || ""))) best = e;
    }
  });
  return best;
}
// The exercise (and gym, for machines) a slot is set to: your pick in Swap, else what you last logged for it, else the plan at work.
function chosen(slot){
  if (PICK[slot.id]) return PICK[slot.id];
  const opts = optionsFor(slot);
  const match = c => c && opts.find(o => o.v === c.v && (o.loc === null || o.loc === (c.loc || "work")));
  const o = match(D.settings.choice[slot.id]) || match(latestLog(slot)) || opts[0];
  return (PICK[slot.id] = o);
}

function buildHist(){
  HIST = {}; PICK = {};
  nKeys(D.weeks).sort((a, b) => b - a).forEach(wk => {
    const sets = setsOf(wk), dl = isDeload(wk);
    Object.keys(sets).sort().forEach(k => {
      const e = sets[k]; if (!e || !e.v) return;
      const i = Number(k.split("_").pop());
      (HIST[e.v] = HIST[e.v] || []).push({ wk, i, w: e.w, r: e.r, x: e.x, d: e.d, dl, loc: e.loc || "work" });
    });
  });
}
// Machine weights only ever come from the same gym; free-weight history is shared.
const sameGym = (e, o) => !o.loc || e.loc === o.loc;
function basePrefill(slot, i, o){
  const h = HIST[o.v] || [];
  const ok = e => e.wk < S.week && e.w != null && !e.dl && sameGym(e, o);
  const exact = h.find(e => ok(e) && e.i === i);
  if (exact) return exact.w;
  if (i > 0) { // a back-off with no history of its own: nearest earlier back-off from the latest week
    const prev = h.filter(e => ok(e) && e.i > 0 && e.i < i);
    if (prev.length) { const wk = prev[0].wk; return prev.filter(e => e.wk === wk).sort((a, b) => b.i - a.i)[0].w; }
  }
  if (o.v === slot.name && slot.w[i] != null && o.loc !== "home") return slot.w[i]; // plan weights are work-gym numbers
  if (i > 0) { const top = h.find(e => ok(e) && e.i === 0); if (top) return roundW(top.w * 0.9); }
  return null;
}
function prefill(slot, i, o){
  if (slot.bw) return null;
  if (isDeload(S.week)) { const top = basePrefill(slot, 0, o); return top == null ? null : roundW(top * 0.65); }
  return basePrefill(slot, i, o);
}
const lastTop = (v, loc) => (HIST[v] || []).find(e => e.wk < S.week && e.i === 0 && !e.dl && e.r != null && (!loc || e.loc === loc)) || null;
const totalLogged = () => Object.values(D.weeks).reduce((a, w) => a + Object.keys((w && w.sets) || {}).length, 0);

/* ================= rest between sets ================= */
// Timed tick to tick on the same exercise, same day. It includes doing the set itself and anything done in
// between (a superset partner). Under 20 s means sets ticked together; over 20 min means a break, not a rest.
const MIN_GAP = 20, MAX_GAP = 1200;
const slotOfKey = k => k.slice(0, k.lastIndexOf("_"));
const idxOfKey = k => Number(k.slice(k.lastIndexOf("_") + 1));
function gapBefore(sets, slotId, d, tMs, selfKey){
  let prev = null;
  for (const k in sets) {
    if (k === selfKey || slotOfKey(k) !== slotId) continue;
    const e = sets[k]; if (!e || !e.t || e.d !== d) continue;
    const ms = Date.parse(e.t);
    if (ms < tMs && (prev == null || ms > prev)) prev = ms;
  }
  if (prev == null) return null;
  const s = Math.round((tMs - prev) / 1000);
  return s >= MIN_GAP && s <= MAX_GAP ? s : null;
}
// Sets logged from 1.5 carry their rest; older ones with a tick time have it worked out the same way.
function restOf(wk, key, e){
  if (!e) return null;
  if (typeof e.rest === "number") return e.rest;
  if (e.rest === null || !e.t) return null;
  return gapBefore(setsOf(wk), slotOfKey(key), e.d, Date.parse(e.t), key);
}
// What the plan implies between two ticks of one exercise: every rest in its superset plus ~45 s per set done.
function plannedGap(slot){
  const grp = slot.g ? SESS_OF[slot.id].slots.filter(s => s.g === slot.g) : [slot];
  return grp.reduce((a, s) => a + s.rest + WORK_S, 0);
}
const median = a => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const fmtDiff = s => { s = Math.round(s); return (s > 0 ? "+" : s < 0 ? "−" : "±") + fmtRest(Math.abs(s)); };

/* ================= rendering ================= */
function segHTML(key, opts){
  return '<div class="seg" role="group">' + opts.map(o =>
    '<button type="button" data-set="' + key + ':' + o[0] + '" aria-pressed="' + (String(UI[key]) === String(o[0])) + '">' + o[1] + '</button>').join("") + '</div>';
}

function exHTML(slot, sets){
  const o = chosen(slot), opts = optionsFor(slot);
  const ext = EXT[slot.ext], dl = isDeload(S.week);
  const restTxt = slot.rest > 0 ? "rest " + fmtRest(slot.rest) : "straight into the next exercise";
  const topTxt = dl ? "Deload: one set at ~65%, stop 3 short" : (ext.flat ? ext.top : ext.top + "; back-offs ~10% lighter, to failure");
  let rows = "";
  for (let i = 0; i < target(slot); i++) rows += setRowHTML(slot, i, ext, dl);
  const notes = [slot.note, o.note].filter(Boolean);
  const sub = (o.loc ? '<span class="gymtag ' + o.loc + '">' + LOCN[o.loc] + ' machine</span>' : '') +
    (o.v !== slot.name ? 'in place of ' + esc(slot.name) : '');
  return '<article class="ex" data-slot="' + slot.id + '">' +
    '<div class="ex-head"><span class="seq">' + slot.seq + '</span><div class="ex-title"><h3>' + esc(o.v) + '</h3>' +
      (sub ? '<div class="for">' + sub + '</div>' : '') +
    '</div><span class="tier t' + slot.tier + '">' + TIER[slot.tier] + '</span></div>' +
    '<div class="meta">' + slot.lo + '–' + slot.hi + ' reps · ' + restTxt + ' · ' + topTxt + '</div>' +
    '<div class="acts">' +
      '<span class="pill-sel"><select data-variant="' + slot.id + '" id="v-' + slot.id + '" aria-label="Swap ' + esc(o.v) + ' for another exercise or gym">' +
        '<option value="" selected disabled>Swap</option>' +
        opts.map(x => '<option value="' + esc(optKey(x)) + '">' + (optKey(x) === optKey(o) ? "✓ " : "") + esc(x.v) +
          (x.loc ? " · " + LOCN[x.loc] : "") + (x.primary ? " (plan)" : "") + '</option>').join("") +
        '<option value="__add__">+ Add your own…</option>' +
        '</select></span>' +
      (notes.length ? '<button type="button" class="mini" data-notes="' + slot.id + '" aria-expanded="false" aria-controls="n-' + slot.id + '">Notes</button>' : '') +
      '<button type="button" class="mini skipb" data-skip="' + slot.id + '">Skip</button>' +
    '</div>' +
    '<p class="skipnote">Skipped this week.</p>' +
    (notes.length ? '<div class="notes" id="n-' + slot.id + '" hidden>' + notes.map(n => '<p>' + esc(n) + '</p>').join("") + '</div>' : '') +
    '<div class="last"></div>' +
    '<div class="sets">' + rows + '</div></article>';
}

function setRowHTML(slot, i, ext, dl){
  const key = slot.id + "_" + i;
  const lab = ext.flat ? String(i + 1) : (i === 0 ? "Top" : "B" + i);
  const xl = (!ext.flat && i === 0 && ext.label && !dl) ? ext.label : null;
  // Fields are filled from the app's own number pad, never the iPhone keyboard, so iOS has no typing to "Shake to Undo".
  const ro = ' readonly tabindex="-1" inputmode="none" autocomplete="off"';
  const wf = slot.bw ? '<span class="bw">BW</span>' :
    '<div class="fld w" data-fld><input id="w-' + key + '" data-f="w"' + ro + ' aria-label="' + lab + ' weight in kg"><span>' + (slot.added ? "+kg" : "kg") + '</span></div>';
  const xf = xl ? '<div class="fld x" data-fld><span>' + xl + '</span><input id="x-' + key + '" data-f="x"' + ro + ' aria-label="' + lab + ' ' + xl + ' count"></div>' : '<span></span>';
  return '<div class="set" data-key="' + key + '" data-slot="' + slot.id + '" data-i="' + i + '">' +
    '<span class="sl"><b>' + lab + '</b><small></small></span>' + wf +
    '<div class="fld r" data-fld><input id="r-' + key + '" data-f="r"' + ro + ' placeholder="' + slot.lo + '–' + slot.hi + '" aria-label="' + lab + ' reps, target ' + slot.lo + ' to ' + slot.hi + '"></div>' +
    xf + '<button type="button" class="tick" data-tick="' + key + '" aria-label="Log ' + lab + ' set" aria-pressed="false">' + ICON_TICK + '</button>' +
    '<div class="alt"></div></div>';
}

function groupCards(slots, sets, label){
  // consecutive slots sharing a superset letter share one card
  let html = "", i = 0;
  while (i < slots.length) {
    const s = slots[i];
    if (s.g) {
      const run = [s]; let j = i + 1;
      while (j < slots.length && slots[j].g === s.g && SESS_OF[slots[j].id] === SESS_OF[s.id]) run.push(slots[j++]);
      if (run.length > 1) {
        const mixed = new Set(run.map(r => r.tier)).size > 1;
        html += '<div class="card"><div class="card-h"><span>Superset ' + s.g + (mixed ? ' · fillers go in the rests' : ' · alternate sets') + '</span>' +
          (label ? '<span>' + esc(label(s)) + '</span>' : '') + '</div>' + run.map(r => exHTML(r, sets)).join("") + '</div>';
        i = j; continue;
      }
    }
    html += '<div class="card">' + (label ? '<div class="card-h"><span>' + esc(label(s)) + '</span></div>' : '') + exHTML(s, sets) + '</div>';
    i++;
  }
  return html;
}

function sessionsHTML(sets){
  return PLAN.map(sess => {
    const slots = sess.slots.filter(s => UI.show === "all" || remaining(s, sets) > 0);
    const open = !UI.collapsed[sess.id];
    return '<section class="sess" data-sess="' + sess.id + '">' +
      '<button type="button" class="sess-head" data-toggle="' + sess.id + '" aria-expanded="' + open + '">' +
        '<span class="sess-name">' + esc(sess.name) + '<small>' + sess.day + '</small></span>' +
        '<span class="sess-meta"><b data-scount="' + sess.id + '"></b><span data-stime="' + sess.id + '"></span></span>' + ICON_CHEV +
      '</button>' +
      '<div class="stack"' + (open ? "" : " hidden") + '>' +
        (slots.length ? groupCards(slots, sets) : '<p class="empty">Nothing left in this session.</p>') +
        '<button type="button" class="linkb sskip" data-skipsess="' + sess.id + '">Skip the rest of ' + esc(sess.name) + '</button>' +
      '</div></section>';
  }).join("");
}

function buildUnits(){
  const out = [];
  PLAN.forEach((sess, si) => {
    const seen = {};
    sess.slots.forEach((s, pi) => {
      if (!s.g) { out.push({ slots: [s], tier: s.tier, si, pi, sess }); return; }
      const key = s.g + "|" + s.tier;
      if (seen[key]) { seen[key].slots.push(s); return; }
      seen[key] = { slots: [s], tier: s.tier, si, pi, sess };
      out.push(seen[key]);
    });
  });
  return out.sort((a, b) => a.tier - b.tier || a.si - b.si || a.pi - b.pi);
}

function nextUpHTML(sets){
  const units = buildUnits().filter(u => UI.show === "all" || u.slots.some(s => remaining(s, sets) > 0));
  const budget = Number(UI.budget) * 60;
  let html = "", cum = 0, cutDone = false, lastTier = 0;
  const label = s => SESS_OF[s.id].name + " · " + SESS_OF[s.id].day;
  units.forEach(u => {
    if (u.tier !== lastTier) { html += '<h2 class="tier-h">' + TIER_H[u.tier] + '</h2>'; lastTier = u.tier; }
    const secs = u.slots.reduce((a, s) => a + slotSecs(s, sets), 0);
    let over = false;
    if (budget) {
      if (!cutDone && cum + secs > budget && secs > 0) { html += '<div class="cut">' + UI.budget + ' min ends here</div>'; cutDone = true; }
      over = cutDone;
      cum += secs;
    }
    html += '<div class="unit' + (over ? " over" : "") + '">' + groupCards(u.slots, sets, label) + '</div>';
  });
  if (!units.length) html += '<p class="empty">Nothing left this week.</p>';
  return html;
}

function settingsHTML(){
  const bk = daysSince(D.lastBackup);
  const n = totalLogged();
  return myExHTML() +
    '<section class="sec"><h2>Gyms</h2><p>Machine and cable exercises appear twice in each <b>Swap</b> list, once for Work and once for Home, because their weight stacks are calibrated differently. Each version keeps its own weights and progress.</p>' +
      '<p>Free-weight exercises appear once and share their history between gyms. Whatever you pick in Swap stays picked until you change it.</p></section>' +
    weeksSecHTML() +
    '<section class="sec"><h2>Backup</h2><p>Your log is stored on this phone only. Export a backup now and then and keep it in iCloud Drive or Files.</p>' +
      '<dl class="kv"><dt>Sets logged</dt><dd>' + n + '</dd><dt>Last backup</dt><dd>' + (bk == null ? "Never" : bk === 0 ? "Today" : bk + (bk === 1 ? " day ago" : " days ago")) + '</dd></dl>' +
      '<div class="btns" style="margin-top:14px"><button type="button" class="btn primary" id="exportBtn">Export backup</button><button type="button" class="btn" id="restoreBtn">Restore from file</button></div></section>' +
    '<section class="sec"><h2>Install</h2>' + (isStandalone()
      ? '<p>Running from your home screen. It works offline; updates arrive the next time you open it with a connection.</p>'
      : '<ol class="steps"><li>Open this page in Safari.</li><li>Tap the Share button.</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li></ol>') + '</section>' +
    '<section class="sec"><h2>About</h2><dl class="kv"><dt>Programme</dt><dd>Stretch/Contraction v' + esc(P.version) + '</dd><dt>App</dt><dd>' + APP_VERSION + '</dd></dl></section>';
}

function weeksSecHTML(){
  const cur = D.cur, left = leftCount(cur), sp = spanOf(cur);
  const past = nKeys(D.weeks).filter(n => n < cur).sort((a, b) => b - a);
  const row = n => {
    const sets = setsOf(n), all = PLAN.flatMap(x => x.slots);
    const logged = all.reduce((a, s) => a + doneCount(s, sets, n), 0), sk = all.reduce((a, s) => a + skippedCount(s, sets, n), 0);
    const tot = all.reduce((a, s) => a + target(s, n), 0), miss = tot - logged - sk;
    return '<div class="myx-r"><span>Week ' + n + (isDeload(n) ? ' (deload)' : '') + ' <small>' + esc(weekDates(n)) + ' · ' + logged + ' logged' +
      (sk ? ', ' + sk + ' skipped' : '') + (miss > 0 ? ', ' + miss + ' not done' : '') + '</small></span>' +
      '<button type="button" class="linkb" data-viewwk="' + n + '">' + (S.week === n ? 'Showing' : 'View') + '</button></div>';
  };
  return '<section class="sec"><h2>Weeks</h2><p>The list stays until every exercise is logged or skipped, however many days that takes. Then a fresh list starts. ' +
      'To leave something out on purpose, tap <b>Skip</b> on the exercise, or skip the rest of a session at the bottom of it. Deloads are weeks 6 and 12.</p>' +
    '<dl class="kv"><dt>This week</dt><dd>Week ' + cur + ' of 12' + (isDeload(cur) ? " (deload)" : isDeload(cur + 1) ? " (deload next)" : "") + '</dd>' +
      '<dt>Started</dt><dd>' + (sp.first ? fmtDay(sp.first) + " (day " + (daysBetween(sp.first, todayISO()) + 1) + ")" : "Not yet") + '</dd>' +
      '<dt>Left</dt><dd>' + (left ? esc(plural(left, "set") + ": " + leftList(cur)) : "Nothing") + '</dd></dl>' +
    (left ? '<div class="btns" style="margin-top:14px"><button type="button" class="btn" data-skipall>Skip everything left</button></div>' : '') +
    (past.length ? '<h3 class="sub">Previous weeks</h3><p>Open one to check or correct what you logged.</p>' + past.map(row).join("") : '') +
    (S.week !== cur ? '<div class="btns" style="margin-top:12px"><button type="button" class="btn" id="thisWk">Back to this week</button></div>' : '') + '</section>';
}

function myExHTML(){
  const blocks = [];
  PLAN.forEach(sess => sess.slots.forEach(slot => {
    const cus = variantsFor(slot).filter(v => v.custom);
    if (!cus.length) return;
    blocks.push('<div class="myx"><div class="myx-h"><b>' + esc(slot.name) + '</b><small>' + esc(sess.name) + ' · ' + slot.seq + '</small></div>' +
      cus.map((c, ix) => '<div class="myx-r"><span>' + esc(c.n) + ' <small>· ' + (c.machine ? "machine: Work and Home kept separate" : "free weight") + '</small></span>' +
        '<button type="button" class="linkb" data-rmx="' + slot.id + '|' + ix + '">Remove</button></div>').join("") +
      '</div>');
  }));
  return '<section class="sec"><h2>My exercises</h2><p>Add your own alternative to any exercise. It appears in that exercise\'s <b>Swap</b> list, as Work and Home versions if it\'s a machine.</p>' +
    blocks.join("") +
    '<div class="btns" style="margin-top:12px"><button type="button" class="btn primary" data-addx="">Add an exercise</button></div></section>';
}

/* ================= insights: rest ================= */
const ORDER = {}; PLAN.forEach(sess => sess.slots.forEach(s => { ORDER[s.id] = Object.keys(ORDER).length; }));
const setLabel = (slot, i) => EXT[slot.ext].flat ? "Set " + (i + 1) : (i === 0 ? "Top" : "B" + i);
const wLabel = (slot, w) => slot.bw ? "bodyweight" : w == null ? "no weight" : slot.added ? "+" + fmtW(w) + " kg added" : fmtW(w) + " kg";
function timedSets(range){
  const lo = range === "week" ? S.week : range === "4" ? S.week - 3 : -Infinity;
  const hi = range === "all" ? Infinity : S.week;
  const out = [];
  nKeys(D.weeks).forEach(wk => {
    if (wk < lo || wk > hi) return;
    const sets = setsOf(wk), dl = isDeload(wk);
    Object.keys(sets).forEach(k => {
      const e = sets[k], slot = SLOT[slotOfKey(k)]; if (!e || !slot) return;
      const rest = restOf(wk, k, e); if (rest == null) return;
      out.push({ wk, k, slot, i: idxOfKey(k), e, rest, dl });
    });
  });
  return out;
}
function fitOf(pts){
  const n = pts.length; if (n < 2) return null;
  const mx = pts.reduce((a, p) => a + p.rest, 0) / n, my = pts.reduce((a, p) => a + p.r, 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  pts.forEach(p => { const dx = p.rest - mx, dy = p.r - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
  const sd = Math.sqrt(sxx / n);
  if (sd < 10) return { r: null, why: "rest" };
  if (syy === 0) return { r: null, why: "reps" };
  const b = sxy / sxx;
  return { r: sxy / Math.sqrt(sxx * syy), b, a: my - b * mx };
}
function readout(pts, f){
  const n = pts.length;
  if (n < 6) return "Needs 6 or more sets at this weight before it's worth reading (" + n + " so far).";
  if (!f || f.why === "rest") return "Your rests here have all been about the same length, so there's nothing to compare yet.";
  if (f.why === "reps") return "Same reps every time (" + pts[0].r + "), whatever the rest.";
  const link = Math.abs(f.r) >= 0.5 ? "a clear link" : "a loose link";
  if (f.r >= 0.3) {
    const per = Math.round(f.b * 30 * 10) / 10;
    return "More rest, more reps (" + link + "): about " + (per >= 0.1 ? "+" + per : "a fraction of a") + " rep" + (per === 1 ? "" : "s") + " per extra 30 s.";
  }
  if (f.r <= -0.3) return "Longer rests have come with fewer reps here (" + link + "), so something else, like fatigue or set order, is likely driving it.";
  return "No clear link so far: your reps barely move with rest.";
}
function niceStep(span, steps, maxTicks){ return steps.find(s => Math.ceil(span / s) <= maxTicks) || steps[steps.length - 1]; }
let INS = {}; // chart points per card, for the tooltips
const CW = 320, CH = 196, CM = { l: 30, r: 14, t: 24, b: 38 };
function scatterSVG(id, pts, f){
  const xs = pts.map(p => p.rest), ys = pts.map(p => p.r);
  let xmin = Math.min.apply(null, xs), xmax = Math.max.apply(null, xs);
  const xs1 = niceStep(Math.max(xmax - xmin, 1), [15, 30, 60, 120, 300], 5);
  let x0 = Math.floor(xmin / xs1) * xs1, x1 = Math.ceil(xmax / xs1) * xs1;
  if (x1 === x0) { x0 = Math.max(0, x0 - xs1); x1 += xs1; }
  let y0 = Math.max(0, Math.min.apply(null, ys) - 1), y1 = Math.max.apply(null, ys) + 1;
  const ys1 = niceStep(y1 - y0, [1, 2, 5, 10], 6);
  y0 = Math.floor(y0 / ys1) * ys1; y1 = Math.ceil(y1 / ys1) * ys1;
  const X = v => CM.l + (v - x0) / (x1 - x0) * (CW - CM.l - CM.r);
  const Y = v => CH - CM.b - (v - y0) / (y1 - y0) * (CH - CM.t - CM.b);
  let g = "";
  for (let v = y0; v <= y1; v += ys1) g += '<line class="grid" x1="' + CM.l + '" x2="' + (CW - CM.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/>' +
    '<text x="' + (CM.l - 6) + '" y="' + (Y(v) + 4) + '" text-anchor="end">' + v + '</text>';
  for (let v = x0; v <= x1; v += xs1) g += '<text x="' + X(v) + '" y="' + (CH - CM.b + 16) + '" text-anchor="middle">' + fmtRest(v) + '</text>';
  g += '<text class="ax" x="2" y="12">Reps</text>' +
    '<text class="ax" x="' + ((CM.l + CW - CM.r) / 2) + '" y="' + (CH - 4) + '" text-anchor="middle">Rest before the set (min:sec)</text>';
  if (pts.length >= 6 && f && f.r != null) {
    const ya = f.a + f.b * xmin, yb = f.a + f.b * xmax;
    g += '<clipPath id="cp-' + id + '"><rect x="' + CM.l + '" y="' + CM.t + '" width="' + (CW - CM.l - CM.r) + '" height="' + (CH - CM.t - CM.b) + '"/></clipPath>' +
      '<line class="fit" clip-path="url(#cp-' + id + ')" x1="' + X(xmin) + '" y1="' + Y(ya) + '" x2="' + X(xmax) + '" y2="' + Y(yb) + '"/>';
  }
  pts.forEach(p => { p.cx = X(p.rest); p.cy = Y(p.r); });
  const latest = pts.reduce((a, p, ix) => (a < 0 || (p.e.t || "") > (pts[a].e.t || "")) ? ix : a, -1);
  pts.forEach((p, ix) => { g += '<circle class="dot" data-i="' + ix + '" cx="' + p.cx + '" cy="' + p.cy + '" r="4.5"/>'; });
  if (latest >= 0) {
    const p = pts[latest], right = p.cx < CW - CM.r - 44;
    g += '<text class="lab" x="' + (p.cx + (right ? 9 : -9)) + '" y="' + (p.cy - 7) + '" text-anchor="' + (right ? "start" : "end") + '">latest</text>';
  }
  pts.forEach((p, ix) => {
    g += '<circle class="hit" data-pt="' + ix + '" cx="' + p.cx + '" cy="' + p.cy + '" r="13" tabindex="0" role="img" aria-label="' +
      esc(p.r + " reps after " + fmtRest(p.rest) + " rest, " + setLabel(p.slot, p.i) + ", " + dateShort(p.e.d)) + '"/>';
  });
  return '<svg viewBox="0 0 ' + CW + ' ' + CH + '" role="group" aria-label="Reps against rest, one dot per set">' + g + '</svg>';
}
function insightsHTML(){
  INS = {};
  const range = UI.range;
  let html = '<div class="controls">' + segHTML("range", [["week", S.week === D.cur ? "This week" : "Week " + S.week], ["4", "4 weeks"], ["all", "All"]]) + '</div>';
  const list = timedSets(range);
  if (!list.length) return html + '<section class="sec"><h2>Rest</h2><p>No timed rests ' + (range === "all" ? "yet" : "in this range") +
    '. Every set you tick records the time since your last set of that exercise, so this fills in as you train.</p></section>';
  const devs = list.map(x => x.rest - plannedGap(x.slot)), typ = median(devs);
  html += '<div class="stats"><div class="stat"><span class="stat-l">Sets timed</span><b class="stat-v">' + list.length + '</b></div>' +
    '<div class="stat"><span class="stat-l">Typical rest vs plan</span><b class="stat-v">' + fmtDiff(typ) + '</b><span class="stat-d">' +
    (Math.abs(typ) <= 30 ? "about as planned" : typ > 0 ? "longer than planned" : "shorter than planned") + '</span></div></div>';
  // ---- rest vs plan ----
  const bySlot = {};
  list.forEach(x => { (bySlot[x.slot.id] = bySlot[x.slot.id] || []).push(x.rest); });
  let rows = "";
  PLAN.forEach(sess => {
    const here = sess.slots.filter(s => bySlot[s.id]);
    if (!here.length) return;
    rows += '<tr class="grp"><th colspan="4" scope="colgroup">' + esc(sess.name) + '</th></tr>';
    here.forEach(s => {
      const r = bySlot[s.id], plan = plannedGap(s), yours = Math.round(median(r)), d = yours - plan;
      const grp = s.g ? sess.slots.filter(x => x.g === s.g).length : 1;
      rows += '<tr><th scope="row">' + esc(chosen(s).v) + '<small>' + (grp > 1 ? "superset " + s.g + " · " : "") + r.length + " set" + (r.length === 1 ? "" : "s") + '</small></th>' +
        '<td>' + fmtRest(plan) + '</td><td>' + fmtRest(yours) + '</td>' +
        '<td class="' + (Math.abs(d) > 30 ? "off" : "ok") + '">' + fmtDiff(d) + (Math.abs(d) > 30 ? '<small>' + (d > 0 ? "longer" : "shorter") + '</small>' : "") + '</td></tr>';
    });
  });
  html += '<section class="sec"><h2>Rest vs plan</h2>' +
    '<p>Timed from ticking one set to ticking the next set of the same exercise, so it includes the set itself and any superset partner. ' +
    '<b>Plan</b> is the plan\'s rests plus about 45 s per set; <b>Yours</b> is your typical (middle) time.</p>' +
    '<table class="tbl rp"><thead><tr><th scope="col">Exercise</th><th scope="col">Plan</th><th scope="col">Yours</th><th scope="col">Diff</th></tr></thead><tbody>' + rows + '</tbody></table></section>';
  // ---- rest vs reps: back-off sets at one weight per exercise ----
  const groups = {};
  list.filter(x => x.i >= 1 && !x.dl && x.e.r != null).forEach(x => {
    const vv = variantsFor(x.slot).find(v => v.n === x.e.v);
    const machine = vv ? vv.machine : isMachineKit(x.slot.kit);
    const loc = machine ? (x.e.loc || "work") : null;
    const gk = x.slot.id + "|" + x.e.v + "|" + (loc || "");
    (groups[gk] = groups[gk] || { slot: x.slot, v: x.e.v, loc, all: [] }).all.push({ slot: x.slot, i: x.i, e: x.e, rest: x.rest, r: x.e.r });
  });
  const cards = [], few = [];
  Object.keys(groups).map(k => groups[k]).sort((a, b) => ORDER[a.slot.id] - ORDER[b.slot.id] || a.v.localeCompare(b.v) || String(a.loc).localeCompare(String(b.loc))).forEach(gr => {
    const byW = {};
    gr.all.forEach(p => { const wk = gr.slot.bw ? "bw" : String(p.e.w); (byW[wk] = byW[wk] || []).push(p); });
    const pick = Object.keys(byW).map(k => byW[k]).sort((a, b) => b.length - a.length ||
      (b.map(p => p.e.t || "").sort().pop() > a.map(p => p.e.t || "").sort().pop() ? 1 : -1))[0];
    const name = gr.v + (gr.loc ? " · " + LOCN[gr.loc] : "");
    if (pick.length < 3) { few.push(esc(name) + " (" + pick.length + ")"); return; }
    pick.sort((a, b) => (a.e.t || "") < (b.e.t || "") ? -1 : 1);
    const id = "c" + cards.length, f = fitOf(pick), other = gr.all.length - pick.length;
    INS[id] = pick;
    const trows = pick.slice().reverse().map(p => '<tr><td>' + dayShort(p.e.d) + " " + dateShort(p.e.d) + '</td><td>' + setLabel(p.slot, p.i) + '</td><td>' + fmtRest(p.rest) + '</td><td>' + p.r + '</td></tr>').join("");
    cards.push('<div class="ins">' +
      '<div class="ins-h"><b>' + esc(name) + '</b><small>Back-off sets at ' + esc(wLabel(gr.slot, pick[0].e.w)) + ' · ' + pick.length + ' sets' +
        (other ? ' · ' + other + ' more at other weights not shown' : '') + '</small></div>' +
      '<p class="readout">' + esc(readout(pick, f)) + '</p>' +
      '<div class="chart" data-chart="' + id + '">' + scatterSVG(id, pick, f) + '<div class="tip" hidden><b></b><span></span></div></div>' +
      '<button type="button" class="linkb" data-pts="' + id + '" aria-expanded="false" aria-controls="pts-' + id + '">Show the sets</button>' +
      '<table class="tbl pts" id="pts-' + id + '" hidden><thead><tr><th scope="col">Day</th><th scope="col">Set</th><th scope="col">Rest</th><th scope="col">Reps</th></tr></thead><tbody>' + trows + '</tbody></table>' +
      '</div>');
  });
  html += '<section class="sec"><h2>Rest vs reps</h2>' +
    '<p>Each dot is a back-off set at the same weight. If more rest buys more reps, the dots climb to the right. It shows a link, not the cause: a tired day can mean longer rests and fewer reps.</p>' +
    (cards.length ? cards.join("") : '<p class="note">No exercise has 3 back-off sets at one weight yet.</p>') +
    (few.length ? '<p class="note">Filling in: ' + few.join(", ") + '.</p>' : '') + '</section>';
  return html;
}
function hideTips(){
  document.querySelectorAll(".chart .tip").forEach(t => { t.hidden = true; });
  document.querySelectorAll('.chart .dot[r="6"]').forEach(d => d.setAttribute("r", "4.5"));
}
function showTip(hit){
  const box = hit.closest(".chart"), pts = INS[box.dataset.chart], ix = Number(hit.dataset.pt), p = pts && pts[ix];
  if (!p) return;
  hideTips();
  const dot = box.querySelector('.dot[data-i="' + ix + '"]'); if (dot) dot.setAttribute("r", "6");
  const tip = box.querySelector(".tip");
  tip.querySelector("b").textContent = p.r + " reps · " + fmtRest(p.rest) + " rest";
  tip.querySelector("span").textContent = setLabel(p.slot, p.i) + " · " + wLabel(p.slot, p.e.w) + " · " + dayShort(p.e.d) + " " + dateShort(p.e.d);
  tip.hidden = false;
  const k = box.querySelector("svg").getBoundingClientRect().width / CW, tw = tip.offsetWidth, th = tip.offsetHeight;
  const x = Math.max(0, Math.min(box.clientWidth - tw, p.cx * k - tw / 2));
  let y = p.cy * k - th - 12; if (y < 0) y = p.cy * k + 14;
  tip.style.left = x + "px"; tip.style.top = y + "px";
}

/* ================= moving between weeks ================= */
const fmtDay = s => dayShort(s) + " " + dateShort(s);
function weekDates(wk){
  const sp = spanOf(wk);
  if (!sp.first) return "nothing logged";
  return sp.first === sp.last ? fmtDay(sp.first) : dateShort(sp.first) + " – " + dateShort(sp.last);
}
function weekEntry(wk){ return (D.weeks[wk] = D.weeks[wk] || { sets: {} }); }
function tidyWeek(wk){
  const w = D.weeks[wk]; if (!w) return;
  if (w.skip && !Object.keys(w.skip).length) delete w.skip;
  if (!Object.keys(w.sets).length && !w.skip) delete D.weeks[wk];
}
// Close the current week and start a fresh list.
function startWeek(){ D.cur += 1; delete D.settings.carry; save(); }
// Safety net for a finished week found on opening (e.g. after a restore): move on without fuss.
function advanceIfDone(){
  if (!isComplete(D.cur)) return false;
  startWeek();
  return true;
}

/* one-step undo for skips and for the automatic move to a fresh list */
let undoSnap = null;
const snapshot = () => JSON.stringify(D);
function offerUndo(snap, msg){
  undoSnap = snap;
  toast(msg, { label: "Undo", fn: () => {
    if (undoSnap !== snap) return;
    undoSnap = null;
    D = normalise(JSON.parse(snap)); save();
    if (S.week > D.cur) S.week = D.cur;
    if (!S.nav) S.week = D.cur;
    render();
    toast("Undone");
  } });
}
// After anything that can finish the current week: if it did, start the fresh list now.
function afterChange(snap, msg){
  if (S.week === D.cur && isComplete(D.cur)) {
    const done = D.cur;
    startWeek();
    S.week = D.cur; S.nav = false;
    render(); window.scrollTo(0, 0);
    offerUndo(snap, "Week " + done + " complete. Fresh list started" + (isDeload(D.cur) ? " (deload week)." : "."));
    return true;
  }
  if (msg) offerUndo(snap, msg);
  return false;
}

/* skipping on purpose */
function setSkip(wk, ids, on){
  const w = weekEntry(wk); w.skip = w.skip || {};
  ids.forEach(id => { if (on) w.skip[id] = true; else delete w.skip[id]; });
  tidyWeek(wk); save();
}
function skipSlot(id){
  const slot = SLOT[id]; if (!slot) return;
  const snap = snapshot(), on = !isSkipped(slot);
  if (on && remaining(slot, setsOf(S.week)) === 0) return;
  setSkip(S.week, [id], on);
  if (afterChange(snap)) return;
  render();
  if (on) offerUndo(snap, "Skipped " + chosen(slot).v + " this week.");
}
function skipSession(sid){
  const sess = PLAN.find(x => x.id === sid); if (!sess) return;
  const sets = setsOf(S.week), ids = sess.slots.filter(s => remaining(s, sets) > 0).map(s => s.id);
  if (!ids.length) return;
  const snap = snapshot();
  setSkip(S.week, ids, true);
  if (afterChange(snap)) return;
  render();
  offerUndo(snap, "Skipped " + plural(ids.length, "exercise") + " in " + sess.name + ".");
}
function skipAll(){
  const left = leftCount(D.cur); if (!left) return;
  if (!window.confirm("Skip everything left this week and start a fresh list?\n\n" + plural(left, "set") + " still to do: " + leftList(D.cur) + ".")) return;
  const snap = snapshot(), sets = setsOf(D.cur);
  setSkip(D.cur, PLAN.flatMap(sess => sess.slots).filter(s => remaining(s, sets, D.cur) > 0).map(s => s.id), true);
  S.week = D.cur; S.nav = false;
  if (UI.tab === "settings") { UI.tab = "week"; saveUI(); }
  afterChange(snap);
}
function viewWeek(n){
  S.week = n; S.nav = n !== D.cur;
  UI.tab = "week"; saveUI();
  render(); window.scrollTo(0, 0);
}

// 1.5 and earlier moved to a new week every Monday. On updating, if last week wasn't finished and this week's
// sets would fill its gaps, offer once to move them back so the unfinished week can be completed.
function carryInfo(){
  const c = D.settings.carry; if (!c) return null;
  const from = D.weeks[c.from], into = D.weeks[c.into];
  if (c.from !== D.cur || !from || !into) return null;
  const all = Object.keys(from.sets), keys = all.filter(k => fitsWeek(k, c.into) && !into.sets[k]);
  if (!keys.length) return null;
  const names = Array.from(new Set(keys.map(k => SESS_OF[slotOfKey(k)].name)));
  return { c, keys, stay: all.length - keys.length, names };
}
function acceptCarry(){
  const ci = carryInfo(); if (!ci) return;
  const snap = snapshot();
  const from = D.weeks[ci.c.from], into = D.weeks[ci.c.into];
  ci.keys.forEach(k => { into.sets[k] = from.sets[k]; delete from.sets[k]; });
  if (!Object.keys(from.sets).length) { delete D.weeks[ci.c.from]; D.cur = ci.c.into; }
  delete D.settings.carry;
  save(); S.week = D.cur; S.nav = false;
  if (afterChange(snap)) return;
  render(); window.scrollTo(0, 0);
  offerUndo(snap, "Moved " + plural(ci.keys.length, "set") + " back" + (ci.stay ? ". " + plural(ci.stay, "set") + " already done last week stayed in this week." : "."));
}
function keepCarry(){ delete D.settings.carry; save(); render(); }
// Which banners apply to the week on screen; a change after a tick means redraw them.
const bannerState = () => S.week === D.cur ? (carryInfo() ? "k" : "") : "";

function bannersHTML(){
  let html = "";
  const cur = D.cur, wk = S.week;
  if (wk < cur) html += '<div class="banner warn"><span><b>You\'re looking at week ' + wk + ' (' + esc(weekDates(wk)) + ').</b> Changes here are saved to that week.' +
    '</span><button type="button" class="linkb" id="thisWk2">Back to this week</button></div>';
  const ci = wk === cur ? carryInfo() : null;
  if (ci) {
    const into = ci.c.into, left = leftCount(into), since = spanOf(cur).first;
    html += '<div class="banner warn col"><span><b>Last week\'s list wasn\'t finished when Monday reset it.</b> It still has ' + plural(left, "set") + ' to do. ' +
      'The ' + plural(ci.keys.length, "set") + ' you\'ve logged' + (since ? ' since ' + esc(fmtDay(since)) : '') + ' (' + esc(ci.names.join(", ")) + ') fill ' + (ci.keys.length === 1 ? "a gap" : "gaps") + ' in it. ' +
      'Move ' + (ci.keys.length === 1 ? "it" : "them") + ' back and finish that list first?' +
      (ci.stay ? ' ' + plural(ci.stay, "set") + ' already done last week would stay here.' : '') +
      '</span><span class="bbtns"><button type="button" class="btn primary" data-carry>Move ' + (ci.keys.length === 1 ? "it" : "them") + ' back</button>' +
      '<button type="button" class="btn" data-keepcarry>Leave as they are</button></span></div>';
  }
  if (isDeload(wk)) html += '<div class="banner"><span><b>Deload week.</b> One top set per exercise at ~65% of your normal load, stopping 3 reps short. Weights below are already scaled.</span></div>';
  else if (wk < 1) html += '<div class="banner info"><span>This week is from before the block started.</span></div>';
  const bk = daysSince(D.lastBackup), logged = totalLogged();
  if (logged >= 30 && (bk == null || bk >= 14)) html += '<div class="banner"><span>' + (bk == null ? "You haven't backed up your log yet." : "Last backup was " + bk + " days ago.") + '</span><button type="button" class="linkb" data-tab="settings">Back up</button></div>';
  if (!isStandalone() && isIOS() && !UI.installHidden) html += '<div class="banner info"><span>Install it: tap Share, then <b>Add to Home Screen</b>.</span><button type="button" class="linkb" id="hideInstall">Hide</button></div>';
  return html;
}

function render(){
  if (PAD.inp) closePad(true);
  buildHist();
  const sets = setsOf(S.week);
  document.querySelectorAll(".tabs [data-tab]").forEach(b => { if (b.dataset.tab === UI.tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  let html = "";
  if (UI.tab === "settings") html = settingsHTML();
  else if (UI.tab === "insights") html = insightsHTML();
  else {
    html += '<div class="controls">' + segHTML("show", [["all", "All"], ["todo", "To do"]]) +
      (UI.tab === "next" ? '<span class="ctl-l">Time</span>' + segHTML("budget", [[20, "20"], [30, "30"], [45, "45"], [0, "Any"]]) : '') + '</div>';
    html += bannersHTML();
    html += UI.tab === "next" ? nextUpHTML(sets) : sessionsHTML(sets);
  }
  $("#main").innerHTML = html;
  refresh();
}
// Redraw one exercise in place (after a swap), so nothing else on the page moves.
function rerenderSlot(id){
  buildHist();
  const old = document.querySelector('.ex[data-slot="' + id + '"]');
  if (!old) { render(); return; }
  const tmp = document.createElement("div");
  tmp.innerHTML = exHTML(SLOT[id], setsOf(S.week));
  old.replaceWith(tmp.firstElementChild);
  refresh();
}

function refresh(){
  buildHist();
  const sets = setsOf(S.week);
  const active = PAD.inp;
  document.querySelectorAll(".set[data-key]").forEach(row => {
    const key = row.dataset.key, slot = SLOT[row.dataset.slot], i = Number(row.dataset.i);
    const o = chosen(slot), log = sets[key];
    row.classList.toggle("done", !!log);
    const tick = row.querySelector(".tick");
    tick.setAttribute("aria-pressed", String(!!log));
    tick.setAttribute("aria-label", (log ? "Undo " : "Log ") + row.querySelector(".sl b").textContent + " set");
    row.querySelector(".sl small").textContent = log ? dayShort(log.d) : "";
    const bits = [], alt = [];
    if (log && log.v && log.v !== o.v) bits.push("as " + log.v);
    if (log && o.loc && (log.loc || "work") !== o.loc) bits.push("at " + LOCL[log.loc || "work"]);
    const rs = log ? restOf(S.week, key, log) : null;
    if (rs != null) alt.push("Rest " + fmtRest(rs));
    if (bits.length) alt.push((alt.length ? "logged " : "Logged ") + bits.join(" "));
    row.querySelector(".alt").textContent = alt.join(" · ");
    row.querySelectorAll("input[data-f]").forEach(inp => {
      if (inp === active) return;
      const f = inp.dataset.f, dk = S.week + "|" + inp.id;
      let val;
      if (log) val = log[f];
      else if (dk in S.drafts) val = S.drafts[dk];
      else val = f === "w" ? prefill(slot, i, o) : null;
      inp.value = val == null ? "" : (typeof val === "number" ? fmtW(val) : val);
    });
  });
  document.querySelectorAll(".ex[data-slot]").forEach(ex => {
    const slot = SLOT[ex.dataset.slot], sk = isSkipped(slot), left = remaining(slot, sets);
    ex.classList.toggle("complete", left === 0 && !sk);
    ex.classList.toggle("skipped", sk);
    const b = ex.querySelector(".skipb");
    b.textContent = sk ? "Unskip" : "Skip";
    b.setAttribute("aria-label", (sk ? "Unskip " : "Skip ") + chosen(slot).v + " this week");
    b.hidden = !sk && left === 0;
    ex.querySelector(".skipnote").textContent = sk ? "Skipped this week" + (doneCount(slot, sets) ? " after " + plural(doneCount(slot, sets), "set") + "." : ".") : "";
    ex.querySelector(".last").innerHTML = lastHTML(slot, chosen(slot));
  });
  PLAN.forEach(sess => {
    const b = document.querySelector('[data-scount="' + sess.id + '"]'); if (!b) return;
    const tot = sess.slots.reduce((a, s) => a + target(s), 0);
    const left = sess.slots.reduce((a, s) => a + remaining(s, sets), 0), dn = tot - left;
    const sk = sess.slots.reduce((a, s) => a + skippedCount(s, sets), 0);
    const secs = sess.slots.reduce((a, s) => a + slotSecs(s, sets), 0);
    b.textContent = dn + " / " + tot;
    document.querySelector('[data-stime="' + sess.id + '"]').textContent = (left ? "≈ " + fmtMin(secs) + " left" : "Done") + (sk ? " · " + sk + " skipped" : "");
    const box = b.closest(".sess");
    box.classList.toggle("full", !left);
    const ss = box.querySelector(".sskip"); if (ss) ss.hidden = !left;
  });
  renderHeader(sets);
}

function lastHTML(slot, o){
  const ext = EXT[slot.ext];
  const fmt = x => ((slot.bw || x.w == null) ? "" : fmtW(x.w) + (slot.added ? " kg added × " : " kg × ")) + x.r + " reps" +
    (x.x ? " " + (ext.label || "+") + x.x : "") + (x.d ? " · " + dateShort(x.d) : " · week " + x.wk);
  const hint = e => {
    if (isDeload(S.week)) return "";
    if (e.r >= slot.hi) return ' <span class="hint up">Top of range: add load</span>';
    if (e.r < slot.lo) return ' <span class="hint down">Under range: hold the load</span>';
    return "";
  };
  const lead = ext.flat ? "Last set 1" : "Last top set";
  if (!o.loc) { const e = lastTop(o.v, null); return e ? esc(lead + ": " + fmt(e)) + hint(e) : ""; }
  const here = o.loc, there = otherLoc(here);
  const e = lastTop(o.v, here), x = lastTop(o.v, there);
  let s = e ? esc(lead + " at " + LOCL[here] + ": " + fmt(e)) + hint(e) : "";
  // the other gym's numbers, for reference only (different calibration), when they're newer or all there is
  if (x && (!e || x.wk > e.wk || (x.wk === e.wk && (x.d || "") > (e.d || "")))) s +=(s ? "<br>" : "") + '<span class="other">' + esc("At " + LOCL[there] + ": " + fmt(x)) + '</span>';
  return s;
}

function renderHeader(sets){
  sets = sets || setsOf(S.week);
  const n = S.week;
  let tot = 0, dn = 0, secs = 0, today = 0, sk = 0;
  const td = todayISO();
  $("#bar").innerHTML = PLAN.map(sess => {
    const t = sess.slots.reduce((acc, s) => acc + target(s), 0);
    const d = t - sess.slots.reduce((acc, s) => acc + remaining(s, sets), 0);
    tot += t; dn += d; secs += sess.slots.reduce((acc, s) => acc + slotSecs(s, sets), 0);
    sk += sess.slots.reduce((acc, s) => acc + skippedCount(s, sets), 0);
    return '<div class="bseg' + (d >= t ? " full" : "") + '" style="--n:' + t + '"><div class="btrack"><i style="--p:' + (t ? Math.round(d / t * 100) : 0) + '%"></i></div><span>' + sess.short + '</span></div>';
  }).join("");
  for (const k in sets) if (sets[k] && sets[k].d === td) today++;
  $("#setsDone").textContent = dn + " / " + tot;
  $("#deloadTag").hidden = !isDeload(n);
  $("#timeLeft").textContent = (n < D.cur ? "Week " + n + " · " + (dn >= tot ? "done" : plural(tot - dn, "set") + " not done") :
      dn >= tot ? "All done" : "≈ " + fmtMin(secs) + " left") +
    (sk ? " · " + sk + " skipped" : "") + (today && n === D.cur ? " · " + today + " today" : "");
}

/* ================= writing ================= */
function putSet(wk, key, val){
  D.weeks[wk] = D.weeks[wk] || { sets: {} };
  if (val) D.weeks[wk].sets[key] = val; else delete D.weeks[wk].sets[key];
  tidyWeek(wk);
  save(); askPersist();
}

/* ================= interactions ================= */
function onTick(key){
  const row = document.querySelector('.set[data-key="' + key + '"]'); if (!row) return;
  const slot = SLOT[row.dataset.slot];
  const sets = setsOf(S.week), log = sets[key], before = bannerState(), snap = snapshot();
  const inp = f => row.querySelector('input[data-f="' + f + '"]');
  if (log) {
    ["w", "r", "x"].forEach(f => { const el = inp(f); if (el) S.drafts[S.week + "|" + el.id] = log[f] == null ? "" : fmtW(log[f]); });
    putSet(S.week, key, null);
  } else {
    const r = inp("r") ? num(inp("r").value) : null;
    if (r == null || r < 0) {
      row.classList.add("need"); openPad(inp("r"));
      setTimeout(() => row.classList.remove("need"), 1200);
      return;
    }
    if (PAD.inp && row.contains(PAD.inp)) closePad(false);
    const o = chosen(slot), now = new Date(), d = todayISO();
    const entry = { w: slot.bw ? null : num(inp("w") && inp("w").value), r, x: inp("x") ? num(inp("x").value) : null,
                    v: o.v, d, t: now.toISOString(), loc: o.loc, rest: gapBefore(sets, slot.id, d, now.getTime(), key) };
    ["w", "r", "x"].forEach(f => { const el = inp(f); if (el) delete S.drafts[S.week + "|" + el.id]; });
    putSet(S.week, key, entry);
    startRest(slot);
    keepAwake();
  }
  if (!log && afterChange(snap)) return; // that was the last thing left: fresh list
  if (bannerState() === before) { refresh(); return; }
  safeRender();
}
function onEditDone(inputEl){
  const row = inputEl.closest(".set"); if (!row || !row.classList.contains("done")) return;
  const key = row.dataset.key, log = setsOf(S.week)[key]; if (!log) return;
  const f = inputEl.dataset.f, v = num(inputEl.value);
  if (f === "r" && v == null) { inputEl.value = fmtW(log.r); return; }
  putSet(S.week, key, Object.assign({}, log, { [f]: v }));
  refresh();
}
/* number pad */
const PAD = { inp: null, fresh: true, start: "", step: 1 };
const padOpen = () => !!PAD.inp;
const rowFields = row => Array.from(row.querySelectorAll("input[data-f]"));
function openPad(inp){
  if (!inp) return;
  if (PAD.inp && PAD.inp !== inp) commitPad();
  PAD.inp = inp; PAD.fresh = true; PAD.start = inp.value;
  document.querySelectorAll(".fld.editing").forEach(x => x.classList.remove("editing"));
  inp.closest(".fld").classList.add("editing");
  const row = inp.closest(".set"), slot = SLOT[row.dataset.slot], f = inp.dataset.f;
  const done = row.classList.contains("done"), fields = rowFields(row);
  $("#padTitle").textContent = chosen(slot).v;
  $("#padSub").textContent = row.querySelector(".sl b").textContent + " · " +
    (f === "w" ? (slot.added ? "added kg" : "kg") : f === "r" ? "reps, target " + slot.lo + "–" + slot.hi : (inp.closest(".fld").querySelector("span").textContent + " count"));
  PAD.step = f === "w" ? 2.5 : 1;
  $("#padMinus").textContent = "−" + fmtW(PAD.step);
  $("#padPlus").textContent = "+" + fmtW(PAD.step);
  $("#padDot").disabled = f !== "w";
  $("#padNext").disabled = fields.indexOf(inp) >= fields.length - 1;
  $("#padGo").textContent = done ? "Done" : "Log set";
  showPadVal();
  const pad = $("#pad");
  pad.hidden = false; document.body.classList.add("pad-open");
  // keep the set being edited visible above the pad
  requestAnimationFrame(() => {
    const r = row.getBoundingClientRect(), below = window.innerHeight - pad.offsetHeight - 10, above = $(".top").getBoundingClientRect().bottom + 8;
    if (r.bottom > below) window.scrollBy({ top: r.bottom - below, behavior: "smooth" });
    else if (r.top < above) window.scrollBy({ top: r.top - above, behavior: "smooth" });
  });
}
function showPadVal(){
  const v = PAD.inp.value, el = $("#padVal");
  el.textContent = v === "" ? (PAD.inp.placeholder || "–") : v;
  el.classList.toggle("ph", v === "");
}
function setPadVal(v){ PAD.inp.value = v; S.drafts[S.week + "|" + PAD.inp.id] = v; PAD.fresh = false; showPadVal(); }
function padKey(k){
  if (!PAD.inp) return;
  const f = PAD.inp.dataset.f;
  let v = PAD.fresh ? "" : PAD.inp.value;
  if (k === "back") v = PAD.inp.value.slice(0, -1);
  else if (k === ".") { if (f !== "w" || v.indexOf(".") >= 0) return; v = (v || "0") + "."; }
  else {
    const [a, b] = v.split(".");
    if (b != null ? b.length >= 2 : (a || "").length >= 3) return;
    v = (v === "0" ? "" : v) + k;
  }
  setPadVal(v);
}
function padAdjust(sign){
  if (!PAD.inp) return;
  const slot = SLOT[PAD.inp.closest(".set").dataset.slot];
  const cur = num(PAD.inp.value);
  const n = cur == null ? (PAD.inp.dataset.f === "r" ? slot.lo : 0) : Math.max(0, cur + sign * PAD.step);
  setPadVal(fmtW(n));
  PAD.fresh = true; // typing straight after −/+ starts a new number rather than adding digits to this one
}
// edits to an already-logged set are saved when you leave the field
function commitPad(){
  const inp = PAD.inp; if (!inp) return;
  if (inp.value !== PAD.start && inp.closest(".set").classList.contains("done")) onEditDone(inp);
}
function closePad(commit){
  if (!PAD.inp) return;
  if (commit !== false) commitPad();
  document.querySelectorAll(".fld.editing").forEach(x => x.classList.remove("editing"));
  PAD.inp = null;
  $("#pad").hidden = true; document.body.classList.remove("pad-open");
  if (renderLater) { renderLater = false; render(); }
}
function padNext(){
  if (!PAD.inp) return;
  const fields = rowFields(PAD.inp.closest(".set")), i = fields.indexOf(PAD.inp);
  if (i < fields.length - 1) openPad(fields[i + 1]);
}
function padGo(){
  if (!PAD.inp) return;
  const row = PAD.inp.closest(".set");
  if (row.classList.contains("done")) { closePad(true); return; }
  onTick(row.dataset.key);
}

function pickOption(slot, key){
  const o = optionsFor(slot).find(x => optKey(x) === key); if (!o) return;
  D.settings.choice[slot.id] = { v: o.v, loc: o.loc };
  save(); rerenderSlot(slot.id);
}

/* rest timer */
let restEnd = 0, restTimer = null, restHide = null, restHideAt = 0;
function hideRest(){ clearInterval(restTimer); clearTimeout(restHide); restEnd = 0; restHideAt = 0; $("#rest").hidden = true; }
function startRest(slot){
  const sess = SESS_OF[slot.id];
  let nextTxt = "Next set";
  if (slot.g) {
    const grp = sess.slots.filter(s => s.g === slot.g);
    const nx = grp[(grp.indexOf(slot) + 1) % grp.length], no = chosen(nx);
    nextTxt = (slot.rest > 0 ? "Then " : "Now ") + nx.seq + " · " + no.v + (no.loc ? " (" + LOCL[no.loc] + ")" : "");
  }
  clearInterval(restTimer); clearTimeout(restHide);
  const box = $("#rest");
  box.hidden = false; box.classList.remove("go");
  $("#restL").textContent = nextTxt;
  if (slot.rest <= 0) {
    $("#restH").textContent = "Superset"; $("#restT").textContent = "Go";
    box.classList.add("go");
    restEnd = 0; restHideAt = Date.now() + 4000;
    restHide = setTimeout(hideRest, 4000);
    return;
  }
  $("#restH").textContent = "Rest";
  restEnd = Date.now() + slot.rest * 1000;
  restHideAt = restEnd + 6000;
  tickRest();
  restTimer = setInterval(tickRest, 250);
}
function tickRest(){
  const left = Math.max(0, Math.ceil((restEnd - Date.now()) / 1000));
  $("#restT").textContent = fmtRest(left);
  if (left <= 0) {
    clearInterval(restTimer);
    $("#rest").classList.add("go"); $("#restH").textContent = "Rest over";
    clearTimeout(restHide);
    restHide = setTimeout(hideRest, Math.max(0, restHideAt - Date.now()));
  }
}
let wakeLock = null;
async function keepAwake(){
  try { if (!wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => { wakeLock = null; }); } } catch (e) {}
}

let toastT = null;
let toastFn = null;
function toast(msg, act){
  const t = $("#toast");
  t.innerHTML = '<span>' + esc(msg) + '</span>' + (act ? '<button type="button" class="toast-act" id="toastAct">' + esc(act.label) + '</button>' : '');
  toastFn = act ? act.fn : null;
  t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; toastFn = null; }, act ? 7000 : 3500);
}

/* your own exercises */
function openAdd(slotId){
  const sel = $("#axSlot");
  sel.innerHTML = PLAN.map(sess => '<optgroup label="' + esc(sess.name + " · " + sess.day) + '">' +
    sess.slots.map(s => '<option value="' + s.id + '">' + s.seq + " · " + esc(s.name) + '</option>').join("") + '</optgroup>').join("");
  sel.value = slotId || PLAN[0].slots[0].id;
  $("#axName").value = "";
  $("#axUse").checked = true;
  $("#axErr").hidden = true;
  syncAdd();
  $("#addSheet").hidden = false;
  setTimeout(() => $("#axName").focus(), 50);
}
function syncAdd(){
  const s = SLOT[$("#axSlot").value];
  $("#axMachine").checked = s ? isMachineKit(s.kit) : true;
  $("#axUseL").textContent = "Switch " + (s ? s.name : "the exercise") + " to it now";
}
function closeAdd(){ $("#addSheet").hidden = true; }
function saveAdd(){
  const slot = SLOT[$("#axSlot").value];
  const name = $("#axName").value.trim().replace(/\s+/g, " ");
  const machine = $("#axMachine").checked;
  const err = m => { const e = $("#axErr"); e.textContent = m; e.hidden = false; };
  if (!slot) return err("Pick the exercise this replaces.");
  if (!name) return err("Give the exercise a name.");
  if (name.indexOf("|") >= 0) return err("Leave out the | character.");
  const clash = variantsFor(slot).find(v => v.n.toLowerCase() === name.toLowerCase());
  if (clash) return err(slot.name + " already has " + clash.n + ". Pick it from Swap instead.");
  (D.settings.custom[slot.id] = D.settings.custom[slot.id] || []).push({ n: name, machine });
  if ($("#axUse").checked) {
    const cur = chosen(slot);
    D.settings.choice[slot.id] = { v: name, loc: machine ? (cur.loc || "work") : null };
  }
  save(); closeAdd();
  if (UI.tab === "settings") render(); else rerenderSlot(slot.id);
  toast("Added " + name);
}
function removeCustom(slotId, ix){
  const list = D.settings.custom[slotId] || [], c = list[ix]; if (!c) return;
  if (!window.confirm("Remove " + c.n + " from " + SLOT[slotId].name + "? Sets you've logged with it stay in your history.")) return;
  list.splice(ix, 1);
  if (!list.length) delete D.settings.custom[slotId];
  const ch = D.settings.choice[slotId];
  if (ch && ch.v === c.n) delete D.settings.choice[slotId];
  save(); render();
}

/* backup */
async function exportData(){
  const stamp = new Date().toISOString();
  const json = JSON.stringify({ app: "stretch-contraction-log", format: 2, exportedAt: stamp, data: D });
  const name = "gym-log-backup-" + todayISO() + ".json";
  let shared = false;
  try {
    const file = new File([json], name, { type: "application/json" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: "Gym log backup" });
      shared = true;
    }
  } catch (e) { if (e && e.name === "AbortError") return; }
  if (!shared) {
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  D.lastBackup = stamp; save();
  toast("Backup exported");
  if (UI.tab === "settings") render();
}
function restoreFrom(file){
  const rd = new FileReader();
  rd.onload = () => {
    let obj = null;
    try { obj = JSON.parse(rd.result); } catch (e) {}
    if (!obj || obj.app !== "stretch-contraction-log" || !obj.data || typeof obj.data.weeks !== "object") { toast("That file isn't a Gym Log backup."); return; }
    const incoming = normalise(obj.data);
    const count = Object.values(incoming.weeks).reduce((a, w) => a + Object.keys((w && w.sets) || {}).length, 0);
    if (!window.confirm("Replace the log on this phone (" + totalLogged() + " sets) with this backup (" + count + " sets, " + (obj.exportedAt || "").slice(0, 10) + ")?")) return;
    D = incoming; save();
    advanceIfDone();
    S.week = D.cur; S.nav = false; S.drafts = {}; render();
    toast("Restored " + count + " sets");
  };
  rd.readAsText(file);
}

let renderLater = false;
function safeRender(){ if (padOpen()) renderLater = true; else render(); }

document.addEventListener("click", e => {
  const pad = $("#pad");
  const fld = e.target.closest("[data-fld]");
  if (fld && $("#main").contains(fld)) { openPad(fld.querySelector("input[data-f]")); return; }
  if (PAD.inp && !pad.contains(e.target)) closePad(true); // tapping anywhere else puts the pad away
  const hit = e.target.closest(".chart .hit");
  if (hit) { showTip(hit); return; }
  hideTips();
  const t = e.target.closest("button"); if (!t) return;
  if (pad.contains(t)) {
    if (t.dataset.k) padKey(t.dataset.k);
    else if (t.id === "padMinus") padAdjust(-1);
    else if (t.id === "padPlus") padAdjust(1);
    else if (t.id === "padNext") padNext();
    else if (t.id === "padGo") padGo();
    else if (t.id === "padClose") closePad(true);
    return;
  }
  if (t.dataset.tick) { onTick(t.dataset.tick); return; }
  if (t.dataset.tab) { closePad(true); UI.tab = t.dataset.tab; saveUI(); render(); window.scrollTo(0, 0); return; }
  if (t.hasAttribute("data-carry")) { acceptCarry(); return; }
  if (t.hasAttribute("data-keepcarry")) { keepCarry(); return; }
  if (t.dataset.skip) { skipSlot(t.dataset.skip); return; }
  if (t.dataset.skipsess) { skipSession(t.dataset.skipsess); return; }
  if (t.hasAttribute("data-skipall")) { skipAll(); return; }
  if (t.dataset.viewwk) { viewWeek(Number(t.dataset.viewwk)); return; }
  if (t.dataset.set) {
    const p = t.dataset.set.split(":"), k = p[0], v = k === "budget" ? Number(p[1]) : p[1];
    UI[k] = v; saveUI(); render(); return;
  }
  if (t.dataset.toggle) {
    const id = t.dataset.toggle; UI.collapsed[id] = !UI.collapsed[id]; saveUI();
    t.setAttribute("aria-expanded", String(!UI.collapsed[id]));
    t.nextElementSibling.hidden = !!UI.collapsed[id]; return;
  }
  if (t.dataset.pts) {
    const tb = document.getElementById("pts-" + t.dataset.pts), open = tb.hidden;
    tb.hidden = !open; t.setAttribute("aria-expanded", String(open));
    t.textContent = open ? "Hide the sets" : "Show the sets"; return;
  }
  if (t.dataset.notes) {
    const box = document.getElementById("n-" + t.dataset.notes), open = box.hidden;
    box.hidden = !open; t.setAttribute("aria-expanded", String(open)); return;
  }
  if (t.hasAttribute("data-addx")) { openAdd(t.dataset.addx); return; }
  if (t.dataset.rmx) { const p = t.dataset.rmx.split("|"); removeCustom(p[0], Number(p[1])); return; }
  switch (t.id) {
    case "thisWk": case "thisWk2": S.week = D.cur; S.nav = false; if (UI.tab === "settings") { UI.tab = "week"; saveUI(); } render(); window.scrollTo(0, 0); break;
    case "hideInstall": UI.installHidden = true; saveUI(); render(); break;
    case "toastAct": { const fn = toastFn; toastFn = null; clearTimeout(toastT); $("#toast").hidden = true; if (fn) fn(); break; }
    case "exportBtn": exportData(); break;
    case "restoreBtn": $("#restoreFile").click(); break;
    case "axCancel": closeAdd(); break;
    case "reloadBtn": location.reload(); break;
    case "restSkip": hideRest(); break;
    case "restAdd":
      clearTimeout(restHide);
      if (restEnd > Date.now()) restEnd += 15000;
      else { restEnd = Date.now() + 15000; $("#rest").classList.remove("go"); $("#restH").textContent = "Rest"; clearInterval(restTimer); restTimer = setInterval(tickRest, 250); }
      restHideAt = restEnd + 6000;
      tickRest(); break;
  }
});
$("#restoreFile").addEventListener("change", e => { const f = e.target.files && e.target.files[0]; if (f) restoreFrom(f); e.target.value = ""; });
$("#addForm").addEventListener("submit", e => { e.preventDefault(); saveAdd(); });
$("#axSlot").addEventListener("change", syncAdd);
$("#addSheet").addEventListener("click", e => { if (e.target.id === "addSheet") closeAdd(); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !$("#addSheet").hidden) { closeAdd(); return; }
  if (!PAD.inp) return;
  // a hardware keyboard (or desktop) can drive the pad too
  if (/^[0-9]$/.test(e.key)) padKey(e.key);
  else if (e.key === "." || e.key === ",") padKey(".");
  else if (e.key === "Backspace") padKey("back");
  else if (e.key === "Enter") padGo();
  else if (e.key === "Tab") padNext();
  else if (e.key === "Escape") closePad(true);
  else return;
  e.preventDefault();
});
const main = $("#main");
// chart dots: keyboard focus and mouse hover show the same details as a tap
main.addEventListener("focusin", e => { const h = e.target.closest && e.target.closest(".chart .hit"); if (h) showTip(h); });
main.addEventListener("pointerover", e => { if (e.pointerType !== "mouse") return; const h = e.target.closest(".chart .hit"); if (h) showTip(h); });
main.addEventListener("change", e => {
  const sel = e.target.closest("select[data-variant]");
  if (sel) {
    const slot = SLOT[sel.dataset.variant], pick = sel.value;
    sel.value = "";
    if (pick === "__add__") { openAdd(slot.id); return; }
    if (pick) pickOption(slot, pick);
    return;
  }
});

/* coming back to the app */
// Open the next week if the current one was finished on an earlier day, and follow it unless you deliberately
// went to another week. iOS doesn't always report the app coming back to the front, so this also runs on
// focus, on pageshow and every 30 seconds.
function checkWeek(){
  const opened = advanceIfDone();
  let w = S.week;
  if (w !== D.cur && !S.nav) w = D.cur;
  if (w > D.cur) w = D.cur;
  if (!opened && w === S.week) return false;
  S.week = w; S.nav = w !== D.cur;
  safeRender();
  return true;
}
function onResume(){
  if (checkWeek()) return;
  const box = $("#rest"), t = Date.now();
  if (!box.hidden) {
    if (restEnd > t) { tickRest(); clearInterval(restTimer); restTimer = setInterval(tickRest, 250); }
    else if (t >= restHideAt) hideRest(); // it ran out while the phone was locked
  }
  if (wakeLock === null && !box.hidden) keepAwake();
  if (!padOpen()) refresh();
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") onResume(); });
window.addEventListener("pageshow", onResume);
window.addEventListener("focus", onResume);
setInterval(() => { if (document.visibilityState === "visible") onResume(); }, 30000);
window.addEventListener("storage", e => { if (e.key === KEY) { D = loadData(); if (!S.nav || S.week > D.cur) S.week = D.cur; safeRender(); } });

/* ================= offline + updates ================= */
function showUpdate(){
  const t = $("#toast");
  t.innerHTML = '<span>A new version is ready.</span> <button type="button" class="toast-act" id="reloadBtn">Reload</button>';
  t.hidden = false; clearTimeout(toastT);
}
const hadController = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").then(reg => {
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (nw) nw.addEventListener("statechange", () => { if (nw.state === "activated" && hadController) showUpdate(); });
      });
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reg.update().catch(() => {}); });
    }).catch(() => {});
  });
}

if (["week", "next", "insights", "settings"].indexOf(UI.tab) < 0) UI.tab = "week";
if (["week", "4", "all"].indexOf(UI.range) < 0) UI.range = "all";
if (advanceIfDone()) S.week = D.cur;
render();
window.__gymlog = { get data(){ return D; }, version: APP_VERSION }; // for testing/debugging
})();
