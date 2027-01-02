"""Turns the model's raw text into a checked Amazon SP-API listing.

Steps: extract JSON (repairing truncated output) -> normalise shape -> fill gaps from Shopify facts -> validate.
Nothing here calls the model, so it is fully unit-testable without a GPU.
"""
from __future__ import annotations

import json
import re
from typing import Any

MARKETPLACE_ID = "ATVPDKIKX0DER"  # Amazon.com (US), the marketplace used in the training data
CURRENCY = "USD"
VALID_REQUIREMENTS = {"LISTING", "LISTING_PRODUCT_ONLY", "LISTING_OFFER_ONLY"}
LISTING_KEYS = ("productType", "requirements", "attributes")
REQUIRED_ATTRIBUTES = ["item_name", "brand", "color", "recommended_browse_nodes", "standard_price"]
CATEGORY_TYPES = {679255011: "SHOES", 7141123011: "APPAREL"}
# productType values present in train.jsonl. Verify against Amazon's Product Type Definitions.
KNOWN_TYPES = set("""AIR_FRYER AIR_PURIFIER APPAREL BLENDER BLUETOOTH_SPEAKER CLOTHES_DRYER COFFEE_MAKER
DISHWASHER ELECTRIC_GRIDDLE ELECTRIC_KETTLE ELECTRONIC_DEVICE FOOD_PROCESSOR HAND_MIXER HOME_APPLIANCE
ICE_MAKER INKJET_PRINTER JUICER LAPTOP LASER_PRINTER MECHANICAL_KEYBOARD MICROWAVE_OVEN MIRRORLESS_CAMERA
PERSONAL_BLENDER PORTABLE_SSD POWER_BANK PRESSURE_COOKER PROJECTOR RICE_COOKER ROBOT_VACUUM SHOES
SMARTPHONE SMARTWATCH SMART_DISPLAY STAND_MIXER STEAM_MOP TABLET TOASTER TOWER_FAN WASHING_MACHINE
WEBCAM WIRELESS_EARBUDS""".split())
_PLACEHOLDER_VALUES = {"", "n/a", "none", "null"}

_FENCE_START = re.compile(r"^```(?:json)?\s*", re.IGNORECASE)
_FENCE_END = re.compile(r"\s*```\s*$")


def _is_missing_value(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, str):
        return value.strip().lower() in _PLACEHOLDER_VALUES
    return False


