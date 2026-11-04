/**
 * HYBRID SHOPIFY SERVICE: GraphQL (Frontend Table) + REST API (Deep Data)
 */

// ==========================================
// 1. GRAPHQL (For Frontend Display Only)
// ==========================================
export const getProductsFromShopify = async (shopDomain, accessToken, limit = 50) => {
    try {
        const url = `https://${shopDomain}/admin/api/2024-01/graphql.json`;
        const query = `
        {
            products(first: ${limit}) {
                edges {
                    node {
                        id
                        title
                        productType
                        images(first: 1) { edges { node { src } } }
                        variants(first: 1) { edges { node { sku price inventoryQuantity } } }
                    }
                }
            }
        }`;

        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken },
            body: JSON.stringify({ query })
        });

        if (!response.ok) throw new Error("GraphQL API fetch failed");
        
        const data = await response.json();

        // Frontend table ke liye lightweight array return karna
        return data.data.products.edges.map(edge => {
            const node = edge.node;
            const variantNode = node.variants.edges[0]?.node || {};
            const imageNode = node.images.edges[0]?.node || {};

            return {
                shopifyProductId: node.id.split('/').pop(),
                title: node.title,
                sku: variantNode.sku || "N/A",
                category: node.productType || "Uncategorized",
                inventory: variantNode.inventoryQuantity || 0,
                price: parseFloat(variantNode.price) || 0,
                imageUrl: imageNode.src || null,
            };
        });
    } catch (error) {
        console.error("Error fetching lightweight data:", error.message);
        throw error;
    }
};

// ==========================================
// 2. REST API (For Import & Raw Data Fetching)
// ==========================================
export const getDeepProductData = async (shopDomain, accessToken, productId) => {
    try {
        const url = `https://${shopDomain}/admin/api/2024-01/products/${productId}.json`;
        
        const response = await fetch(url, {
            method: 'GET',
            headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken }
        });

        if (!response.ok) throw new Error("Failed to fetch deep product data");

        const data = await response.json();
        
        // Bina kisi cleaning ke pure raw data return karna
        return data.product;
    } catch (error) {
        console.error("Error fetching deep data:", error.message);
        throw error;
    }
};