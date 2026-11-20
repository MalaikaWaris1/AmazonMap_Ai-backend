"""Builds the exact prompt the fine-tuned Qwen model was trained on.

Training (see the fine-tuning notebook, cell "to_chat_text") used the Qwen chat template with:
    system    = dataset["instruction"]
    user      = dataset["input"]      (a JSON string describing the Shopify product)
    assistant = dataset["output"]     (the Amazon SP-API listing JSON)

At inference time the prompt MUST be built the same way, otherwise output quality drops.

Two things here come from the training dataset and can only be confirmed against a real row:
    1. the instruction text  -> read from instruction.txt (written by selfcheck.py), see load_instruction()
    2. the input key names   -> KEY_MAP below (verified by selfcheck.py)

Run `python selfcheck.py --jsonl <train/test jsonl> --write-instruction` once to lock both in.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

log = logging.getLogger("ai_service.prompt")

HERE = Path(__file__).resolve().parent
INSTRUCTION_FILE = HERE / "instruction.txt"

# Fallback only. Replace it by running selfcheck.py --write-instruction (copies the real training text).
DEFAULT_INSTRUCTION = (
    "Convert the Shopify product data into an Amazon SP-API listing JSON "
    "with productType, requirements and attributes. Return only valid JSON."
)

# Logical field -> key name used in the training "input" JSON.
# Only Shopify_Raw_Attributes and Shopify_Tags are confirmed from the notebook; verify the rest with selfcheck.py.
KEY_MAP = {
    "title": "Shopify_Title",
    "vendor": "Shopify_Vendor",
    "product_type": "Shopify_Product_Type",
    "tags": "Shopify_Tags",
    "price": "Shopify_Price",
    "sku": "Shopify_SKU",
    "raw_attributes": "Shopify_Raw_Attributes",
}

_PLACEHOLDER_OPTION_VALUES = {"default title", ""}


def load_instruction() -> str:
    """The system prompt. instruction.txt (copied from the training data) wins over the fallback."""
    if INSTRUCTION_FILE.exists():
        text = INSTRUCTION_FILE.read_text(encoding="utf-8").strip()
        if text:
            return text
    log.warning(
        "instruction.txt not found - using the fallback instruction. "
        "Run selfcheck.py --write-instruction so inference matches training."
    )
    return DEFAULT_INSTRUCTION


def _tags_to_string(tags: Any) -> str:
    if tags is None:
        return ""
    if isinstance(tags, str):
        return tags.strip()
    if isinstance(tags, (list, tuple)):
        return ", ".join(str(t).strip() for t in tags if str(t).strip())
    return str(tags)


def _first_variant(product: dict) -> dict:
    variants = product.get("variants") or []
    return variants[0] if variants and isinstance(variants[0], dict) else {}


def raw_attributes(product: dict) -> dict:
    """{'Color': 'Black', 'Size': '10'} built from the product options and the first variant."""
    variant = _first_variant(product)
    out: dict[str, str] = {}
    for index, option in enumerate(product.get("options") or [], start=1):
        if not isinstance(option, dict):
            continue
        name = str(option.get("name") or "").strip()
        value = variant.get(f"option{index}")
        if not name or value is None:
            continue
        value = str(value).strip()
        if value.lower() in _PLACEHOLDER_OPTION_VALUES:
            continue
        out[name] = value
    return out


def build_context(product: dict) -> dict:
    """Everything the service needs from one Shopify product: the model input plus plain facts for validation."""
    variant = _first_variant(product)
    attrs = raw_attributes(product)
    lowered = {k.lower(): v for k, v in attrs.items()}

    price = variant.get("price")
    model_input = {
        KEY_MAP["title"]: product.get("title") or "",
        KEY_MAP["vendor"]: product.get("vendor") or "",
        KEY_MAP["product_type"]: product.get("product_type") or "",
        KEY_MAP["tags"]: _tags_to_string(product.get("tags")),
        KEY_MAP["price"]: price if price is not None else "",
        KEY_MAP["sku"]: variant.get("sku") or "",
        KEY_MAP["raw_attributes"]: attrs,
    }
    return {
        "model_input": model_input,
        "title": (product.get("title") or "").strip(),
        "vendor": (product.get("vendor") or "").strip(),
        "price": price,
        "color": lowered.get("color") or lowered.get("colour"),
        "size": lowered.get("size"),
        "needs_size": "size" in lowered,
    }


def serialize_input(model_input: dict) -> str:
    return json.dumps(model_input, ensure_ascii=False)


def build_messages(model_input: dict) -> list[dict]:
    return [
        {"role": "system", "content": load_instruction()},
        {"role": "user", "content": serialize_input(model_input)},
    ]


def max_new_tokens_default() -> int:
    return int(os.getenv("AI_MAX_NEW_TOKENS", "1024"))
