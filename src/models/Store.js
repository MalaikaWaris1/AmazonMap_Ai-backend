import mongoose, { Schema } from "mongoose";

const storeSchema = new Schema(
    {
        workspaceId: {
            type: Schema.Types.ObjectId,
            ref: "Workspace",
            required: true
        },
        shopDomain: {
            type: String,
            required: true,
            trim: true
        },
        accessToken: {
            type: String,
            required: true
        },
        isActive: {
            type: Boolean,
            default: true
        }
    },
    { timestamps: true }
);

export const Store = mongoose.model("Store", storeSchema);