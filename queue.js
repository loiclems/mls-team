/* Storage on the tablet and the list of forms to send.
   Used by the page and by the service worker, which can send when the app is closed. */
const MLS_DB = (() => {
  let opening;
  const open = () => opening || (opening = new Promise((ok, ko) => {
    const r = indexedDB.open("mls", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("kv"); r.result.createObjectStore("img"); r.result.createObjectStore("queue", {keyPath: "id"}); };
    r.onsuccess = () => { r.result.onclose = r.result.onversionchange = () => { try { r.result.close(); } catch (e) {} opening = null; }; ok(r.result); };
    r.onerror = () => { opening = null; ko(r.error); };
  }));
  const run = (store, mode, fn) => open().then(db => new Promise((ok, ko) => {
    const t = db.transaction(store, mode), q = fn(t.objectStore(store));
    t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => ko(t.error || new Error("storage"));
  }));
  return {
    get: (s, k) => run(s, "readonly", o => o.get(k)),
    all: s => run(s, "readonly", o => o.getAll()),
    keys: s => run(s, "readonly", o => o.getAllKeys()),
    put: (s, v, k) => run(s, "readwrite", o => k === undefined ? o.put(v) : o.put(v, k)),
    del: (s, k) => run(s, "readwrite", o => o.delete(k))
  };
})();

/* One question to the office (Google). kind: "network" = try later, "refused" = the form must be corrected. */
async function mlsAsk(fn, args, wait) {
  const key = await MLS_DB.get("kv", "key"), stop = new AbortController(), timer = setTimeout(() => stop.abort(), wait || 60000);
  let out;
  try {
    const r = await fetch(MLS_API, {method: "POST", body: JSON.stringify({fn, args: [key || ""].concat(args)}), signal: stop.signal, credentials: "omit"});
    if (!r.ok) throw new Error("status " + r.status);
    out = await r.json();
  } catch (e) { throw Object.assign(new Error("No internet connection."), {kind: "network"}); }
  finally { clearTimeout(timer); }
  if (out.ok) return out.r;
  throw Object.assign(new Error(out.error || "Not accepted."), {kind: out.kind === "refused" ? (/link is not valid/i.test(out.error) ? "link" : "refused") : "later"});
}

/* Sends what is waiting, oldest first. The office never saves the same form twice (same id). */
function mlsFlush() {
  return navigator.locks.request("mls-send", async () => {
    const done = {}, list = (await MLS_DB.all("queue")).filter(x => x.state === "wait").sort((a, b) => a.at - b.at);
    let failed = null;
    for (const x of list) {
      try {
        const r = await mlsAsk(x.fn, [x.payload], 300000);
        done[x.id] = {ok: true, r};
        await MLS_DB.put("queue", {id: x.id, fn: x.fn, me: x.me, label: x.label, day: x.day, mark: x.mark, at: x.at, state: "sent", wo: r && r.wo || "", sentAt: Date.now()});
      } catch (e) {
        if (e.kind === "network" || e.kind === "link") { failed = e; break; }
        x.tries = (x.tries || 0) + 1; x.error = e.message;
        if (e.kind === "refused") { x.state = "refused"; done[x.id] = {ok: false, error: e.message}; } else failed = e;
        await MLS_DB.put("queue", x);
      }
    }
    return {done, failed};
  });
}
