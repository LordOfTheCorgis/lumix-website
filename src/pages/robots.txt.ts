// Was public/robots.txt. An endpoint now so the dev deploy can shut crawlers
// out entirely while production keeps the real rules.
import type { APIRoute } from "astro";

// naming the search and AI bots changes nothing today (* already allows them),
// it just means tightening * later can't quietly drop us out of AI answers.
// a named group ignores * completely, so /admin/ has to be repeated in it
const PROD = `User-agent: Googlebot
User-agent: Bingbot
User-agent: OAI-SearchBot
User-agent: ChatGPT-User
User-agent: GPTBot
User-agent: PerplexityBot
User-agent: Perplexity-User
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: ClaudeBot
User-agent: Google-Extended
Allow: /
Disallow: /admin/

User-agent: *
Allow: /
Disallow: /admin/

Sitemap: https://lumixsolutions.org/sitemap-index.xml
`;

// Staging. Belt and braces with the noindex meta in Layout: robots.txt stops
// the crawl, the meta covers anything that got linked from elsewhere.
const DEV = `User-agent: *
Disallow: /
`;

export const GET: APIRoute = () =>
  new Response(import.meta.env.PUBLIC_DEPLOY_ENV === "dev" ? DEV : PROD, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
