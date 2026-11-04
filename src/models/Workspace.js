import mongoose, { Schema } from "mongoose";

const workspaceSchema = new Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },
        owner: {
            type: Schema.Types.ObjectId,
            ref: "User",
            required: true,
        },
        inviteToken: {
            type: String,
            unique: true, // Har workspace ka alag unique invite token hoga
        },
        members: [
            {
                user: {
                    type: Schema.Types.ObjectId,
                    ref: "User",
                },
                role: {
                    type: String,
                    enum: ["admin", "member"],
                    default: "admin",
                },
            },
        ],
    },
    { timestamps: true }
);

export const Workspace = mongoose.model("Workspace", workspaceSchema);