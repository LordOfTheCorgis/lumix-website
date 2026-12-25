// every url in the built sitemap, handed to IndexNow after a prod deploy
import { readFileSync } from "node:fs";

const key = "64bf6b0a1ca541c58f4ccad29c443571";
const urlList = [...readFileSync("dist/sitemap-0.xml", "utf8").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
if (!urlList.length) throw new Error("no urls in the sitemap");

const res = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: "lumixsolutions.org", key, keyLocation: `https://lumixsolutions.org/${key}.txt`, urlList }),
});
console.log(`IndexNow: ${res.status} for ${urlList.length} urls`);
if (!res.ok) process.exit(1);
