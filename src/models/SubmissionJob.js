import mongoose, { Schema } from "mongoose";

const submissionJobSchema = new Schema(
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
        reviewId: {
            type: Schema.Types.ObjectId,
            ref: "SellerReview",
            required: true,
        },
        // FR-LIST-006: Duplicate clicks rokne ke liye unique idempotency key per approved version
        idempotencyKey: {
            type: String,
            required: true,
            unique: true,
            index: true,
        },
        attemptNumber: {
            type: Number,
            required: true,
            default: 1,
        },
        // FR-LIST-002 & FR-LIST-003: Exact approved version, SKU, product type, marketplace
        productVersion: {
            type: String,
            required: true,
        },
        sku: {
            type: String,
            required: true,
        },
        productType: {
            type: String,
            required: true,
        },
        marketplaceId: {
            type: String,
            required: true,
        },
        // ERD: sp_api_feed_id (Submission ID returned by Amazon SP-API)
        spApiSubmissionId: {
            type: String,
            required: true,
        },
        // ERD: job_status & FR-LIST-004 lifecycle
        jobStatus: {
            type: String,
            enum: ["SUBMITTED", "PROCESSING", "LISTED", "ACTION_REQUIRED"],
            default: "SUBMITTED",
        },
        // Exact JSON payload sent to Amazon SP-API
        submittedPayload: {
            type: Schema.Types.Mixed,
            required: true,
        },
        // ERD: response_msg & Amazon returned issues
        responseMessage: {
            type: String,
            default: "Submission accepted by Amazon SP-API.",
        },
        amazonIssues: {
            type: [Schema.Types.Mixed],
            default: [],
        },
        submittedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        submittedByRole: {
            type: String,
            enum: ["admin", "member", null],
            default: null,
        },
        // ERD: submitted_at (FR-LIST-003)
        submittedAt: {
            type: Date,
            default: Date.now,
        },
        completedAt: {
            type: Date,
        },
    },
    { timestamps: true }
);

export const SubmissionJob = mongoose.model("SubmissionJob", submissionJobSchema);