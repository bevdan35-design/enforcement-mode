# Enforcement Mode — elevated static preview

A premium rebuild of the live Cloudflare Workers prototype at `https://enforcement-mode.bevdan35.workers.dev/`.

This folder is a complete static site. It has **not** been published. There was no editable GitHub or Lovable source for the Worker, and the Lovable workspace was out of credits, so the upgrade was built here for review, GitHub Pages, or a later Workers redeploy.

## What it is

Enforcement Mode is a local, browser-only tool for organizing creative-work evidence, documenting rights questions, and preparing a structured, human-reviewed record before someone publishes, licenses, or seeks professional advice.

It is a prototype demonstration. It does not offer accounts, payment, legal advice, ownership verification, infringement determinations, legal protection, or copyright filings.

## Source of truth

Content follows Bev's infographic "Slim's Master Prompt V9.1 Titanium · Executive Intelligence Operating System · Enforcement Mode" (transcribed by the parent agent, not seen directly): tagline Protect • Verify • Enforce • Preserve; eight core functions; six-stage copyright workflow (Register, Document, Protect, Monitor, Enforce, Maintain); eight review gates; Evidence-First Interface app concept; roadmap chips. Generations of Faith and the ad-trailer storyboard are intentionally left out.

Honesty notes: core-function cards are tagged "In local demo", "Demo records", "Partly in demo" or "Planned". The dashboard is a concept illustration, not a built app. Monitoring, notice generation, and sending are not implemented. The demo's saved-session key is now `enforcement-mode-session-v2` because the stage fields changed. Pre-update backup: `/workspace/sites/_backup-enforcement-mode-pre-infographic-20261202/`.

## Second infographic (added)

Bev chose "Show both workflows". The site now has **Workflow A, Review new content** (Intake, Analysis, Risk Check, Options, Document, Next Steps) and **Workflow B, Protect your work** (Register, Document, Protect, Monitor, Enforce, Maintain), connected as "review first, then register and maintain". Gates merged to **ten** (the two eight-gate lists overlap on six). The disclaimer uses the corrected wording: "This tool provides general information to help review and manage content rights. It does not provide legal advice or definitive legal conclusions. Results are based on available information, industry practices, and your input. For legal advice, consult a qualified attorney."

The demo has a workflow toggle (default: review), a Verified / Estimate / Unverified label on each evidence entry (chosen by the reviewer), and a v3 session key (`enforcement-mode-session-v3`). The build & test plan statuses (Build v1.0 Done, Test v1.0 In Progress, etc.) come from the infographic and are unverified by us. Backup: `/workspace/sites/_backup-enforcement-mode-pre-second-infographic-20261202/`.


## Installable app (PWA)

The site is a Progressive Web App. On a supported browser you can install it from the Install button, or on iPhone and iPad use Share → Add to Home Screen. It still runs in the browser, stores data on the device, and is not a store-listed app yet. The service worker caches the site shell for offline use; bump the `CACHE` name in `sw.js` when the shell files change.

Store packaging notes (Android TWA, iOS Capacitor) live in `/workspace/app-store/enforcement-mode/` and have not been published.

## Run locally

From this folder:

```bash
python3 -m http.server 8765
```

Then open:

- Landing page: http://127.0.0.1:8765/
- Demo: http://127.0.0.1:8765/app/ or http://127.0.0.1:8765/app.html

## Deploy

**Cloudflare Workers (static assets)** — from this folder, after confirming the existing `enforcement-mode` Worker settings will not be overwritten:

```bash
npx wrangler deploy
```

The included `wrangler.jsonc` names the Worker `enforcement-mode` and serves this directory as static assets. Review routes, bindings, and headers on the current Worker before deploying.

**GitHub Pages** — push this folder to a repository and enable Pages from the root (or `/docs` if you move the files). Use a project site such as `https://bevdan35-design.github.io/<repo>/`. Links are relative, so a project-pages path works. The demo lives at `app/`.

Do not publish until the site has been reviewed.

## Visual system (Black Titanium)

The site chrome uses the Black Titanium studio palette and type, shared with BrandSheet and the studio marketing site.

| Token | Hex | Use |
| --- | --- | --- |
| Obsidian | `#0B0B0C` | Page background, button text on gold, theme color |
| Graphite | `#151517` | Panels, cards, header wash |
| Steel | `#2A2A2E` | Borders and rules |
| Titanium | `#C8CAD2` | Secondary text |
| Platinum | `#F3EFE6` | Primary text on dark |
| Gold | `#C9A45C` | Primary buttons, key accents, focus rings (used sparingly) |
| Alert clay | `#E08A6A` | Warnings only (not a “clearance” color) |

