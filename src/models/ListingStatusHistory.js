import mongoose, { Schema } from "mongoose";

const listingStatusHistorySchema = new Schema(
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
        jobId: {
            type: Schema.Types.ObjectId,
            ref: "SubmissionJob",
        },
        attemptNumber: {
            type: Number,
            default: 1,
        },
        // ERD fields: old_status, new_status, changed_at
        oldStatus: {
            type: String,
            required: true,
        },
        newStatus: {
            type: String,
            required: true,
        },
        issues: {
            type: [Schema.Types.Mixed],
            default: [],
        },
        note: {
            type: String,
        },
        changedBy: {
            type: Schema.Types.ObjectId,
            ref: "User",
        },
        changedByRole: {
            type: String,
            enum: ["admin", "member", null],
            default: null,
        },
        changedAt: {
            type: Date,
            default: Date.now,
        },
    },
    { timestamps: true }
);

export const ListingStatusHistory = mongoose.model("ListingStatusHistory", listingStatusHistorySchema);