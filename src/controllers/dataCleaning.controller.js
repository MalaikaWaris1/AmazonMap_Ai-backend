// import { Product } from "../models/Product.js";
// import { DataCleaningAudit } from "../models/DataCleaningAudit.js";
// import { asyncHandler } from "../utils/asyncHandler.js";
// import { cleanSingleProduct } from "../services/dataCleaningService.js";

// // 1. DATA HEALTH INITIALIZATION & PRE-PROCESSING ACTION
// export const executeDataCleaningPipeline = asyncHandler(async (req, res) => {
//     const { workspaceId } = req.body;

//     if (!workspaceId) {
//         return res.status(400).json({ error: "Workspace ID validation parameter is required." });
//     }

//     // Find and assess import inventory
//     const products = await Product.find({ workspaceId });
//     if (products.length === 0) {
//         return res.status(404).json({ error: "No products found to analyze and clean." });
//     }

//     let missingCount = 0;
//     let normalizedCount = 0;
//     let skusReconciledCount = 0;

//     // Track active SKUs inside the system to resolve overlap
//     const skuRecords = new Set();
//     products.forEach(p => {
//         const skuVal = p.originalData?.sku || p.sku;
//         if (skuVal && skuVal !== "N/A") skuRecords.add(skuVal);
//     });

//     const duplicateSkusList = new Set(); // Detect system overlap
//     const seen = new Set();
//     products.forEach(p => {
//         const checkSku = p.originalData?.sku || p.sku;
//         if (checkSku) {
//             if (seen.has(checkSku)) {
//                 duplicateSkusList.add(checkSku);
//             }
//             seen.add(checkSku);
//         }
//     });

//     const bulkUpdateOperations = [];

//     for (let product of products) {
//         // Raw evaluation
//         const evaluationPayload = {
//             title: product.originalData?.title || product.title,
//             sku: product.originalData?.sku || product.sku,
//             description: product.originalData?.description || product.description,
//             price: product.originalData?.price || product.price,
//             vendor: product.originalData?.brand || product.brand || "",
//             product_type: product.originalData?.category || product.category || "",
//             imageUrl: product.originalData?.imageUrl || product.imageUrl || "",
//             inventory: product.originalData?.inventoryCount || product.inventoryCount || 0
//         };

//         const result = cleanSingleProduct(evaluationPayload, duplicateSkusList);

//         if (result.cleaningBadge === "Missing Value Detected") missingCount++;
//         if (result.cleaningBadge === "Normalized") normalizedCount++;
//         if (result.cleaningSummary.reconciliationStatus === "Reconciled & Formatted" || result.originalData.sku === "") {
//             skusReconciledCount++;
//         }

//         bulkUpdateOperations.push({
//             updateOne: {
//                 filter: { _id: product._id },
//                 update: {
//                     $set: {
//                         originalData: result.originalData,
//                         cleanedData: result.cleanedData,
//                         cleaningBadge: result.cleaningBadge,
//                         cleaningSummary: result.cleaningSummary
//                     }
//                 }
//             }
//         });
//     }

//     if (bulkUpdateOperations.length > 0) {
//         await Product.bulkWrite(bulkUpdateOperations);
//     }

//     // Save final stats percentage mappings
//     const totalCount = products.length;
//     const auditStats = await DataCleaningAudit.findOneAndUpdate(
//         { workspaceId },
//         {
//             totalProducts: totalCount,
//             missingValuesCount: missingCount,
//             missingValuesPercent: parseFloat(((missingCount / totalCount) * 100).toFixed(1)),
//             formattingNormalizedCount: normalizedCount,
//             formattingNormalizedPercent: parseFloat(((normalizedCount / totalCount) * 100).toFixed(1)),
//             skusReconciledCount,
//             skusReconciledPercent: parseFloat(((skusReconciledCount / totalCount) * 100).toFixed(1))
//         },
//         { upsert: true, new: true }
//     );

//     res.status(200).json({
//         message: "Data Health validation process complete. Database fully normalized.",
//         auditStats
//     });
// });

// // 2. FETCH WORKSPACE METRICS (Aggregates UI graph data & percentages)
// export const getHealthAuditMetrics = asyncHandler(async (req, res) => {
//     const { workspaceId } = req.query;

//     const audit = await DataCleaningAudit.findOne({ workspaceId });
//     if (!audit) {
//         return res.status(200).json({
//             totalProducts: 0,
//             missingValuesCount: 0,
//             missingValuesPercent: 0,
//             formattingNormalizedCount: 0,
//             formattingNormalizedPercent: 0,
//             skusReconciledCount: 0,
//             skusReconciledPercent: 0
//         });
//     }

//     res.status(200).json(audit);
// });

// // 3. FETCH SINGLE PRODUCT COMPARISON DATA (Compare raw side-by-side with preview update edits)
// export const compareProductDetail = asyncHandler(async (req, res) => {
//     const { productId } = req.params;

//     const product = await Product.findById(productId);
//     if (!product) {
//         return res.status(404).json({ error: "Inventory element mapping record not identified." });
//     }

