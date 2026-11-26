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
            required: true,
        },
        marketplaceId: {
            type: String,
            required: true,
            default: "ATVPDKIKX0DER",
        },
        sku: {
            type: String,
            required: true,
            trim: true,
        },
        productType: {
            type: String,
            required: true,
            uppercase: true,
            trim: true,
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
        // Updated State Machine: Validation -> Seller Review -> Amazon Listing
        status: {
            type: String,
            enum: [
                "TRANSFORMED",
                "VALIDATION_FAILED",
                "READY_FOR_REVIEW",
                "APPROVED",
                "REJECTED",
                "SUBMITTED",        // FR-LIST-004: SP-API ne request accept kar li
                "PROCESSING",       // FR-LIST-004: Amazon catalog processing chal rahi hai
                "LISTED",           // FR-LIST-004: Amazon ne live/active confirm kar diya
                "ACTION_REQUIRED",  // FR-LIST-005: Amazon ne issues return kiye hain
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
    },
    { timestamps: true }
);

export const AmazonListing = mongoose.model("AmazonListing", amazonListingSchema);