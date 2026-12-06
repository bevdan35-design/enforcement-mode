#!/usr/bin/env python3
"""Convert a filled TITANIUM V9.1 Copyright Evidence Review PDF into an
Enforcement Mode app record (Protect your work) that the app's Import button accepts.

Usage: python pdf_to_record.py filled.pdf [output.json]
Requires: pip install pypdf

Only the 24 protect:S:F fields, the 10 gate:N checkboxes and evidence cards
(entry:N:ref / support / confidence) are carried over. pdf: fields stay in the PDF.
The review acknowledgment is never carried over: re-check it in the app.
"""
import json, sys, re
from datetime import datetime, timezone
from pypdf import PdfReader

DISCLAIMER = ("General information to help review and manage content rights. Not legal advice or definitive legal "
              "conclusions. Results are based on available information, industry practices, and the reviewer's input. "
              "For legal advice, consult a qualified attorney.")
CONFIDENCE = ["Unverified", "Estimate", "Verified"]


def val(f):
    v = f.get("/V") if f else None
    if v is None:
        return ""
    return str(v)


def checked(f):
    return val(f) not in ("", "/Off", "Off")


def convert(path):
    fields = PdfReader(path).get_fields() or {}
    rec = {"mode": "protect", "stage": 0, "pos": {"review": 0, "protect": 0}, "values": {}, "gates": {},
           "entries": [], "log": []}
    for s in range(6):
        for i in range(4):
            k = f"protect:{s}:{i}"
            rec["values"][k] = val(fields.get(k)).strip()
    for g in range(10):
        rec["gates"][str(g)] = checked(fields.get(f"gate:{g}"))
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    skipped = []
    n = 1
    while f"entry:{n}:ref" in fields:
        ref = val(fields.get(f"entry:{n}:ref")).strip()
        sup = val(fields.get(f"entry:{n}:support")).strip()
        conf = val(fields.get(f"entry:{n}:confidence")).strip()
        if ref and sup:
            rec["entries"].append({"ref": ref, "support": sup,
                                   "confidence": conf if conf in CONFIDENCE else "Unverified", "addedAt": now})
        elif ref or sup:
            skipped.append(f"E-{n:03d}")
        n += 1
    rec["log"].append({"at": now, "action": "Converted from TITANIUM V9.1 fillable PDF"})
    rec["reviewAcknowledged"] = False
    rec["disclaimer"] = DISCLAIMER
    rec["exportedAt"] = None
    return rec, skipped


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    rec, skipped = convert(sys.argv[1])
    out = sys.argv[2] if len(sys.argv) > 2 else "enforcement-review-from-pdf.json"
    with open(out, "w", encoding="utf-8") as fh:
        json.dump(rec, fh, indent=2, ensure_ascii=False)
    filled = sum(1 for v in rec["values"].values() if v)
    print(f"Wrote {out}: {filled}/24 fields, {len(rec['entries'])} evidence entries, "
          f"{sum(rec['gates'].values())}/10 gates.")
    if skipped:
        print("Skipped (needs both reference and support text): " + ", ".join(skipped))
