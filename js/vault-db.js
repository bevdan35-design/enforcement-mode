/* Enforcement Mode evidence vault — storage layer.
   Everything lives in this browser's IndexedDB ("bts-evidence-vault"). Nothing is uploaded.
   Stores: assets, files (fingerprints and optional copies), events (a linked timeline), meta. */
(function () {
  "use strict";

  var DB_NAME = "bts-evidence-vault";
  var DB_VERSION = 2;
  var STORES = ["assets", "files", "events", "meta"];
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!("indexedDB" in window)) { reject(new Error("This browser cannot store the vault (IndexedDB is off).")); return; }
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets", { keyPath: "id" });
        if (!db.objectStoreNames.contains("files")) db.createObjectStore("files", { keyPath: "id" }).createIndex("assetId", "assetId");
        if (!db.objectStoreNames.contains("events")) db.createObjectStore("events", { keyPath: "id" }).createIndex("assetId", "assetId");
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("The vault could not open.")); };
      req.onblocked = function () { reject(new Error("Close other Enforcement Mode tabs, then reload.")); };
    });
    return dbPromise;
  }

  function tx(stores, mode, work) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(stores, mode);
        var out;
        t.oncomplete = function () { resolve(out); };
        t.onerror = function () { reject(t.error || new Error("Vault write failed.")); };
        t.onabort = function () {
          var e = t.error;
          if (e && e.name === "QuotaExceededError") reject(new Error("This browser is out of room. Untick \"Keep a copy\" for big files, or export and remove old assets."));
          else reject(e || new Error("Vault write was cancelled."));
        };
        out = work(t);
      });
    });
  }

  function reqP(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function all(store) {
    return open().then(function (db) { return reqP(db.transaction(store).objectStore(store).getAll()); });
  }

  function byAsset(store, assetId) {
    return open().then(function (db) { return reqP(db.transaction(store).objectStore(store).index("assetId").getAll(assetId)); });
  }

  function get(store, key) {
    return open().then(function (db) { return reqP(db.transaction(store).objectStore(store).get(key)); });
  }

  function put(store, value) {
    return tx([store], "readwrite", function (t) { t.objectStore(store).put(value); return value; });
  }

  function putMany(map) {
    var stores = Object.keys(map);
    return tx(stores, "readwrite", function (t) {
      stores.forEach(function (s) { map[s].forEach(function (v) { t.objectStore(s).put(v); }); });
      return true;
    });
  }

  function removeAsset(assetId) {
    return Promise.all([byAsset("files", assetId), byAsset("events", assetId)]).then(function (res) {
      return tx(["assets", "files", "events"], "readwrite", function (t) {
        t.objectStore("assets").delete(assetId);
        res[0].forEach(function (f) { t.objectStore("files").delete(f.id); });
        res[1].forEach(function (e) { t.objectStore("events").delete(e.id); });
        return true;
      });
    });
  }

  function removeFile(fileId) {
    return tx(["files"], "readwrite", function (t) { t.objectStore("files").delete(fileId); return true; });
  }

  function getMeta(key) { return get("meta", key).then(function (r) { return r ? r.value : undefined; }); }
  function setMeta(key, value) { return put("meta", { key: key, value: value }); }

  function uid(prefix) {
    var a = new Uint8Array(9);
    crypto.getRandomValues(a);
    return prefix + "_" + Array.prototype.map.call(a, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  function sha256Bytes(buf) { return crypto.subtle.digest("SHA-256", buf).then(hex); }
  function sha256Text(text) { return sha256Bytes(new TextEncoder().encode(text)); }

  /* Timeline links: each event's hash covers its own fields and the previous event's hash,
     so a later edit to an earlier entry shows up when the chain is checked. */
  function eventBody(e) {
    return JSON.stringify({ assetId: e.assetId, seq: e.seq, at: e.at, date: e.date, kind: e.kind, note: e.note, fileId: e.fileId || "", fileHash: e.fileHash || "", prevHash: e.prevHash });
  }

  function addEvent(assetId, fields) {
    return byAsset("events", assetId).then(function (list) {
      list.sort(function (a, b) { return a.seq - b.seq; });
      var last = list[list.length - 1];
      var e = {
        id: uid("ev"),
        assetId: assetId,
        seq: last ? last.seq + 1 : 1,
        at: new Date().toISOString(),
        date: fields.date || "",
        kind: fields.kind || "note",
        note: String(fields.note || "").slice(0, 4000),
        fileId: fields.fileId || "",
        fileHash: fields.fileHash || "",
        prevHash: last ? last.hash : "0".repeat(64)
      };
      return sha256Text(eventBody(e)).then(function (h) { e.hash = h; return put("events", e); });
    });
  }

  function verifyChain(events) {
    var list = events.slice().sort(function (a, b) { return a.seq - b.seq; });
    var prev = "0".repeat(64);
    var i = 0;
    function step() {
      if (i >= list.length) return Promise.resolve({ ok: true, count: list.length });
      var e = list[i];
      if (e.prevHash !== prev) return Promise.resolve({ ok: false, at: e, reason: "link to the entry before it does not match" });
      return sha256Text(eventBody(e)).then(function (h) {
        if (h !== e.hash) return { ok: false, at: e, reason: "entry was changed after it was logged" };
        prev = e.hash;
        i += 1;
        return step();
      });
    }
    return step();
  }

  window.VaultDB = {
    open: open, all: all, byAsset: byAsset, get: get, put: put, putMany: putMany,
    removeAsset: removeAsset, removeFile: removeFile, getMeta: getMeta, setMeta: setMeta,
    uid: uid, sha256Bytes: sha256Bytes, sha256Text: sha256Text, addEvent: addEvent, verifyChain: verifyChain, eventBody: eventBody
  };
})();
