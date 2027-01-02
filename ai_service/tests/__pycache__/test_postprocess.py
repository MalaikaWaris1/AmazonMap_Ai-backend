import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import postprocess as pp  # noqa: E402

MID = "ATVPDKIKX0DER"


def good_listing(**overrides):
    attrs = {
        "item_name": [{"value": "StrideForm Men's Knit Running Shoes", "marketplace_id": MID}],
        "brand": [{"value": "StrideForm", "marketplace_id": MID}],
        "color": [{"value": "Black/White", "marketplace_id": MID}],
        "size": [{"value": "10", "marketplace_id": MID}],
        "recommended_browse_nodes": [{"value": "679255011", "marketplace_id": MID}],
        "standard_price": [{"value": 96.0, "currency": "USD", "marketplace_id": MID}],
    }
    attrs.update(overrides)
    return {"productType": "SHOES", "requirements": "LISTING", "attributes": attrs}


CTX = {
    "title": "StrideForm Men's Knit Running Shoes",
    "vendor": "StrideForm",
    "price": "96.00",
    "color": "Black/White",
    "size": "10",
    "needs_size": True,
}


def test_clean_output_is_valid():
    result = pp.process(json.dumps(good_listing()), CTX)
    assert result["parsed"] and result["valid"]
    assert result["issues"] == [] and result["filled_fields"] == []
    assert result["repaired_json"] is False


def test_code_fences_and_trailing_text_are_tolerated():
    text = "```json\n" + json.dumps(good_listing()) + "\n```"
    assert pp.process(text, CTX)["valid"]
    text = json.dumps(good_listing()) + "\n\nHope this helps!"
    assert pp.process(text, CTX)["valid"]


def test_truncated_output_is_repaired():
    full = json.dumps(good_listing())
    for cut in (len(full) - 1, len(full) - 8, len(full) - 40, len(full) - 90):
        result = pp.process(full[:cut], CTX)
        assert result["parsed"], f"cut at {cut} was not repaired: {full[:cut][-40:]!r}"
        assert result["repaired_json"] is True
        assert isinstance(result["listing"]["attributes"], dict)


def test_truncated_inside_key_and_inside_string():
    full = json.dumps(good_listing())
    for fragment in ('{"productType": "SHOES", "requirements": "LIS', '{"productType": "SHOES", "attrib'):
        result = pp.process(fragment, CTX)
        assert result["parsed"], fragment


def test_missing_fields_are_filled_from_shopify_only():
    listing = good_listing()
    del listing["attributes"]["brand"]
    del listing["attributes"]["standard_price"]
    result = pp.process(json.dumps(listing), CTX)
    assert set(result["filled_fields"]) == {"brand", "standard_price"}
    price = result["listing"]["attributes"]["standard_price"][0]
    assert price["value"] == 96.0 and price["currency"] == "USD"
    assert result["listing"]["attributes"]["brand"][0]["value"] == "StrideForm"


def test_browse_node_is_never_invented():
    listing = good_listing()
    del listing["attributes"]["recommended_browse_nodes"]
    result = pp.process(json.dumps(listing), CTX)
    assert result["valid"] is False
    assert "missing_recommended_browse_nodes" in result["issues"]


def test_missing_product_type_is_flagged():
    listing = good_listing()
    del listing["productType"]
    result = pp.process(json.dumps(listing), CTX)
    assert "missing_productType" in result["issues"]


def test_plain_values_are_wrapped_and_extra_keys_dropped():
    listing = good_listing(brand="StrideForm")
    listing["variants"] = [{"x": 1}]
    listing["color"] = "dup"
    result = pp.process(json.dumps(listing), CTX)
    assert result["valid"]
    assert "brand" in result["normalized_fields"]
    assert set(result["dropped_keys"]) == {"variants", "color"}
    assert set(result["listing"]) <= {"productType", "requirements", "attributes"}


