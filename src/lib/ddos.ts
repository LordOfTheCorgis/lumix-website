// the one DDoS wording. providers per location confirmed 2026-12-22 from BGP and traceroute
// (all three announced through cloudflare, ashburn + dallas also hop through cosmic).
// no capacity figure on purpose: we have no provider document to back one.
export const DDOS =
  "DDoS mitigation is included on every plan. Network and transport layer (L3/L4) floods are filtered upstream by Cloudflare Magic Transit in Miami, and by Cloudflare Magic Transit with CosmicGuard behind it in Ashburn and Dallas. Our providers run the filtering, not us, and no mitigation catches everything. If an attack gets through, open a ticket.";
