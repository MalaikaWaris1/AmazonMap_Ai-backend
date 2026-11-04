import mongoose, { Schema } from "mongoose";

const amazonStoreSchema = new Schema(
    {
        workspaceId: {
            type: Schema.Types.ObjectId,
            ref: "Workspace",
            required: true,
        },
        marketplaceId: {
            type: String,
            required: true, // Frontend se aayega (e.g., US ke liye ATVPDKIKX0DER)
        },
        nickname: {
            type: String, // e.g., "My Sandbox Store"
            default: "Sandbox Store",
        },
        isActive: {
            type: Boolean,
            default: true,
        },
    },
    { timestamps: true }
);

export const AmazonStore = mongoose.model("AmazonStore", amazonStoreSchema);