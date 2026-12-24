/* Enforcement Mode evidence vault — page logic.
   Organizational tool, not legal advice. Files are fingerprinted on this device; nothing is uploaded
   unless the user turns on their own-key AI, and even then only notes and file details are sent. */
(function () {
  "use strict";

  var DB = window.VaultDB;
  var AI = window.StudioAI;
  var $ = function (id) { return document.getElementById(id); };
  var OLD_SESSION_KEY = "enforcement-mode-session-v3";
  var UNLOCK_KEY = "enforcement-mode-unlocked-v1";
  var MAX_HASH_BYTES = 2 * 1024 * 1024 * 1024;
  var MAX_COPY_BYTES = 50 * 1024 * 1024;
  var EXCERPT_CHARS = 4000;
  var DISCLAIMER = "Enforcement Mode is an organizing tool, not legal advice. A fingerprint (SHA-256) shows a file has not changed since it was fingerprinted. Dates come from this device's clock and from the files themselves, so they are not independent proof of when something was made. For legal advice, consult a qualified attorney.";

  var KINDS = { image: "Image", audio: "Audio", video: "Video", text: "Writing", code: "Code", design: "Design", other: "Other" };
  var STATUSES = { draft: "In progress", published: "Published", registered: "Registered", archived: "Archived" };
  var ROLES = { raw: "Raw or working file", draft: "Draft or version", final: "Final", export: "Export or upload copy", proof: "Proof (screenshot, receipt)", other: "Other" };
  var EVENT_KINDS = { created: "Started or created", draft: "Draft or version made", revised: "Revised", file: "File added", published: "Published or posted", registered: "Registered or filed", shared: "Shared or licensed", "found-copy": "Found a copy", note: "Note" };

  var state = { assets: [], current: null, files: [], events: [], chain: null, search: "", lastGaps: null };

  /* ---------- small helpers ---------- */

  function h(tag, attrs, kids) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (k === "text") n.textContent = v;
      else if (k === "class") n.className = v;
      else if (k.slice(0, 2) === "on" && typeof v === "function") n.addEventListener(k.slice(2), v);
      else if (v === true) n.setAttribute(k, "");
      else if (v !== false && v != null) n.setAttribute(k, v);
    });
    (kids || []).forEach(function (c) { if (c != null) n.append(typeof c === "string" ? document.createTextNode(c) : c); });
    return n;
  }

  function today() {
    var d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function niceDate(iso) {
    if (!iso) return "no date";
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
    if (!m) return iso;
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }
  function niceTime(iso) {
    var d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  function bytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
    return (n / 1073741824).toFixed(2) + " GB";
  }
  function isoDay(iso) { return (iso || "").slice(0, 10); }
  function guessKind(type, name) {
    var t = (type || "").split("/")[0];
    if (t === "image" || t === "audio" || t === "video") return t;
    if (/\.(js|ts|py|rb|go|java|c|cpp|cs|php|html|css|json|swift|kt|rs|sh)$/i.test(name)) return "code";
    if (t === "text" || /\.(txt|md|rtf|doc|docx|pdf|fdx)$/i.test(name)) return "text";
    if (/\.(psd|ai|fig|sketch|xd|indd|afdesign|procreate|svg)$/i.test(name)) return "design";
    return "other";
  }
  function toast(msg, isError) {
    var box = $("v-toast");
    box.textContent = msg;
    box.className = "v-toast" + (isError ? " is-error" : "");
    box.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(function () { box.hidden = true; }, 5200);
  }
  function download(name, blob) {
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
  }
  function slug(s) { return String(s || "asset").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "asset"; }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { toast("Copied."); }, function () { toast("Could not copy. Press and hold to select it.", true); });
    toast("Could not copy. Press and hold to select it.", true);
    return Promise.resolve();
  }

  /* ---------- file metadata ---------- */

  /* Reads the few EXIF tags that matter for a record (camera date, device, software, artist, copyright). */
  function readJpegExif(buf) {
    var v = new DataView(buf);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null;
    var off = 2;
    while (off + 4 < v.byteLength) {
      var marker = v.getUint16(off);
      var len = v.getUint16(off + 2);
      if (marker === 0xFFE1 && off + 10 < v.byteLength && v.getUint32(off + 4) === 0x45786966) return parseTiff(v, off + 10);
      if ((marker & 0xFF00) !== 0xFF00 || len < 2) break;
      off += 2 + len;
    }
    return null;
  }

  function parseTiff(v, start) {
    if (start + 8 > v.byteLength) return null;
    var little = v.getUint16(start) === 0x4949;
    var u16 = function (o) { return v.getUint16(o, little); };
    var u32 = function (o) { return v.getUint32(o, little); };
    var out = {};
    var TAGS = { 0x010F: "Make", 0x0110: "Model", 0x0131: "Software", 0x0132: "DateTime", 0x013B: "Artist", 0x8298: "Copyright", 0x9003: "DateTimeOriginal", 0x9004: "DateTimeDigitized" };
    function ascii(o, n) {
      var s = "";
      for (var i = 0; i < n && o + i < v.byteLength; i += 1) { var c = v.getUint8(o + i); if (c === 0) break; s += String.fromCharCode(c); }
      return s.trim();
    }
    function readIfd(ifd, depth) {
      if (depth > 2 || ifd + 2 > v.byteLength) return;
      var count = u16(ifd);
      for (var i = 0; i < count; i += 1) {
        var e = ifd + 2 + i * 12;
        if (e + 12 > v.byteLength) return;
        var tag = u16(e), type = u16(e + 2), num = u32(e + 4);
        if (tag === 0x8769) { readIfd(start + u32(e + 8), depth + 1); continue; }
        if (TAGS[tag] && type === 2) {
          var at = num > 4 ? start + u32(e + 8) : e + 8;
          var val = ascii(at, Math.min(num, 200));
          if (val) out[TAGS[tag]] = val;
        }
      }
    }
    try { readIfd(start + u32(start + 4), 0); } catch (err) { /* partial data is fine */ }
    return Object.keys(out).length ? out : null;
  }

  function readPngText(buf) {
    var v = new DataView(buf);
    if (v.byteLength < 16 || v.getUint32(0) !== 0x89504E47) return null;
    var off = 8, out = {}, dec = new TextDecoder("latin1");
    while (off + 12 <= v.byteLength) {
      var len = v.getUint32(off);
      var type = dec.decode(new Uint8Array(buf, off + 4, 4));
      if (type === "tEXt" && off + 8 + len <= v.byteLength) {
        var txt = dec.decode(new Uint8Array(buf, off + 8, len));
        var z = txt.indexOf("\u0000");
        if (z > 0) {
          var k = txt.slice(0, z), val = txt.slice(z + 1).slice(0, 200);
          if (/^(Author|Creation Time|Software|Copyright|Title|Description)$/.test(k)) out[k] = val;
        }
      }
      if (type === "IEND") break;
      off += 12 + len;
    }
    return Object.keys(out).length ? out : null;
  }

  function exifDate(s) {
    var m = /^(\d{4}):(\d{2}):(\d{2})/.exec(s || "");
    return m ? m[1] + "-" + m[2] + "-" + m[3] : "";
  }

  function fileMeta(file, buf) {
    var meta = {};
    try {
      if (/jpe?g$/i.test(file.type) || /\.jpe?g$/i.test(file.name)) meta.exif = readJpegExif(buf.slice(0, Math.min(buf.byteLength, 262144)));
      else if (/png$/i.test(file.type) || /\.png$/i.test(file.name)) meta.exif = readPngText(buf.slice(0, Math.min(buf.byteLength, 1048576)));
    } catch (err) { meta.exif = null; }
    if (!meta.exif) delete meta.exif;
    var kind = guessKind(file.type, file.name);
    if ((kind === "text" || kind === "code") && /^(text\/|application\/json)/.test(file.type || "text/") && !/\.(pdf|docx?)$/i.test(file.name)) {
      try { meta.excerpt = new TextDecoder("utf-8", { fatal: false }).decode(buf.slice(0, EXCERPT_CHARS * 2)).slice(0, EXCERPT_CHARS); } catch (err) { /* skip */ }
    }
    return meta;
  }

  /* ---------- loading ---------- */

  function loadAssets() {
    return DB.all("assets").then(function (list) {
      state.assets = list.sort(function (a, b) { return (b.updatedAt || "").localeCompare(a.updatedAt || ""); });
      renderList();
    });
  }

  function openAsset(id) {
    return DB.get("assets", id).then(function (a) {
      if (!a) return;
      state.current = a;
      return Promise.all([DB.byAsset("files", id), DB.byAsset("events", id)]).then(function (res) {
        state.files = res[0].sort(function (x, y) { return (x.hashedAt || "").localeCompare(y.hashedAt || ""); });
        state.events = res[1];
        state.lastGaps = null;
        return DB.verifyChain(state.events);
      }).then(function (chain) {
        state.chain = chain;
        renderAsset();
        renderList();
        try { history.replaceState(null, "", "#" + id); } catch (err) { /* ignore */ }
      });
    });
  }

  function touch(asset) {
    asset.updatedAt = new Date().toISOString();
    return DB.put("assets", asset);
  }

  /* ---------- list ---------- */

  function renderList() {
    var ul = $("v-list");
    ul.replaceChildren();
    var q = state.search.trim().toLowerCase();
    var shown = state.assets.filter(function (a) {
      if (!q) return true;
      return [a.title, a.creator, a.notes, (a.tags || []).join(" "), KINDS[a.kind]].join(" ").toLowerCase().indexOf(q) !== -1;
    });
    $("v-count").textContent = state.assets.length === 1 ? "1 piece of work" : state.assets.length + " pieces of work";
    if (!shown.length) {
      ul.append(h("li", { class: "v-empty", text: state.assets.length ? "Nothing matches that search." : "No work logged yet. Tap \"New piece of work\" to start." }));
      return;
    }
    shown.forEach(function (a) {
      var btn = h("button", { type: "button", class: "v-item" + (state.current && state.current.id === a.id ? " is-current" : ""), onclick: function () { openAsset(a.id); } }, [
        h("strong", { text: a.title || "Untitled work" }),
        h("span", { text: (KINDS[a.kind] || "Other") + " · " + (STATUSES[a.status] || "In progress") + (a.claimedDate ? " · " + niceDate(a.claimedDate) : "") })
      ]);
      if (state.current && state.current.id === a.id) btn.setAttribute("aria-current", "true");
      ul.append(h("li", null, [btn]));
    });
  }

  function newAsset() {
    var now = new Date().toISOString();
    var a = { id: DB.uid("as"), title: "", kind: "image", creator: "", claimedDate: today(), status: "draft", notes: "", tags: [], createdAt: now, updatedAt: now };
    return DB.put("assets", a).then(function () {
      return DB.addEvent(a.id, { date: a.claimedDate, kind: "note", note: "Record started in the vault." });
    }).then(loadAssets).then(function () { return openAsset(a.id); }).then(function () { var t = $("f-title"); if (t) t.focus(); });
  }

  /* ---------- asset detail ---------- */

  function field(label, input, hint) {
    return h("label", { class: "v-field" }, [h("span", { text: label }), input, hint ? h("small", { text: hint }) : null]);
  }

  function select(id, map, value) {
    var s = h("select", { id: id });
    Object.keys(map).forEach(function (k) { var o = h("option", { value: k, text: map[k] }); if (k === value) o.selected = true; s.append(o); });
    return s;
  }

  function renderAsset() {
    var a = state.current;
    var box = $("v-detail");
    box.replaceChildren();
    if (!a) {
      box.append(h("div", { class: "v-card v-intro" }, [
        h("h2", { text: "Your evidence vault" }),
        h("p", { text: "Log each piece of work, add its files, and the vault makes a SHA-256 fingerprint of every file right here on your device. It keeps a linked timeline of what happened and when, checks what is missing, and builds a report you can print or save." }),
        h("button", { type: "button", class: "btn btn-primary", text: "New piece of work", onclick: newAsset })
      ]));
      return;
    }

    /* details form */
    var title = h("input", { id: "f-title", type: "text", maxlength: "160", value: a.title, placeholder: "Song name, photo series, book title…" });
    var kind = select("f-kind", KINDS, a.kind);
    var creator = h("input", { id: "f-creator", type: "text", maxlength: "160", value: a.creator, placeholder: "Your name or studio" });
    var date = h("input", { id: "f-date", type: "date", value: a.claimedDate || "" });
    var status = select("f-status", STATUSES, a.status);
    var tags = h("input", { id: "f-tags", type: "text", maxlength: "200", value: (a.tags || []).join(", "), placeholder: "e.g. album 2, client work" });
    var notes = h("textarea", { id: "f-notes", rows: "4", maxlength: "4000", placeholder: "How you made it, who helped, tools used, where the raw files live…" });
    notes.value = a.notes || "";
    var saveNote = h("p", { class: "v-saved", "aria-live": "polite" });
    var timer = 0;
    function onEdit() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        a.title = title.value.trim();
        a.kind = kind.value;
        a.creator = creator.value.trim();
        a.claimedDate = date.value;
        a.status = status.value;
        a.tags = tags.value.split(",").map(function (t) { return t.trim(); }).filter(Boolean).slice(0, 20);
        a.notes = notes.value;
        touch(a).then(function () { saveNote.textContent = "Saved on this device"; loadAssets(); }, function (e) { saveNote.textContent = e.message; });
      }, 400);
    }
    [title, creator, date, tags, notes].forEach(function (n) { n.addEventListener("input", onEdit); });
    [kind, status].forEach(function (n) { n.addEventListener("change", onEdit); });

    var del = h("button", { type: "button", class: "btn btn-ghost v-danger", text: "Delete this record" });
    del.addEventListener("click", function () {
      if (!window.confirm("Delete \"" + (a.title || "Untitled work") + "\" with its fingerprints and timeline from this device? Export a backup first if you might need it.")) return;
      DB.removeAsset(a.id).then(function () { state.current = null; renderAsset(); return loadAssets(); });
    });

    box.append(h("section", { class: "v-card", "aria-labelledby": "v-d-h" }, [
      h("div", { class: "v-card-head" }, [h("h2", { id: "v-d-h", text: a.title || "Untitled work" }), saveNote]),
      h("div", { class: "v-grid" }, [
        field("Title", title),
        field("Type of work", kind),
        field("Creator or rights holder (your claim)", creator, "This records who says they made it. It does not verify ownership."),
        field("Date you made it", date, "Your own date. Files and events below add their own dates."),
        field("Status", status),
        field("Tags", tags)
      ]),
      field("Notes on how it was made", notes),
      h("div", { class: "v-row" }, [del])
    ]));

    box.append(renderFiles(a));
    box.append(renderTimeline(a));
    box.append(renderHelpers(a));
    box.append(renderReport(a));
  }

  /* ---------- files ---------- */

  function renderFiles(a) {
    var input = h("input", { id: "v-file-in", type: "file", multiple: true, class: "sr-only" });
    var role = select("v-role", ROLES, "raw");
    var keep = h("input", { id: "v-keep", type: "checkbox" });
    var progress = h("p", { class: "v-progress", "aria-live": "polite" });
    var drop = h("label", { class: "v-drop", for: "v-file-in" }, [
      h("strong", { text: "Add files to fingerprint" }),
      h("span", { text: "Tap to pick, or drop files here. Images, audio, video, writing, code — any file." })
    ]);
    function take(files) {
      if (!files || !files.length) return;
      addFiles(a, Array.prototype.slice.call(files), role.value, keep.checked, progress);
    }
    input.addEventListener("change", function () { take(input.files); input.value = ""; });
    drop.addEventListener("dragover", function (e) { e.preventDefault(); drop.classList.add("is-over"); });
    drop.addEventListener("dragleave", function () { drop.classList.remove("is-over"); });
    drop.addEventListener("drop", function (e) { e.preventDefault(); drop.classList.remove("is-over"); take(e.dataTransfer && e.dataTransfer.files); });

    var verifyIn = h("input", { id: "v-verify-in", type: "file", class: "sr-only" });
    var verifyOut = h("p", { class: "v-verify-out", "aria-live": "polite" });
    verifyIn.addEventListener("change", function () {
      var f = verifyIn.files && verifyIn.files[0];
      verifyIn.value = "";
      if (!f) return;
      verifyOut.textContent = "Checking " + f.name + "…";
      f.arrayBuffer().then(DB.sha256Bytes).then(function (hash) {
        return DB.all("files").then(function (allFiles) {
          var hit = allFiles.filter(function (x) { return x.sha256 === hash; });
          if (!hit.length) { verifyOut.className = "v-verify-out is-warn"; verifyOut.textContent = "No match. " + f.name + " is not identical to any file fingerprinted in this vault. Fingerprint: " + hash; return; }
          var names = hit.map(function (x) {
            var owner = state.assets.filter(function (as) { return as.id === x.assetId; })[0];
            return "\"" + x.name + "\" in " + (owner ? (owner.title || "Untitled work") : "a deleted record") + ", fingerprinted " + niceTime(x.hashedAt);
          });
          verifyOut.className = "v-verify-out is-ok";
          verifyOut.textContent = "Match. This file is byte-for-byte the same as " + names.join("; ") + ".";
        });
      }).catch(function (e) { verifyOut.className = "v-verify-out is-warn"; verifyOut.textContent = e.message; });
    });

    var list = h("ul", { class: "v-files" });
    if (!state.files.length) list.append(h("li", { class: "v-empty", text: "No files yet. Add your raw files, drafts and finals." }));
    state.files.forEach(function (f) { list.append(fileRow(f)); });

    return h("section", { class: "v-card", "aria-labelledby": "v-f-h" }, [
      h("h2", { id: "v-f-h", text: "Files and fingerprints" }),
      h("p", { class: "v-note", text: "Each file is read on this device and given a SHA-256 fingerprint. If even one byte changes, the fingerprint changes. The file itself is not uploaded anywhere." }),
      h("div", { class: "v-grid" }, [
        field("What kind of file", role),
        h("label", { class: "v-check" }, [keep, h("span", { text: "Keep a copy in this browser (up to 50 MB each). Off means only the fingerprint is kept, so keep your originals safe too." })])
      ]),
      input, drop, progress, list,
      h("div", { class: "v-row" }, [
        verifyIn,
        h("label", { class: "btn btn-ghost", for: "v-verify-in", text: "Check a file against the vault" })
      ]),
      verifyOut
    ]);
  }

  function fileRow(f) {
    var metaBits = [];
    if (f.meta && f.meta.exif) Object.keys(f.meta.exif).forEach(function (k) { metaBits.push(k + ": " + f.meta.exif[k]); });
    var copyBtn = h("button", { type: "button", class: "btn btn-ghost btn-sm", text: "Copy fingerprint", onclick: function () { copyText(f.sha256); } });
    var getBtn = f.blob ? h("button", { type: "button", class: "btn btn-ghost btn-sm", text: "Download copy", onclick: function () { download(f.name, f.blob); } }) : null;
    var rm = h("button", { type: "button", class: "btn btn-ghost btn-sm v-danger", text: "Remove", onclick: function () {
      if (!window.confirm("Remove " + f.name + " from this record? Its timeline entry stays, so the record still shows it was logged.")) return;
      DB.removeFile(f.id).then(function () {
        return DB.addEvent(f.assetId, { date: today(), kind: "note", note: "Removed file from vault: " + f.name + " (fingerprint " + f.sha256 + ")" });
      }).then(function () { return openAsset(f.assetId); });
    } });
    return h("li", { class: "v-file" }, [
      h("div", { class: "v-file-top" }, [h("strong", { text: f.name }), h("span", { class: "v-chip", text: ROLES[f.role] || "Other" })]),
      h("p", { class: "v-file-sub", text: bytes(f.size) + " · " + (f.type || "unknown type") + " · file date " + niceTime(f.lastModified) + " · fingerprinted " + niceTime(f.hashedAt) + (f.blob ? " · copy kept" : "") }),
      h("code", { class: "v-hash", text: f.sha256 }),
      metaBits.length ? h("p", { class: "v-file-sub", text: "Inside the file: " + metaBits.join(" · ") }) : null,
      h("div", { class: "v-row" }, [copyBtn, getBtn, rm])
    ]);
  }

  function addFiles(a, files, role, keep, progress) {
    var done = 0;
    function next() {
      if (!files.length) {
        progress.textContent = done ? "Fingerprinted " + done + (done === 1 ? " file." : " files.") : "";
        return touch(a).then(function () { return openAsset(a.id); });
      }
      var file = files.shift();
      if (file.size > MAX_HASH_BYTES) { toast(file.name + " is over 2 GB, too big to fingerprint in a browser. Skipped.", true); return next(); }
      progress.textContent = "Reading and fingerprinting " + file.name + " (" + bytes(file.size) + ")…";
      return file.arrayBuffer().then(function (buf) {
        return DB.sha256Bytes(buf).then(function (hash) {
          var rec = {
            id: DB.uid("fl"), assetId: a.id, name: file.name.slice(0, 240), size: file.size, type: file.type || "",
            lastModified: new Date(file.lastModified || Date.now()).toISOString(),
            sha256: hash, hashedAt: new Date().toISOString(), role: role, meta: fileMeta(file, buf), note: ""
          };
          var tooBig = keep && file.size > MAX_COPY_BYTES;
          if (keep && !tooBig) rec.blob = new Blob([buf], { type: file.type || "application/octet-stream" });
          if (tooBig) toast(file.name + " is over 50 MB, so only its fingerprint was kept.");
          var dup = state.files.filter(function (x) { return x.sha256 === hash; })[0];
          if (dup) toast(file.name + " is identical to " + dup.name + ", already in this record. Logged it again anyway.");
          return DB.put("files", rec).then(function () {
            return DB.addEvent(a.id, { date: isoDay(rec.hashedAt), kind: "file", note: "Added " + rec.name + " (" + (ROLES[role] || role) + ", " + bytes(rec.size) + ")", fileId: rec.id, fileHash: hash });
          });
        });
      }).then(function () { done += 1; return next(); }, function (e) {
        toast("Could not fingerprint " + file.name + ": " + e.message, true);
        return next();
      });
    }
    return next();
  }

  /* ---------- timeline ---------- */

  function renderTimeline(a) {
    var date = h("input", { id: "e-date", type: "date", value: today() });
    var kind = select("e-kind", EVENT_KINDS, "draft");
    var note = h("textarea", { id: "e-note", rows: "2", maxlength: "4000", placeholder: "What happened? e.g. Recorded vocals at home studio; sent mix to Kendra." });
    var fileSel = h("select", { id: "e-file" }, [h("option", { value: "", text: "No file" })]);
    state.files.forEach(function (f) { fileSel.append(h("option", { value: f.id, text: f.name })); });
    var add = h("button", { type: "button", class: "btn btn-primary", text: "Add to timeline" });
    add.addEventListener("click", function () {
      if (!note.value.trim()) { note.focus(); toast("Write what happened first.", true); return; }
      var f = state.files.filter(function (x) { return x.id === fileSel.value; })[0];
      DB.addEvent(a.id, { date: date.value, kind: kind.value, note: note.value.trim(), fileId: f ? f.id : "", fileHash: f ? f.sha256 : "" })
        .then(function () { return touch(a); }).then(function () { return openAsset(a.id); });
    });

    var chainLine = state.chain && state.chain.ok
      ? h("p", { class: "v-chain is-ok", text: "Timeline links check out: " + state.chain.count + " entries, none changed after they were logged." })
      : h("p", { class: "v-chain is-warn", text: "Timeline link problem at entry " + (state.chain && state.chain.at ? state.chain.at.seq : "?") + ": " + (state.chain ? state.chain.reason : "unknown") + "." });

    var ol = h("ol", { class: "v-timeline" });
    sortedEvents().forEach(function (e) {
      ol.append(h("li", null, [
        h("div", { class: "v-tl-date", text: e.date ? niceDate(e.date) : "No date" }),
        h("div", { class: "v-tl-body" }, [
          h("strong", { text: EVENT_KINDS[e.kind] || "Note" }),
          h("p", { text: e.note }),
          h("small", { text: "Logged " + niceTime(e.at) + " · entry " + e.seq + " · link " + e.hash.slice(0, 16) + "…" })
        ])
      ]));
    });

    return h("section", { class: "v-card", "aria-labelledby": "v-t-h" }, [
      h("h2", { id: "v-t-h", text: "Timeline" }),
      h("p", { class: "v-note", text: "Each entry is linked to the one before it with a fingerprint, so if an older entry is changed later the check below shows it. Entries cannot be edited, only added." }),
      chainLine,
      h("div", { class: "v-grid" }, [field("When it happened", date), field("What kind", kind), field("Linked file", fileSel)]),
      field("What happened", note),
      h("div", { class: "v-row" }, [add]),
      ol
    ]);
  }

  function sortedEvents() {
    return state.events.slice().sort(function (x, y) {
      var dx = x.date || isoDay(x.at), dy = y.date || isoDay(y.at);
      return dx === dy ? x.seq - y.seq : dx.localeCompare(dy);
    });
  }

  /* ---------- helpers: chronology and gaps ---------- */

  function chronology(a) {
    var items = [];
    if (a.claimedDate) items.push({ date: a.claimedDate, text: (a.creator || "The creator") + " says the work was made", src: "your date" });
    state.files.forEach(function (f) {
      var ex = f.meta && f.meta.exif;
      var cam = ex && exifDate(ex.DateTimeOriginal || ex.DateTimeDigitized || ex.DateTime);
      if (cam) items.push({ date: cam, text: "\"" + f.name + "\" was captured" + (ex.Model ? " on a " + ((ex.Make ? ex.Make + " " : "") + ex.Model).trim() : ""), src: "camera date inside the file" });
      if (ex && ex["Creation Time"]) items.push({ date: isoDay(ex["Creation Time"].replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3")), text: "\"" + f.name + "\" says it was created", src: "date inside the file" });
      items.push({ date: isoDay(f.lastModified), text: "\"" + f.name + "\" was last saved", src: "file date from the device (can change when files are copied)" });
      items.push({ date: isoDay(f.hashedAt), text: "\"" + f.name + "\" was fingerprinted in the vault (" + f.sha256.slice(0, 12) + "…)", src: "vault fingerprint" });
    });
    state.events.forEach(function (e) {
      if (e.kind === "file") return;
      items.push({ date: e.date || isoDay(e.at), text: (EVENT_KINDS[e.kind] || "Note") + ": " + e.note, src: "your timeline entry" });
    });
    items = items.filter(function (i) { return /^\d{4}-\d{2}-\d{2}$/.test(i.date); });
    items.sort(function (x, y) { return x.date.localeCompare(y.date); });
    return items;
  }

  function chronologyText(a, items) {
    if (!items.length) return "Nothing dated yet. Add your creation date, some files and a few timeline entries.";
    var lines = ["Timeline for \"" + (a.title || "Untitled work") + "\", oldest first:"];
    items.forEach(function (i) { lines.push("• " + niceDate(i.date) + " — " + i.text + " (" + i.src + ")"); });
    var first = items[0].date, last = items[items.length - 1].date;
    lines.push("");
    lines.push("Span: " + niceDate(first) + " to " + niceDate(last) + ".");
    if (a.claimedDate) {
      var earlier = items.filter(function (i) { return i.date < a.claimedDate && i.src !== "your date"; });
      if (earlier.length) lines.push("Note: " + earlier.length + " dated item" + (earlier.length === 1 ? " is" : "s are") + " earlier than your own date. Check whether your date is right.");
    }
    return lines.join("\n");
  }

  function gaps(a) {
    var out = [];
    function add(level, text, tip) { out.push({ level: level, text: text, tip: tip || "" }); }
    var roles = {};
    state.files.forEach(function (f) { roles[f.role] = (roles[f.role] || 0) + 1; });
    if (!a.title) add("missing", "The work has no title.", "Give it the name you use for it.");
    if (!a.creator) add("missing", "No creator or rights holder is written down.", "Write who made it, and any studio or company name.");
    if (!a.claimedDate) add("missing", "No date for when you made it.", "Add your best date, even if it is a guess, and say so in the notes.");
    if (!state.files.length) add("missing", "No files are fingerprinted yet.", "Add the raw files, drafts and the final version.");
    else {
      if (!roles.raw && !roles.draft) add("missing", "No raw or working files.", "Project files, stems, RAW photos, sketches or early drafts are the strongest record of making something.");
      if (!roles.final) add("check", "No file is marked as the final version.", "Add the finished file and mark it Final.");
      var kept = state.files.filter(function (f) { return f.blob; }).length;
      if (!kept) add("check", "Only fingerprints are kept, not copies.", "That is fine, but keep the original files safe elsewhere. The fingerprint only helps if you still have the file.");
    }
    if (a.kind === "image") {
      var imgs = state.files.filter(function (f) { return /^image\//.test(f.type); });
      var withCam = imgs.filter(function (f) { return f.meta && f.meta.exif && (f.meta.exif.DateTimeOriginal || f.meta.exif.Model); });
      if (imgs.length && !withCam.length) add("check", "None of the pictures has a camera date or device inside it.", "Social apps strip this. Add the original photo from your camera or phone if you have it.");
    }
    if (a.claimedDate) {
      var before = state.files.filter(function (f) { return isoDay(f.lastModified) < a.claimedDate; });
      if (before.length) add("check", before.length + " file date" + (before.length === 1 ? " is" : "s are") + " earlier than your creation date.", "Either your date is late or those files are older material. Say which in the notes.");
    }
    var kinds = {};
    state.events.forEach(function (e) { kinds[e.kind] = true; });
    if (!kinds.created && !kinds.draft) add("check", "The timeline has no \"started\" or \"draft\" entry.", "Add when you started and when drafts were made.");
    if (a.status === "published" && !kinds.published) add("missing", "Marked Published, but the timeline has no publish date.", "Add where and when it first went public, with the link in the note.");
    if (a.status === "registered" && !kinds.registered) add("missing", "Marked Registered, but no registration entry.", "Add the registration date and number in a timeline entry.");
    if (/\b(with|feat\.?|featuring|collab|co-?wrote|helped|producer|beat by)\b/i.test(a.notes || "") && !/\b(permission|agreement|split|license|contract|paid)\b/i.test(a.notes || "")) {
      add("check", "Your notes mention other people but not what they agreed to.", "Write down any agreement, split or permission, and add a screenshot or copy as a Proof file.");
    }
    if (!(a.notes || "").trim()) add("check", "No notes on how it was made.", "A few lines on tools, place and process helps a lot later.");
    if (state.chain && !state.chain.ok) add("missing", "The timeline links do not check out.", "An entry was changed after it was logged. Export a backup and note what happened.");
    return DB.getMeta("lastBackup").then(function (last) {
      var days = last ? (Date.now() - new Date(last).getTime()) / 86400000 : Infinity;
      if (days > 30) add("check", last ? "Your last vault backup was over 30 days ago." : "You have not downloaded a vault backup yet.", "Tap Download backup and keep the file somewhere safe, like your email or a USB drive.");
      if (!out.length) add("ok", "Nothing obvious is missing.", "Keep adding entries as the work changes.");
      return out;
    });
  }

  function summaryForAI(a) {
    return JSON.stringify({
      title: a.title, type: KINDS[a.kind], creatorClaim: a.creator, creatorDate: a.claimedDate, status: STATUSES[a.status], notes: (a.notes || "").slice(0, 2000),
      files: state.files.map(function (f) {
        return { name: f.name, role: ROLES[f.role], size: bytes(f.size), type: f.type, fileDate: isoDay(f.lastModified), fingerprinted: isoDay(f.hashedAt), insideFile: (f.meta && f.meta.exif) || null, textStart: f.meta && f.meta.excerpt ? f.meta.excerpt.slice(0, 800) : undefined };
      }),
      timeline: sortedEvents().map(function (e) { return { date: e.date || isoDay(e.at), kind: EVENT_KINDS[e.kind], note: e.note.slice(0, 500) }; })
    }, null, 1);
  }

  function aiNotice() {
    var st = AI.status();
    if (st.mode === "cloud" && st.ready) return "Sends this record's notes, file names and file details (not the files) to " + AI._internals.PROVIDERS[AI.settings().provider].label + ".";
    if (st.mode === "local") return "Runs on this device. Nothing leaves it.";
    return "AI is off. Turn it on in Studio Settings for a written story.";
  }

  function renderHelpers(a) {
    var out = h("div", { class: "v-helper-out", "aria-live": "polite" });
    var note = h("p", { class: "v-note", text: aiNotice() });
    function show(title, text, via) {
      out.replaceChildren(h("h3", { text: title }), h("pre", { class: "v-pre", text: text }), via ? h("small", { text: via }) : null);
    }
    var chronoBtn = h("button", { type: "button", class: "btn btn-primary", text: "Put it in order" });
    chronoBtn.addEventListener("click", function () {
      var items = chronology(a);
      var base = chronologyText(a, items);
      show("Timeline in order", base, "Built-in rules");
      chronoBtn.disabled = true;
      AI.ask({
        system: "You organize creative-work evidence into a clear, neutral, chronological account. You are not a lawyer and give no legal conclusions. Never invent facts, dates or names. Say which dates come from the person and which come from files. Keep it under 250 words, plain English.",
        prompt: "Write a short chronological account of how this work was made, using only this record. End with one line listing anything that looks inconsistent.\n\nRecord:\n" + summaryForAI(a) + "\n\nDated items in order:\n" + base,
        maxTokens: 900
      }).then(function (res) {
        if (res && res.text) show("Timeline in order", res.text + "\n\n— Built-in list —\n" + base, "Story written by " + res.via + ". Check it against your files.");
      }).catch(function (e) { toast("AI helper: " + e.message, true); }).then(function () { chronoBtn.disabled = false; });
    });
    var gapBtn = h("button", { type: "button", class: "btn btn-ghost", text: "Check what's missing" });
    gapBtn.addEventListener("click", function () {
      gapBtn.disabled = true;
      gaps(a).then(function (list) {
        state.lastGaps = list;
        var text = list.map(function (g) { return (g.level === "missing" ? "✗ Missing: " : g.level === "check" ? "! Check: " : "✓ ") + g.text + (g.tip ? "\n   " + g.tip : ""); }).join("\n");
        show("What's missing", text, "Built-in rules");
        return AI.ask({
          system: "You review a creative-work evidence folder for completeness. You are not a lawyer and give no legal advice or conclusions about ownership. Only point out missing or unclear documentation and how to fill it. Do not repeat items already listed. At most 6 short bullet points.",
          prompt: "Record:\n" + summaryForAI(a) + "\n\nAlready flagged:\n" + text + "\n\nWhat else is missing or unclear in this documentation?",
          maxTokens: 700
        }).then(function (res) {
          if (res && res.text) show("What's missing", text + "\n\n— More from " + res.via + " —\n" + res.text, "Built-in rules plus " + res.via + ".");
        });
      }).catch(function (e) { toast("AI helper: " + e.message, true); }).then(function () { gapBtn.disabled = false; });
    });
    AI.configure({ onChange: function () { note.textContent = aiNotice(); } });
    return h("section", { class: "v-card", "aria-labelledby": "v-h-h" }, [
      h("h2", { id: "v-h-h", text: "Helpers" }),
      h("div", { class: "v-row" }, [chronoBtn, gapBtn, AI.badge()]),
      note, out
    ]);
  }

  /* ---------- report ---------- */

  function reportData(a) {
    return Promise.all([chronology(a), gaps(a)]).then(function (r) {
      return { asset: a, files: state.files, events: sortedEvents(), chain: state.chain, chrono: r[0], gaps: r[1], made: new Date().toISOString() };
    });
  }

  function reportMarkdown(d) {
    var a = d.asset, L = [];
    L.push("# Evidence record: " + (a.title || "Untitled work"));
    L.push("");
    L.push("Made with Enforcement Mode (Black Titanium Studios) on " + niceTime(d.made) + ".");
    L.push("");
    L.push("> " + DISCLAIMER);
    L.push("");
    L.push("## The work");
    L.push("- Type: " + (KINDS[a.kind] || "Other"));
    L.push("- Creator or rights holder (claim): " + (a.creator || "not written"));
    L.push("- Date made (claim): " + (a.claimedDate ? niceDate(a.claimedDate) : "not written"));
    L.push("- Status: " + (STATUSES[a.status] || "In progress"));
    if ((a.tags || []).length) L.push("- Tags: " + a.tags.join(", "));
    L.push("- Record ID: " + a.id);
    if ((a.notes || "").trim()) { L.push(""); L.push("### Notes"); L.push(a.notes.trim()); }
    L.push("");
    L.push("## Files and SHA-256 fingerprints");
    if (!d.files.length) L.push("No files fingerprinted.");
    d.files.forEach(function (f, i) {
      L.push("");
      L.push((i + 1) + ". **" + f.name + "** — " + (ROLES[f.role] || "Other") + ", " + bytes(f.size) + ", " + (f.type || "unknown type"));
      L.push("   - SHA-256: `" + f.sha256 + "`");
      L.push("   - File date (from the device): " + niceTime(f.lastModified));
      L.push("   - Fingerprinted: " + niceTime(f.hashedAt));
      if (f.meta && f.meta.exif) L.push("   - Inside the file: " + Object.keys(f.meta.exif).map(function (k) { return k + " " + f.meta.exif[k]; }).join("; "));
    });
    L.push("");
    L.push("To check a file later, make its SHA-256 and compare: on a Mac or Linux `shasum -a 256 \"file\"`, on Windows `certutil -hashfile \"file\" SHA256`, or use \"Check a file against the vault\".");
    L.push("");
    L.push("## Timeline (as logged)");
    L.push(d.chain && d.chain.ok ? "Timeline links check out (" + d.chain.count + " entries, none changed after logging)." : "WARNING: timeline link check failed — " + (d.chain ? d.chain.reason : "unknown") + ".");
    L.push("");
    d.events.forEach(function (e) {
      L.push("- " + (e.date ? niceDate(e.date) : "No date") + " — " + (EVENT_KINDS[e.kind] || "Note") + ": " + e.note.replace(/\n/g, " ") + " (logged " + niceTime(e.at) + ", entry " + e.seq + ", link " + e.hash + ")");
    });
    L.push("");
    L.push("## Everything dated, oldest first");
    d.chrono.forEach(function (i) { L.push("- " + niceDate(i.date) + " — " + i.text + " (" + i.src + ")"); });
    L.push("");
    L.push("## Completeness check");
    d.gaps.forEach(function (g) { L.push("- " + (g.level === "missing" ? "Missing: " : g.level === "check" ? "Check: " : "OK: ") + g.text + (g.tip ? " " + g.tip : "")); });
    L.push("");
    L.push("---");
    L.push(DISCLAIMER);
    return L.join("\n");
  }

  /* pdf-lib standard fonts only cover Latin-1; swap the common characters that fall outside it. */
  function latin(s) {
    return String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, "\"").replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...")
      .replace(/[\u2022]/g, "-").replace(/[\u2713]/g, "OK").replace(/[\u2717]/g, "x").replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "?");
  }

  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    return new Promise(function (resolve, reject) {
      var s = h("script", { src: "../js/vendor/pdf-lib.min.js" });
      s.onload = function () { window.PDFLib ? resolve(window.PDFLib) : reject(new Error("PDF maker did not load.")); };
      s.onerror = function () { reject(new Error("PDF maker did not load. Try again online.")); };
      document.head.append(s);
    });
  }

  function reportPdf(md, title) {
    return loadPdfLib().then(function (PDFLib) {
      return PDFLib.PDFDocument.create().then(function (doc) {
        doc.setTitle(latin("Evidence record: " + title));
        doc.setProducer("Enforcement Mode by Black Titanium Studios");
        return Promise.all([doc.embedFont(PDFLib.StandardFonts.Helvetica), doc.embedFont(PDFLib.StandardFonts.HelveticaBold), doc.embedFont(PDFLib.StandardFonts.Courier)]).then(function (fonts) {
          var reg = fonts[0], bold = fonts[1], mono = fonts[2];
          var W = 612, H = 792, M = 54, page = doc.addPage([W, H]), y = H - M;
          var ink = PDFLib.rgb(0.07, 0.07, 0.08), gold = PDFLib.rgb(0.62, 0.48, 0.2), grey = PDFLib.rgb(0.35, 0.35, 0.38);
          function newPage() { page = doc.addPage([W, H]); y = H - M; }
          function wrap(text, font, size, width) {
            var words = text.split(/(\s+)/), lines = [], line = "";
            words.forEach(function (w) {
              var test = line + w;
              if (font.widthOfTextAtSize(test, size) > width && line.trim()) { lines.push(line.trimEnd()); line = w.trimStart(); }
              else line = test;
              while (font.widthOfTextAtSize(line, size) > width) {
                var cut = line.length - 1;
                while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut -= 1;
                lines.push(line.slice(0, cut)); line = line.slice(cut);
              }
            });
            if (line.trim()) lines.push(line.trimEnd());
            return lines.length ? lines : [""];
          }
          function write(text, font, size, color, indent) {
            var x = M + (indent || 0);
            wrap(latin(text), font, size, W - M - x).forEach(function (ln) {
              if (y < M + size) newPage();
              page.drawText(ln, { x: x, y: y - size, size: size, font: font, color: color });
              y -= size * 1.4;
            });
          }
          md.split("\n").forEach(function (raw) {
            var line = raw.replace(/\*\*/g, "");
            if (/^# /.test(line)) { write(line.slice(2), bold, 18, ink); y -= 4; return; }
            if (/^## /.test(line)) { y -= 6; write(line.slice(3), bold, 13, gold); return; }
            if (/^### /.test(line)) { write(line.slice(4), bold, 11, ink); return; }
            if (/^> /.test(line)) { write(line.slice(2), reg, 9, grey); return; }
            if (/^---$/.test(line)) { y -= 6; return; }
            if (!line.trim()) { y -= 5; return; }
            var m = /^(\s*)(- |\d+\. )?(.*)$/.exec(line);
            var indent = (m[1] || "").length * 4 + (m[2] ? 10 : 0);
            var text = (m[2] ? m[2].trim() + " " : "") + m[3];
            if (/SHA-256: `/.test(text) || /link [0-9a-f]{64}/.test(text)) write(text.replace(/`/g, ""), mono, 8, ink, indent);
            else write(text.replace(/`/g, ""), reg, 10, ink, indent);
          });
          var pages = doc.getPages();
          pages.forEach(function (p, i) {
            p.drawText(latin("Organizing tool, not legal advice  ·  page " + (i + 1) + " of " + pages.length).replace("·", "-"), { x: M, y: 30, size: 8, font: reg, color: grey });
          });
          return doc.save();
        });
      });
    });
  }

  function printReport(md) {
    var box = $("v-print");
    box.replaceChildren();
    md.split("\n").forEach(function (line) {
      var clean = line.replace(/\*\*/g, "").replace(/`/g, "");
      if (/^# /.test(clean)) box.append(h("h1", { text: clean.slice(2) }));
      else if (/^## /.test(clean)) box.append(h("h2", { text: clean.slice(3) }));
      else if (/^### /.test(clean)) box.append(h("h3", { text: clean.slice(4) }));
      else if (/^> /.test(clean)) box.append(h("p", { class: "v-print-note", text: clean.slice(2) }));
      else if (clean.trim() && clean !== "---") box.append(h("p", { class: /^\s/.test(clean) ? "v-print-sub" : "", text: clean.trim() }));
    });
    document.body.classList.add("v-printing");
    window.print();
    setTimeout(function () { document.body.classList.remove("v-printing"); }, 500);
  }

  function renderReport(a) {
    function go(kind) {
      reportData(a).then(function (d) {
        var md = reportMarkdown(d);
        var name = "evidence-record-" + slug(a.title) + "-" + today();
        if (kind === "md") { download(name + ".md", new Blob([md], { type: "text/markdown" })); return; }
        if (kind === "print") { printReport(md); return; }
        return reportPdf(md, a.title || "Untitled work").then(function (bytesOut) { download(name + ".pdf", new Blob([bytesOut], { type: "application/pdf" })); });
      }).catch(function (e) { toast(e.message, true); });
    }
    return h("section", { class: "v-card", "aria-labelledby": "v-r-h" }, [
      h("h2", { id: "v-r-h", text: "Report" }),
      h("p", { class: "v-note", text: "A clean summary of this record: the work, every file with its fingerprint, the timeline, and the completeness check. It keeps the note that this is an organizing tool, not legal advice." }),
      h("div", { class: "v-row" }, [
        h("button", { type: "button", class: "btn btn-primary", text: "Download PDF", onclick: function () { go("pdf"); } }),
        h("button", { type: "button", class: "btn btn-ghost", text: "Download Markdown", onclick: function () { go("md"); } }),
        h("button", { type: "button", class: "btn btn-ghost", text: "Print", onclick: function () { go("print"); } })
      ])
    ]);
  }

  /* ---------- backup ---------- */

  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }

  function exportBackup() {
    var withCopies = $("v-with-copies").checked;
    Promise.all([DB.all("assets"), DB.all("files"), DB.all("events")]).then(function (r) {
      var files = r[1];
      return Promise.all(files.map(function (f) {
        var copy = Object.assign({}, f);
        delete copy.blob;
        if (withCopies && f.blob) return blobToDataURL(f.blob).then(function (u) { copy.copy = u; return copy; });
        return copy;
      })).then(function (outFiles) {
        var data = { format: "bts-evidence-vault", version: 1, exportedAt: new Date().toISOString(), note: DISCLAIMER, assets: r[0], files: outFiles, events: r[2] };
        download("evidence-vault-backup-" + today() + ".json", new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
        return DB.setMeta("lastBackup", new Date().toISOString());
      });
    }).then(function () { toast("Backup downloaded. Keep it somewhere safe."); }, function (e) { toast(e.message, true); });
  }

  var STR = function (v, n) { return typeof v === "string" ? v.slice(0, n) : ""; };
  var HEX64 = /^[0-9a-f]{64}$/;
  var IDRE = /^[a-z]{2}_[0-9a-f]{18}$/;

  function cleanImport(data) {
    if (!data || data.format !== "bts-evidence-vault" || !Array.isArray(data.assets)) throw new Error("That file is not an Enforcement Mode vault backup.");
    var assets = data.assets.filter(function (a) { return a && IDRE.test(a.id); }).map(function (a) {
      return { id: a.id, title: STR(a.title, 160), kind: KINDS[a.kind] ? a.kind : "other", creator: STR(a.creator, 160), claimedDate: /^\d{4}-\d{2}-\d{2}$/.test(a.claimedDate) ? a.claimedDate : "", status: STATUSES[a.status] ? a.status : "draft", notes: STR(a.notes, 4000), tags: Array.isArray(a.tags) ? a.tags.filter(function (t) { return typeof t === "string"; }).map(function (t) { return t.slice(0, 60); }).slice(0, 20) : [], createdAt: STR(a.createdAt, 40), updatedAt: STR(a.updatedAt, 40) };
    });
    var ids = {};
    assets.forEach(function (a) { ids[a.id] = true; });
    var files = (data.files || []).filter(function (f) { return f && IDRE.test(f.id) && ids[f.assetId] && HEX64.test(f.sha256); }).map(function (f) {
      var out = { id: f.id, assetId: f.assetId, name: STR(f.name, 240), size: Number(f.size) || 0, type: STR(f.type, 120), lastModified: STR(f.lastModified, 40), sha256: f.sha256, hashedAt: STR(f.hashedAt, 40), role: ROLES[f.role] ? f.role : "other", meta: {}, note: STR(f.note, 1000) };
      if (f.meta && f.meta.exif && typeof f.meta.exif === "object") {
        out.meta.exif = {};
        Object.keys(f.meta.exif).slice(0, 12).forEach(function (k) { if (typeof f.meta.exif[k] === "string") out.meta.exif[k.slice(0, 40)] = f.meta.exif[k].slice(0, 200); });
      }
      if (f.meta && typeof f.meta.excerpt === "string") out.meta.excerpt = f.meta.excerpt.slice(0, EXCERPT_CHARS);
      if (typeof f.copy === "string") {
        var m = /^data:([\w.+-]+\/[\w.+-]+)?;base64,([A-Za-z0-9+/=]+)$/.exec(f.copy);
        if (m) out._copy = { type: m[1] || "application/octet-stream", b64: m[2] };
      }
      return out;
    });
    var events = (data.events || []).filter(function (e) { return e && IDRE.test(e.id) && ids[e.assetId] && HEX64.test(e.hash) && HEX64.test(e.prevHash) && Number.isInteger(e.seq); }).map(function (e) {
      return { id: e.id, assetId: e.assetId, seq: e.seq, at: STR(e.at, 40), date: /^\d{4}-\d{2}-\d{2}$/.test(e.date) ? e.date : "", kind: EVENT_KINDS[e.kind] ? e.kind : "note", note: STR(e.note, 4000), fileId: STR(e.fileId, 40), fileHash: HEX64.test(e.fileHash) ? e.fileHash : "", prevHash: e.prevHash, hash: e.hash };
    });
    return { assets: assets, files: files, events: events };
  }

  function b64ToBlob(b64, type) {
    var bin = atob(b64), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: type });
  }

  function importBackup(file) {
    if (!file) return;
    if (file.size > 400 * 1024 * 1024) { toast("That backup is over 400 MB, too big to open here.", true); return; }
    file.text().then(function (text) {
      var clean = cleanImport(JSON.parse(text));
      var existing = {};
      state.assets.forEach(function (a) { existing[a.id] = true; });
      var replacing = clean.assets.filter(function (a) { return existing[a.id]; }).length;
      var msg = "Bring in " + clean.assets.length + " record" + (clean.assets.length === 1 ? "" : "s") + " with " + clean.files.length + " files and " + clean.events.length + " timeline entries?" + (replacing ? " " + replacing + " already here will be replaced by the backup's version." : "");
      if (!window.confirm(msg)) return;
      clean.files.forEach(function (f) { if (f._copy) { f.blob = b64ToBlob(f._copy.b64, f._copy.type); } delete f._copy; });
      return DB.putMany({ assets: clean.assets, files: clean.files, events: clean.events }).then(function () {
        toast("Backup brought in.");
        return loadAssets();
      });
    }).catch(function (e) { toast(e instanceof SyntaxError ? "That file is not readable JSON." : e.message, true); });
  }

  /* ---------- bring over the older evidence log ---------- */

  function dataURLToBuffer(u) {
    var m = /^data:([\w.+-]+\/[\w.+-]+);base64,(.+)$/.exec(u || "");
    if (!m) return null;
    var bin = atob(m[2]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
    return { type: m[1], buf: arr.buffer };
  }

  function migrateOldLog() {
    return DB.getMeta("migrated-session-v3").then(function (done) {
      if (done) return null;
      var raw = null;
      try { raw = JSON.parse(localStorage.getItem(OLD_SESSION_KEY) || "null"); } catch (err) { raw = null; }
      var entries = raw && Array.isArray(raw.entries) ? raw.entries.filter(function (e) { return e && typeof e.ref === "string" && typeof e.support === "string"; }) : [];
      if (!entries.length) return DB.setMeta("migrated-session-v3", { at: new Date().toISOString(), count: 0 }).then(function () { return null; });
      var v = (raw && raw.values) || {};
      var title = (typeof v["protect:0:0"] === "string" && v["protect:0:0"].trim()) || (typeof v["review:0:0"] === "string" && v["review:0:0"].trim()) || "From my evidence log";
      var creator = (typeof v["protect:0:3"] === "string" && v["protect:0:3"].trim()) || "";
      var now = new Date().toISOString();
      var asset = { id: DB.uid("as"), title: title.slice(0, 160), kind: "other", creator: creator.slice(0, 160), claimedDate: "", status: "draft", notes: "Brought over from the Demo's evidence log on " + niceTime(now) + ". The original log is unchanged.", tags: ["evidence log"], createdAt: now, updatedAt: now };
      var chainP = DB.put("assets", asset).then(function () { return DB.addEvent(asset.id, { date: isoDay(now), kind: "note", note: "Brought over " + entries.length + " entries from the Demo's evidence log." }); });
      var pics = 0;
      entries.forEach(function (e) {
        chainP = chainP.then(function () {
          var day = isoDay(e.addedAt) || isoDay(now);
          var pic = dataURLToBuffer(e.image);
          if (!pic) return DB.addEvent(asset.id, { date: day, kind: "note", note: e.ref + " — " + e.support + " (" + (e.confidence || "Unverified") + ")" });
          return DB.sha256Bytes(pic.buf).then(function (hash) {
            pics += 1;
            var ext = pic.type === "image/png" ? "png" : pic.type === "image/webp" ? "webp" : "jpg";
            var f = { id: DB.uid("fl"), assetId: asset.id, name: "evidence-picture-" + pics + "." + ext, size: pic.buf.byteLength, type: pic.type, lastModified: e.addedAt || now, sha256: hash, hashedAt: new Date().toISOString(), role: "proof", meta: {}, note: "", blob: new Blob([pic.buf], { type: pic.type }) };
            return DB.put("files", f).then(function () {
              return DB.addEvent(asset.id, { date: day, kind: "note", note: e.ref + " — " + e.support + " (" + (e.confidence || "Unverified") + ", picture attached)", fileId: f.id, fileHash: hash });
            });
          });
        });
      });
      return chainP.then(function () {
        return DB.setMeta("migrated-session-v3", { at: now, count: entries.length, assetId: asset.id });
      }).then(function () { return { count: entries.length, assetId: asset.id }; });
    });
  }

  /* ---------- assistant ---------- */

  function workspaceSummary() {
    var lines = ["Enforcement Mode vault on this device. " + state.assets.length + " records."];
    state.assets.slice(0, 30).forEach(function (a) { lines.push("- " + (a.title || "Untitled") + " (" + (KINDS[a.kind] || "Other") + ", " + (STATUSES[a.status] || "") + (a.claimedDate ? ", made " + a.claimedDate : "") + ")"); });
    if (state.current) {
      lines.push("Open now: " + (state.current.title || "Untitled") + " with " + state.files.length + " files and " + state.events.length + " timeline entries.");
      if (state.lastGaps) lines.push("Last check: " + state.lastGaps.map(function (g) { return g.text; }).join(" "));
    }
    return lines.join("\n");
  }

  var TOPICS = [
    { q: "How do I start a record?", keys: "new start add record work", a: "Tap \"New piece of work\", give it a title, your name and the date you made it. Then add files and timeline entries. Everything saves on this device as you type." },
    { q: "What is a fingerprint?", keys: "hash sha256 sha-256 fingerprint proof", a: "A SHA-256 fingerprint is a long code made from every byte of a file. Change one byte and the code changes. It shows a file is unchanged since you fingerprinted it. It does not prove who made it or when, because dates come from your device." },
    { q: "How do I check a file later?", keys: "verify check match compare later", a: "Tap \"Check a file against the vault\" in any record and pick the file. The vault tells you if it is byte-for-byte the same as one you logged." },
    { q: "How do I make a report?", keys: "report pdf print dossier export markdown", a: "Open the record and scroll to Report. Download PDF, Download Markdown, or Print. The report lists every file with its fingerprint, the timeline and the completeness check." },
    { q: "How do I back up my vault?", keys: "backup restore move phone computer save export import", a: "Tap \"Download backup\" at the top. Tick \"Include file copies\" to put the kept copies in the backup too. On another device, tap \"Bring in a backup\" and pick the file." },
    { q: "Is this legal advice?", keys: "legal lawyer attorney court proof copyright", a: "No. Enforcement Mode is an organizing tool, not legal advice. It helps you keep a clear record to show a qualified attorney or a platform." },
    { q: "Where are my files stored?", keys: "privacy upload where stored cloud server", a: "In this browser on this device only. Nothing is uploaded. If you turn on your own-key AI, the helpers send notes and file details (names, sizes, dates), never the files." }
  ];

  /* ---------- start ---------- */

  function boot() {
    AI.configure({
      app: "enforcement",
      cloudAllowed: function () { try { return localStorage.getItem(UNLOCK_KEY) === "yes"; } catch (e) { return false; } },
      cloudLockedText: "Own-key AI comes with the $9.03 Enforcement Mode unlock. Free on-device AI and the built-in rules work for everyone."
    });
    $("v-ai-slot").append(AI.badge());
    $("v-new").addEventListener("click", newAsset);
    $("v-search").addEventListener("input", function (e) { state.search = e.target.value; renderList(); });
    $("v-export").addEventListener("click", exportBackup);
    $("v-import").addEventListener("change", function (e) { var f = e.target.files && e.target.files[0]; e.target.value = ""; importBackup(f); });
    AI.mountAssistant({ title: "Vault assistant", intro: "Hi. I can explain the vault, fingerprints and reports, or tell you what is in your records. Organizing help only, not legal advice.", topics: TOPICS, getContext: workspaceSummary, system: "You help people use the Enforcement Mode evidence vault, an organizing tool. You never give legal advice or say whether someone owns something or would win a dispute." });

    DB.open().then(migrateOldLog).then(function (moved) {
      if (moved && moved.count) {
        var b = $("v-banner");
        b.hidden = false;
        b.textContent = "Brought " + moved.count + " entries from your Demo evidence log into a new record. Your original log is unchanged.";
      }
      return loadAssets();
    }).then(function () {
      var want = (location.hash || "").slice(1);
      var hit = state.assets.filter(function (a) { return a.id === want; })[0];
      if (hit) return openAsset(hit.id);
      renderAsset();
    }).catch(function (e) {
      var b = $("v-banner");
      b.hidden = false;
      b.className = "v-banner is-error";
      b.textContent = e.message + " The vault needs browser storage. Private or incognito windows may block it.";
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  window.__vaultTest = { reportPdf: reportPdf, chronology: chronology, gaps: gaps, reportMarkdown: reportMarkdown, readJpegExif: readJpegExif, readPngText: readPngText, cleanImport: cleanImport, latin: latin, state: state };
})();
