// import { Product } from "../models/Product.js";
// import { AmazonStore } from "../models/AmazonStore.js";
// import { AmazonListing } from "../models/AmazonListing.js";
// import { asyncHandler } from "../utils/asyncHandler.js";
// import { RuleEngine, DEFAULT_RULES_DIR } from "../services/ruleEngine/engine.js";
// import { RuleSetRegistry } from "../services/ruleEngine/ruleset.js";
// import { RuleSetError } from "../services/ruleEngine/errors.js";

// const RULES_DIR = process.env.RULES_DIR || DEFAULT_RULES_DIR;

// // Helper: Extract flat candidate fields from Eman's AI Mapping + Cleaned Shopify Product
// const extractFlatCandidateFromProduct = (product) => {
//     const aiListing = product.aiMapping?.amazonListing || {};
//     const attrs = aiListing.attributes || {};
//     const cleaned = product.cleanedData || {};
//     const original = product.originalData || {};

//     const readAttr = (key) => {
//         if (Array.isArray(attrs[key]) && attrs[key][0]?.value !== undefined) {
//             return attrs[key][0].value;
//         }
//         return undefined;
//     };

//     const rawPrice = readAttr("standard_price") ?? cleaned.price ?? product.price ?? 0;

//     return {
//         item_name: readAttr("item_name") || cleaned.title || product.title || "",
//         brand: readAttr("brand") || (cleaned.brand !== "Standard Vendor/Generic" ? cleaned.brand : "") || "",
//         product_description: readAttr("product_description") || cleaned.description || original.description || "",
//         bullet_point: Array.isArray(attrs.bullet_point)
//             ? attrs.bullet_point.map((b) => b.value).filter(Boolean)
//             : [],
//         standard_price: {
//             value: rawPrice,
//             currency: attrs.standard_price?.[0]?.currency || "USD",
//         },
//         quantity: cleaned.inventoryCount ?? product.inventory ?? 0,
//         main_image_url: cleaned.imageUrl || product.imageUrl || "",
//         condition_type: readAttr("condition_type") || "new_new",
//         department: readAttr("department") || readAttr("department_name") || "",
//         color: readAttr("color") || "",
//         size: readAttr("size") || "",
//         material_type: readAttr("material") || readAttr("material_type") || "",
//         external_product_id: readAttr("externally_assigned_product_identifier") || "",
//         country_of_origin: readAttr("country_of_origin") || "",
//     };
// };

// // 1. GET ACTIVE & AVAILABLE RULESETS (Eman's endpoint)
// export const getRuleSets = asyncHandler(async (req, res) => {
//     try {
//         const registry = new RuleSetRegistry(RULES_DIR);
//         res.status(200).json({
//             active_version: registry.activeVersion(),
//             available_versions: registry.availableVersions(),
//         });
//     } catch (e) {
//         res.status(500).json({ error: e.message });
//     }
// });

// // 2. TRANSFORM SINGLE JSON OBJECT (Eman's standalone preview/test endpoint)
// export const transformSinglePayload = asyncHandler(async (req, res) => {
//     try {
//         const version = req.query.version || req.body?.rule_set_version || null;
//         const engine = RuleEngine.fromRegistry(RULES_DIR, version);
//         const mapping = req.body?.mapping ?? req.body;

//         if (!mapping || typeof mapping !== "object") {
//             return res.status(400).json({ error: "Request body must contain a mapping object." });
//         }

//         res.status(200).json(engine.transform(mapping).toDict());
//     } catch (e) {
//         res.status(e instanceof RuleSetError ? 400 : 500).json({ error: e.message });
//     }
// });

// // 3. TRANSFORM BATCH JSON ARRAY (Eman's batch endpoint)
// export const transformBatchPayloads = asyncHandler(async (req, res) => {
//     try {
//         if (!Array.isArray(req.body?.mappings)) {
//             return res.status(400).json({ error: "Request body must contain 'mappings' as an array." });
//         }
//         const version = req.query.version || req.body.rule_set_version || null;
//         const engine = RuleEngine.fromRegistry(RULES_DIR, version);
//         const results = engine.transformMany(req.body.mappings);

