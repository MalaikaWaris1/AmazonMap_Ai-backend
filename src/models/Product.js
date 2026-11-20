import mongoose, { Schema } from "mongoose";

const productSchema = new Schema({
    workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    shopifyProductId: { type: String, required: true },
    title: { type: String, required: true },
    sku: { type: String },
    category: { type: String },
    inventory: { type: Number, default: 0 },
    price: { type: Number, required: true },
    imageUrl: { type: String },
    status: { type: String, default: "Ready" },

    // Full Shopify REST product saved at import time (shopifyImport.controller.js).
    // Without this field in the schema Mongoose silently dropped it, so the AI module had nothing to map.
    rawShopifyData: { type: Schema.Types.Mixed },

    // Written by the data cleaning step (dataCleaning.controller.js). Declared here so they are actually saved.
    originalData: { type: Schema.Types.Mixed },
    cleanedData: { type: Schema.Types.Mixed },
    cleaningBadge: { type: String },
    cleaningSummary: { type: Schema.Types.Mixed },

    // Written by the AI mapping module (aiMapping.controller.js).
    aiMapping: {
        status: {
            type: String,
            enum: ["not_mapped", "queued", "processing", "mapped", "needs_review", "approved", "failed"],
            default: "not_mapped"
        },
        amazonListing: { type: Schema.Types.Mixed }, // { productType, requirements, attributes }
        issues: { type: [String], default: undefined },
        filledFields: { type: [String], default: undefined }, // values the model missed, taken from Shopify data
        repairedJson: { type: Boolean },
        sourceQuality: { type: String }, // "full" (rawShopifyData) or "limited" (only the saved summary fields)
        model: { type: String },
        rawOutput: { type: String },
        error: { type: String },
        durationMs: { type: Number },
        generatedAt: { type: Date }
    }
}, { timestamps: true });

export const Product = mongoose.model("Product", productSchema);
