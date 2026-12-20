/* Enforcement Mode — local evidence review (elevated preview)
   All data stays in the browser. This is not legal advice or rights clearance.
*/
(function () {
  "use strict";

  const STORAGE_KEY = "enforcement-mode-session-v3";

  const MODES = {
    review: {
      label: "Review new content",
      stages: [
        ["Intake", "Capture content details, purpose, and ownership claims. Claims are recorded as claims, not verified.",
          ["Content title or description", "Purpose or intended use", "Ownership claim (who says they own it)", "Where the content came from"]],
        ["Analysis", "Identify content type, source, and usage. Do not infer ownership from a name.",
          ["Content type (text, image, audio, video, other)", "Source and how it was obtained", "How it would be used or published", "Known permissions or licenses"]],
        ["Risk Check", "List possible copyright, trademark, and permission questions to check. This is informational, not a legal conclusion.",
          ["Possible copyright questions", "Possible trademark questions", "Permissions still missing", "Questions for a qualified attorney"]],
        ["Options", "Outline possible next steps and alternatives for review, such as asking permission or using different material.",
          ["Permission or license route", "Alternative content route", "Further research needed", "Decision owner"]],
        ["Document", "Create a record with evidence, sources, and decisions. Add entries in the evidence log below.",
          ["Evidence summary", "Sources consulted", "Decisions made and by whom", "Open uncertainties"]],
        ["Next Steps", "Track actions and prepare for publishing or use. Reminders are noted here by hand; automatic reminders are not built yet.",
          ["Next action", "Responsible person", "Reminder or due date (noted manually)", "Release decision (human only)"]],
      ],
    },
    protect: {
      label: "Protect your work",
      stages: [
        ["Register", "Log the work: title, date, and version. This is a record of your claim, not proof of ownership.",
          ["Work title", "Date (created or first logged)", "Version", "Claimed creator or rights holder"]],
        ["Document", "Capture creation evidence: drafts, files, and metadata. Record what exists; do not infer ownership from a name.",
          ["Drafts and files (names and locations)", "Metadata captured (dates, software, file details)", "Collaborators or third-party material", "Known permissions or licenses"]],
        ["Protect", "Prepare a copyright notice and rights statement to apply to the work. Drafts only; nothing is filed or registered.",
          ["Draft copyright notice", "Draft rights statement", "Where the notice will appear", "Questions for qualified counsel"]],
        ["Monitor", "Track where the work is used and note potential misuse you find yourself. No automatic searching happens here.",
          ["Where the work is used or published", "Potential misuse observed (describe with source)", "Date found and evidence reference", "Follow-up needed"]],
        ["Enforce", "Prepare a notice or takedown request from a template. Records and drafts only: it is never sent for you, and a person or qualified professional must review it first.",
          ["Notice or takedown draft (from template)", "Recipient or platform", "Evidence to attach", "Release decision (human only)"]],
        ["Maintain", "Update, archive, and preserve versions so the record stays current.",
          ["Version archived", "Archive location", "Next review or update date", "Responsible person"]],
      ],
    },
  };
  const MODE_KEYS = ["review", "protect"];

  const gates = [
    "Truth: factual accuracy, source and claim verification",
    "Function: works as designed and as intended",
    "Resilience: stable and repeatable; withstands misuse, change, or error",
    "Experience: clear, engaging, useful, and age-appropriate",
    "Design: clear, usable, accessible, and on-brand",
    "Legal/Rights: copyright, trademark, and permission risk review",
    "Evidence: source documentation and validation",
    "Business Value: practical, useful, and scalable",
    "Future Value: long-term impact and scalability",
    "Asset Preservation: version control and asset register",
  ];

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    return { mode: "review", stage: 0, pos: { review: 0, protect: 0 }, values: {}, gates: {}, entries: [], log: [] };
  }

  const cur = () => MODES[state.mode].stages;
  const fk = (si, fi) => state.mode + ":" + si + ":" + fi;

  const CONFIDENCE = ["Unverified", "Estimate", "Verified"];
  const VALUE_KEY = /^(review|protect):[0-5]:[0-3]$/;
  const MAX_IMPORT_BYTES = 12 * 1024 * 1024;
  /* Pictures attached to evidence: kept as small JPEG data URLs in this browser only. */
  const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  const MAX_IMAGE_CHARS = 1500000;
  const okImage = (v) => typeof v === "string" && v.length <= MAX_IMAGE_CHARS && IMAGE_RE.test(v);

  /* Copy only known, well-formed parts of a record into a fresh state.
     Anything unexpected is dropped, never trusted. */
  function sanitizeRecord(parsed) {
    const state = defaultState();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return state;
    if (MODE_KEYS.includes(parsed.mode)) state.mode = parsed.mode;
    if (parsed.pos && typeof parsed.pos === "object") {
      MODE_KEYS.forEach((m) => { if (Number.isInteger(parsed.pos[m]) && parsed.pos[m] >= 0 && parsed.pos[m] <= 5) state.pos[m] = parsed.pos[m]; });
    }
    if (Number.isInteger(parsed.stage) && parsed.stage >= 0 && parsed.stage <= 5) state.stage = parsed.stage;
    if (parsed.values && typeof parsed.values === "object") {
      Object.keys(parsed.values).forEach((k) => {
        if (VALUE_KEY.test(k) && typeof parsed.values[k] === "string") state.values[k] = parsed.values[k];
      });
    }
    if (parsed.gates && typeof parsed.gates === "object") {
      Object.keys(parsed.gates).forEach((k) => {
        const i = Number(k);
        if (Number.isInteger(i) && i >= 0 && i < gates.length && parsed.gates[k] === true) state.gates[i] = true;
      });
    }
    if (Array.isArray(parsed.entries)) {
      parsed.entries.forEach((e) => {
        if (!e || typeof e !== "object" || typeof e.ref !== "string" || typeof e.support !== "string") return;
        if (!e.ref.trim() || !e.support.trim()) return;
        state.entries.push({
          ref: e.ref,
          support: e.support,
          confidence: CONFIDENCE.includes(e.confidence) ? e.confidence : "Unverified",
          addedAt: typeof e.addedAt === "string" ? e.addedAt : new Date().toISOString(),
          ...(okImage(e.image) ? { image: e.image } : {}),
        });
      });
    }
    if (Array.isArray(parsed.log)) {
      parsed.log.forEach((l) => {
        if (l && typeof l === "object" && typeof l.at === "string" && typeof l.action === "string") state.log.push({ at: l.at, action: l.action });
      });
    }
    return state;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { state: defaultState(), restored: false };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return { state: defaultState(), restored: false };
      return { state: sanitizeRecord(parsed), restored: true };
    } catch (err) {
      return { state: defaultState(), restored: false };
    }
  }

  function persist() {
    try {
      const toSave = {
        mode: state.mode,
        stage: state.stage,
        pos: state.pos,
        values: state.values,
        gates: state.gates,
        entries: state.entries,
        log: state.log,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
      return true;
    } catch (err) {
      /* private mode or quota — the session still works in memory */
      return false;
    }
  }

  function entryImageHtml(e, i) {
    return okImage(e.image)
      ? '<img class="ev-img" src="' + escapeHtml(e.image) + '" alt="Picture attached to evidence entry ' + (i + 1) + '" loading="lazy">'
      : "";
  }

  /* Read a picture the user picks, shrink it to at most 1200 px, and return a JPEG data URL.
     Nothing is uploaded: the picture stays in this browser. */
  function readImage(file) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\//.test(file.type || "")) { reject(new Error("type")); return; }
      if (file.size > 25 * 1024 * 1024) { reject(new Error("size")); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("read"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("decode"));
        img.onload = () => {
          const max = 1200;
          const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * scale));
          const h = Math.max(1, Math.round(img.naturalHeight * scale));
          const c = document.createElement("canvas");
          c.width = w; c.height = h;
          const ctx = c.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const out = c.toDataURL("image/jpeg", 0.78);
          if (okImage(out)) resolve(out); else reject(new Error("size"));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }
  const imageError = (err) =>
    err && err.message === "size" ? "That picture is too large. Try a screenshot instead."
    : "That picture couldn't be opened. Try a JPG or PNG, or take a screenshot.";

  let pendingImage = "";
  function showPendingImage() {
    const box = $("evidence-img-preview");
    const clear = $("evidence-img-clear");
    if (box) box.innerHTML = pendingImage ? '<img class="ev-img" src="' + escapeHtml(pendingImage) + '" alt="Picture ready to attach">' : "";
    if (clear) clear.hidden = !pendingImage;
  }
  function setPendingImage(dataUrl) {
    pendingImage = okImage(dataUrl) ? dataUrl : "";
    showPendingImage();
  }

  function escapeHtml(v) {
    return String(v).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[c]);
  }

  function record(action) {
    state.log.push({ at: new Date().toISOString(), action });
  }

  function filledCountForStage(index) {
    const fields = cur()[index][2];
    let n = 0;
    for (let i = 0; i < fields.length; i++) {
      const v = state.values[fk(index, i)];
      if (v && String(v).trim()) n++;
    }
    return n;
  }

  function saveFields() {
    document.querySelectorAll("[data-field]").forEach((t) => {
      if (state.values[t.dataset.field] !== t.value) {
        state.values[t.dataset.field] = t.value;
        record("Edited field " + t.dataset.field);
      }
    });
    persist();
  }

  function goToStage(index, focusHeading) {
    saveFields();
    state.stage = index;
    state.pos[state.mode] = index;
    persist();
    render();
    if (focusHeading) {
      const heading = $("heading");
      if (heading) heading.focus();
    }
  }

  function update() {
    const filled = Object.keys(state.values).filter((k) => k.indexOf(state.mode + ":") === 0 && state.values[k] && String(state.values[k]).trim()).length;
    const gateCount = Object.values(state.gates).filter(Boolean).length;
    $("summary").textContent =
      "Workflow: " + MODES[state.mode].label + "\n" +
      "Recorded fields (this workflow): " + filled + "/24\n" +
      "Evidence entries: " + state.entries.length + "\n" +
      "Reviewer-checked gates: " + gateCount + "/10\n" +
      "General information only. No legal advice, definitive legal conclusion, or automated rights clearance has been provided.";

    const reviewed = $("reviewed").checked;
    $("export").disabled = !reviewed;
    if ($("copy")) $("copy").disabled = !reviewed;
    $("notice").textContent = reviewed
      ? "Export enabled. This is a reviewer-acknowledged record, not legal clearance."
      : "Export is locked until human review is acknowledged.";
    $("notice").className = "status" + (reviewed ? " ok" : " warning");
    document.querySelectorAll("[data-stage]").forEach((b) => {
      const i = +b.dataset.stage;
      const filled = filledCountForStage(i);
      b.classList.toggle("is-complete", filled === 4);
      b.classList.toggle("is-partial", filled > 0 && filled < 4);
      const pill = b.querySelector(".pill");
      if (pill) pill.textContent = filled + "/4";
    });
    renderRecordPreview();
  }

  function renderRecordPreview() {
    const box = $("record-preview");
    if (!box) return;
    const parts = [];
    MODE_KEYS.forEach((m) => {
      parts.push("<h2>Workflow: " + escapeHtml(MODES[m].label) + "</h2>");
      MODES[m].stages.forEach((s, si) => {
        parts.push("<h3>Stage " + (si + 1) + ": " + escapeHtml(s[0]) + "</h3><dl>");
        s[2].forEach((label, fi) => {
          const val = (state.values[m + ":" + si + ":" + fi] || "").trim();
          parts.push(
            "<dt>" + escapeHtml(label) + "</dt><dd>" +
            (val ? escapeHtml(val) : "<span class='empty'>Not recorded</span>") +
            "</dd>"
          );
        });
        parts.push("</dl>");
      });
    });
    parts.push("<h3>Ten review gates</h3><ul>");
    gates.forEach((g, i) => {
      const on = !!state.gates[i];
      parts.push("<li>" + escapeHtml(g) + " — " + (on ? "Checked by reviewer" : "Not checked") + "</li>");
    });
    parts.push("</ul>");
    parts.push("<h3>Evidence entries</h3>");
    if (!state.entries.length) {
      parts.push("<p class='empty'>No evidence entries yet.</p>");
    } else {
      state.entries.forEach((e, i) => {
        parts.push(
          "<p><strong>Entry " + (i + 1) + "</strong> <span class='conf'>" + escapeHtml(e.confidence || "Unverified") + "</span> — " + escapeHtml(e.ref) +
          "<br>" + escapeHtml(e.support) +
          (e.addedAt ? "<br><span class='empty'>" + escapeHtml(e.addedAt) + "</span>" : "") +
          "</p>" + entryImageHtml(e, i)
        );
      });
    }
    box.innerHTML = parts.join("");
    const fold = $("record-fold");
    if (fold) {
      const hasContent =
        Object.values(state.values).some((v) => v && String(v).trim()) ||
        state.entries.length > 0 ||
        Object.values(state.gates).some(Boolean);
      if (hasContent) fold.dataset.hasContent = "true";
      else {
        fold.removeAttribute("data-has-content");
        fold.removeAttribute("open");
      }
    }
  }

  function render() {
    MODE_KEYS.forEach((m) => { const b = $("mode-" + m); if (b) b.setAttribute("aria-pressed", String(state.mode === m)); });
    $("steps").setAttribute("aria-label", MODES[state.mode].label + " stages");
    $("steps").innerHTML = cur()
      .map((s, i) => {
        const filled = filledCountForStage(i);
        const cls = [
          i === state.stage ? "active" : "",
          filled === 4 ? "is-complete" : filled > 0 ? "is-partial" : "",
        ]
          .filter(Boolean)
          .join(" ");
        return (
          '<button type="button" data-stage="' + i + '" class="' + cls + '" ' +
          (i === state.stage ? 'aria-current="step"' : "") +
          "><span class='dot' aria-hidden='true'></span>" +
          (i + 1) + ". " + s[0] +
          " <span class='pill' style='margin-left:auto;font-size:.72rem;padding:2px 7px'>" +
          filled + "/4</span></button>"
        );
      })
      .join("");

    document.querySelectorAll("[data-stage]").forEach((b) => {
      b.onclick = () => goToStage(+b.dataset.stage, true);
    });

    const s = cur()[state.stage];
    $("heading").textContent = MODES[state.mode].label + " · Stage " + (state.stage + 1) + ": " + s[0];
    $("help").textContent = s[1];
    $("fields").innerHTML = s[2]
      .map((f, i) => {
        const key = fk(state.stage, i);
        return (
          '<label class="field">' + escapeHtml(f) +
          '<textarea data-field="' + key + '" id="field-' + key.replace(/:/g, "-") +
          '" placeholder="Enter evidence, facts, or explicitly marked uncertainty"></textarea></label>'
        );
      })
      .join("");

    document.querySelectorAll("[data-field]").forEach((t) => {
      t.value = state.values[t.dataset.field] || "";
      t.addEventListener("input", () => {
        state.values[t.dataset.field] = t.value;
        persist();
        update();
      });
      t.addEventListener("change", () => {
        record("Edited field " + t.dataset.field);
        persist();
      });
    });

    $("prev").disabled = state.stage === 0;
    $("next").disabled = state.stage === 5;
    $("progress").textContent = state.stage + 1 + " / 6";

    $("gates").innerHTML = gates
      .map(
        (g, i) =>
          '<label class="check"><input type="checkbox" data-gate="' + i + '" ' +
          (state.gates[i] ? "checked" : "") + "> " + (i + 1) + ". " + escapeHtml(g) + "</label>"
      )
      .join("");

    document.querySelectorAll("[data-gate]").forEach((c) => {
      c.onchange = () => {
        state.gates[c.dataset.gate] = c.checked;
        record("Reviewer changed gate " + (+c.dataset.gate + 1));
        persist();
        update();
      };
    });

    $("entries").innerHTML = state.entries.length
      ? state.entries
          .map(
            (e, i) =>
              "<p><strong>Entry " + (i + 1) + "</strong> <span class='conf'>" + escapeHtml(e.confidence || "Unverified") + "</span> — " + escapeHtml(e.ref) +
              "<br>" + escapeHtml(e.support) + "</p>" + entryImageHtml(e, i)
          )
          .join("")
      : "<p class='empty'>No evidence entries yet. Add a reference and a short explanation of what it supports.</p>";

    update();
  }

  function payload() {
    return {
      ...state,
      reviewAcknowledged: true,
      disclaimer: "General information to help review and manage content rights. Not legal advice or definitive legal conclusions. Results are based on available information, industry practices, and the reviewer's input. For legal advice, consult a qualified attorney.",
      exportedAt: new Date().toISOString(),
    };
  }

  function exportRecord() {
    saveFields();
    if (!$("reviewed").checked) return;
    record("Exported reviewer-acknowledged record");
    persist();
    const blob = new Blob([JSON.stringify(payload(), null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = "enforcement-review.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    update();
  }

  function copyRecord() {
    saveFields();
    if (!$("reviewed").checked) return;
    const text = JSON.stringify(payload(), null, 2);
    const done = () => {
      const btn = $("copy");
      if (!btn) return;
      const prev = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => { btn.textContent = prev; }, 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    const t = document.createElement("textarea");
    t.value = text;
    t.setAttribute("readonly", "");
    t.style.position = "fixed";
    t.style.left = "-9999px";
    document.body.appendChild(t);
    t.select();
    try { document.execCommand("copy"); done(); } catch (err) { /* ignore */ }
    t.remove();
  }

  const loaded = loadState();
  let state = loaded.state;

  function setMode(m) {
    if (m === state.mode) return;
    saveFields();
    state.pos[state.mode] = state.stage;
    state.mode = m;
    state.stage = state.pos[m] || 0;
    record("Switched workflow to " + MODES[m].label);
    persist();
    render();
  }
  MODE_KEYS.forEach((m) => { const b = $("mode-" + m); if (b) b.onclick = () => setMode(m); });

  $("prev").onclick = () => goToStage(state.stage - 1, true);
  $("next").onclick = () => goToStage(state.stage + 1, true);

  $("add").onclick = () => {
    const err = $("evidence-error");
    const ref = $("evidence").value.trim();
    const support = $("support").value.trim();
    if (!ref || !support) {
      const msg = "Both evidence reference and support explanation are required.";
      if (err) { err.textContent = msg; $("evidence").focus(); }
      else { alert(msg); }
      return;
    }
    if (err) err.textContent = "";
    const entry = { ref, support, confidence: ($("confidence") || {}).value || "Unverified", addedAt: new Date().toISOString() };
    if (pendingImage) entry.image = pendingImage;
    state.entries.push(entry);
    record(entry.image ? "Added evidence entry with a picture" : "Added evidence entry");
    $("evidence").value = "";
    $("support").value = "";
    setPendingImage("");
    const saved = persist();
    render();
    if (!saved && entry.image && err) {
      err.textContent = "Your entry was added, but this browser is out of room to keep its pictures after you close the page. Tap Export to save a copy with the pictures.";
    }
  };

  if ($("evidence-img")) {
    $("evidence-img").onchange = () => {
      const input = $("evidence-img");
      const f = input.files && input.files[0];
      input.value = "";
      const err = $("evidence-error");
      if (!f) return;
      readImage(f).then((d) => { if (err) err.textContent = ""; setPendingImage(d); })
        .catch((e) => { if (err) err.textContent = imageError(e); });
    };
  }
  if ($("evidence-img-clear")) $("evidence-img-clear").onclick = () => setPendingImage("");

  /* Shared with the Look for copies panel, so a found copy can carry its screenshot. */
  window.EnforcementMode = Object.freeze({ readImage, setPendingImage, imageError });

  $("reviewed").onchange = update;
  $("export").onclick = exportRecord;
  if ($("copy")) $("copy").onclick = copyRecord;
  if ($("print")) $("print").onclick = () => { const fold = $("record-fold"); if (fold) fold.open = true; window.print(); };


  /* Import: accepts an exported record, a blank record, or a PDF field map
     (uses its toolRecordTemplate). Review acknowledgment is never imported. */
  function showBanner(html, isError) {
    const banner = $("restore");
    if (!banner) { alert(html.replace(/<[^>]+>/g, "")); return; }
    banner.innerHTML = html;
    banner.classList.toggle("is-error", !!isError);
    banner.classList.add("is-visible");
    if (banner.scrollIntoView) banner.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function sessionHasContent() {
    return Object.values(state.values).some((v) => v && String(v).trim()) ||
      state.entries.length > 0 || Object.values(state.gates).some(Boolean);
  }

  function importRecordText(text, fileName, skipped) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (err) {
      showBanner("<strong>Import failed.</strong> " + escapeHtml(fileName) + " is not valid JSON. Nothing was changed.", true);
      return;
    }
    if (parsed && typeof parsed === "object" && parsed.toolRecordTemplate && typeof parsed.toolRecordTemplate === "object") {
      parsed = parsed.toolRecordTemplate;
    }
    const looksLikeRecord = parsed && typeof parsed === "object" && !Array.isArray(parsed) &&
      ("values" in parsed || "entries" in parsed || "gates" in parsed || "mode" in parsed);
    if (!looksLikeRecord) {
      showBanner("<strong>Import failed.</strong> " + escapeHtml(fileName) + " is not an Enforcement Mode record. Nothing was changed.", true);
      return;
    }
    if (sessionHasContent() && !confirm("Replace the current session with " + fileName + "? Fields, evidence, and gates in this browser will be overwritten.")) return;

    const next = sanitizeRecord(parsed);
    state = next;
    $("reviewed").checked = false;
    record("Imported record from " + fileName);
    persist();
    render();

    const filled = Object.values(state.values).filter((v) => v && v.trim()).length;
    const gateCount = Object.values(state.gates).filter(Boolean).length;
    const blank = !filled && !state.entries.length && !gateCount;
    showBanner(
      "<strong>" + (blank ? "Blank record loaded." : "Record imported.") + "</strong> " +
      escapeHtml(fileName) + ": " + filled + " fields, " + state.entries.length + " evidence entries, " + gateCount + "/10 gates. " +
      (skipped && skipped.length ? "Skipped evidence cards missing a reference or support text: " + escapeHtml(skipped.join(", ")) + ". " : "") +
      "Export stays locked until you acknowledge the human-review statement.",
      false
    );
  }

  /* Filled TITANIUM V9.1 PDF -> app record. Reads only APP-tagged fields
     (protect:S:F, gate:N, entry:N:*). pdf-lib is loaded on first use. */
  const MAX_PDF_BYTES = 10 * 1024 * 1024;
  let pdfLibPromise = null;
  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibPromise) {
      pdfLibPromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = new URL("../js/vendor/pdf-lib.min.js", document.baseURI).href;
        s.onload = () => (window.PDFLib ? resolve(window.PDFLib) : reject(new Error("PDF reader unavailable")));
        s.onerror = () => { pdfLibPromise = null; reject(new Error("PDF reader could not load")); };
        document.head.appendChild(s);
      });
    }
    return pdfLibPromise;
  }

  async function pdfToRecord(buffer) {
    const PDFLib = await loadPdfLib();
    const doc = await PDFLib.PDFDocument.load(buffer, { ignoreEncryption: false, updateMetadata: false });
    const form = doc.getForm();
    const byName = {};
    form.getFields().forEach((f) => { byName[f.getName()] = f; });
    const read = (name) => {
      const f = byName[name];
      if (!f) return "";
      if (f instanceof PDFLib.PDFTextField) return (f.getText() || "").trim();
      if (f instanceof PDFLib.PDFDropdown) return ((f.getSelected() || [])[0] || "").trim();
      return "";
    };
    const isChecked = (name) => byName[name] instanceof PDFLib.PDFCheckBox && byName[name].isChecked();
    const mapped = Object.keys(byName).filter((n) => /^(protect:[0-5]:[0-3]|gate:\d+|entry:\d+:(ref|support|confidence))$/.test(n));
    if (!mapped.length) return { error: "has no TITANIUM V9.1 app fields" };
    const rec = { mode: "protect", stage: 0, pos: { review: 0, protect: 0 }, values: {}, gates: {}, entries: [], log: [] };
    for (let si = 0; si < 6; si++) for (let fi = 0; fi < 4; fi++) rec.values["protect:" + si + ":" + fi] = read("protect:" + si + ":" + fi);
    for (let g = 0; g < gates.length; g++) if (isChecked("gate:" + g)) rec.gates[g] = true;
    const skipped = [];
    for (let n = 1; byName["entry:" + n + ":ref"]; n++) {
      const ref = read("entry:" + n + ":ref"), support = read("entry:" + n + ":support");
      if (ref && support) rec.entries.push({ ref, support, confidence: read("entry:" + n + ":confidence") || "Unverified", addedAt: new Date().toISOString() });
      else if (ref || support) skipped.push("E-" + String(n).padStart(3, "0"));
    }
    return { rec, skipped };
  }

  async function importPdfFile(f) {
    let result;
    try {
      result = await pdfToRecord(await f.arrayBuffer());
    } catch (err) {
      showBanner("<strong>Import failed.</strong> " + escapeHtml(f.name) + " could not be read as a fillable PDF" +
        (/encrypt/i.test(String(err && err.message)) ? " (it is password-protected)" : "") + ". Nothing was changed.", true);
      return;
    }
    if (result.error) {
      showBanner("<strong>Import failed.</strong> " + escapeHtml(f.name) + " " + result.error + ". Nothing was changed.", true);
      return;
    }
    importRecordText(JSON.stringify(result.rec), f.name, result.skipped);
  }

  if ($("import") && $("import-file")) {
    $("import").onclick = () => $("import-file").click();
    $("import-file").onchange = () => {
      const f = $("import-file").files && $("import-file").files[0];
      $("import-file").value = "";
      if (!f) return;
      if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
        if (f.size > MAX_PDF_BYTES) {
          showBanner("<strong>Import failed.</strong> " + escapeHtml(f.name) + " is larger than 10 MB. Nothing was changed.", true);
          return;
        }
        importPdfFile(f);
        return;
      }
      if (f.size > MAX_IMPORT_BYTES) {
        showBanner("<strong>Import failed.</strong> " + escapeHtml(f.name) + " is larger than 2 MB. Nothing was changed.", true);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => importRecordText(String(reader.result || ""), f.name);
      reader.onerror = () => showBanner("<strong>Import failed.</strong> The file could not be read. Nothing was changed.", true);
      reader.readAsText(f);
    };
  }

  $("reset").onclick = () => {
    if (confirm("Clear this session? Unsaved information will be lost.")) {
      state = defaultState();
      $("reviewed").checked = false;
      try { localStorage.removeItem(STORAGE_KEY); } catch (err) { /* ignore */ }
      const banner = $("restore");
      if (banner) banner.classList.remove("is-visible");
      render();
    }
  };

  if (loaded.restored) {
    const banner = $("restore");
    if (banner) {
      banner.classList.add("is-visible");
      banner.innerHTML =
        "<strong>Local session restored.</strong> Fields, evidence, and gates were reloaded from this browser. Export stays locked until you acknowledge the human-review statement again.";
    }
  }

  render();
})();