//     res.status(200).json({
//         id: product._id,
//         badgeStatus: product.cleaningBadge,
//         summary: product.cleaningSummary,
//         rawView: product.originalData,
//         cleanedView: product.cleanedData
//     });
// });

// // 4. BULK FETCH TABLE LIST (Filtered items showing statuses)
// export const fetchInspectedProductsList = asyncHandler(async (req, res) => {
//     const { workspaceId, status, search, page = 1, limit = 10 } = req.query;

//     const filter = { workspaceId };
//     if (status) filter.cleaningBadge = status; // Badge Filters (Unchanged, Missing Value Detected, Normalized)
//     if (search) {
//         filter.$or = [
//             { "originalData.title": { $regex: search, $options: "i" } },
//             { "originalData.sku": { $regex: search, $options: "i" } }
//         ];
//     }

//     const skipped = (page - 1) * limit;
//     const total = await Product.countDocuments(filter);
//     const products = await Product.find(filter)
//         .skip(skipped)
//         .limit(parseInt(limit, 10));

//     res.status(200).json({
//         total,
//         page: parseInt(page, 10),
//         totalPages: Math.ceil(total / limit),
//         products
//     });
// });

// // 5. UPDATE AND EDIT Cleaned Values (Direct Manual adjustment overlay on frontend compare window)
// export const saveSingleCleanedProduct = asyncHandler(async (req, res) => {
//     const { productId } = req.params;
//     const { cleanedData } = req.body; // updated single title, price, brand inputs etc.

//     const product = await Product.findById(productId);
//     if (!product) {
//         return res.status(404).json({ error: "Product mapping entry not found to modify." });
//     }

//     product.cleanedData = { ...product.cleanedData, ...cleanedData };
//     // evaluate override to mark badge standard "Normalized" or keep historical logs
//     product.cleaningBadge = "Normalized";
//     await product.save();

//     res.status(200).json({
//         message: "Manually customized edit processed & audit log updated.",
//         product
//     });
// });

import { Product } from "../models/Product.js";
import { DataCleaningAudit } from "../models/DataCleaningAudit.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { cleanSingleProduct } from "../services/dataCleaningService.js";

// Helper: Recalculate & update DataCleaningAudit metrics in MongoDB
async function recalculateWorkspaceAudit(workspaceId) {
    const products = await Product.find({ workspaceId });
    const totalCount = products.length;

    if (totalCount === 0) {
        return await DataCleaningAudit.findOneAndUpdate(
            { workspaceId },
            {
                totalProducts: 0,
                missingValuesCount: 0,
                missingValuesPercent: 0,
                formattingNormalizedCount: 0,
                formattingNormalizedPercent: 0,
                skusReconciledCount: 0,
                skusReconciledPercent: 0
            },
            { upsert: true, new: true }
        );
    }

    let missingCount = 0;
    let normalizedCount = 0;
    let skusReconciledCount = 0;

    for (const p of products) {
        if (p.cleaningBadge === "Missing Value Detected") missingCount++;
        if (p.cleaningBadge === "Normalized") normalizedCount++;
        if (
            p.cleaningSummary?.reconciliationStatus === "Reconciled & Formatted" ||
            !p.originalData?.sku ||
            p.originalData?.sku === "N/A"
        ) {
            skusReconciledCount++;
        }
    }

    return await DataCleaningAudit.findOneAndUpdate(
        { workspaceId },
        {
            totalProducts: totalCount,
            missingValuesCount: missingCount,
            missingValuesPercent: parseFloat(((missingCount / totalCount) * 100).toFixed(1)),
            formattingNormalizedCount: normalizedCount,
            formattingNormalizedPercent: parseFloat(((normalizedCount / totalCount) * 100).toFixed(1)),
            skusReconciledCount,
            skusReconciledPercent: parseFloat(((skusReconciledCount / totalCount) * 100).toFixed(1))
        },
        { upsert: true, new: true }
    );
}

