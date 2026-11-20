import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as aiService from "../services/aiMappingService.js";

// Workspaces whose mapping job is running right now. One GPU, so only one job per workspace at a time.
const activeWorkspaces = new Set();

const isValidId = (value) => typeof value === "string" && mongoose.isValidObjectId(value);

const NOT_RUNNING_STATUSES = ["queued", "processing"];
const DONE_STATUSES = ["mapped", "approved"];

// Background worker: maps the queued products one by one and saves each result as soon as it is ready.
// The caller reserves the workspace in activeWorkspaces; this function releases it when the job ends.
const processQueue = async (workspaceId, productIds) => {
    try {
        for (let index = 0; index < productIds.length; index += 1) {
            const id = productIds[index];
            const product = await Product.findById(id).lean();
            if (!product) continue;

            await Product.updateOne(
                { _id: id },
                { $set: { "aiMapping.status": "processing", "aiMapping.error": null } }
            );

            try {
                const aiMapping = await aiService.mapProduct(product);
                await Product.updateOne({ _id: id }, { $set: { aiMapping } });
            } catch (error) {
                if (error instanceof aiService.AiServiceUnavailableError) {
                    // Service went away: put this product and everything after it back, then stop the job.
                    await Product.updateMany(
                        { _id: { $in: productIds.slice(index) } },
                        { $set: { "aiMapping.status": "not_mapped", "aiMapping.error": error.message } }
                    );
                    console.error("AI mapping stopped:", error.message);
                    return;
                }
                console.error(`AI mapping failed for product ${id}:`, error.message);
                await Product.updateOne(
                    { _id: id },
                    {
                        $set: {
                            "aiMapping.status": "failed",
                            "aiMapping.error": String(error.message).slice(0, 500),
                            "aiMapping.generatedAt": new Date()
                        }
                    }
                );
            }
        }
    } catch (error) {
        console.error("AI mapping worker crashed:", error);
    } finally {
        activeWorkspaces.delete(workspaceId);
    }
};

// 1. CHECK THE AI SERVICE (Colab model server) IS REACHABLE
export const getAiServiceHealth = asyncHandler(async (req, res) => {
    try {
        const health = await aiService.checkAiHealth();
        res.status(200).json({ connected: true, ...health });
    } catch (error) {
        res.status(503).json({ connected: false, error: error.message });
    }
});

// 2. START MAPPING (returns immediately, mapping continues in the background)
export const runAiMapping = asyncHandler(async (req, res) => {
    const { workspaceId, productIds, force = false } = req.body;

    if (!isValidId(workspaceId)) {
        return res.status(400).json({ error: "A valid workspaceId is required." });
    }
    if (productIds !== undefined && (!Array.isArray(productIds) || !productIds.every(isValidId))) {
        return res.status(400).json({ error: "productIds must be an array of valid product ids." });
    }
    if (activeWorkspaces.has(workspaceId)) {
        return res.status(409).json({ error: "AI mapping is already running for this workspace. Check /status." });
    }

    // Reserve the workspace right away so two quick clicks cannot start two jobs.
    activeWorkspaces.add(workspaceId);
    let jobStarted = false;

    try {
        try {
            await aiService.checkAiHealth();
        } catch (error) {
            return res.status(503).json({
                error: `${error.message} Start the Colab AI service and update AI_SERVICE_URL in .env.`
            });
        }

        const filter = { workspaceId };
        if (productIds && productIds.length > 0) filter._id = { $in: productIds };
        // Skip products that are already mapped/approved unless the caller asks to redo them (force).
        if (!force) filter["aiMapping.status"] = { $nin: [...DONE_STATUSES, ...NOT_RUNNING_STATUSES] };

        const products = await Product.find(filter).select("_id").lean();
        if (products.length === 0) {
            return res.status(404).json({ error: "No products need AI mapping. Import products first, or use force to redo." });
        }

        const ids = products.map((product) => product._id);
        await Product.updateMany({ _id: { $in: ids } }, { $set: { "aiMapping.status": "queued", "aiMapping.error": null } });

        // Not awaited on purpose: the request returns now, the job keeps running and releases the workspace itself.
        jobStarted = true;
        processQueue(workspaceId, ids).catch((error) => console.error("AI mapping job error:", error));

        return res.status(202).json({
            message: "AI mapping started.",
            queued: ids.length,
            statusUrl: `/api/v1/ai-mapping/status?workspaceId=${workspaceId}`
        });
    } finally {
        if (!jobStarted) activeWorkspaces.delete(workspaceId);
    }
});