# --------------------------------------------------------------------------- #
# 1. Extract JSON
# --------------------------------------------------------------------------- #
def _scan(text: str):
    """Walk the text once. Returns (open_brackets, inside_string, dangling_escape, comma_positions)."""
    stack: list[str] = []
    in_string = False
    escaped = False
    commas: list[int] = []
    for i, ch in enumerate(text):
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch in "{[":
            stack.append("}" if ch == "{" else "]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()
        elif ch == ",":
            commas.append(i)
    return stack, in_string, escaped, commas


def _close(text: str) -> str:
    """Add the quote/brackets a cut-off JSON text is missing."""
    stack, in_string, escaped, _ = _scan(text)
    out = text
    if in_string:
        if escaped:
            out = out[:-1]
        out += '"'
    out = re.sub(r"[,\s]+$", "", out)
    if out.endswith(":"):
        out += " null"
    return out + "".join(reversed(stack))


def _repair_candidates(text: str):
    """Yield possible repairs: close as-is, then cut back to earlier commas and close."""
    yield _close(text)
    _, _, _, commas = _scan(text)
    for position in reversed(commas[-25:]):
        yield _close(text[:position])


def extract_json(text: str | None) -> tuple[Any, bool]:
    """Returns (object or None, repaired). A list of objects is reduced to its first object."""
    if not text:
        return None, False
    cleaned = _FENCE_END.sub("", _FENCE_START.sub("", text.strip())).strip()

    def as_dict(value):
        if isinstance(value, dict):
            return value
        if isinstance(value, list) and value and isinstance(value[0], dict):
            return value[0]
        return None

    try:
        found = as_dict(json.loads(cleaned))
        if found is not None:
            return found, False
    except json.JSONDecodeError:
        pass

    start = cleaned.find("{")
    if start == -1:
        return None, False
    body = cleaned[start:]

    try:
        value, _ = json.JSONDecoder().raw_decode(body)
        found = as_dict(value)
        if found is not None:
            return found, False
    except json.JSONDecodeError:
        pass

    for candidate in _repair_candidates(body):
        try:
            found = as_dict(json.loads(candidate))
        except json.JSONDecodeError:
            continue
        if found is not None:
            return found, True
    return None, False


# --------------------------------------------------------------------------- #
# 2. Normalise the shape
# --------------------------------------------------------------------------- #
def normalize_listing(obj: dict) -> tuple[dict, list[str], list[str]]:
    """Keep only the keys Amazon's putListingsItem accepts and make every attribute a list of value objects.

    Returns (listing, normalized_attribute_names, dropped_top_level_keys).
    """
    dropped = [key for key in obj if key not in LISTING_KEYS]
    listing = {key: obj[key] for key in LISTING_KEYS if key in obj}
    normalized: list[str] = []

    attributes = listing.get("attributes")
    if isinstance(attributes, dict):
        fixed: dict[str, list] = {}
        for name, value in attributes.items():
            items = value if isinstance(value, list) else [value]
            entries = []
            changed = not isinstance(value, list)
            for item in items:
                if isinstance(item, dict):
                    entries.append(item)
                else:
                    entries.append({"value": item, "marketplace_id": MARKETPLACE_ID})
                    changed = True
            if changed:
                normalized.append(name)
            fixed[name] = entries
        listing["attributes"] = fixed
    return listing, normalized, dropped


# --------------------------------------------------------------------------- #
# 3. Fill gaps from Shopify facts (never invents anything the Shopify data does not contain)
# --------------------------------------------------------------------------- #
def _has_attribute(listing: dict, name: str) -> bool:
    entries = (listing.get("attributes") or {}).get(name)
    return (
        isinstance(entries, list)
        and bool(entries)
        and isinstance(entries[0], dict)
        and not _is_missing_value(entries[0].get("value"))
    )


def fill_missing(listing: dict, ctx: dict) -> list[str]:
    filled: list[str] = []
    if not isinstance(listing.get("attributes"), dict):
        listing["attributes"] = {}
        filled.append("attributes")
    attributes = listing["attributes"]

    if not listing.get("requirements"):
        listing["requirements"] = "LISTING"
        filled.append("requirements")

    def fix(name: str, value: Any, **extra):
        """Use the Shopify value. A model value with no Shopify source is removed."""
        if _is_missing_value(value):
            attributes.pop(name, None)
            return
        if _has_attribute(listing, name) and str(attributes[name][0]["value"]) == str(value):
            return
        attributes[name] = [{"value": value, "marketplace_id": MARKETPLACE_ID, **extra}]
        filled.append(name)

    try:
        price = round(float(ctx.get("price")), 2)
    except (TypeError, ValueError):
        price = None
    if _has_attribute(listing, "standard_price"):
        try:
            attributes["standard_price"][0]["value"] = float(attributes["standard_price"][0]["value"])
        except (TypeError, ValueError):
            pass

    fix("item_name", ctx.get("title"))
    fix("brand", ctx.get("vendor"))
    fix("color", ctx.get("color"))
    fix("size", ctx.get("size"))
    # Never label a price with a currency we were not given.
    currency = ctx.get("currency", CURRENCY)
    if _has_attribute(listing, "standard_price"):
        entry = attributes["standard_price"][0]
        if entry.get("currency") != currency or entry.get("marketplace_id") != MARKETPLACE_ID:
            attributes.pop("standard_price")
    fix("standard_price", price if currency else None, currency=currency)
    if "browse_node" in ctx:
        fix("recommended_browse_nodes", str(ctx["browse_node"]) if ctx["browse_node"] else None)
    if ctx.get("description"):
        fix("product_description", ctx["description"])
    return filled


# --------------------------------------------------------------------------- #
# 4. Validate
# --------------------------------------------------------------------------- #
def validate_listing(listing: Any, needs_size: bool = False) -> list[str]:
    """Same rules as the notebook's schema_errors(). Empty list = valid."""
    if not isinstance(listing, dict):
        return ["listing_not_object"]
    issues: list[str] = []
    if not isinstance(listing.get("productType"), str) or _is_missing_value(listing.get("productType")):
        issues.append("missing_productType")
    if listing.get("requirements") not in VALID_REQUIREMENTS:
        issues.append("bad_requirements")
    attributes = listing.get("attributes")
    if not isinstance(attributes, dict):
        return issues + ["missing_attributes"]

    required = list(REQUIRED_ATTRIBUTES) + (["size"] if needs_size else [])
    for name in required:
        entries = attributes.get(name)
        if not isinstance(entries, list) or not entries or not isinstance(entries[0], dict):
            issues.append(f"missing_{name}")
            continue
        entry = entries[0]
        if _is_missing_value(entry.get("value")):
            issues.append(f"missing_{name}")
            continue
        if entry.get("marketplace_id") != MARKETPLACE_ID:
            issues.append(f"bad_marketplace_{name}")
        if name == "standard_price":
            try:
                float(entry.get("value"))
            except (TypeError, ValueError):
                issues.append("price_not_numeric")
            if entry.get("currency") != CURRENCY:
                issues.append("bad_currency")
        elif name == "recommended_browse_nodes":
            if not isinstance(entry.get("value"), (str, int)):
                issues.append("browse_node_bad_type")
        elif not isinstance(entry.get("value"), str):
            issues.append(f"value_not_string_{name}")
    return issues


# --------------------------------------------------------------------------- #
# Full pipeline
# --------------------------------------------------------------------------- #
def process(raw_text: str | None, ctx: dict, raw_limit: int = 4000) -> dict:
    parsed, repaired = extract_json(raw_text)
    base = {
        "raw_output": (raw_text or "")[:raw_limit],
        "repaired_json": repaired,
    }
    broken = False
    if parsed is None:
        # Everything except productType comes from Shopify, so broken output is still usable.
        found = re.search(r'"productType"\s*:\s*"([A-Z_]+)"', raw_text or "")
        if found:
            parsed, broken = {"productType": found.group(1)}, True
    if parsed is None:
        return {
            **base,
            "parsed": False,
            "valid": False,
            "listing": None,
            "issues": ["unparseable_json"],
            "filled_fields": [],
            "normalized_fields": [],
            "dropped_keys": [],
        }

    listing, normalized, dropped = normalize_listing(parsed)
    if isinstance(listing.get("attributes"), dict):
        known = set(REQUIRED_ATTRIBUTES) | {"size", "product_description"}
        dropped += [k for k in listing["attributes"] if k not in known]
        listing["attributes"] = {k: v for k, v in listing["attributes"].items() if k in known}
    filled = fill_missing(listing, ctx)
    # Clothing and footwear: the store category decides. Other types must be a known one.
    forced = CATEGORY_TYPES.get(ctx.get("browse_node"))
    if forced:
        if listing.get("productType") != forced:
            listing["productType"] = forced
            filled.append("productType")
    elif "browse_node" in ctx and listing.get("productType") not in KNOWN_TYPES:
        listing.pop("productType", None)
    issues = validate_listing(listing, needs_size=bool(ctx.get("needs_size")))
    if broken:
        issues.append("model_output_broken")
    return {
        **base,
        "parsed": True,
        "valid": not issues,
        "listing": listing,
        "issues": issues,
        "filled_fields": filled,
        "normalized_fields": normalized,
        "dropped_keys": dropped,
    }