/* Makes the MLS Team page work without internet on a tablet.
   - the last planning, clients and units are kept on the tablet;
   - drafts, photos and signatures are kept on the tablet;
   - a finished form waits in a list and leaves as soon as there is internet. */
(() => {
  const $ = id => document.getElementById(id), KEEP_SENT = 7 * 864e5;
  let key = "", first = true, items = [], offline = !navigator.onLine, full = false, installer = null, last = null;
  const mem = new Map(), imgs = new Map(), ids = new Map(), fr = () => document.documentElement.lang === "fr";
  const say = (f, e) => fr() ? f : e;
  const esc = t => String(t == null ? "" : t).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const today = () => new Date(Date.now() + 36e5).toISOString().slice(0, 10); /* Lagos */
  const shift = (d, n) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const monday = d => shift(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7));
  const write = p => p.then(() => { if (full) { full = false; bar(); } }).catch(() => { full = true; bar(); });

  /* ---- drafts: same use as localStorage, without its size limit. Each photo is stored once. */
  window.mlsBox = {
    getItem: k => mem.has(k) ? mem.get(k) : null,
    setItem(k, v) { mem.set(k, v); write(MLS_DB.put("kv", v, "box:" + k)); },
    removeItem(k) { mem.delete(k); write(MLS_DB.del("kv", "box:" + k)); },
    pack: o => JSON.stringify(o, (k, v) => {
      if (typeof v !== "string" || v.length < 2000 || !v.startsWith("data:image")) return v;
      let id = ids.get(v);
      if (!id) { id = Date.now().toString(36) + Math.random().toString(36).slice(2, 10); ids.set(v, id); imgs.set(id, v); write(MLS_DB.put("img", v, id)); }
      return "@img:" + id;
    }),
    unpack: t => JSON.parse(t, (k, v) => typeof v === "string" && v.startsWith("@img:") ? imgs.get(v.slice(5)) || "" : v)
  };

  /* ---- what the office does not know yet is already shown on this tablet */
  function overlay(d) {
    if (!d || !d.jobs) return d;
    if (d.today < today()) d.today = today();
    const week = monday(d.today);
    items.filter(x => x.me === d.me && x.state !== "refused").forEach(x => {
      const m = x.mark || {};
      if (m.job && !d.sent.includes(m.job)) d.sent.push(m.job);
      if (m.site && d.sites) {
        const s = d.sites.find(q => q.code === m.site);
        if (s && !s.done.some(q => q.day === m.day)) s.done.push({day: m.day, by: x.me});
        if (s) s.units.forEach(u => { if (m.filters.includes(u.id) && m.day > (u.clean || "")) u.clean = m.day; });
      }
    });
    (d.sites || []).forEach(s => s.units.forEach(u => { u.due = u.active && (u.filter === "weekly" ? (u.clean || "") < week : u.filter === "monthly" ? (u.clean || "").slice(0, 7) !== d.today.slice(0, 7) : false); }));
    return d;
  }
  const keep = d => { last = JSON.parse(JSON.stringify(d)); write(MLS_DB.put("kv", last, "data")); };
  const net = ok => { if (offline === ok) { offline = !ok; bar(); } };

  async function ask(fn, a, wait) {
    try { const r = await mlsAsk(fn, a, wait); net(true); return r; }
    catch (e) {
      net(e.kind !== "network");
      if (e.kind === "link") { /* lost tablet or changed link: forget the office data, keep the unsent forms */
        await MLS_DB.del("kv", "data"); await MLS_DB.del("kv", "hist"); await MLS_DB.del("kv", "key"); last = null;
        throw new Error("This link is not valid any more. Open your new private link. Your unsent forms are still on this tablet.");
      }
      throw e;
    }
  }

  window.mlsCall = async (fn, ...a) => {
    if (fn === "interventionPage") return (await fetch("intervention.html")).text();
    if (fn === "getData") {
      const plain = !a[0];
      if (plain && first && last) { first = false; setTimeout(() => { window.mlsLoad(true); send(); }, 300); return overlay(JSON.parse(JSON.stringify(last))); }
      first = false;
      try { const d = await ask(fn, a); if (plain) keep(d); return overlay(d); }
      catch (e) { if (e.kind !== "network" || !last || !plain) throw e; return overlay(JSON.parse(JSON.stringify(last))); }
    }
    if (fn === "sendReport" || fn === "sendDaily") return queue(fn, a[0]);
    if (fn === "unitHistory") {
      const all = await MLS_DB.get("kv", "hist") || {};
      try { const h = await ask(fn, a); delete all[a[0]]; all[a[0]] = h; Object.keys(all).slice(0, -120).forEach(k => delete all[k]); write(MLS_DB.put("kv", all, "hist")); return h; }
      catch (e) { if (e.kind === "network" && all[a[0]]) return all[a[0]]; throw e.kind === "network" ? new Error(say("Pas d'internet : l'historique de cette unité n'est pas encore sur cet appareil.", "No internet: the history of this unit is not on this tablet yet.")) : e; }
    }
    const r = await ask(fn, a).catch(e => { throw e.kind === "network" ? new Error(say("Pas d'internet. Réessaie quand la connexion revient.", "No internet. Try again when the connection is back.")) : e; });
    if (r && r.jobs) { if (!a.some(x => x === r.monday)) keep(r); overlay(r); }
    return r;
  };

  /* ---- the list of forms to send */
  async function queue(fn, f) {
    const me = last ? last.me : "", daily = fn === "sendDaily";
    const item = {id: f.id, fn, me, payload: JSON.parse(JSON.stringify(f)), at: Date.now(), day: f.date, state: "wait",
      label: daily ? f.site + " daily check" : f.client, mark: daily ? {site: f.site, day: f.date, filters: f.filters || []} : {job: f.job || ""}};
    await MLS_DB.put("queue", item); /* on the tablet first, then to the office */
    await refresh();
    try { const g = await navigator.serviceWorker.ready; if (g.sync) await g.sync.register("mls-send"); } catch (e) {}
    const answer = navigator.onLine ? await Promise.race([send(), new Promise(ok => setTimeout(() => ok(null), 25000))]) : null;
    let mine = answer && answer.done[f.id];
    if (!mine) { const now = items.find(x => x.id === f.id); if (now && now.state === "sent") mine = {ok: true, r: {wo: now.wo}}; if (now && now.state === "refused") mine = {ok: false, error: now.error}; }
    if (mine && !mine.ok) { await MLS_DB.del("queue", f.id); await refresh(); throw new Error(mine.error); } /* the form is still open: correct it */
    if (!mine) return {queued: true};
    return daily ? (Array.isArray(mine.r) ? mine.r : {queued: false}) : mine.r;
  }
  let sending = null;
  function send() {
    if (sending) return sending.then(() => send.again ? null : (send.again = true, start()));
    return start();
  }
  function start() {
    if (sending) return sending;
    bar();
    sending = mlsFlush().then(async r => {
      if (Object.keys(r.done).length) net(true); else if (r.failed) net(r.failed.kind !== "network");
      await refresh();
      if (Object.keys(r.done).length && window.mlsLoad) window.mlsLoad(true);
      return r;
    }).catch(() => null).finally(() => { sending = null; send.again = false; bar(); });
    return sending;
  }
  async function refresh() {
    items = (await MLS_DB.all("queue")).sort((a, b) => b.at - a.at);
    for (const x of items) if (x.state === "sent" && Date.now() - x.sentAt > KEEP_SENT) await MLS_DB.del("queue", x.id);
    bar(); if (window.mlsChanged) window.mlsChanged();
  }
  const waiting = () => items.filter(x => x.state === "wait").length;

  window.mlsOutbox = () => {
    const l = items.filter(x => x.state !== "sent").concat(items.filter(x => x.state === "sent" && !(last && last.mine || []).some(m => m.key === x.id || (x.wo ? m.wo === x.wo : m.site && m.site === x.mark.site && m.day === x.mark.day))).slice(0, 5)); /* the others are in the history */ if (!l.length) return "";
    const tag = {wait: ["wait", say("En attente", "Waiting")], refused: ["no", say("À corriger", "To correct")], sent: ["ok", say("Envoyée", "Sent")]};
    return `<div class="card stack"><h3>${say("Mes fiches", "My forms")}</h3>${l.map(x => `<div class="line" style="border-top:1px solid var(--line);padding-top:8px"><span><b>${esc(x.label)}</b><br><span class="soft note">${esc(x.day)}${x.wo ? ", " + esc(x.wo) : ""}</span></span><span class="tag ${tag[x.state][0]}">${tag[x.state][1]}</span></div>${x.state === "refused" ? `<p class="hint">${esc(x.error)}</p><button class="btn small" data-reopen="${esc(x.id)}">${say("Ouvrir et corriger", "Open and correct")}</button> <button class="btn small alt" data-drop="${esc(x.id)}">${say("Supprimer", "Delete")}</button>` : x.state === "wait" && x.tries > 5 ? `<p class="hint">${say("Le bureau ne répond pas bien. L'envoi continue tout seul. Dernier message : ", "The office does not answer well. Sending continues alone. Last message: ")}${esc(x.error)}</p>` : ""}`).join("")}
      ${waiting() ? `<button class="btn alt" data-sendnow="1">${say("Envoyer maintenant", "Send now")}</button>` : ""}</div>`;
  };
  function bar() {
    let b = $("net");
    if (!b) { b = document.createElement("div"); b.id = "net"; b.setAttribute("role", "status"); const h = document.querySelector("header.top"); h.after(b); }
    const n = waiting(), bad = items.filter(x => x.state === "refused").length, t = [];
    if (full) t.push(say("La mémoire de l'appareil est pleine : envoie les fiches avant de continuer.", "The tablet memory is full: send your forms before you continue."));
    if (offline) t.push(say("Pas d'internet. Tu peux travailler, tout est gardé ici.", "No internet. You can work, everything is kept on this tablet."));
    if (n) t.push(sending && !offline ? say("Envoi en cours : ", "Sending: ") + n : n + say(n > 1 ? " fiches à envoyer" : " fiche à envoyer", n > 1 ? " forms to send" : " form to send"));
    if (bad) t.push(bad + say(" à corriger", " to correct"));
    b.textContent = t.join(" · "); b.className = full || bad ? "bad" : ""; b.hidden = !t.length;
  }
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-reopen],[data-sendnow],[data-drop],#mlsinstall"); if (!b) return;
    if (b.id === "mlsinstall") { const p = installer; installer = null; b.remove(); if (p) p.prompt(); return; }
    if (b.dataset.sendnow) { b.disabled = true; b.textContent = say("Envoi en cours", "Sending, please wait..."); await send(); if (window.mlsChanged) window.mlsChanged(); return; }
    if (b.dataset.drop) { if (confirm(say("Supprimer cette fiche ? Elle n'a pas été reçue par le bureau.", "Delete this form? The office did not receive it."))) { await MLS_DB.del("queue", b.dataset.drop); await refresh(); } return; }
    const x = items.find(q => q.id === b.dataset.reopen);
    if (x && window.mlsReopen(x.fn, x.payload)) { await MLS_DB.del("queue", x.id); await refresh(); }
  });
  addEventListener("online", () => { net(true); send(); });
  addEventListener("offline", () => net(false));
  addEventListener("hashchange", () => { if (/k=/.test(location.hash)) location.reload(); }); /* a new private link while the app is open */
  document.addEventListener("visibilitychange", async () => { if (!document.hidden) { await refresh(); if (waiting()) send(); } });
  setInterval(async () => { if (waiting() || items.some(x => x.state === "wait")) { await refresh(); if (waiting()) send(); } }, 60000);
  addEventListener("beforeinstallprompt", e => {
    e.preventDefault(); installer = e; if ($("mlsinstall")) return;
    const b = document.createElement("button"); b.id = "mlsinstall"; b.className = "btn"; b.textContent = "Install MLS Team on this tablet"; document.querySelector("header.top").after(b);
  });

  /* first opening: the private link is pasted once, whatever its address */
  function welcome() {
    window.mlsReady = true;
    $("view").innerHTML = '<form class="card stack" id="mlskey"><h3>Welcome</h3><p>Paste your private link here. You do this only once on this device.</p><label>Private link<input id="mlslink" autocomplete="off" autocapitalize="off" spellcheck="false"></label><p class="msg bad" id="mlskeybad" hidden>This is not a private link. Copy the whole link and paste it again.</p><button class="btn">Open my app</button></form>';
    $("mlskey").addEventListener("submit", e => {
      e.preventDefault();
      const k = ($("mlslink").value.match(/[?&#]k=([A-Za-z0-9]{10,})/) || [])[1];
      if (!k) { $("mlskeybad").hidden = false; return; }
      location.hash = "k=" + k; /* the page opens again with it */
    });
  }

  window.mlsBoot = async () => {
    try {
      const given = (location.hash.match(/k=([A-Za-z0-9]+)/) || [])[1], old = await MLS_DB.get("kv", "key");
      if (given) {
        if (given !== old) { await MLS_DB.del("kv", "data"); await MLS_DB.del("kv", "hist"); await MLS_DB.put("kv", given, "key"); }
        history.replaceState(null, "", location.pathname); /* the private link does not stay on the screen */
      }
      key = given || old || "";
      last = await MLS_DB.get("kv", "data") || null;
      for (const k of await MLS_DB.keys("kv")) if (k.startsWith("box:")) mem.set(k.slice(4), await MLS_DB.get("kv", k));
      const used = [...mem.values()].join(" ");
      for (const id of await MLS_DB.keys("img")) {
        if (!used.includes("@img:" + id)) { await MLS_DB.del("img", id); continue; }
        const v = await MLS_DB.get("img", id); imgs.set(id, v); ids.set(v, id);
      }
      await refresh();
    } catch (e) { full = true; bar(); }
    if (!key) { welcome(); return; } /* nothing is asked to the office without a private link */
    window.mlsKey = key;
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    window.mlsMain();
  };
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(r => r.update()).catch(() => {});
})();
