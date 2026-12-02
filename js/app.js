/* Enforcement Mode — local evidence review (elevated preview)
   All data stays in the browser. This is not legal advice or rights clearance.
*/
(function () {
  "use strict";

  const STORAGE_KEY = "enforcement-mode-session-v2";

  const stages = [
    [
      "Register",
      "Log the work: title, date, and version. This is a record of your claim, not proof of ownership.",
      ["Work title", "Date (created or first logged)", "Version", "Claimed creator or rights holder"],
    ],
    [
      "Document",
      "Capture creation evidence: drafts, files, and metadata. Record what exists; do not infer ownership from a name.",
      ["Drafts and files (names and locations)", "Metadata captured (dates, software, file details)", "Collaborators or third-party material", "Known permissions or licenses"],
    ],
    [
      "Protect",
      "Prepare a copyright notice and rights statement to apply to the work. Drafts only; nothing is filed or registered.",
      ["Draft copyright notice", "Draft rights statement", "Where the notice will appear", "Questions for qualified counsel"],
    ],
    [
      "Monitor",
      "Track where the work is used and note potential misuse you find yourself. No automatic searching happens here.",
      ["Where the work is used or published", "Potential misuse observed (describe with source)", "Date found and evidence reference", "Follow-up needed"],
    ],
    [
      "Enforce",
      "Prepare a notice or takedown request from a template. Records and drafts only: it is never sent for you, and a person or qualified professional must review it first.",
      ["Notice or takedown draft (from template)", "Recipient or platform", "Evidence to attach", "Release decision (human only)"],
    ],
    [
      "Maintain",
      "Update, archive, and preserve versions so the record stays current.",
      ["Version archived", "Archive location", "Next review or update date", "Responsible person"],
    ],
  ];

  const gates = [
    "Truth: source and claim verification",
    "Function: does it work as intended?",
    "Resilience: can it withstand misuse, change, or error?",
    "Experience: clear, useful, and age-appropriate",
    "Design: professional, accessible, and on-brand",
    "Business Value: real need and market potential",
    "Future Value: long-term impact and scalability",
    "Asset Preservation: version control and asset register",
  ];

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    return { stage: 0, values: {}, gates: {}, entries: [], log: [] };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { state: defaultState(), restored: false };
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return { state: defaultState(), restored: false };
      const state = defaultState();
      if (Number.isInteger(parsed.stage) && parsed.stage >= 0 && parsed.stage <= 5) state.stage = parsed.stage;
      if (parsed.values && typeof parsed.values === "object") state.values = parsed.values;
      if (parsed.gates && typeof parsed.gates === "object") state.gates = parsed.gates;
      if (Array.isArray(parsed.entries)) state.entries = parsed.entries;
      if (Array.isArray(parsed.log)) state.log = parsed.log;
      return { state, restored: true };
    } catch (err) {
      return { state: defaultState(), restored: false };
    }
  }

  function persist() {
    try {
      const toSave = {
        stage: state.stage,
        values: state.values,
        gates: state.gates,
        entries: state.entries,
        log: state.log,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch (err) {
      /* private mode or quota — the session still works in memory */
    }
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
    const fields = stages[index][2];
    let n = 0;
    for (let i = 0; i < fields.length; i++) {
      const v = state.values[index + ":" + i];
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
    persist();
    render();
    if (focusHeading) {
      const heading = $("heading");
      if (heading) heading.focus();
    }
  }

  function update() {
    const filled = Object.values(state.values).filter((v) => v && String(v).trim()).length;
    const gateCount = Object.values(state.gates).filter(Boolean).length;
    $("summary").textContent =
      "Recorded fields: " + filled + "/24\n" +
      "Evidence entries: " + state.entries.length + "\n" +
      "Reviewer-checked gates: " + gateCount + "/8\n" +
      "No automated rights clearance or legal opinion has been performed.";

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
    stages.forEach((s, si) => {
      parts.push("<h3>Stage " + (si + 1) + ": " + escapeHtml(s[0]) + "</h3><dl>");
      s[2].forEach((label, fi) => {
        const val = (state.values[si + ":" + fi] || "").trim();
        parts.push(
          "<dt>" + escapeHtml(label) + "</dt><dd>" +
          (val ? escapeHtml(val) : "<span class='empty'>Not recorded</span>") +
          "</dd>"
        );
      });
      parts.push("</dl>");
    });
    parts.push("<h3>Eight review gates</h3><ul>");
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
          "<p><strong>Entry " + (i + 1) + "</strong> — " + escapeHtml(e.ref) +
          "<br>" + escapeHtml(e.support) +
          (e.addedAt ? "<br><span class='empty'>" + escapeHtml(e.addedAt) + "</span>" : "") +
          "</p>"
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
    $("steps").innerHTML = stages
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

    const s = stages[state.stage];
    $("heading").textContent = "Stage " + (state.stage + 1) + ": " + s[0];
    $("help").textContent = s[1];
    $("fields").innerHTML = s[2]
      .map((f, i) => {
        const key = state.stage + ":" + i;
        return (
          '<label class="field">' + escapeHtml(f) +
          '<textarea data-field="' + key + '" id="field-' + key.replace(":", "-") +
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
              "<p><strong>Entry " + (i + 1) + "</strong> — " + escapeHtml(e.ref) +
              "<br>" + escapeHtml(e.support) + "</p>"
          )
          .join("")
      : "<p class='empty'>No evidence entries yet. Add a reference and a short explanation of what it supports.</p>";

    update();
  }

  function payload() {
    return {
      ...state,
      reviewAcknowledged: true,
      disclaimer: "Not legal advice or rights clearance",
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
    state.entries.push({ ref, support, addedAt: new Date().toISOString() });
    record("Added evidence entry");
    $("evidence").value = "";
    $("support").value = "";
    persist();
    render();
  };

  $("reviewed").onchange = update;
  $("export").onclick = exportRecord;
  if ($("copy")) $("copy").onclick = copyRecord;
  if ($("print")) $("print").onclick = () => { const fold = $("record-fold"); if (fold) fold.open = true; window.print(); };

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