//         res.status(200).json({
//             results: results.map((r) => r.toDict()),
//             summary: {
//                 products: results.length,
//                 changes: results.reduce((n, r) => n + r.changes.length, 0),
//                 warnings: results.reduce((n, r) => n + r.warnings.length, 0),
//                 rule_set: { name: engine.ruleSet.name, version: engine.ruleSet.version },
//             },
//         });
//     } catch (e) {
//         res.status(e instanceof RuleSetError ? 400 : 500).json({ error: e.message });
//     }
// });

// // 4. WORKSPACE PIPELINE BRIDGE: AI Mapping + Rule Engine -> AmazonListing (TRANSFORMED)
// export const runWorkspaceRuleTransformation = asyncHandler(async (req, res) => {
//     const { workspaceId, productIds, ruleSetVersion = null } = req.body;

//     if (!workspaceId) {
//         return res.status(400).json({ error: "Workspace ID is required." });
//     }

//     const amazonStore = await AmazonStore.findOne({ workspaceId, isActive: true });
//     if (!amazonStore) {
//         return res.status(404).json({ error: "Connected Amazon Sandbox Store not found for this workspace." });
//     }

//     const filter = { workspaceId };
//     if (Array.isArray(productIds) && productIds.length > 0) {
//         filter._id = { $in: productIds };
//     }

//     const products = await Product.find(filter);
//     if (products.length === 0) {
//         return res.status(404).json({ error: "No products found in workspace to transform." });
//     }

//     const engine = RuleEngine.fromRegistry(RULES_DIR, ruleSetVersion);
//     const transformedSummaries = [];

//     for (const product of products) {
//         // Step A: Combine AI Mapping + Cleaned Shopify Data
//         const rawCandidate = extractFlatCandidateFromProduct(product);

//         // Step B: Run Eman's Deterministic Rule Engine
//         const ruleResult = engine.transform(rawCandidate);
//         const d = ruleResult.data;

//         // Step C: Normalize into AmazonListing candidatePayload for Validation (4.7) & Seller Review (4.8)
//         const priceObj = typeof d.standard_price === "object" && d.standard_price !== null
//             ? d.standard_price
//             : { value: Number(d.standard_price || 0), currency: "USD" };

//         const candidatePayload = {
//             ...d,
//             standard_price: priceObj.value,
//             currency: priceObj.currency || "USD",
//             bullet_points: Array.isArray(d.bullet_point) ? d.bullet_point : [],
//             department_name: d.department || d.department_name || "",
//         };
//         delete candidatePayload.bullet_point;

//         const productType = (
//             product.aiMapping?.amazonListing?.productType ||
//             product.cleanedData?.category ||
//             product.category ||
//             "DEFAULT"
//         ).toUpperCase();

//         const sku = product.cleanedData?.sku || product.sku || `SKU-${product._id.toString().slice(-6)}`;

//         // Upsert AmazonListing in TRANSFORMED state (Pre-condition for Validation Module)
//         const listing = await AmazonListing.findOneAndUpdate(
//             { workspaceId, productId: product._id },
//             {
//                 workspaceId,
//                 productId: product._id,
//                 amazonStoreId: amazonStore._id,
//                 marketplaceId: amazonStore.marketplaceId,
//                 sku,
//                 productType,
//                 candidatePayload,
//                 status: "TRANSFORMED",
//                 canApprove: false,
//             },
//             { upsert: true, new: true }
//         );

//         transformedSummaries.push({
//             listingId: listing._id,
//             productId: product._id,
//             sku: listing.sku,
//             productType: listing.productType,
//             status: listing.status,
//             changesApplied: ruleResult.changes.length,
//             warnings: ruleResult.warnings,
//         });
//     }

//     res.status(200).json({
//         message: "Rule-based transformation complete. Candidate listings created in TRANSFORMED state.",
//         ruleSet: { name: engine.ruleSet.name, version: engine.ruleSet.version },
//         totalProcessed: transformedSummaries.length,
//         listings: transformedSummaries,
//     });
// });


