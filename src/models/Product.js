// import mongoose, { Schema } from "mongoose";

// const productSchema = new Schema({
//     workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
//     shopifyProductId: { type: String, required: true },
//     title: { type: String, required: true },
//     sku: { type: String },
//     category: { type: String },
//     inventory: { type: Number, default: 0 },
//     price: { type: Number, required: true },
//     imageUrl: { type: String },
//     status: { type: String, default: "Ready" }
// }, { timestamps: true });

// export const Product = mongoose.model("Product", productSchema);

import mongoose, { Schema } from "mongoose";

const productSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    shopifyProductId: {
      type: String,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    sku: {
      type: String,
    },
    category: {
      type: String,
    },
    inventory: {
      type: Number,
      default: 0,
    },
    price: {
      type: Number,
      required: true,
    },
    imageUrl: {
      type: String,
    },
    status: {
      type: String,
      default: "Ready",
    },

    // 1. Shopify Deep Data (shopifyImport.controller.js)
    rawShopifyData: {
      type: Schema.Types.Mixed,
      default: null,
    },

    // 2. Data Cleaning & Normalization Fields (dataCleaning.controller.js)
    originalData: {
      type: Schema.Types.Mixed,
      default: null,
    },
    cleanedData: {
      type: Schema.Types.Mixed,
      default: null,
    },
    cleaningBadge: {
      type: String,
      default: "Unchanged",
    },
    cleaningSummary: {
      type: Schema.Types.Mixed,
      default: null,
    },

    // 3. AI Mapping Fields (aiMapping.controller.js)
    aiMapping: {
      status: {
        type: String,
        enum: [
          "not_mapped",
          "queued",
          "processing",
          "mapped",
          "needs_review",
          "approved",
          "failed",
        ],
        default: "not_mapped",
      },
      amazonListing: {
        type: Schema.Types.Mixed,
        default: null,
      },
      issues: {
        type: [String],
        default: [],
      },
      filledFields: {
        type: [String],
        default: [],
      },
      repairedJson: {
        type: Boolean,
        default: false,
      },
      sourceQuality: {
        type: String,
      },
      model: {
        type: String,
      },
      error: {
        type: String,
        default: null,
      },
      durationMs: {
        type: Number,
        default: 0,
      },
      generatedAt: {
        type: Date,
      },
      rawOutput: {
        type: String,
      },
    },
  },
  { timestamps: true }
);

export const Product = mongoose.model("Product", productSchema);
