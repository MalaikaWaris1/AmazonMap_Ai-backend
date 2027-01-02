/**
 * AI MAPPING SERVICE
 * Talks to the Python AI service (ai_service/, running the fine-tuned Qwen model on Google Colab).
 * Builds the Shopify payload, calls POST /map, and turns the reply into the `aiMapping` object stored on a Product.
 */

const PLACEHOLDER_BRAND = "Standard Vendor/Generic"; // set by dataCleaningService when vendor is empty - not a real fact
const VALID_REQUIREMENTS = ["LISTING", "LISTING_PRODUCT_ONLY", "LISTING_OFFER_ONLY"];
const MARKETPLACE_ID = "ATVPDKIKX0DER";

export class AiServiceUnavailableError extends Error {
    constructor(message) {
        super(message);
        this.name = "AiServiceUnavailableError";
    }
}

const baseUrl = () => (process.env.AI_SERVICE_URL || "").replace(/\/+$/, "");
const timeoutMs = () => parseInt(process.env.AI_REQUEST_TIMEOUT_MS || "180000", 10);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const request = async (path, { method = "GET", body, timeout = timeoutMs() } = {}) => {
    if (!baseUrl()) {
        throw new AiServiceUnavailableError("AI_SERVICE_URL is not set in the backend .env file.");
    }

    const headers = {
        "Content-Type": "application/json",
        "ngrok-skip-browser-warning": "true"
    };
    if (process.env.AI_SERVICE_TOKEN) headers["x-api-key"] = process.env.AI_SERVICE_TOKEN;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);

    let response;
    try {
        response = await fetch(`${baseUrl()}${path}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: controller.signal
        });
    } catch (error) {
        const reason = error.name === "AbortError" ? "timed out" : error.cause?.code || error.message;
        throw new AiServiceUnavailableError(`AI service is not reachable (${reason}).`);
    } finally {
        clearTimeout(timer);
    }

    // Colab tunnel down / model still loading
    if ([502, 503, 504, 530].includes(response.status)) {
        throw new AiServiceUnavailableError(`AI service is not available (HTTP ${response.status}).`);
    }

    const text = await response.text();
    let data = null;
    try {
        data = text ? JSON.parse(text) : null;
    } catch {
        data = null;
    }

    if (response.status === 401) {
        throw new Error("AI service rejected the API key. Check AI_SERVICE_TOKEN in .env.");
    }
    if (!response.ok) {
        throw new Error(data?.detail ? `AI service error: ${JSON.stringify(data.detail)}` : `AI service error (HTTP ${response.status})`);
    }
    if (data === null) {
        // A 200 that is not JSON usually means the tunnel returned an HTML page, not our service.
        throw new AiServiceUnavailableError("AI service returned a non-JSON reply. Check AI_SERVICE_URL.");
    }
    return data;
};

export const checkAiHealth = () => request("/health", { timeout: 15000 });

/**
 * Shopify payload sent to the model. Uses the saved full Shopify product when it exists; cleaned values
 * (title, sku, price) from the data cleaning step are layered on top. Only the first variant is sent,
 * matching how the rest of the backend treats a product (one sku / one price).
 */
export const buildShopifyPayload = (product) => {
    const raw = product.rawShopifyData;
    const cleaned = product.cleanedData || {};
    const hasRaw = raw && typeof raw === "object" && raw.title;

    const base = hasRaw
        ? {
            id: raw.id,
            title: raw.title,
            vendor: raw.vendor || "",
            product_type: raw.product_type || product.category || "",
            tags: raw.tags || "",
            body_html: raw.body_html || "",
            currency: raw.currency || null,
            options: Array.isArray(raw.options) ? raw.options : [],
            variants: Array.isArray(raw.variants) ? raw.variants.slice(0, 1) : []
        }
        : {
            id: product.shopifyProductId,
            title: product.title,
            vendor: "",
            product_type: product.category || "",
            tags: "",
            options: [],
            variants: [{ sku: product.sku || "", price: String(product.price ?? "") }]
        };

    const variant = { ...(base.variants[0] || {}) };
    if (cleaned.title) base.title = cleaned.title;
    if (cleaned.sku) variant.sku = cleaned.sku;
    if (cleaned.price > 0) variant.price = String(cleaned.price);
    if (cleaned.brand && cleaned.brand !== PLACEHOLDER_BRAND && !base.vendor) base.vendor = cleaned.brand;
    base.variants = [variant];

    return { payload: base, sourceQuality: hasRaw ? "full" : "limited" };
};

const statusFor = (result) => {
    if (!result.parsed) return "failed";
    return result.valid ? "mapped" : "needs_review";
};

/** Maps one Product document. Returns the object to store in product.aiMapping. */
export const mapProduct = async (product) => {
    const { payload, sourceQuality } = buildShopifyPayload(product);

    let result;
    try {
        result = await request("/map", { method: "POST", body: { product: payload } });
    } catch (error) {
        if (!(error instanceof AiServiceUnavailableError)) throw error;
        await sleep(2000); // one retry: Colab tunnels drop for a moment now and then
        result = await request("/map", { method: "POST", body: { product: payload } });
    }

    const issues = [...(result.issues || [])];
    if (sourceQuality === "limited") issues.push("limited_source_data");

    const aiMapping = {
        status: statusFor(result),
        amazonListing: result.listing || null,
        issues,
        filledFields: result.filled_fields || [],
        repairedJson: Boolean(result.repaired_json),
        sourceQuality,
        model: result.model || "",
        error: result.parsed ? null : "Model output was not valid JSON.",
        durationMs: result.duration_ms || 0,
        generatedAt: new Date()
    };
    // Keep the raw text only when parsing failed, so it can be inspected.
    if (!result.parsed) aiMapping.rawOutput = result.raw_output || "";
    return aiMapping;
};

/** Same rules as ai_service/postprocess.py validate_listing, used when a person edits a listing by hand. */
export const validateListing = (listing, needsSize = false) => {
    if (!listing || typeof listing !== "object" || Array.isArray(listing)) return ["listing_not_object"];

    const issues = [];
    if (typeof listing.productType !== "string" || !listing.productType) issues.push("missing_productType");
    if (!VALID_REQUIREMENTS.includes(listing.requirements)) issues.push("bad_requirements");

    const attributes = listing.attributes;
    if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) {
        return [...issues, "missing_attributes"];
    }

    const required = ["item_name", "brand", "color", "recommended_browse_nodes", "standard_price"];
    if (needsSize) required.push("size");

    for (const name of required) {
        const entry = Array.isArray(attributes[name]) ? attributes[name][0] : null;
        if (!entry || typeof entry !== "object" || entry.value === undefined || entry.value === null || entry.value === "") {
            issues.push(`missing_${name}`);
            continue;
        }
        if (entry.marketplace_id !== MARKETPLACE_ID) issues.push(`bad_marketplace_${name}`);
        if (name === "standard_price") {
            if (Number.isNaN(parseFloat(entry.value))) issues.push("price_not_numeric");
            if (entry.currency !== "USD") issues.push("bad_currency");
        }
    }
    return issues;
};