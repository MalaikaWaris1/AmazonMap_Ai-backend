import { Product } from "../models/Product.js";
import { DataCleaningAudit } from "../models/DataCleaningAudit.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { cleanSingleProduct } from "../services/dataCleaningService.js";
import {
  ensureWorkspaceAccess,
  ensureProductAccess,
  isValidObjectId,
  escapeRegex,
} from "../utils/workspaceAccess.js";
import {
  cleanRealSku,
  isPlaceholderBrand,
  recalculateWorkspaceAudit,
} from "../services/prepareHelpers.js";

const COMPLETED_AI_STATUSES = ["mapped", "approved"];

// 1. Run cleaning pipeline only on new/selected products (protects already-ready items)
export const executeDataCleaningPipeline = asyncHandler(async (req, res) => {
  const { workspaceId, productIds, includeCompleted = false } = req.body || {};

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  if (
    productIds !== undefined &&
    (!Array.isArray(productIds) || !productIds.every(isValidObjectId))
  ) {
    return res.status(400).json({ error: "productIds must be an array of valid IDs." });
  }

  const allWorkspaceProducts = await Product.find({ workspaceId })
    .select("sku cleanedData.sku rawShopifyData.variants")
    .lean();

  if (allWorkspaceProducts.length === 0) {
    return res.status(404).json({ error: "No products found to analyze and clean." });
  }

  // Read-only duplicate SKU check across the entire workspace
  const duplicateSkusList = new Set();
  const seen = new Set();
  for (const p of allWorkspaceProducts) {
    const checkSku = cleanRealSku(
      p.cleanedData?.sku || p.sku || p.rawShopifyData?.variants?.[0]?.sku || ""
    );
    if (checkSku) {
      if (seen.has(checkSku)) duplicateSkusList.add(checkSku);
      seen.add(checkSku);
    }
  }

  const filter = { workspaceId };
  const hasSelectedIds = Array.isArray(productIds) && productIds.length > 0;
  if (hasSelectedIds) {
    filter._id = { $in: productIds };
  }

  if (!includeCompleted) {
    filter["aiMapping.status"] = { $nin: COMPLETED_AI_STATUSES };
    if (!hasSelectedIds) {
      filter.$or = [
        { cleaningBadge: { $exists: false } },
        { cleaningBadge: null },
        { cleaningBadge: "" },
        { cleaningBadge: "Pending" },
        { cleaningBadge: "Unprocessed" },
        { "cleanedData.title": { $exists: false } },
        { "cleanedData.title": "" },
      ];
    }
  }

  const products = await Product.find(filter);
  if (products.length === 0) {
    const auditStats = await recalculateWorkspaceAudit(workspaceId);
    return res.status(200).json({
      message: "No new products need cleaning.",
      cleanedCount: 0,
      skippedCount: allWorkspaceProducts.length,
      auditStats,
    });
  }

  const bulkOps = [];

  for (const product of products) {
    const raw = product.rawShopifyData || {};
    const primaryVariant = raw.variants?.[0] || {};
    const manualSet = new Set(product.prepareMeta?.manualFields || []);

    const evaluationPayload = {
      title:
        (manualSet.has("item_name") && product.cleanedData?.title) ||
        raw.title ||
        product.originalData?.title ||
        product.title ||
        "",
      sku:
        (manualSet.has("sku") && cleanRealSku(product.cleanedData?.sku)) ||
        cleanRealSku(product.sku) ||
        cleanRealSku(primaryVariant.sku) ||
        "",
      description:
        (manualSet.has("product_description") && product.cleanedData?.description) ||
        raw.body_html ||
        product.originalData?.description ||
        "",
      price:
        manualSet.has("standard_price") && Number(product.cleanedData?.price) > 0
          ? product.cleanedData.price
          : product.price ?? primaryVariant.price ?? 0,
      vendor:
        manualSet.has("brand") && !isPlaceholderBrand(product.cleanedData?.brand)
          ? product.cleanedData.brand
          : raw.vendor ||
            (!isPlaceholderBrand(product.cleanedData?.brand) ? product.cleanedData.brand : ""),
      product_type: raw.product_type || product.category || "",
      imageUrl: product.imageUrl || raw.image?.src || raw.images?.[0]?.src || "",
      inventory: product.inventory ?? primaryVariant.inventory_quantity ?? null,
      tags: raw.tags || "",
      weight: primaryVariant.weight ?? null,
      weight_unit: primaryVariant.weight_unit || "",
      barcode: primaryVariant.barcode ?? "",
    };

    const result = cleanSingleProduct(evaluationPayload, duplicateSkusList, product._id);
    const hasOriginalBaseline = Boolean(product.originalData && product.originalData.title);

    bulkOps.push({
      updateOne: {
        filter: { _id: product._id, workspaceId },
        update: {
          $set: {
            ...(hasOriginalBaseline ? {} : { originalData: result.originalData }),
            cleanedData: result.cleanedData,
            cleaningBadge: result.cleaningBadge,
            cleaningSummary: result.cleaningSummary,
          },
        },
      },
    });
  }

  if (bulkOps.length > 0) {
    await Product.bulkWrite(bulkOps);
  }

  const auditStats = await recalculateWorkspaceAudit(workspaceId);

  res.status(200).json({
    message: `Data cleaning complete for ${bulkOps.length} product(s).`,
    cleanedCount: bulkOps.length,
    skippedCount: Math.max(0, allWorkspaceProducts.length - bulkOps.length),
    auditStats,
  });
});