// 3. PROGRESS (counts for the dashboard / progress bar)
export const getAiMappingStatus = asyncHandler(async (req, res) => {
    const { workspaceId } = req.query;
    if (!isValidId(workspaceId)) {
        return res.status(400).json({ error: "A valid workspaceId is required." });
    }

    const rows = await Product.aggregate([
        { $match: { workspaceId: new mongoose.Types.ObjectId(workspaceId) } },
        { $group: { _id: { $ifNull: ["$aiMapping.status", "not_mapped"] }, count: { $sum: 1 } } }
    ]);

    const counts = { not_mapped: 0, queued: 0, processing: 0, mapped: 0, needs_review: 0, approved: 0, failed: 0 };
    let total = 0;
    for (const row of rows) {
        counts[row._id] = (counts[row._id] || 0) + row.count;
        total += row.count;
    }

    res.status(200).json({
        total,
        running: activeWorkspaces.has(workspaceId),
        ...counts
    });
});

// 4. PRODUCT LIST WITH MAPPING STATUS (filter + search + pagination, same style as the data cleaning list)
export const listAiMappings = asyncHandler(async (req, res) => {
    const { workspaceId, status, search } = req.query;
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);

    if (!isValidId(workspaceId)) {
        return res.status(400).json({ error: "A valid workspaceId is required." });
    }

    const filter = { workspaceId };
    if (status === "not_mapped") {
        filter["aiMapping.status"] = { $in: [null, "not_mapped"] };
    } else if (status) {
        filter["aiMapping.status"] = status;
    }
    if (search) {
        const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        filter.$or = [
            { title: { $regex: escaped, $options: "i" } },
            { sku: { $regex: escaped, $options: "i" } }
        ];
    }

    const total = await Product.countDocuments(filter);
    const products = await Product.find(filter)
        .select("title sku category price imageUrl aiMapping.status aiMapping.issues aiMapping.generatedAt aiMapping.error")
        .skip((page - 1) * limit)
        .limit(limit)
        .lean();

    res.status(200).json({ total, page, totalPages: Math.ceil(total / limit), products });
});

// 5. ONE PRODUCT: Shopify side by side with the AI-generated Amazon listing
export const getAiMappingDetail = asyncHandler(async (req, res) => {
    const { productId } = req.params;
    if (!isValidId(productId)) return res.status(400).json({ error: "Invalid product id." });

    const product = await Product.findById(productId).lean();
    if (!product) return res.status(404).json({ error: "Product not found." });

    res.status(200).json({
        id: product._id,
        shopifyView: aiService.buildShopifyPayload(product).payload,
        aiMapping: product.aiMapping || { status: "not_mapped" }
    });
});

// 6. MANUAL EDIT + APPROVE (the person fixes the listing in the UI, then saves)
export const saveAiMapping = asyncHandler(async (req, res) => {
    const { productId } = req.params;
    const { amazonListing } = req.body;

    if (!isValidId(productId)) return res.status(400).json({ error: "Invalid product id." });
    if (!amazonListing || typeof amazonListing !== "object") {
        return res.status(400).json({ error: "amazonListing object is required." });
    }

    const product = await Product.findById(productId).lean();
    if (!product) return res.status(404).json({ error: "Product not found." });

    const needsSize = Boolean(amazonListing.attributes?.size);
    const issues = aiService.validateListing(amazonListing, needsSize);
    const status = issues.length === 0 ? "approved" : "needs_review";

    await Product.updateOne(
        { _id: productId },
        {
            $set: {
                "aiMapping.amazonListing": amazonListing,
                "aiMapping.issues": issues,
                "aiMapping.status": status,
                "aiMapping.error": null
            }
        }
    );

    res.status(200).json({
        message: status === "approved" ? "Listing approved." : "Listing saved, but it still has issues.",
        status,
        issues
    });
});
