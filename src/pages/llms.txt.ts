// plain-text summary for AI tools. google says it ignores this file, it's here
// for whoever doesn't. built from the game data so prices can't go stale
import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { links } from "../config";
import { price } from "../lib/order";

export const GET: APIRoute = async () => {
  const site = "https://lumixsolutions.org";
  const live = (await getCollection("games"))
    .filter((g) => g.data.status === "live")
    .sort((a, b) => a.data.shortLabel.localeCompare(b.data.shortLabel));
  const games = live.map((g) => {
    const from = Math.min(...g.data.plans.map((p) => p.pricing.monthly));
    return `- [${g.data.label}](${site}/games/${g.data.slug}/): from ${price(from)} a month`;
  });

  const body = `# Lumix Solutions

> Game server, Discord bot and application hosting in Dallas, Ashburn and Miami. Lumix Solutions LLC.

## Hosting
${games.join("\n")}

## More
- [Regions and hardware](${site}/regions/)
- [Infrastructure and DDoS protection](${site}/infrastructure/)
- [Lumi-Panel control panel](${site}/panel/)
- [Server status](${site}/status/)
- [Guides](${site}/guides/)
- [Free tools](${site}/tools/)
- [Refund policy](${site}/refund-policy/)

## Contact
- ${links.email}
- ${links.discord}
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
