"""Test the model with the SAME prompt it was trained on.

Colab, inside ai_service/:   !python evaluate.py /content/drive/MyDrive/test_inputs_200.json
Without a GPU (checks the script only):  AI_FAKE_MODEL=1 python evaluate.py file.json
"""
import json
import sys
from collections import Counter

import postprocess
import prompt
from model_runner import create_runner


def load_products(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    items = data.get("products", []) if isinstance(data, dict) else data
    products = []
    for item in items:
        product = dict(item.get("shopify") or item)
        product["id"] = product.get("id") or item.get("id")
        product.setdefault("body_html", product.get("description") or "")
        price = product.get("source_price", product.get("price"))
        variants = [dict(v) for v in product.get("variants") or [] if isinstance(v, dict)] or [{}]
        if variants[0].get("price") in (None, ""):
            variants[0]["price"] = price
        product["variants"] = variants
        product["currency"] = product.get("source_currency") or product.get("currency")
        products.append(product)
    return products


def strict_json(raw):
    """True only if the raw model text is valid JSON with no repeated keys."""
    def check(pairs):
        if len({k for k, _ in pairs}) != len(pairs):
            raise ValueError("repeated key")
        return dict(pairs)
    try:
        return isinstance(json.loads(raw.strip(), object_pairs_hook=check), dict)
    except ValueError:
        return False


def main(path, limit=None):
    runner = create_runner()
    runner.load()
    counts, issues, rows = Counter(), Counter(), []
    for product in load_products(path)[:limit]:
        ctx = prompt.build_context(product)
        raw = runner.generate(prompt.build_messages(ctx["model_input"]),
                              prompt.max_new_tokens_default())
        result = postprocess.process(raw, ctx)
        listing = result["listing"] or {}
        counts["total"] += 1
        counts["raw_json_ok"] += strict_json(raw)
        counts["listing_complete"] += result["valid"]
        issues.update(result["issues"])
        rows.append({"id": product.get("id"), "title": product.get("title"),
                     "productType": listing.get("productType"),
                     "issues": result["issues"], "raw_output": raw})
        # Save after every product, so a disconnect does not lose the results.
        with open("evaluation_results.json", "w", encoding="utf-8") as f:
            json.dump(rows, f, ensure_ascii=False, indent=2)
        print(counts["total"], product.get("id"), listing.get("productType"), result["issues"])
    print(dict(counts))
    print("issues:", dict(issues))


if __name__ == "__main__":
    main(sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else None)
