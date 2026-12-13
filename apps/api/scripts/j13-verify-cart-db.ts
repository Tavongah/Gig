import "./local-regression-isolate.js";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const uid = process.env.J13_USER_ID;
if (!uid) throw new Error("J13_USER_ID missing");
const cart = await prisma.shoppingCart.findUnique({
  where: { userId: uid },
  include: { items: true, claims: true }
});
console.log(
  JSON.stringify({
    itemCount: cart?.items.length ?? 0,
    items: cart?.items.map((item) => ({
      name: item.name,
      qty: item.quantity,
      cents: item.unitPriceCents
    })),
    receipts: cart?.claims.length ?? 0,
    revision: cart?.revision ?? null
  })
);
await closeLocalTestResources();
