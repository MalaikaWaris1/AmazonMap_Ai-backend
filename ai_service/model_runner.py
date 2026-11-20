"""Loads the fine-tuned Qwen2.5-7B (QLoRA, checkpoint on Google Drive) and generates text.

Loading code mirrors the notebook's working inference cell (Unsloth, 4-bit, for_inference).
`unsloth` must be imported before `transformers`, so every heavy import happens inside load().
"""
from __future__ import annotations

import json
import logging
import os
import threading
import time

log = logging.getLogger("ai_service.model")

DEFAULT_CHECKPOINT = "/content/drive/MyDrive/qwen_fyp_training_v2/checkpoints/checkpoint-150"


class ModelRunner:
    name = "qwen2.5-7b-instruct-qlora"

    def __init__(self, checkpoint_path: str | None = None, max_seq_length: int = 4096):
        self.checkpoint_path = checkpoint_path or os.getenv("CHECKPOINT_PATH", DEFAULT_CHECKPOINT)
        self.max_seq_length = max_seq_length
        self.model = None
        self.tokenizer = None
        self._lock = threading.Lock()  # one GPU: generate one product at a time

    @property
    def loaded(self) -> bool:
        return self.model is not None

    def load(self) -> None:
        if not os.path.exists(self.checkpoint_path):
            raise FileNotFoundError(
                f"Checkpoint not found: {self.checkpoint_path}. "
                "Mount Google Drive in Colab and check CHECKPOINT_PATH."
            )
        from unsloth import FastLanguageModel  # noqa: must come before transformers

        log.info("Loading checkpoint %s ...", self.checkpoint_path)
        started = time.time()
        self.model, self.tokenizer = FastLanguageModel.from_pretrained(
            model_name=self.checkpoint_path,
            max_seq_length=self.max_seq_length,
            load_in_4bit=True,
        )
        FastLanguageModel.for_inference(self.model)
        log.info("Model ready in %.0fs", time.time() - started)

    def generate(self, messages: list[dict], max_new_tokens: int = 1024) -> str:
        import torch

        prompt = self.tokenizer.apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True
        )
        inputs = self.tokenizer(
            prompt, return_tensors="pt", truncation=True, max_length=self.max_seq_length
        )
        inputs = {key: value.to(self.model.device) for key, value in inputs.items()}

        with self._lock, torch.no_grad():
            outputs = self.model.generate(
                **inputs,
                max_new_tokens=max_new_tokens,
                do_sample=False,
                use_cache=True,
                pad_token_id=self.tokenizer.eos_token_id,
            )
        new_tokens = outputs[0][inputs["input_ids"].shape[1]:]
        return self.tokenizer.decode(new_tokens, skip_special_tokens=True)


class FakeRunner:
    """Stand-in used for tests and for running the backend without a GPU (AI_FAKE_MODEL=1).

    It answers in the same SP-API shape as the real model, built from the input JSON.
    """

    name = "fake-model"
    checkpoint_path = "fake"
    loaded = True

    def load(self) -> None:
        return None

    def generate(self, messages: list[dict], max_new_tokens: int = 1024) -> str:
        data = json.loads(messages[-1]["content"])
        attrs = data.get("Shopify_Raw_Attributes") or {}
        mid = "ATVPDKIKX0DER"
        attributes = {
            "item_name": [{"value": data.get("Shopify_Title", ""), "marketplace_id": mid}],
            "brand": [{"value": data.get("Shopify_Vendor", ""), "marketplace_id": mid}],
            "color": [{"value": attrs.get("Color", "N/A"), "marketplace_id": mid}],
            "recommended_browse_nodes": [{"value": 679255011, "marketplace_id": mid}],
            "standard_price": [{"value": float(data.get("Shopify_Price") or 0), "currency": "USD", "marketplace_id": mid}],
        }
        if "Size" in attrs:
            attributes["size"] = [{"value": attrs["Size"], "marketplace_id": mid}]
        return json.dumps(
            {"productType": "SHOES", "requirements": "LISTING", "attributes": attributes},
            ensure_ascii=False,
        )


def create_runner():
    if os.getenv("AI_FAKE_MODEL") == "1":
        return FakeRunner()
    return ModelRunner()
