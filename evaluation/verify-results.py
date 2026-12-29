"""Recalculate published offline synthetic timings; no model, network or real research data."""
from pathlib import Path
import json, math
from statistics import median

ROOT = Path(__file__).resolve().parent
def read(name):
    return json.loads((ROOT / (name + ".json")).read_bytes())

def summarize(rows, measure):
    result = {}
    for arm in ("baseline", "candidate"):
        samples = sorted(x for r in rows if r["arm"] == arm for x in measure(r))
        result[arm] = {"n": len(samples), "median": median(samples),
                       "p95": samples[math.ceil(len(samples)*.95)-1]}
    result["ratio"] = result["baseline"]["median"] / result["candidate"]["median"]
    return result

def main():
    out = {}
    for group, rows in read("runtime-timings").items():
        for field in ("setup", "first"):
            out[group+"."+field] = summarize(rows, lambda r: [r[field]])
        for item in rows[0]["results"]:
            key = item["key"]
            out[group+"."+key] = summarize(rows, lambda r: next(q["times"] for q in r["results"] if q["key"] == key))
    refs = read("runtime-citations")
    for n in (1, 12, 256):
        out["citations."+str(n)] = summarize([r for r in refs if r["num"] == n], lambda r: r["times"])
    for group, rows in read("runtime-process_results").items():
        assert len({r["hash"] for r in rows}) == 1, "Content fingerprints differ"
        for field in ("cli", "ms", "bytes", "rss"):
            out[group+"."+field] = summarize(rows, lambda r: r[field] if field == "cli" else [r[field]])
    expected = read("runtime-medians")
    assert set(out) == set(expected)
    for name, v in out.items():
        for arm in ("baseline", "candidate"):
            assert v[arm]["n"] == expected[name][arm]["n"], name
            for field in ("median", "p95"):
                assert math.isclose(v[arm][field], expected[name][arm][field], rel_tol=1e-12), (name, arm, field)
        assert math.isclose(v["ratio"], expected[name]["ratio"], rel_tol=1e-12), name
    print(f"Verified {len(out)} timing/size statistics and all sample counts.")

if __name__ == "__main__":
    main()