import { Product } from "../models/Product.js";
import { AmazonStore } from "../models/AmazonStore.js";
import { AmazonListing } from "../models/AmazonListing.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { RuleEngine, DEFAULT_RULES_DIR } from "../services/ruleEngine/engine.js";
import { RuleSetRegistry } from "../services/ruleEngine/ruleset.js";
import { RuleSetError } from "../services/ruleEngine/errors.js";

const RULES_DIR = process.env.RULES_DIR || DEFAULT_RULES_DIR;

// Attribute catalog for unresolved/missing fields that merchant can fill out
const MERCHANT_COMPLETABLE_FIELDS = [
    {
        field: "brand",
        label: "Brand Name",
        question: "What is the official brand name for this product?",
        placeholder: "e.g., Sony, Nike, Generic",
        inputType: "text",
        required: true,
    },
    {
        field: "external_product_id",
        label: "Barcode (UPC / EAN / GTIN)",
        question: "Enter the 12-digit UPC or 13-digit EAN barcode (or type EXEMPT if approved):",
        placeholder: "e.g., 012345678905",
        inputType: "text",
        required: true,
    },
    {
        field: "color",
        label: "Color",
        question: "What is the primary color of this item?",
        placeholder: "e.g., Matte Black, Navy Blue",
        inputType: "text",
        required: false,
    },
    {
        field: "size",
        label: "Size",
        question: "What is the product size or capacity?",
        placeholder: "e.g., Large, 500ml, One Size",
        inputType: "text",
        required: false,
    },
    {
        field: "material_type",
        label: "Material",
        question: "What primary material is this product made of?",
        placeholder: "e.g., Cotton, Stainless Steel, ABS Plastic",
        inputType: "text",
        required: false,
    },
    {
        field: "department_name",
        label: "Target Department / Audience",
        question: "Who is the intended department/audience for this item?",
        placeholder: "e.g., Unisex Adult, Men, Women, Electronics",
        inputType: "text",
        required: false,
    },
    {
        field: "country_of_origin",
        label: "Country of Origin",
        question: "In which country was this product manufactured?",
        placeholder: "e.g., China, United States, Pakistan",
        inputType: "text",
        required: true,
    },
    {
        field: "bullet_points",
        label: "Key Product Bullet Points",
        question: "Add at least 1–3 key highlights/features for the Amazon listing:",
        placeholder: "Enter bullet points (one per line)",
        inputType: "bullets",
        required: true,
    },
];

// Helper: Identify fields that AI Mapping + Rule Engine could not populate
const detectMissingFields = (candidatePayload = {}) => {
    return MERCHANT_COMPLETABLE_FIELDS.filter((meta) => {
        const val = candidatePayload[meta.field];
        if (Array.isArray(val)) return val.length === 0;
        if (typeof val === "number") return Number.isNaN(val) || val <= 0;
        return !val || String(val).trim() === "";
    });
};

// Helper: Extract flat candidate fields from AI Mapping + Cleaned Shopify Product
const extractFlatCandidateFromProduct = (product) => {
    const aiListing = product.aiMapping?.amazonListing || {};
    const attrs = aiListing.attributes || {};
    const cleaned = product.cleanedData || {};
    const original = product.originalData || {};

    const readAttr = (key) => {
        if (Array.isArray(attrs[key]) && attrs[key][0]?.value !== undefined) {
            return attrs[key][0].value;
        }
        if (attrs[key] !== undefined && !Array.isArray(attrs[key])) {
            return attrs[key];
        }
        return undefined;
    };

    const rawPrice = readAttr("standard_price") ?? cleaned.price ?? product.price ?? 0;

    return {
        item_name: readAttr("item_name") || cleaned.title || product.title || "",
        brand:
            readAttr("brand") ||
            (cleaned.brand && cleaned.brand !== "Standard Vendor/Generic" ? cleaned.brand : "") ||
            "",
        product_description:
            readAttr("product_description") || cleaned.description || original.description || "",
        bullet_point: Array.isArray(attrs.bullet_point)
            ? attrs.bullet_point.map((b) => (typeof b === "object" ? b.value : b)).filter(Boolean)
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
        external_product_id:
            readAttr("externally_assigned_product_identifier") ||
            readAttr("external_product_id") ||
            "",
        country_of_origin: readAttr("country_of_origin") || "",
    };
};

