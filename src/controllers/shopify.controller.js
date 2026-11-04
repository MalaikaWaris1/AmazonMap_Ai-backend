import { Store } from "../models/Store.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const authShopify = asyncHandler(async (req, res) => {
    let { shop, workspaceId } = req.query;

    if (!shop || !workspaceId) {
        return res.status(400).json({ error: "Shop domain aur workspace ID zaroori hain" });
    }

    // Frontend UI ke mutabiq suffix handle karna
    if (!shop.includes(".myshopify.com")) {
        shop = `${shop}.myshopify.com`;
    }

    const redirectUri = `${process.env.BACKEND_URL}/api/v1/shopify/callback`;
    const scopes = process.env.SHOPIFY_SCOPES;
    const state = workspaceId; 

    const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${process.env.SHOPIFY_API_KEY}&scope=${scopes}&redirect_uri=${redirectUri}&state=${state}`;

    res.redirect(installUrl);
});

export const callbackShopify = asyncHandler(async (req, res) => {
    const { shop, code, state } = req.query;
    const workspaceId = state; 

    if (!shop || !code || !workspaceId) {
        return res.status(400).send("Shopify se invalid callback request aayi hai");
    }

    try {
        const tokenResponse = await fetch(`https://${shop}/admin/oauth/access_token`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                client_id: process.env.SHOPIFY_API_KEY,
                client_secret: process.env.SHOPIFY_API_SECRET,
                code,
            }),
        });

        const tokenData = await tokenResponse.json();

        if (!tokenResponse.ok) {
            throw new Error(tokenData.error_description || "Access token nahi mil saka");
        }

        const accessToken = tokenData.access_token;

        let store = await Store.findOne({ shopDomain: shop, workspaceId });
        
        if (store) {
            store.accessToken = accessToken; 
            await store.save();
        } else {
            await Store.create({
                workspaceId,
                shopDomain: shop,
                accessToken
            });
        }

        res.redirect(`${process.env.FRONTEND_URL}/workspace-setup/amazon?shopify_status=success`);

    } catch (error) {
        console.error("Shopify OAuth Error:", error);
        res.redirect(`${process.env.FRONTEND_URL}/workspace-setup/shopify?shopify_status=failed`);
    }
});