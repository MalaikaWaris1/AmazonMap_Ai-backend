// /**
//  * Data Cleanup & Normalized Engine for E-Commerce Imports
//  */

// export const cleanSingleProduct = (rawItem, duplicateSkus = new Set()) => {
//     const missing = [];
//     const normalized = [];
//     let isNormalized = false;

//     // A. Original mapping
//     const original = {
//         title: rawItem.title || "",
//         sku: rawItem.sku || rawItem.variants?.[0]?.sku || "",
//         description: rawItem.body_html || rawItem.description || "",
//         price: parseFloat(rawItem.price || rawItem.variants?.[0]?.price || 0),
//         brand: rawItem.vendor || rawItem.brand || "",
//         category: rawItem.product_type || rawItem.category || "Uncategorized",
//         imageUrl: rawItem.imageUrl || rawItem.images?.[0]?.src || rawItem.image || "",
//         inventoryCount: parseInt(rawItem.inventory || rawItem.variants?.[0]?.inventory_quantity || 0, 10)
//     };

//     // B. Transform & Optimize
//     let clTitle = original.title.trim();
//     // HTML tags are stripping logic to help the LLM processing
//     let clDescription = original.description.replace(/<[^>]*>?/gm, '').replace(/\s+/g, ' ').trim();
//     let clSku = original.sku.trim();
//     let clBrand = original.brand.trim();
//     let clPrice = original.price;

//     // Normalizations validations & evaluations
//     if (clTitle !== original.title) {
//         normalized.push("Title Extra Whitespaces");
//         isNormalized = true;
//     }

//     // Capitalize fix logic
//     if (clTitle && clTitle === clTitle.toUpperCase()) {
//         clTitle = clTitle.toLowerCase().split(' ').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
//         normalized.push("Caps Lock Re-Formatted");
//         isNormalized = true;
//     }

//     if (clDescription !== original.description) {
//         normalized.push("HTML Stripped & Sanitize Data");
//         isNormalized = true;
//     }

//     // Checking & normalization for Price data types
//     if (isNaN(clPrice) || clPrice <= 0) {
//         missing.push("Price Missing/Null");
//         clPrice = 0.00;
//     }

//     // Reconcile missing/duplicates SKUs logic
//     if (!clSku || clSku === "N/A" || clSku === "") {
//         clSku = `RECON-SKU-${Math.floor(100000 + Math.random() * 900000)}`;
//         missing.push("SKU Missing");
//     } else if (duplicateSkus.has(clSku)) {
//         clSku = `${clSku}-DUPLICATE-${Math.floor(10 + Math.random() * 90)}`;
//         normalized.push("Duplicate SKU Reconciled");
//         isNormalized = true;
//     }

//     // Brand Identification Check
//     if (!clBrand || clBrand === "") {
//         clBrand = "Standard Vendor/Generic";
//         missing.push("Brand Unspecified");
//     }

//     // Define state based on health flags check
//     let badge = "Unchanged";
//     if (missing.length > 0) {
//         badge = "Missing Value Detected";
//     } else if (isNormalized) {
//         badge = "Normalized";
//     }

//     return {
//         originalData: original,
//         cleanedData: {
//             title: clTitle,
//             sku: clSku,
//             description: clDescription,
//             price: clPrice,
//             brand: clBrand,
//             category: original.category,
//             imageUrl: original.imageUrl,
//             inventoryCount: original.inventoryCount
//         },
//         cleaningBadge: badge,
//         cleaningSummary: {
//             missingFields: missing,
//             normalizedFields: normalized,
//             reconciliationStatus: (original.sku !== clSku) ? "Reconciled & Formatted" : "Valid Standardized SKU"
//         }
//     };
// };

export const cleanSingleProduct = (rawItem, duplicateSkus = new Set()) => {
    const missing = [];
    const normalized = [];
    let isNormalized = false;

    const original = {
        title: rawItem.title || "",
        sku: rawItem.sku || rawItem.variants?.[0]?.sku || "",
        description: rawItem.body_html || rawItem.description || "",
        price: parseFloat(rawItem.price ?? rawItem.variants?.[0]?.price ?? 0),
        brand: rawItem.vendor || rawItem.brand || "",
        category: rawItem.product_type || rawItem.category || "Uncategorized",
        imageUrl: rawItem.imageUrl || rawItem.images?.[0]?.src || rawItem.image || "",
        inventoryCount: parseInt(rawItem.inventory ?? rawItem.variants?.[0]?.inventory_quantity ?? 0, 10),
        tags: rawItem.tags || "",
        weight: rawItem.weight ?? null,
        weight_unit: rawItem.weight_unit || "kg"
    };

    let clTitle = original.title.trim();
    let clDescription = original.description
        .replace(/<[^>]*>?/gm, "")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim();
    let clSku = original.sku.trim();
    let clBrand = original.brand.trim();
    let clPrice = original.price;

    if (clTitle !== original.title) {
        normalized.push("Title Extra Whitespaces");
        isNormalized = true;
    }

    if (clTitle && clTitle === clTitle.toUpperCase()) {
        clTitle = clTitle
            .toLowerCase()
            .split(" ")
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join(" ");
        normalized.push("Caps Lock Re-Formatted");
        isNormalized = true;
    }

    if (clDescription !== original.description) {
        normalized.push("HTML Stripped & Sanitize Data");
        isNormalized = true;
    }

    if (Number.isNaN(clPrice) || clPrice <= 0) {
        missing.push("Price Missing/Null");
        clPrice = 0.0;
    }

    if (!clSku || clSku === "N/A" || clSku === "") {
        clSku = `RECON-SKU-${Math.floor(100000 + Math.random() * 900000)}`;
        missing.push("SKU Missing");
    } else if (duplicateSkus.has(clSku)) {
        clSku = `${clSku}-DUPLICATE-${Math.floor(10 + Math.random() * 90)}`;
        normalized.push("Duplicate SKU Reconciled");
        isNormalized = true;
    }

    if (!clBrand || clBrand === "") {
        clBrand = "Standard Vendor/Generic";
        missing.push("Brand Unspecified");
    }

    let badge = "Unchanged";
    if (missing.length > 0) {
        badge = "Missing Value Detected";
    } else if (isNormalized) {
        badge = "Normalized";
    }

    return {
        originalData: original,
        cleanedData: {
            title: clTitle,
            sku: clSku,
            description: clDescription,
            price: clPrice,
            brand: clBrand,
            category: original.category,
            imageUrl: original.imageUrl,
            inventoryCount: original.inventoryCount,
            tags: original.tags,
            weight: original.weight,
            weight_unit: original.weight_unit
        },
        cleaningBadge: badge,
        cleaningSummary: {
            missingFields: missing,
            normalizedFields: normalized,
            reconciliationStatus:
                original.sku !== clSku ? "Reconciled & Formatted" : "Valid Standardized SKU"
        }
    };
};