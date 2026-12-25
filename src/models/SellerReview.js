import mongoose, { Schema } from "mongoose";

const fieldCorrectionSchema = new Schema(
  {
    field: {
      type: String,
      required: true,
    },
    label: {
      type: String,
      required: true,
    },
    shopifyValue: {
      type: Schema.Types.Mixed,
      default: null,
    },
    aiSuggestedValue: {
      type: Schema.Types.Mixed,
      default: null,
    },
    // Mixed without required:true so clearing a field to "" or null never fails Mongoose validation
    sellerCorrectedValue: {
      type: Schema.Types.Mixed,
      default: null,
    },
    editedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    editedByRole: {
      type: String,
      enum: ["admin", "member", null],
      default: null,
    },
    editedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const sellerReviewSchema = new Schema(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: "Workspace",
      required: true,
      index: true,
    },
    listingId: {
      type: Schema.Types.ObjectId,
      ref: "AmazonListing",
      required: true,
      index: true,
    },
    corrections: {
      type: [fieldCorrectionSchema],
      default: [],
    },
    decision: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "PENDING",
    },
    approvalStatus: {
      type: String,
      enum: ["IN_REVIEW", "APPROVED", "REJECTED"],
      default: "IN_REVIEW",
    },
    rejectionReason: {
      type: String,
      trim: true,
    },
    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },
    reviewedByRole: {
      type: String,
      enum: ["admin", "member", null],
      default: null,
    },
    reviewedAt: {
      type: Date,
    },
    productVersion: {
      type: String,
      required: true,
      default: "v1.0",
    },
    finalSummarySnapshot: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

sellerReviewSchema.index({ listingId: 1, approvalStatus: 1 });
sellerReviewSchema.index({ workspaceId: 1, updatedAt: -1 });

export const SellerReview = mongoose.model("SellerReview", sellerReviewSchema);