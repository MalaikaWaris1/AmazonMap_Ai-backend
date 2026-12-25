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
      default: "",
    },
    category: {
      type: String,
      default: "Uncategorized",
    },
    inventory: {
      type: Number,
      default: 0,
    },
    price: {
      type: Number,
      required: true,
      default: 0,
    },
    imageUrl: {
      type: String,
      default: null,
    },
    status: {
      type: String,
      default: "Ready",
    },

    // 1. Shopify Deep Data (immutable source backup)
    rawShopifyData: {
      type: Schema.Types.Mixed,
      default: null,
    },

    // 2. Data Cleaning & Normalization Fields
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

    // 3. AI Mapping Fields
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
        select: false,
      },
    },

    // 4. Unified Prepare Studio Pipeline State
    pipeline: {
      stage: {
        type: String,
        enum: [
          "idle",
          "queued",
          "cleaning",
          "mapping",
          "transforming",
          "needs_answers",
          "ready",
          "in_review",
          "submitted",
          "published",
          "failed",
        ],
        default: "idle",
        index: true,
      },
      message: {
        type: String,
        default: "",
      },
      progress: {
        type: Number,
        default: 0,
        min: 0,
        max: 100,
      },
      aiMode: {
        type: String,
        enum: ["none", "ai", "rule_fallback"],
        default: "none",
      },
      blockingCount: {
        type: Number,
        default: 0,
      },
      optionalCount: {
        type: Number,
        default: 0,
      },
      readinessScore: {
        type: Number,
        default: 0,
        min: 0,
        max: 100,
      },
      error: {
        type: String,
        default: null,
      },
      updatedAt: {
        type: Date,
        default: null,
      },
    },

    prepareMeta: {
      manualFields: {
        type: [String],
        default: [],
      },
      lastPreparedAt: {
        type: Date,
        default: null,
      },
      lastValidatedAt: {
        type: Date,
        default: null,
      },
    },

    // 5. Actor / Role Audit Tracking
    importedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    importedByRole: {
      type: String,
      enum: ["admin", "member", null],
      default: null,
    },
    lastUpdatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    lastUpdatedByRole: {
      type: String,
      enum: ["admin", "member", null],
      default: null,
    },
  },
  { timestamps: true }
);

productSchema.index({ workspaceId: 1, shopifyProductId: 1 }, { unique: true });

export const Product = mongoose.model("Product", productSchema);