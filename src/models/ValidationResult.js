import mongoose, { Schema } from "mongoose";

const validationIssueSchema = new Schema(
    {
        field: {
            type: String,
            required: true, // e.g., "brand", "bullet_points", "battery_type"
        },
        severity: {
            type: String,
            enum: ["error", "warning"], // "error" = blocking error, "warning" = non-blocking
            required: true,
        },
        ruleCode: {
            type: String,
            required: true, // e.g., "REQUIRED_FIELD", "CONDITIONAL_RULE", "INVALID_ENUM"
        },
        reason: {
            type: String,
            required: true, // Plain-language explanation
        },
        suggestedFix: {
            type: String,
            required: true, // Actionable fix guidance for seller
        },
        dependentFields: {
            type: [String],
            default: [], // Conditional dependencies tracking
        },
    },
    { _id: false }
);

const validationResultSchema = new Schema(
    {
        listingId: {
            type: Schema.Types.ObjectId,
            ref: "AmazonListing",
            required: true,
            index: true,
        },
        workspaceId: {
            type: Schema.Types.ObjectId,
            ref: "Workspace",
            required: true,
            index: true,
        },
        isValid: {
            type: Boolean,
            required: true, // True sirf tab hoga jab blockingErrorCount === 0
        },
        statusOutcome: {
            type: String,
            enum: ["READY_FOR_REVIEW", "VALIDATION_FAILED"],
            required: true,
        },
        // FR-VAL-008: Schema version & timestamp tracking
        schemaVersion: {
            type: String,
            required: true,
            default: "2020-09-01-v1.0",
        },
        marketplaceId: {
            type: String,
            required: true,
        },
        productType: {
            type: String,
            required: true,
        },
        // FR-VAL-008: Local validation issues aur Amazon API issues alag store honge
        localIssues: {
            type: [validationIssueSchema],
            default: [],
        },
        amazonIssues: {
            type: [validationIssueSchema],
            default: [],
        },
        blockingErrorCount: {
            type: Number,
            default: 0,
        },
        warningCount: {
            type: Number,
            default: 0,
        },
        triggeredBy: {
            type: String,
            enum: ["INITIAL_PIPELINE", "SELLER_EDIT", "MANUAL_RECHECK"],
            default: "INITIAL_PIPELINE",
        },
        validatedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { timestamps: true }
);

export const ValidationResult = mongoose.model("ValidationResult", validationResultSchema);