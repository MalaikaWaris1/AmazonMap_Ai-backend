import mongoose, { Schema } from "mongoose";

const fieldCorrectionSchema = new Schema(
    {
        field: {
            type: String,
            required: true, // e.g., "item_name", "standard_price", "brand"
        },
        label: {
            type: String,
            required: true, // Plain English label e.g., "Product Title"
        },
        shopifyValue: {
            type: Schema.Types.Mixed,
            default: null,
        },
        aiSuggestedValue: {
            type: Schema.Types.Mixed,
            default: null,
        },
        sellerCorrectedValue: {
            type: Schema.Types.Mixed,
            required: true,
        },
        editedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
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
        // FR-REV-005: Seller ki corrections Shopify aur AI suggestions se alag save hongi
        corrections: {
            type: [fieldCorrectionSchema],
            default: [],
        },
        // ERD Alignment: decision & approval_status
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
        // FR-REV-007: Approver, time aur product version record karna
        reviewedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
        },
        reviewedAt: {
            type: Date,
        },
        productVersion: {
            type: String,
            required: true,
            default: "v1.0",
        },
        // FR-REV-008: Confirm karne se pehle dikhaye gaye key values ka snapshot
        finalSummarySnapshot: {
            type: Schema.Types.Mixed,
            default: {},
        },
    },
    { timestamps: true }
);

export const SellerReview = mongoose.model("SellerReview", sellerReviewSchema);