#!/usr/bin/env python3
"""Tables for the agent review trial from results/ledger.jsonl, results/<model>/*.findings.json and adjudication.json."""
import json
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
KD = {574: ["KD-1"], 575: ["KD-2"], 186: ["KD-3"], 337: ["KD-4a", "KD-4b"], 343: ["KD-5"], 401: ["KD-6"], 296: ["KD-8"]}
NDEF = sum(len(v) for v in KD.values())  # KD-7 withdrawn
adj = {k: v for k, v in json.loads((HERE / "adjudication.json").read_text()).items() if not k.startswith("_")}
rows = [json.loads(l) for l in (HERE / "results" / "ledger.jsonl").read_text().splitlines() if l.strip()]
rows = [r for r in rows if r["pr"] != 0]
for model in ("sonnet", "opus"):
    rs = [r for r in rows if r["model"] == model]
    hits, cls = set(), defaultdict(int)
    nfind = 0
    for r in rs:
        f = HERE / "results" / model / f"pr-{r['pr']}.findings.json"
        n = len(json.loads(f.read_text())["findings"]) if f.exists() else 0
        nfind += n
        for i in range(1, n + 1):
            c = adj.get(f"{r['pr']}/{model}/{i}")
            if c is None:
                cls["unadjudicated"] += 1
            elif c.startswith("H:"):
                hits.add(c[2:]); cls["H"] += 1
            else:
                cls[c] += 1
    dr = [r for r in rs if r["class"] == "defect"]
    cr = [r for r in rs if r["class"] == "control"]
    def tot(k, xs): return sum(x.get(k) or 0 for x in xs)
    print(f"== {model}: {len(rs)} runs ({len(dr)} defect, {len(cr)} control), findings {nfind}")
    print(f"   hits {len(hits)} of {NDEF}: {sorted(hits)}  recall {len(hits)/NDEF:.2f}")
    print(f"   classes {dict(cls)}; precision (hit+valid)/all {(cls['H']+cls['V'])/nfind:.2f}; false+unverifiable rate {(cls['U']+cls['F'])/nfind:.2f}")
    print(f"   cost ${tot('cost_usd', rs):.2f} total; per PR mean ${tot('cost_usd', rs)/len(rs):.3f}, max ${max(r['cost_usd'] for r in rs):.3f}")
    print(f"   wall mean {tot('wall_s', rs)/len(rs):.0f}s, max {max(r['wall_s'] for r in rs):.0f}s")
    print(f"   tokens per PR mean: out {tot('output_tokens', rs)/len(rs):.0f}, cache read {tot('cache_read', rs)/len(rs):.0f}, cache create {tot('cache_create', rs)/len(rs):.0f}")
    print(f"   failures {sum(1 for r in rs if r['status'] != 'ok')}")
