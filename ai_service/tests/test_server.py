import os
import sys

os.environ["AI_FAKE_MODEL"] = "1"
os.environ["AI_SERVICE_TOKEN"] = "test-secret"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi.testclient import TestClient  # noqa: E402

import prompt  # noqa: E402
from server import app  # noqa: E402

HEADERS = {"x-api-key": "test-secret"}

REST_PRODUCT = {
    "id": 8123,
    "currency": "USD",
    "title": "StrideForm Men's Knit Running Shoes",
    "vendor": "StrideForm",
    "product_type": "Footwear",
    "tags": "men, running, shoes",
    "options": [{"name": "Color", "position": 1}, {"name": "Size", "position": 2}],
    "variants": [
        {"id": 1, "sku": "SF-1", "price": "96.00", "option1": "Black/White", "option2": "10"},
        {"id": 2, "sku": "SF-2", "price": "96.00", "option1": "Navy", "option2": "11"},
    ],
}


def test_health_needs_key_and_reports_ready():
    with TestClient(app) as client:
        assert client.get("/health").status_code == 401
        assert client.get("/health", headers={"x-api-key": "wrong"}).status_code == 401
        response = client.get("/health", headers=HEADERS)
        assert response.status_code == 200 and response.json()["status"] == "ok"


def test_map_returns_valid_listing():
    with TestClient(app) as client:
        response = client.post("/map", json={"product": REST_PRODUCT}, headers=HEADERS)
        assert response.status_code == 200
        body = response.json()
        assert body["parsed"] and body["valid"], body["issues"]
        attrs = body["listing"]["attributes"]
        assert attrs["item_name"][0]["value"] == REST_PRODUCT["title"]
        assert attrs["size"][0]["value"] == "10"  # first variant only
        assert body["listing"]["requirements"] == "LISTING"


def test_map_rejects_product_without_title():
    with TestClient(app) as client:
        response = client.post("/map", json={"product": {"vendor": "x"}}, headers=HEADERS)
        assert response.status_code == 422


def test_prompt_matches_training_layout():
    ctx = prompt.build_context(REST_PRODUCT)
    messages = prompt.build_messages(ctx["model_input"])
    assert [m["role"] for m in messages] == ["system", "user"]
    model_input = ctx["model_input"]
    assert model_input["Shopify_Raw_Attributes"] == {"Price": "96.00", "Color": "Black/White", "Size": "10"}
    assert "Shopify_Description" in model_input and model_input["Amazon_Browse_Node"] == 679255011
    assert model_input["Shopify_Tags"] == "men, running, shoes"
    assert ctx["needs_size"] is True


def test_default_title_option_is_ignored():
    product = {**REST_PRODUCT, "options": [{"name": "Title"}], "variants": [{"sku": "A", "price": "5", "option1": "Default Title"}]}
    ctx = prompt.build_context(product)
    assert ctx["model_input"]["Shopify_Raw_Attributes"] == {"Price": "5"}
    assert ctx["needs_size"] is False
