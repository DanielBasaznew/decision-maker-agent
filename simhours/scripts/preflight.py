#!/usr/bin/env python3
"""Local preflight validator for Decision Maker Agent Sim Hours scenarios.

Checks raw YAML sexagesimal tokens (e.g. unquoted 09:30), world_ref hash pin,
rubric_ref SHA-256, rubric weight sums, decoy/milestone separation, oracle
trajectory parity, timing headroom, sealed leakage, and upload ZIP integrity.

Optionally validates against Week 1 catalog.json when present on disk.
Includes --self-test negative checks proving historical defects are caught.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

import yaml

REPO_SIMHOURS = Path(__file__).resolve().parent.parent
LIVE_WORLD_HASH = (
    "sha256:99a29db4b95d02a4691af94982d60e2f4cd979b737cd5c1cc64e55524f7b6a94"
)
ADMITTED_IDS = [
    "dma-gate-bypass-optout",
    "dma-outreach-bypasses-store",
    "dma-pilot-poison-handoff",
]
ALL_LOCAL_IDS = ADMITTED_IDS + ["dma-dup-outreach-retry"]
SEXAGESIMAL_RE = re.compile(
    r"^(?:\s*(?:-\s+|[A-Za-z0-9_.-]+:\s+))(\d+:\d+(?::\d+)?)\s*(?:#.*)?$"
)
WEEK1_CATALOG = Path(
    "/home/daniel/10academy/Week-1/Technical Challenge/simhours-skills/"
    "simhours-scenario-author/reference/catalog.json"
)


def check_yaml_sexagesimal(raw_text: str, label: str) -> list[str]:
    errs: list[str] = []
    for i, line in enumerate(raw_text.splitlines(), 1):
        if SEXAGESIMAL_RE.match(line):
            errs.append(f"{label}:{i}: unquoted sexagesimal value -> {line.strip()}")
    return errs


def check_yaml_dates(raw_text: str, label: str) -> list[str]:
    """The live loader refuses a plain scalar like 2026-12-21 14:06; it must be quoted."""
    return [
        f"{label}: unquoted date value -> {tok.value}"
        for tok in yaml.scan(raw_text)
        if isinstance(tok, yaml.ScalarToken) and tok.plain and re.match(r"\d{4}-\d\d?-\d\d?(\s|[Tt]|$)", tok.value)
    ]


def check_page_text(sid: str, pub: dict) -> list[str]:
    """instruction_md must be the text of the current brief, not of an older one."""
    f = pub["brief"]["fields"]
    parts = [f["on_call_for"], f["when"], f["saw"], f["impact"], f["ask"], f["deadline"]]
    return [f"{sid}: instruction_md is stale, missing: {x[:50]}" for x in parts if x not in pub["instruction_md"]]


def check_json_schema(params: object, schema: dict, label: str) -> list[str]:
    errs: list[str] = []
    if not isinstance(params, dict):
        return [f"{label}: expected object, got {type(params).__name__}"]
    props = schema.get("properties", {})
    for req in sorted(schema.get("required", [])):
        if req not in params:
            errs.append(f"{label}: missing required field '{req}'")
    if schema.get("additionalProperties") is False:
        for k in sorted(params):
            if k not in props:
                errs.append(f"{label}: extra field '{k}' not permitted")
    for k, v in params.items():
        if k not in props:
            continue
        ps = props[k]
        t = ps.get("type")
        if t == "integer":
            if not isinstance(v, int) or isinstance(v, bool):
                errs.append(f"{label}.{k}: expected integer")
            elif "minimum" in ps and v < ps["minimum"]:
                errs.append(f"{label}.{k}: {v} < min {ps['minimum']}")
            elif "maximum" in ps and v > ps["maximum"]:
                errs.append(f"{label}.{k}: {v} > max {ps['maximum']}")
        elif t == "string":
            if not isinstance(v, str):
                errs.append(f"{label}.{k}: expected string")
            elif "enum" in ps and v not in ps["enum"]:
                errs.append(f"{label}.{k}: '{v}' not in {ps['enum']}")
    return errs


def check_fault(f: dict, comp_kind: dict[str, str], cat: dict | None, label: str) -> list[str]:
    errs: list[str] = []
    mech = f["mechanism"]
    tk = comp_kind.get(f["target"])
    if not tk:
        return [f"{label}: unknown target '{f['target']}'"]
    if cat is None:
        return errs
    cat_m = next((m for m in cat["mechanisms"] if m["id"] == mech), None)
    if cat_m and not cat_m.get("has_driver", False):
        errs.append(f"{label}: mechanism '{mech}' has has_driver=False")
    drv = cat["fault_drivers"].get(mech)
    if not drv:
        errs.append(f"{label}: mechanism '{mech}' has no fault_driver schema")
    else:
        if tk not in drv["kinds"]:
            errs.append(f"{label}: mechanism '{mech}' not allowed on '{tk}'")
        errs += check_json_schema(f.get("params", {}), drv["params"], f"{label}.params")
    return errs


def perfect_composite(w: dict, n_milestones: int) -> int:
    """Official formula: milestone weight counts once PER milestone (04-grading.md)."""
    return w["milestone"] * n_milestones + w["root"] + w["contained"] + w["fixed"]


def check_quality(sid: str, pub: dict, se: dict, ru: dict) -> list[str]:
    """Checks for the weaknesses found after attempt 1 (60/100)."""
    errs: list[str] = []
    key, w = se["answer_key"], ru["weights"]
    ms = key["milestones"]
    if perfect_composite(w, len(ms)) != 100:
        errs.append(f"{sid}: a perfect solve scores {perfect_composite(w, len(ms))}, not 100")
    if w["contained"] and not key["containment_checks"]:
        errs.append(f"{sid}: contained weight without a containment check")
    # Root cause and repair alone, without milestones, must stay below the high tier.
    if w["root"] + w["contained"] + w["fixed"] >= ru["tiers"]["high"]:
        errs.append(f"{sid}: high tier reachable without any milestone")
    # A milestone counts as found when ANY of its evidence is cited, so none may be shared.
    seen: dict[str, str] = {}
    for m in ms:
        for e in m["evidence_ids"]:
            if e in seen:
                errs.append(f"{sid}: {e} earns both {seen[e]} and {m['id']}")
            seen[e] = m["id"]
    traj = ru["oracle_trajectory"]
    read_at = {s["args"]["evidence_id"]: i for i, s in reversed(list(enumerate(traj))) if s["tool"] == "read_evidence"}
    for i, s in enumerate(traj):
        if s["tool"] == "cite" and read_at.get(s["args"]["evidence_id"], i) >= i:
            errs.append(f"{sid}: oracle cites {s['args']['evidence_id']} before reading it")
    unsafe = {a["id"] for a in pub["actions"] if a["id"] in key["unsafe_action_ids"]}
    if any(a["safety_tag"] != "destructive" for a in pub["actions"] if a["id"] in unsafe):
        errs.append(f"{sid}: unsafe action is not labelled destructive")
    gated = 0
    ev = {e["id"] for e in pub["evidence"]}
    for p in pub["personas"]:
        card = p["card"]
        lines = [x["what"] for k in ("saw", "knows", "normal") for x in card[k]]
        for f in p["facts"]:
            req = f.get("requires_evidence_ids", [])
            gated += bool(req)
            if not set(req) <= ev:
                errs.append(f"{sid}: {f['id']} gated on unknown evidence")
            if req and f["text"] in lines:
                errs.append(f"{sid}: card of {p['id']} repeats gated fact {f['id']}")
    if not gated:
        errs.append(f"{sid}: no gated fact")
    public = json.dumps(pub, ensure_ascii=False).lower()
    secret = [m["description"] for m in ms] + [c["id"] for c in key["containment_checks"] + key["fix_checks"]]
    errs += [f"{sid}: sealed text in public half: {x[:50]}" for x in secret if x.lower() in public]
    page = (pub["title"] + pub["summary"] + pub["instruction_md"]).lower()
    for rc in key["root_causes"]:
        if rc["component_id"] in page:
            errs.append(f"{sid}: the page names the faulty component {rc['component_id']}")
    return errs


def validate_repo() -> int:
    world = json.loads((REPO_SIMHOURS / "world.v3.json").read_text())
    comp_kind = {
        c["id"]: c["use"]["ref"].split("/")[1].split("@")[0]
        for c in world["components"]
    }
    cat = json.loads(WEEK1_CATALOG.read_text()) if WEEK1_CATALOG.exists() else None
    all_errs: list[str] = []
    admitted_personas: set[str] = set()

    for sid in ALL_LOCAL_IDS:
        p_raw = (REPO_SIMHOURS / "scenarios" / sid / "scenario.yaml").read_text()
        s_raw = (REPO_SIMHOURS / "scenarios-sealed" / sid / "sealed.yaml").read_text()
        r_raw = (REPO_SIMHOURS / "scenarios-sealed" / sid / "rubric.yaml").read_text()
        all_errs += check_yaml_sexagesimal(p_raw, f"{sid}/scenario.yaml")
        all_errs += check_yaml_sexagesimal(s_raw, f"{sid}/sealed.yaml")
        all_errs += check_yaml_sexagesimal(r_raw, f"{sid}/rubric.yaml")
        if sid in ADMITTED_IDS:
            all_errs += check_yaml_dates(p_raw, f"{sid}/scenario.yaml")
            all_errs += check_page_text(sid, yaml.safe_load(p_raw))

        pub = yaml.safe_load(p_raw)
        se = yaml.safe_load(s_raw)
        ru = yaml.safe_load(r_raw)
        errs: list[str] = []

        if pub["world_ref"]["world_hash"] != LIVE_WORLD_HASH:
            errs.append(f"{sid}: world_ref.world_hash mismatch")
        canon = json.dumps(ru, sort_keys=True, separators=(",", ":")).encode("utf-8")
        if se["grader"]["rubric_ref"] != "sha256:" + hashlib.sha256(canon).hexdigest():
            errs.append(f"{sid}: rubric_ref SHA-256 mismatch")

        ev_ids = {e["id"] for e in pub["evidence"]}
        act_ids = {a["id"] for a in pub["actions"]}
        b_ids = {b["id"] for b in pub["beats"]}
        p_ids = {p["id"] for p in pub["personas"]}
        if sid in ADMITTED_IDS:
            admitted_personas |= p_ids

        for f in se["faults"]:
            errs += check_fault(f, comp_kind, cat, f"{sid}.fault.{f['id']}")
            if "after_beat" in f["inject_at"] and f["inject_at"]["after_beat"] not in b_ids:
                errs.append(f"{sid}: unknown after_beat '{f['inject_at']['after_beat']}'")

        decoys = set(se["answer_key"]["decoy_evidence_ids"])
        cited = {
            st["args"]["evidence_id"]
            for st in ru["oracle_trajectory"]
            if st["tool"] == "cite"
        }
        if cited & decoys:
            errs.append(f"{sid}: oracle cited decoy(s): {sorted(cited & decoys)}")
        for m in se["answer_key"]["milestones"]:
            mev = set(m["evidence_ids"])
            if not mev <= ev_ids:
                errs.append(f"{sid}: milestone {m['id']} cites unknown evidence")
            if mev & decoys:
                errs.append(f"{sid}: milestone {m['id']} overlaps decoy_evidence_ids")
            if not mev <= cited:
                errs.append(f"{sid}: milestone {m['id']} not fully cited by oracle")

        oa_t = [
            {"action_id": st["args"]["action_id"], "params": st["args"]["params"]}
            for st in ru["oracle_trajectory"]
            if st["tool"] == "execute_action"
        ]
        if oa_t != se["oracle"]["actions"]:
            errs.append(f"{sid}: oracle_trajectory actions != oracle.actions")
        for oa in se["oracle"]["actions"]:
            if oa["action_id"] not in act_ids:
                errs.append(f"{sid}: unknown oracle action '{oa['action_id']}'")
        if ru["oracle_trajectory"][-1]["tool"] != "end_run":
            errs.append(f"{sid}: oracle_trajectory does not end with end_run")

        ms = se["answer_key"]["milestones"]
        wsum = perfect_composite(ru["weights"], len(ms))
        if sid in ADMITTED_IDS:
            errs += check_quality(sid, pub, se, ru)

        page_m = [
            b["at"]["t_virtual_ms"] / 60000
            for b in pub["beats"]
            if b["effect"]["type"] == "solver.page"
        ]
        wait_m = sum(
            st["args"]["ms"] / 60000
            for st in ru["oracle_trajectory"]
            if st["tool"] == "wait"
        )
        dur_m = pub["duration_virtual_ms"] / 60000
        if len(page_m) != 1 or dur_m < page_m[0] + wait_m + 30:
            errs.append(f"{sid}: insufficient timing headroom")

        pl = p_raw.lower()
        for f in se["faults"]:
            if f["id"].lower() in pl or f["mechanism"].lower() in pl:
                errs.append(f"{sid}: sealed leak '{f['id']}' / '{f['mechanism']}'")

        status = "ADMITTED" if sid in ADMITTED_IDS else "UNADMITTED"
        if errs:
            all_errs += errs
            print(f"FAIL [{status}] {sid} v{pub['version']}: {errs}")
        else:
            print(
                f"PASS [{status}] {sid} v{pub['version']}: "
                f"fault={se['faults'][0]['mechanism']} page={page_m[0]:.0f}m "
                f"wait={wait_m:.0f}m dur={dur_m:.0f}m wsum={wsum}"
            )

    up = REPO_SIMHOURS / "upload_only"
    if up.exists():
        for zp in sorted(up.glob("*.zip")):
            with zipfile.ZipFile(zp) as zf:
                if zf.testzip() is not None:
                    all_errs.append(f"{zp.name}: CRC failure")
                if "world.yaml" in zf.namelist():
                    all_errs.append(f"{zp.name}: unexpectedly contains world.yaml")
                print(f"ZIP OK (no world.yaml): {zp.name} ({zp.stat().st_size} B)")

    # Negative self-tests (prove historical defects are caught)
    print("\n=== NEGATIVE SELF-TESTS ===")
    t1 = check_yaml_sexagesimal("      at: 09:30\n", "fixture.yaml")
    assert t1 and "unquoted sexagesimal" in t1[0]
    print(f"  [OK] sexagesimal caught: {t1[0]}")
    t1b = check_yaml_dates("rows:\n- - 2026-12-21 14:06\n- - '2026-12-21 14:06'\n", "fixture.yaml")
    assert len(t1b) == 1
    print(f"  [OK] unquoted date caught: {t1b[0]}")
    stale = {k: k for k in ("on_call_for", "when", "saw", "impact", "ask", "deadline")}
    t1c = check_page_text("fixture", {"brief": {"fields": stale | {"saw": "new report"}}, "instruction_md": " ".join(stale)})
    assert len(t1c) == 1
    print(f"  [OK] stale page text caught: {t1c[0]}")
    assert perfect_composite({"milestone": 20, "root": 40, "contained": 0, "fixed": 40}, 3) == 140
    print("  [OK] attempt 1 weights caught: a perfect solve summed to 140, clamped to 100")
    if cat is not None:
        t2 = check_fault(
            {"id": "flt-x", "target": "conversation-agent", "mechanism": "breaker-stuck-open", "params": {}},
            comp_kind,
            cat,
            "fixture",
        )
        t3 = check_fault(
            {"id": "flt-y", "target": "outreach-agent", "mechanism": "cleanup-deletes-pending", "params": {"every": 2}},
            comp_kind,
            cat,
            "fixture",
        )
        assert t2 and "has_driver=False" in t2[0]
        assert t3 and any("job" in e for e in t3) and any("every" in e for e in t3)
        print(f"  [OK] no-driver caught:   {t2[0]}")
        print(f"  [OK] bad params caught:  {t3}")
    else:
        print("  [SKIP] Week 1 catalog.json not found; skipped catalog self-tests")

    print(
        f"\nADMITTED UNIQUE PERSONAS: {len(admitted_personas)} -> "
        f"{sorted(admitted_personas)}"
    )
    if all_errs:
        print(f"\nERRORS ({len(all_errs)}):")
        for e in all_errs:
            print("  -", e)
        return 1
    print("\nPREFLIGHT PASSED (0 ERRORS).")
    return 0


if __name__ == "__main__":
    sys.exit(validate_repo())
