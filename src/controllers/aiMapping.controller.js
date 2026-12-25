import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as aiService from "../services/aiMappingService.js";
import {
  ensureWorkspaceAccess,
  ensureProductAccess,
  isValidObjectId,
  escapeRegex,
} from "../utils/workspaceAccess.js";
import {
  tryAcquireWorkspaceLock,
  releaseWorkspaceLock,
  isWorkspaceLocked,
} from "../utils/workspaceLocks.js";

const NOT_RUNNING_STATUSES = ["queued", "processing"];
const DONE_STATUSES = ["mapped", "approved"];
const SKIP_ON_BULK_STATUSES = ["mapped", "needs_review", "approved"];

const processQueue = async (workspaceId, productIds, force = false) => {
  try {
    for (let index = 0; index < productIds.length; index += 1) {
      const id = productIds[index];
      const product = await Product.findOne({ _id: id, workspaceId }).lean();
      if (!product) continue;

      if (!force && DONE_STATUSES.includes(product.aiMapping?.status)) {
        continue;
      }

      await Product.updateOne(
        { _id: id, workspaceId },
        { $set: { "aiMapping.status": "processing", "aiMapping.error": null } }
      );

      try {
        const aiMapping = await aiService.mapProduct(product);
        await Product.updateOne({ _id: id, workspaceId }, { $set: { aiMapping } });
      } catch (error) {
        if (error instanceof aiService.AiServiceUnavailableError) {
          await Product.updateMany(
            { _id: { $in: productIds.slice(index) }, workspaceId },
            { $set: { "aiMapping.status": "not_mapped", "aiMapping.error": error.message } }
          );
          console.error("AI mapping stopped:", error.message);
          return;
        }
        console.error(`AI mapping failed for product ${id}:`, error.message);
        await Product.updateOne(
          { _id: id, workspaceId },
          {
            $set: {
              "aiMapping.status": "failed",
              "aiMapping.error": "Could not map this product automatically.",
              "aiMapping.generatedAt": new Date(),
            },
          }
        );
      }
    }
  } catch (error) {
    console.error("AI mapping worker crashed:", error);
  } finally {
    releaseWorkspaceLock(workspaceId);
  }
};

export const getAiServiceHealth = asyncHandler(async (req, res) => {
  try {
    const health = await aiService.checkAiHealth();
    res.status(200).json({ connected: true, status: health?.status || "ok" });
  } catch (err) {
    console.error("AI health check FAILED:", err?.message || err);
    res.status(503).json({
      connected: false,
      error: "AI mapping service is currently offline.",
    });
  }
});

export const runAiMapping = asyncHandler(async (req, res) => {
  const { workspaceId, productIds, force = false } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    productIds !== undefined &&
    (!Array.isArray(productIds) || !productIds.every(isValidObjectId))
  ) {
    return res.status(400).json({ error: "productIds must be an array of valid IDs." });
  }

  if (!tryAcquireWorkspaceLock(workspaceId, "ai-mapping")) {
    return res.status(409).json({
      error: "A preparation or mapping task is already running for this workspace.",
    });
  }

  let jobStarted = false;
  try {
    try {
      await aiService.checkAiHealth();
    } catch {
      return res.status(503).json({
        error: "AI mapping service is currently offline.",
      });
    }

    const filter = { workspaceId };
    const hasSelectedIds = Array.isArray(productIds) && productIds.length > 0;
    if (hasSelectedIds) filter._id = { $in: productIds };

    if (!force) {
      const skipStatuses = hasSelectedIds
        ? [...DONE_STATUSES, ...NOT_RUNNING_STATUSES]
        : [...SKIP_ON_BULK_STATUSES, ...NOT_RUNNING_STATUSES];
      filter["aiMapping.status"] = { $nin: skipStatuses };
    }

    const products = await Product.find(filter).select("_id").lean();
    if (products.length === 0) {
      return res.status(404).json({
        error: "No products need AI mapping.",
      });
    }

    const ids = products.map((p) => p._id);
    await Product.updateMany(
      { _id: { $in: ids }, workspaceId },
      { $set: { "aiMapping.status": "queued", "aiMapping.error": null } }
    );

    jobStarted = true;
    processQueue(workspaceId, ids, Boolean(force)).catch((error) =>
      console.error("AI mapping job error:", error)
    );

    return res.status(202).json({
      message: "AI mapping started.",
      queued: ids.length,
      statusUrl: `/api/v1/ai-mapping/status?workspaceId=${workspaceId}`,
    });
  } finally {
    if (!jobStarted) releaseWorkspaceLock(workspaceId);
  }
});