// Helper: Normalize engine output into AmazonListing candidatePayload shape
const normalizeToCandidatePayload = (transformedData) => {
    const priceObj =
        typeof transformedData.standard_price === "object" && transformedData.standard_price !== null
            ? transformedData.standard_price
            : { value: Number(transformedData.standard_price || 0), currency: "USD" };

    const candidatePayload = {
        ...transformedData,
        standard_price: priceObj.value,
        currency: priceObj.currency || "USD",
        bullet_points: Array.isArray(transformedData.bullet_point)
            ? transformedData.bullet_point
            : Array.isArray(transformedData.bullet_points)
            ? transformedData.bullet_points
            : [],
        department_name: transformedData.department || transformedData.department_name || "",
    };
    delete candidatePayload.bullet_point;
    return candidatePayload;
};

// 1. GET ACTIVE & AVAILABLE RULESETS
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

// 2. TRANSFORM SINGLE JSON OBJECT (Standalone preview/test endpoint)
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

// 3. TRANSFORM BATCH JSON ARRAY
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

        // Step B: Run Deterministic Rule Engine
        const ruleResult = engine.transform(rawCandidate);
        const candidatePayload = normalizeToCandidatePayload(ruleResult.data);
        const missingFields = detectMissingFields(candidatePayload);

        const productType = (
            product.aiMapping?.amazonListing?.productType ||
            product.cleanedData?.category ||
            product.category ||
            "DEFAULT"
        ).toUpperCase();

        const sku = product.cleanedData?.sku || product.sku || `SKU-${product._id.toString().slice(-6)}`;

        // Upsert AmazonListing in TRANSFORMED state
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
            candidatePayload: listing.candidatePayload,
            missingFields,
            changesApplied: ruleResult.changes.length,
            changes: ruleResult.changes,
            warnings: ruleResult.warnings,
        });
    }

    res.status(200).json({
        message: "Rule-based transformation complete. Review any unresolved fields before validation.",
        ruleSet: { name: engine.ruleSet.name, version: engine.ruleSet.version },
        totalProcessed: transformedSummaries.length,
        listings: transformedSummaries,
    });
});

// 5. MERCHANT COMPLETION: Fill Unresolved Fields & Re-Apply Deterministic Rules
export const completeUnresolvedFields = asyncHandler(async (req, res) => {
    const { listingId } = req.params;
    const { answers = {}, ruleSetVersion = null } = req.body;

    if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
        return res.status(400).json({ error: "Request body must contain an 'answers' object." });
    }

    const listing = await AmazonListing.findById(listingId);
    if (!listing) {
        return res.status(404).json({ error: "Transformed Amazon listing not found." });
    }

    // Merge merchant-filled values into existing candidatePayload
    const existing = listing.candidatePayload || {};
    const mergedRaw = {
        ...existing,
        ...answers,
        standard_price: {
            value: answers.standard_price ?? existing.standard_price ?? 0,
            currency: answers.currency || existing.currency || "USD",
        },
        bullet_point: Array.isArray(answers.bullet_points)
            ? answers.bullet_points.map((b) => String(b).trim()).filter(Boolean)
            : existing.bullet_points || [],
        department: answers.department_name ?? answers.department ?? existing.department_name ?? "",
    };

    // Re-run deterministic rule engine so merchant inputs also get formatted/normalized
    const engine = RuleEngine.fromRegistry(RULES_DIR, ruleSetVersion);
    const ruleResult = engine.transform(mergedRaw);
    const updatedCandidatePayload = normalizeToCandidatePayload(ruleResult.data);
    const remainingMissing = detectMissingFields(updatedCandidatePayload);

    listing.candidatePayload = updatedCandidatePayload;
    listing.status = "TRANSFORMED";
    listing.canApprove = false;
    await listing.save();

    res.status(200).json({
        message: "Merchant attributes saved and normalized via rule engine.",
        listingId: listing._id,
        sku: listing.sku,
        status: listing.status,
        candidatePayload: listing.candidatePayload,
        missingFields: remainingMissing,
        changesApplied: ruleResult.changes.length,
        changes: ruleResult.changes,
        warnings: ruleResult.warnings,
    });
});