Typography: **Cormorant Garamond** (display and headings), **Karla** (UI and body), **IBM Plex Mono** (record / JSON). Display and body fonts are self-hosted in `fonts/` (SIL Open Font License). Mono is also self-hosted.

Motion is restrained and honors `prefers-reduced-motion`. Focus rings are 3px official gold with a 4px offset.

## What was preserved

All real copy, pricing, disclaimers, stage names, field labels, gate names, and the JSON export shape from the live site:

- Six stages (Intake through Next steps) with the original help text and 24 fields
- Eight manual gates, recorded as reviewer assertions only
- Evidence entries requiring both a reference and a support explanation
- Human-review checkbox required before export
- Download filename `enforcement-review.json` with `reviewAcknowledged`, `disclaimer: "Not legal advice or rights clearance"`, `exportedAt`, plus `stage`, `values`, `gates`, `entries`, and `log`
- $9.03 one time (launch price) to unlock unlimited copy searches after one free search (Gumroad). The lock is browser-only (soft); clearing site data gives another free search.
- “Slim's TITANIUM V9.1” and prototype footer
- No accounts, payments, invented stats, testimonials, or social handles

## Elite additions (local only)

- Refined typography, layout, scales mark, and accessibility (skip link, labels, focus states, reduced motion, print stylesheet)
- Autosave to `localStorage` (`enforcement-mode-session`). Export stays locked after a restore until the review statement is acknowledged again
- Stage completion indicators (0–4 fields)
- Formatted record preview, Copy JSON, and Print / save PDF
- Inline evidence validation in addition to the original required-fields rule

## Quality checklist

See the notes in the handoff for what was tested locally versus what remains unverified on a live host.

## Importing a record

Use **Import record or PDF** in the Human review & export step to load:

- the blank record at `assets/blank-record.json` (also linked in the app),
- a record previously exported from the app (`enforcement-review.json`), or
- the TITANIUM V9.1 PDF field map (its `toolRecordTemplate` is used).

Imports are validated field by field. Unknown keys, invalid gates, and empty evidence entries are dropped, and unknown confidence levels become `Unverified`. Importing never unlocks export: the human-review acknowledgment is cleared and must be checked again. Files over 2 MB are rejected, and replacing a session that has content asks for confirmation first. Data stays in the browser.

## Fillable review PDF

### Download

| File | In this repo | Direct download | Live site |
|---|---|---|---|
| Fillable review PDF | [titanium-v9.1-copyright-evidence-review.pdf](assets/titanium-v9.1-copyright-evidence-review.pdf) | [Download](https://raw.githubusercontent.com/bevdan35-design/enforcement-mode/main/assets/titanium-v9.1-copyright-evidence-review.pdf) | [Open](https://bevdan35-design.github.io/enforcement-mode/assets/titanium-v9.1-copyright-evidence-review.pdf) |
| Field map (JSON) | [titanium-v9.1-field-map.json](assets/titanium-v9.1-field-map.json) | [Download](https://raw.githubusercontent.com/bevdan35-design/enforcement-mode/main/assets/titanium-v9.1-field-map.json) | [Open](https://bevdan35-design.github.io/enforcement-mode/assets/titanium-v9.1-field-map.json) |
| PDF-to-record converter | [pdf_to_record.py](tools/pdf_to_record.py) | [Download](https://raw.githubusercontent.com/bevdan35-design/enforcement-mode/main/tools/pdf_to_record.py) | Not deployed (repo only) |

Direct-download links point at `main` and work once this change is merged. Live-site links (GitHub Pages) work a minute or two after merge, when Pages redeploys from `main`.
The app also links the PDF and field map under **Import record or PDF**.

`assets/titanium-v9.1-copyright-evidence-review.pdf` is a 19-page fillable version of the TITANIUM V9.1
Copyright Evidence Review Template (727 fields). Fields tagged **APP** use this tool's exact record keys:
the 24 Protect your work fields (`protect:S:F`), the ten gates (`gate:N`) and ten evidence cards
(`entry:N:ref`, `entry:N:support`, `entry:N:confidence`). Fields starting with `pdf:` stay in the PDF.

`assets/titanium-v9.1-field-map.json` lists every PDF field and includes a blank app record
(`toolRecordTemplate`), so it can be loaded with **Import record or PDF**.

To move a filled PDF into the app, press **Import record or PDF** and choose the PDF. The app reads the APP-tagged
fields in the browser (nothing is uploaded) using the bundled [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT,
`js/vendor/pdf-lib.min.js`). Evidence cards missing a reference or support text are skipped and listed.

Offline alternative, the command-line converter:

```
pip install pypdf
python tools/pdf_to_record.py filled.pdf enforcement-review-from-pdf.json
```

Then import the JSON file. The PDF's human-review acknowledgment is never carried over; re-check it in the app before exporting.