// 1. DATA HEALTH INITIALIZATION & PRE-PROCESSING ACTION
export const executeDataCleaningPipeline = asyncHandler(async (req, res) => {
    const { workspaceId } = req.body;

    if (!workspaceId) {
        return res.status(400).json({ error: "Workspace ID validation parameter is required." });
    }

    const products = await Product.find({ workspaceId });
    if (products.length === 0) {
        return res.status(404).json({ error: "No products found to analyze and clean." });
    }

    // Detect real duplicate SKUs (ignore empty or "N/A")
    const duplicateSkusList = new Set();
    const seen = new Set();
    products.forEach((p) => {
        const checkSku = (
            p.originalData?.sku ||
            p.sku ||
            p.rawShopifyData?.variants?.[0]?.sku ||
            ""
        ).trim();

        if (checkSku && checkSku !== "N/A") {
            if (seen.has(checkSku)) {
                duplicateSkusList.add(checkSku);
            }
            seen.add(checkSku);
        }
    });

    const bulkUpdateOperations = [];

    for (const product of products) {
        const raw = product.rawShopifyData || {};
        const primaryVariant = raw.variants?.[0] || {};

        // Merge top-level GraphQL fields + deep REST rawShopifyData
        const evaluationPayload = {
            title: product.originalData?.title || raw.title || product.title || "",
            sku: product.originalData?.sku || product.sku || primaryVariant.sku || "",
            description: product.originalData?.description || raw.body_html || "",
            price: product.originalData?.price ?? product.price ?? primaryVariant.price ?? 0,
            vendor: product.originalData?.brand || raw.vendor || "",
            product_type: product.originalData?.category || raw.product_type || product.category || "",
            imageUrl:
                product.originalData?.imageUrl ||
                product.imageUrl ||
                raw.image?.src ||
                raw.images?.[0]?.src ||
                "",
            inventory:
                product.originalData?.inventoryCount ??
                product.inventory ??
                primaryVariant.inventory_quantity ??
                0,
            tags: raw.tags || "",
            weight: primaryVariant.weight ?? null,
            weight_unit: primaryVariant.weight_unit || "kg"
        };

        const result = cleanSingleProduct(evaluationPayload, duplicateSkusList);

        bulkUpdateOperations.push({
            updateOne: {
                filter: { _id: product._id },
                update: {
                    $set: {
                        originalData: result.originalData,
                        cleanedData: result.cleanedData,
                        cleaningBadge: result.cleaningBadge,
                        cleaningSummary: result.cleaningSummary
                    }
                }
            }
        });
    }

    if (bulkUpdateOperations.length > 0) {
        await Product.bulkWrite(bulkUpdateOperations);
    }

    const auditStats = await recalculateWorkspaceAudit(workspaceId);

    res.status(200).json({
        message: "Data Health validation process complete. Database fully normalized.",
        auditStats
    });
});

// 2. FETCH WORKSPACE METRICS
export const getHealthAuditMetrics = asyncHandler(async (req, res) => {
    const { workspaceId } = req.query;

    const audit = await DataCleaningAudit.findOne({ workspaceId });
    if (!audit) {
        return res.status(200).json({
            totalProducts: 0,
            missingValuesCount: 0,
            missingValuesPercent: 0,
            formattingNormalizedCount: 0,
            formattingNormalizedPercent: 0,
            skusReconciledCount: 0,
            skusReconciledPercent: 0
        });
    }

    res.status(200).json(audit);
});

// 3. FETCH SINGLE PRODUCT COMPARISON DATA
export const compareProductDetail = asyncHandler(async (req, res) => {
    const { productId } = req.params;

    const product = await Product.findById(productId);
    if (!product) {
        return res.status(404).json({ error: "Inventory element mapping record not identified." });
    }

    res.status(200).json({
        id: product._id,
        badgeStatus: product.cleaningBadge,
        summary: product.cleaningSummary,
        rawView: product.originalData,
        cleanedView: product.cleanedData
    });
});

// 4. BULK FETCH TABLE LIST
export const fetchInspectedProductsList = asyncHandler(async (req, res) => {
    const { workspaceId, status, search, page = 1, limit = 10 } = req.query;

    const filter = { workspaceId };
    if (status) filter.cleaningBadge = status;
    if (search) {
        filter.$or = [
            { "originalData.title": { $regex: search, $options: "i" } },
            { "cleanedData.title": { $regex: search, $options: "i" } },
            { "originalData.sku": { $regex: search, $options: "i" } },
            { "cleanedData.sku": { $regex: search, $options: "i" } }
        ];
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.max(1, parseInt(limit, 10) || 10);
    const skipped = (pageNum - 1) * limitNum;

    const total = await Product.countDocuments(filter);
    const products = await Product.find(filter)
        .sort({ createdAt: -1 })
        .skip(skipped)
        .limit(limitNum);

    res.status(200).json({
        total,
        page: pageNum,
        totalPages: Math.max(1, Math.ceil(total / limitNum)),
        products
    });
});

// 5. UPDATE AND EDIT Cleaned Values
export const saveSingleCleanedProduct = asyncHandler(async (req, res) => {
    const { productId } = req.params;
    const { cleanedData } = req.body;

    const product = await Product.findById(productId);
    if (!product) {
        return res.status(404).json({ error: "Product mapping entry not found to modify." });
    }

    product.cleanedData = { ...product.cleanedData, ...cleanedData };
    if (cleanedData.title) product.title = cleanedData.title;
    if (cleanedData.sku) product.sku = cleanedData.sku;
    if (cleanedData.price !== undefined) product.price = cleanedData.price;

    product.cleaningBadge = "Normalized";
    if (product.cleaningSummary) {
        product.cleaningSummary = {
            ...product.cleaningSummary,
            missingFields: []
        };
    }

    await product.save();

    // Recalculate KPI metrics immediately after manual fix
    const auditStats = await recalculateWorkspaceAudit(product.workspaceId);

    res.status(200).json({
        message: "Manually customized edit processed & audit log updated.",
        product,
        auditStats
    });
});