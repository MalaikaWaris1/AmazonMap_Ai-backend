"""Checks that prompt.py matches the real training data, and locks in the training instruction.

    python selfcheck.py --jsonl /content/data/test_500.jsonl --write-instruction

It reads one row of your train/test .jsonl ({"instruction", "input", "output"}), then:
  * writes the exact instruction text to instruction.txt (used as the system prompt)
  * compares the input keys in your data with the keys prompt.py builds, and says what differs
  * checks whether the input JSON string is serialised the way prompt.py serialises it
"""
from __future__ import annotations

import argparse
import json
import sys

import prompt

SAMPLE_PRODUCT = {
    "title": "Sample Running Shoe",
    "vendor": "SampleBrand",
    "product_type": "Footwear",
    "tags": "men, shoes",
    "options": [{"name": "Color"}, {"name": "Size"}],
    "variants": [{"sku": "S-1", "price": "10.00", "option1": "Black", "option2": "10"}],
}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--jsonl", required=True, help="train/test .jsonl with instruction/input/output")
    parser.add_argument("--row", type=int, default=0, help="which row to inspect (default 0)")
    parser.add_argument("--write-instruction", action="store_true", help="save the row's instruction to instruction.txt")
    args = parser.parse_args()

    rows = []
    with open(args.jsonl, encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if line:
                rows.append(json.loads(line))
    if not rows:
        print("No rows found in the file.")
        return 1
    row = rows[min(args.row, len(rows) - 1)]

    instruction = row.get("instruction", "")
    print("=== Training instruction ===")
    print(instruction)

    if args.write_instruction:
        prompt.INSTRUCTION_FILE.write_text(instruction.strip() + "\n", encoding="utf-8")
        print(f"\n[ok] wrote {prompt.INSTRUCTION_FILE}")

    raw_input = row["input"]
    data = json.loads(raw_input) if isinstance(raw_input, str) else raw_input

    print("\n=== Input keys in your training data ===")
    print(sorted(data.keys()))

    built = prompt.build_context(SAMPLE_PRODUCT)["model_input"]
    real_keys, built_keys = set(data.keys()), set(built.keys())
    print("\n=== Keys prompt.py builds ===")
    print(sorted(built_keys))

    missing, extra = sorted(real_keys - built_keys), sorted(built_keys - real_keys)
    ok = True
    if missing:
        ok = False
        print(f"\n[DIFF] in your data but NOT built by prompt.py: {missing}")
    if extra:
        ok = False
        print(f"[DIFF] built by prompt.py but NOT in your data:  {extra}")
        print("       -> edit KEY_MAP in prompt.py (or remove the extra key).")

    if isinstance(raw_input, str):
        same = json.dumps(data, ensure_ascii=False) == raw_input
        print(f"\nInput string serialised like prompt.py does: {same}")
        if not same:
            ok = False
            print("[DIFF] your data uses different JSON spacing/escaping; change serialize_input() in prompt.py.")
            print("       your row  :", raw_input[:160])
            print("       prompt.py :", json.dumps(data, ensure_ascii=False)[:160])

    print("\n=== Gold output keys ===")
    out = row.get("output")
    out = json.loads(out) if isinstance(out, str) else out
    print(sorted(out.keys()) if isinstance(out, dict) else type(out))

    print("\nRESULT:", "prompt.py matches the training data." if ok else "fix the [DIFF] items above, then re-run.")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