// 2. Workspace audit metrics
export const getHealthAuditMetrics = asyncHandler(async (req, res) => {
  const { workspaceId } = req.query;

  const workspace = await ensureWorkspaceAccess(workspaceId, req, res);
  if (!workspace) return;

  const audit = await DataCleaningAudit.findOne({ workspaceId }).lean();
  if (!audit) {
    return res.status(200).json({
      totalProducts: 0,
      missingValuesCount: 0,
      missingValuesPercent: 0,
      formattingNormalizedCount: 0,
      formattingNormalizedPercent: 0,
      skusReconciledCount: 0,
      skusReconciledPercent: 0,
    });
  }

  res.status(200).json(audit);
});

// 3. Single product comparison
export const compareProductDetail = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  res.status(200).json({
    id: product._id,
    badgeStatus: product.cleaningBadge,
    summary: product.cleaningSummary,
    rawView: product.originalData,
    cleanedView: product.cleanedData,
  });
});

// 4. Filtered product list (hides already-mapped/approved items by default)
export const fetchInspectedProductsList = asyncHandler(async (req, res) => {
  const {
    workspaceId,
    status,
    search,
    productIds,
    includeCompleted = "false",
    page = 1,
    limit = 10,
  } = req.query;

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

  if (status) {
    filter.cleaningBadge = String(status);
  } else if (!hasProductIds && !shouldIncludeCompleted) {
    filter["aiMapping.status"] = { $nin: COMPLETED_AI_STATUSES };
  }

  if (search) {
    const safe = escapeRegex(String(search).trim());
    if (safe) {
      filter.$or = [
        { "originalData.title": { $regex: safe, $options: "i" } },
        { "cleanedData.title": { $regex: safe, $options: "i" } },
        { "originalData.sku": { $regex: safe, $options: "i" } },
        { "cleanedData.sku": { $regex: safe, $options: "i" } },
      ];
    }
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 10), 100);
  const skipped = (pageNum - 1) * limitNum;

  const [total, mappedTotal, products] = await Promise.all([
    Product.countDocuments(filter),
    Product.countDocuments({
      workspaceId,
      "aiMapping.status": { $in: COMPLETED_AI_STATUSES },
    }),
    Product.find(filter)
      .select("-rawShopifyData -aiMapping.rawOutput")
      .sort({ createdAt: -1 })
      .skip(skipped)
      .limit(limitNum)
      .lean(),
  ]);

  res.status(200).json({
    total,
    mappedTotal,
    page: pageNum,
    totalPages: Math.max(1, Math.ceil(total / limitNum)),
    products,
  });
});

// 5. Save manual cleaned edit (persists override flag)
export const saveSingleCleanedProduct = asyncHandler(async (req, res) => {
  const access = await ensureProductAccess(req.params.productId, req, res);
  if (!access) return;

  const { product } = access;
  const incoming = req.body?.cleanedData;
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) {
    return res.status(400).json({ error: "cleanedData object is required." });
  }

  const allowedKeys = [
    "title",
    "sku",
    "description",
    "price",
    "brand",
    "category",
    "inventoryCount",
  ];
  const patch = {};
  const manualFields = new Set(product.prepareMeta?.manualFields || []);

  for (const key of allowedKeys) {
    if (incoming[key] === undefined) continue;
    patch[key] = incoming[key];
    if (key === "title") manualFields.add("item_name");
    if (key === "sku") manualFields.add("sku");
    if (key === "price") manualFields.add("standard_price");
    if (key === "brand") manualFields.add("brand");
    if (key === "description") manualFields.add("product_description");
  }

  product.cleanedData = { ...(product.cleanedData || {}), ...patch };
  if (patch.title) product.title = String(patch.title).trim();
  if (patch.sku !== undefined) product.sku = cleanRealSku(patch.sku);
  if (patch.price !== undefined && Number.isFinite(Number(patch.price))) {
    product.price = Number(patch.price);
  }
  product.prepareMeta = {
    ...(product.prepareMeta || {}),
    manualFields: Array.from(manualFields),
  };
  product.cleaningBadge = "Normalized";
  product.cleaningSummary = {
    ...(product.cleaningSummary || {}),
    missingFields: [],
  };

  await product.save();
  const auditStats = await recalculateWorkspaceAudit(product.workspaceId);

  res.status(200).json({
    message: "Product details saved.",
    product: {
      _id: product._id,
      title: product.title,
      sku: product.sku,
      price: product.price,
      cleanedData: product.cleanedData,
      cleaningBadge: product.cleaningBadge,
    },
    auditStats,
  });
});