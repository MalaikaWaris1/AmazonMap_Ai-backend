# AI Mapping Module (Shopify → Amazon)

The AI module turns an imported Shopify product into an Amazon SP-API listing JSON using the fine-tuned
Qwen2.5-7B-Instruct model (QLoRA, checkpoint-150).

## 1. Architecture

The backend is Node.js and cannot run a 7B model, so the model lives in its own small Python service
(`ai_service/`) on a Google Colab GPU. The Node backend talks to it over HTTP.

```
Frontend ──► Node backend (Express + MongoDB) ──HTTP──► AI service (FastAPI on Colab) ──► Qwen2.5-7B + LoRA (Drive)
              src/routes/aiMapping.routes.js              ai_service/server.py
              src/controllers/aiMapping.controller.js     ai_service/prompt.py
              src/services/aiMappingService.js            ai_service/postprocess.py
```

## 2. Where it sits in the whole pipeline

```
Connect Shopify → Import products → Data cleaning → AI MAPPING → Review/edit → (Amazon push, later)
                  (stores rawShopifyData)             (this module)  approve
```

## 3. Request flow

```mermaid
sequenceDiagram
    participant UI as Frontend
    participant API as Node backend
    participant DB as MongoDB
    participant AI as AI service (Colab)
    UI->>API: POST /api/v1/ai-mapping/run {workspaceId}
    API->>AI: GET /health
    API->>DB: find products to map, set aiMapping.status = queued
    API-->>UI: 202 {queued: N}
    loop each product, one at a time (one GPU)
        API->>DB: status = processing
        API->>AI: POST /map {Shopify product}
        AI->>AI: build prompt, Qwen generates, parse/repair JSON, fill gaps, validate
        AI-->>API: listing + issues
        API->>DB: save aiMapping (mapped / needs_review / failed)
    end
    UI->>API: GET /status (poll for progress)
    UI->>API: GET /:productId (Shopify vs Amazon side by side)
    UI->>API: PUT /:productId (edit and approve)
```

## 4. What happens to one product (inside the AI service)

1. **Build the model input** (`prompt.py`): first variant of the Shopify product → the same JSON layout the
   model was trained on (`Shopify_Title`, `Shopify_Tags`, `Shopify_Raw_Attributes` ...).
2. **Prompt**: Qwen chat template, system = training instruction, user = that JSON (identical to training).
3. **Generate** (`model_runner.py`): greedy decoding, up to 1024 new tokens.
4. **Extract JSON** (`postprocess.py`): removes ``` fences and extra text; if the output was cut off
   (this happened in your notebook for product 100015) it closes the missing brackets.
5. **Normalise**: keeps only `productType`, `requirements`, `attributes`; wraps plain values into
   `[{"value", "marketplace_id"}]`.
6. **Fill gaps from Shopify only**: missing title, brand, colour, size or price are copied from the Shopify
   data and listed in `filledFields`. Browse node and productType are never invented.
7. **Validate**: same rules as your notebook's `schema_errors` (marketplace `ATVPDKIKX0DER`, currency `USD`,
   required attributes). Result: a list of `issues`.

## 5. Status values (`product.aiMapping.status`)

| Status | Meaning |
|---|---|
| `not_mapped` | Never run |
| `queued` / `processing` | Waiting / being mapped now |
| `mapped` | Model output parsed and passed every check |
| `needs_review` | Parsed, but `issues` is not empty. A person should fix it |
| `approved` | A person saved a listing that passes validation |
| `failed` | Model output could not be parsed, or the call errored (`error` explains) |

## 6. API (all routes need login: cookie or `Authorization: Bearer`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/v1/ai-mapping/health` | Is the Colab model reachable? |
| POST | `/api/v1/ai-mapping/run` | Body `{workspaceId, productIds?, force?}`. Returns 202, runs in background |
| GET | `/api/v1/ai-mapping/status?workspaceId=` | Counts per status + `running` |
| GET | `/api/v1/ai-mapping/list?workspaceId=&status=&search=&page=&limit=` | Table with status badges |
| GET | `/api/v1/ai-mapping/:productId` | Shopify view + generated listing + issues |
| PUT | `/api/v1/ai-mapping/:productId` | Body `{amazonListing}`: save edits, re-validate, approve if valid |

## 7. Running it

**Colab (GPU runtime):**
```python
from google.colab import drive
drive.mount('/content/drive')
!pip install -q unsloth fastapi "uvicorn[standard]" pydantic
!git clone https://github.com/MalaikaWaris1/AmazonMap_Ai-backend /content/backend
%cd /content/backend/ai_service

# one time: copy the exact training instruction and check the input keys against your data
!python selfcheck.py --jsonl /content/data/test_500.jsonl --write-instruction

import os
os.environ["AI_SERVICE_TOKEN"] = "choose-a-long-random-secret"
%run colab_launch.py
```
It prints `AI_SERVICE_URL=https://....trycloudflare.com`. Keep the cell running.

**Backend `.env`:** add `AI_SERVICE_URL`, `AI_SERVICE_TOKEN` (see `.env.example`), restart with `npm run dev`.

**Without a GPU (to test the backend):** `cd ai_service && AI_FAKE_MODEL=1 uvicorn server:app --port 8000`.

**Tests:** `cd ai_service && pip install -r requirements.txt && python -m pytest`

## 8. Known limits

- One product = its **first variant**, the same as the rest of the backend (one sku / one price per product).
- Colab free tier stops after inactivity; restart `colab_launch.py` and update `AI_SERVICE_URL`.
- Products imported before `rawShopifyData` was added to the schema have no raw Shopify data. They are mapped
  from title, category and price only and flagged `limited_source_data`. Re-import them for full quality.
- Amazon `recommended_browse_nodes` is only what the model predicts; it is never filled in automatically.
