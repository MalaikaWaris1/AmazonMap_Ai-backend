import { Product } from "../models/Product.js";
import { AmazonStore } from "../models/AmazonStore.js";
import { AmazonListing } from "../models/AmazonListing.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { RuleEngine, DEFAULT_RULES_DIR } from "../services/ruleEngine/engine.js";
import { RuleSetRegistry } from "../services/ruleEngine/ruleset.js";
import { RuleSetError } from "../services/ruleEngine/errors.js";

const RULES_DIR = process.env.RULES_DIR || DEFAULT_RULES_DIR;

// Helper: Extract flat candidate fields from Eman's AI Mapping + Cleaned Shopify Product
const extractFlatCandidateFromProduct = (product) => {
    const aiListing = product.aiMapping?.amazonListing || {};
    const attrs = aiListing.attributes || {};
    const cleaned = product.cleanedData || {};
    const original = product.originalData || {};

    const readAttr = (key) => {
        if (Array.isArray(attrs[key]) && attrs[key][0]?.value !== undefined) {
            return attrs[key][0].value;
        }
        return undefined;
    };

    const rawPrice = readAttr("standard_price") ?? cleaned.price ?? product.price ?? 0;

    return {
        item_name: readAttr("item_name") || cleaned.title || product.title || "",
        brand: readAttr("brand") || (cleaned.brand !== "Standard Vendor/Generic" ? cleaned.brand : "") || "",
        product_description: readAttr("product_description") || cleaned.description || original.description || "",
        bullet_point: Array.isArray(attrs.bullet_point)
            ? attrs.bullet_point.map((b) => b.value).filter(Boolean)
            : [],
        standard_price: {
            value: rawPrice,
            currency: attrs.standard_price?.[0]?.currency || "USD",
        },
        quantity: cleaned.inventoryCount ?? product.inventory ?? 0,
        main_image_url: cleaned.imageUrl || product.imageUrl || "",
        condition_type: readAttr("condition_type") || "new_new",
        department: readAttr("department") || readAttr("department_name") || "",
        color: readAttr("color") || "",
        size: readAttr("size") || "",
        material_type: readAttr("material") || readAttr("material_type") || "",
        external_product_id: readAttr("externally_assigned_product_identifier") || "",
        country_of_origin: readAttr("country_of_origin") || "",
    };
};

// 1. GET ACTIVE & AVAILABLE RULESETS (Eman's endpoint)
export const getRuleSets = asyncHandler(async (req, res) => {
    try {
        const registry = new RuleSetRegistry(RULES_DIR);
        res.status(200).json({
            active_version: registry.activeVersion(),
            available_versions: registry.availableVersions(),
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// 2. TRANSFORM SINGLE JSON OBJECT (Eman's standalone preview/test endpoint)
export const transformSinglePayload = asyncHandler(async (req, res) => {
    try {
        const version = req.query.version || req.body?.rule_set_version || null;
        const engine = RuleEngine.fromRegistry(RULES_DIR, version);
        const mapping = req.body?.mapping ?? req.body;

        if (!mapping || typeof mapping !== "object") {
            return res.status(400).json({ error: "Request body must contain a mapping object." });
        }

        res.status(200).json(engine.transform(mapping).toDict());
    } catch (e) {
        res.status(e instanceof RuleSetError ? 400 : 500).json({ error: e.message });
    }
});

// 3. TRANSFORM BATCH JSON ARRAY (Eman's batch endpoint)
export const transformBatchPayloads = asyncHandler(async (req, res) => {
    try {
        if (!Array.isArray(req.body?.mappings)) {
            return res.status(400).json({ error: "Request body must contain 'mappings' as an array." });
        }
        const version = req.query.version || req.body.rule_set_version || null;
        const engine = RuleEngine.fromRegistry(RULES_DIR, version);
        const results = engine.transformMany(req.body.mappings);

        res.status(200).json({
            results: results.map((r) => r.toDict()),
            summary: {
                products: results.length,
                changes: results.reduce((n, r) => n + r.changes.length, 0),
                warnings: results.reduce((n, r) => n + r.warnings.length, 0),
                rule_set: { name: engine.ruleSet.name, version: engine.ruleSet.version },
            },
        });
    } catch (e) {
        res.status(e instanceof RuleSetError ? 400 : 500).json({ error: e.message });
    }
});

// 4. WORKSPACE PIPELINE BRIDGE: AI Mapping + Rule Engine -> AmazonListing (TRANSFORMED)
export const runWorkspaceRuleTransformation = asyncHandler(async (req, res) => {
    const { workspaceId, productIds, ruleSetVersion = null } = req.body;

    if (!workspaceId) {
        return res.status(400).json({ error: "Workspace ID is required." });
    }

    const amazonStore = await AmazonStore.findOne({ workspaceId, isActive: true });
    if (!amazonStore) {
        return res.status(404).json({ error: "Connected Amazon Sandbox Store not found for this workspace." });
    }

    const filter = { workspaceId };
    if (Array.isArray(productIds) && productIds.length > 0) {
        filter._id = { $in: productIds };
    }

    const products = await Product.find(filter);
    if (products.length === 0) {
        return res.status(404).json({ error: "No products found in workspace to transform." });
    }

    const engine = RuleEngine.fromRegistry(RULES_DIR, ruleSetVersion);
    const transformedSummaries = [];

    for (const product of products) {
        // Step A: Combine AI Mapping + Cleaned Shopify Data
        const rawCandidate = extractFlatCandidateFromProduct(product);

        // Step B: Run Eman's Deterministic Rule Engine
        const ruleResult = engine.transform(rawCandidate);
        const d = ruleResult.data;

        // Step C: Normalize into AmazonListing candidatePayload for Validation (4.7) & Seller Review (4.8)
        const priceObj = typeof d.standard_price === "object" && d.standard_price !== null
            ? d.standard_price
            : { value: Number(d.standard_price || 0), currency: "USD" };

        const candidatePayload = {
            ...d,
            standard_price: priceObj.value,
            currency: priceObj.currency || "USD",
            bullet_points: Array.isArray(d.bullet_point) ? d.bullet_point : [],
            department_name: d.department || d.department_name || "",
        };
        delete candidatePayload.bullet_point;

        const productType = (
            product.aiMapping?.amazonListing?.productType ||
            product.cleanedData?.category ||
            product.category ||
            "DEFAULT"
        ).toUpperCase();

        const sku = product.cleanedData?.sku || product.sku || `SKU-${product._id.toString().slice(-6)}`;

        // Upsert AmazonListing in TRANSFORMED state (Pre-condition for Validation Module)
        const listing = await AmazonListing.findOneAndUpdate(
            { workspaceId, productId: product._id },
            {
                workspaceId,
                productId: product._id,
                amazonStoreId: amazonStore._id,
                marketplaceId: amazonStore.marketplaceId,
                sku,
                productType,
                candidatePayload,
                status: "TRANSFORMED",
                canApprove: false,
            },
            { upsert: true, new: true }
        );

        transformedSummaries.push({
            listingId: listing._id,
            productId: product._id,
            sku: listing.sku,
            productType: listing.productType,
            status: listing.status,
            changesApplied: ruleResult.changes.length,
            warnings: ruleResult.warnings,
        });
    }

    res.status(200).json({
        message: "Rule-based transformation complete. Candidate listings created in TRANSFORMED state.",
        ruleSet: { name: engine.ruleSet.name, version: engine.ruleSet.version },
        totalProcessed: transformedSummaries.length,
        listings: transformedSummaries,
    });
});