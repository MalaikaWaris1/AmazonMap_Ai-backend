import mongoose, { Schema } from "mongoose";

const amazonListingSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    productId: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    amazonStoreId: {
      type: Schema.Types.ObjectId,
      ref: "AmazonStore",
      default: null,
    },
    marketplaceId: {
      type: String,
      required: true,
      default: "ATVPDKIKX0DER",
    },
    sku: {
      type: String,
      trim: true,
      default: "",
    },
    productType: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      default: "PRODUCT",
    },
    candidatePayload: {
      type: Schema.Types.Mixed,
      required: true,
      default: {},
    },
    aiConfidenceScores: {
      type: Map,
      of: Number,
      default: {},
    },
    // Preserved State Machine: Validation -> Seller Review -> Amazon Listing
    status: {
      type: String,
      enum: [
        "TRANSFORMED",
        "VALIDATION_FAILED",
        "READY_FOR_REVIEW",
        "APPROVED",
        "REJECTED",
        "SUBMITTED",
        "PROCESSING",
        "LISTED",
        "ACTION_REQUIRED",
      ],
      default: "TRANSFORMED",
      index: true,
    },
    canApprove: {
      type: Boolean,
      default: false,
    },
    latestValidationId: {
      type: Schema.Types.ObjectId,
      ref: "ValidationResult",
    },
    latestSubmissionJobId: {
      type: Schema.Types.ObjectId,
      ref: "SubmissionJob",
    },
    amazonIssues: {
      type: [Schema.Types.Mixed],
      default: [],
    },
    // Review handoff metadata (for unified Prepare Studio)
    reviewNote: {
      type: String,
      trim: true,
      maxlength: 500,
      default: "",
    },
    reviewRequestedAt: {
      type: Date,
      default: null,
    },
    reviewRequestedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  { timestamps: true }
);

amazonListingSchema.index({ workspaceId: 1, productId: 1 }, { unique: true });

export const AmazonListing = mongoose.model("AmazonListing", amazonListingSchema);