export const getAiMappingStatus = asyncHandler(async (req, res) => {
  const { workspaceId } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const rows = await Product.aggregate([
    { $match: { workspaceId: new mongoose.Types.ObjectId(workspaceId) } },
    { $group: { _id: { $ifNull: ["$aiMapping.status", "not_mapped"] }, count: { $sum: 1 } } },
  ]);

  const counts = {
    not_mapped: 0,
    queued: 0,
    processing: 0,
    mapped: 0,
    needs_review: 0,
    approved: 0,
    failed: 0,
  };
  let total = 0;
  for (const row of rows) {
    counts[row._id] = (counts[row._id] || 0) + row.count;
    total += row.count;
  }

  res.status(200).json({
    total,
    completedCount: counts.mapped + counts.approved,
    running: isWorkspaceLocked(workspaceId),
    ...counts,
  });
});

export const listAiMappings = asyncHandler(async (req, res) => {
  const {
    workspaceId,
    status,
    search,
    productIds,
    includeCompleted = "false",
  } = req.query;
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), 100);

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const filter = { workspaceId };
  const shouldIncludeCompleted =
    includeCompleted === "true" || includeCompleted === "1";

  let hasProductIds = false;
  if (typeof productIds === "string" && productIds.trim()) {
    const parsedIds = productIds
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean);
    if (!parsedIds.every(isValidObjectId)) {
      return res.status(400).json({ error: "productIds must be valid IDs." });
    }
    if (parsedIds.length > 0) {
      filter._id = { $in: parsedIds };
      hasProductIds = true;
    }
  }

  if (status === "not_mapped") {
    filter["aiMapping.status"] = { $in: [null, "not_mapped"] };
  } else if (status) {
    filter["aiMapping.status"] = String(status);
  } else if (!hasProductIds && !shouldIncludeCompleted) {
    filter["aiMapping.status"] = { $nin: DONE_STATUSES };
  }

  if (search) {
    const escaped = escapeRegex(String(search).trim());
    if (escaped) {
      filter.$or = [
        { title: { $regex: escaped, $options: "i" } },
        { sku: { $regex: escaped, $options: "i" } },
      ];
    }
  }

  const [total, mappedTotal, products] = await Promise.all([
    Product.countDocuments(filter),
    Product.countDocuments({
      workspaceId,
      "aiMapping.status": { $in: DONE_STATUSES },
    }),
    Product.find(filter)
      .select(
        "title sku category price imageUrl aiMapping.status aiMapping.issues aiMapping.generatedAt aiMapping.error"
      )
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
  ]);

  res.status(200).json({
    total,
    mappedTotal,
    page,
    totalPages: Math.max(1, Math.ceil(total / limit)),
    products,
  });
});

export const getAiMappingDetail = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  const safeAiMapping = {
    ...(product.aiMapping?.toObject?.() || product.aiMapping || { status: "not_mapped" }),
  };
  delete safeAiMapping.rawOutput;

  res.status(200).json({
    id: product._id,
    shopifyView: aiService.buildShopifyPayload(product).payload,
    aiMapping: safeAiMapping,
  });
});

export const saveAiMapping = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  const { amazonListing } = req.body || {};

  if (!amazonListing || typeof amazonListing !== "object" || Array.isArray(amazonListing)) {
    return res.status(400).json({ error: "amazonListing object is required." });
  }

 
  const needsSize = Boolean(amazonListing.attributes?.size);
  const issues = aiService.validateListing(amazonListing, needsSize);
  const status = issues.length === 0 ? "approved" : "needs_review";

  await Product.updateOne(
    { _id: product._id, workspaceId: product.workspaceId },
    {
      $set: {
        "aiMapping.amazonListing": amazonListing,
        "aiMapping.issues": issues,
        "aiMapping.status": status,
        "aiMapping.error": null,
      },
    }
  );

  res.status(200).json({
    message: status === "approved" ? "Listing approved." : "Listing saved, needs a few more details.",
    status,
    issues,
  });
});


export const removePendingProduct = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;

  if (isWorkspaceLocked(String(product.workspaceId))) {
    return res.status(409).json({
      error: "Cannot remove products while AI mapping is running.",
    });
  }

  const aiStatus = product.aiMapping?.status;
  if (DONE_STATUSES.includes(aiStatus)) {
    return res.status(400).json({
      error: "Already mapped or approved products cannot be removed from Prepare.",
    });
  }

  await Product.deleteOne({ _id: product._id, workspaceId: product.workspaceId });

  res.status(200).json({
    message: "Product removed from Prepare queue.",
    deletedId: String(product._id),
  });
});