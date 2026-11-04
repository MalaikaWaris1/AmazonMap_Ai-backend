import { Store } from "../models/Store.js";
import { Product } from "../models/Product.js";
import { ImportLog } from "../models/ImportLog.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as shopifyService from "../services/shopifyService.js";

// 1. Fetch Products for Display (Frontend Table ke liye - Fast GraphQL)
export const fetchShopifyProducts = asyncHandler(async (req, res) => {
    const { workspaceId, limit = 50 } = req.query;

    const store = await Store.findOne({ workspaceId, isActive: true });
    if (!store) {
        return res.status(404).json({ error: "Shopify store not connected" });
    }

    // Service file ab already formatted array return kar rahi hai
    const formattedProducts = await shopifyService.getProductsFromShopify(store.shopDomain, store.accessToken, limit);

    res.status(200).json({
        message: "Products fetched successfully",
        total: formattedProducts.length,
        products: formattedProducts
    });
});

// 2. Import Selected Products, Fetch Deep Data & Calculate Metrics
export const importSelectedProducts = asyncHandler(async (req, res) => {
    const { workspaceId, selectedProducts } = req.body;

    if (!selectedProducts || selectedProducts.length === 0) {
        return res.status(400).json({ error: "No products selected for import" });
    }

    // Deep data fetch karne ke liye store details nikalna zaroori hai
    const store = await Store.findOne({ workspaceId, isActive: true });
    if (!store) {
        return res.status(404).json({ error: "Shopify store not connected" });
    }

    let createdCount = 0;
    let updatedCount = 0;
    let warningCount = 0;

    for (const item of selectedProducts) {
        // Warning logic: Agar SKU ya Price missing hai
        if (!item.sku || item.sku === "N/A" || item.price <= 0) {
            warningCount += 1;
        }

        // 🌟 NEW HYBRID LOGIC: REST API se product ka mukammal kacha chittha lana
        const rawDeepData = await shopifyService.getDeepProductData(
            store.shopDomain, 
            store.accessToken, 
            item.shopifyProductId
        );

        // Check karein ke product pehle se database mein hai ya nahi
        const existingProduct = await Product.findOne({ 
            workspaceId, 
            shopifyProductId: item.shopifyProductId 
        });

        if (existingProduct) {
            // Agar hai toh update karein (sath rawShopifyData bhi update karein)
            await Product.findByIdAndUpdate(existingProduct._id, {
                ...item,
                rawShopifyData: rawDeepData
            });
            updatedCount += 1;
        } else {
            // Agar naya hai toh create karein (sath rawShopifyData mehfooz karein)
            await Product.create({ 
                ...item, 
                workspaceId,
                rawShopifyData: rawDeepData 
            });
            createdCount += 1;
        }
    }

    // Import stats ko database mein save karein taake dashboard par show ho sake
    const importLog = await ImportLog.create({
        workspaceId,
        fetched: selectedProducts.length,
        created: createdCount,
        updated: updatedCount,
        warnings: warningCount
    });

    res.status(200).json({
        message: "Import complete",
        stats: importLog
    });
});