import mongoose, { Schema } from "mongoose";

const productSchema = new Schema({
    workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true },
    shopifyProductId: { type: String, required: true },
    title: { type: String, required: true },
    sku: { type: String },
    category: { type: String },
    inventory: { type: Number, default: 0 },
    price: { type: Number, required: true },
    imageUrl: { type: String },
    status: { type: String, default: "Ready" }
}, { timestamps: true });

export const Product = mongoose.model("Product", productSchema);