def test_wrong_marketplace_and_currency_are_flagged():
    bad = good_listing(
        standard_price=[{"value": 96.0, "currency": "EUR", "marketplace_id": "XXXX"}],
    )
    result = pp.process(json.dumps(bad), CTX)  # Shopify facts replace the wrong entry
    entry = result["listing"]["attributes"]["standard_price"][0]
    assert entry["currency"] == "USD" and entry["marketplace_id"] == MID


def test_garbage_output_is_unparseable():
    result = pp.process("I'm sorry, I cannot help with that.", CTX)
    assert result["parsed"] is False and result["issues"] == ["unparseable_json"]
    assert pp.process("", CTX)["parsed"] is False
    assert pp.process(None, CTX)["parsed"] is False


def test_list_output_uses_first_object():
    assert pp.process(json.dumps([good_listing()]), CTX)["valid"]


def test_size_required_only_when_product_has_size():
    listing = good_listing()
    del listing["attributes"]["size"]
    no_size_ctx = {**CTX, "needs_size": False, "size": None}
    assert pp.process(json.dumps(listing), no_size_ctx)["valid"]
    assert "missing_size" not in pp.process(json.dumps(listing), CTX)["issues"]  # filled from Shopify

def test_placeholder_na_is_rejected_or_replaced():
    listing = good_listing(
        color=[{"value": "N/A", "marketplace_id": MID}],
        brand=[{"value": " n/a ", "marketplace_id": MID}],
    )
    # Shopify mein real Color aur Brand hain, to fill_missing overwrite karega
    repaired = pp.process(json.dumps(listing), CTX)
    assert repaired["valid"] is True
    assert set(repaired["filled_fields"]) >= {"color", "brand"}
    assert repaired["listing"]["attributes"]["color"][0]["value"] == "Black/White"

    # Shopify mein bhi missing/N/A ho to invalid flag hoga
    empty_ctx = {**CTX, "color": "N/A", "vendor": ""}
    rejected = pp.process(json.dumps(listing), empty_ctx)
    assert rejected["valid"] is False
    assert "missing_color" in rejected["issues"]
    assert "missing_brand" in rejected["issues"]

def test_shopify_facts_beat_model_values_and_guesses_are_removed():
    listing = good_listing(color=[{"value": "Teal", "marketplace_id": MID}],
                           material=[{"value": "Leather", "marketplace_id": MID}])
    result = pp.process(json.dumps(listing), CTX)
    assert result["listing"]["attributes"]["color"][0]["value"] == "Black/White"
    assert "material" not in result["listing"]["attributes"]
    result = pp.process(json.dumps(listing), {**CTX, "color": None})
    assert "color" not in result["listing"]["attributes"] and "missing_color" in result["issues"]


def test_broken_output_still_builds_listing_from_shopify():
    raw = '{"productType": "SHOES", "brand": "x" "color": '
    result = pp.process(raw, {**CTX, "browse_node": 679255011})
    assert result["parsed"] and result["listing"]["attributes"]["brand"][0]["value"] == "StrideForm"


def test_store_category_and_known_types_decide_product_type():
    wrong = {**good_listing(), "productType": "APPAREL"}
    result = pp.process(json.dumps(wrong), {**CTX, "browse_node": 679255011})
    assert result["listing"]["productType"] == "SHOES" and result["valid"]
    odd = {**good_listing(), "productType": "MATCHA"}
    result = pp.process(json.dumps(odd), {**CTX, "browse_node": 1055398})
    assert "missing_productType" in result["issues"]


def test_price_keeps_store_currency_and_unknown_currency_is_not_assumed():
    result = pp.process(json.dumps(good_listing()), {**CTX, "currency": "PKR"})
    assert result["listing"]["attributes"]["standard_price"][0]["currency"] == "PKR"
    assert "bad_currency" in result["issues"]
    result = pp.process(json.dumps(good_listing()), {**CTX, "currency": None})
    assert "missing_standard_price" in result["issues"]
