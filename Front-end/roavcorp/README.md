# Roavcorp website (roavcorp.com)

The corporate site for Roavcorp, the technology company of the Roavion group. It's a fixed (static) Next.js site and is fully separate from the shop in `Front-end/web`.

- **Edit text:** `src/content/site.ts` (emails, phone, links, services, the Autobacs India case study) and `src/content/people.ts` (leadership). Photos go in `public/people/`.
- **Run locally:** `npm install`, then `npm run dev`, then open http://localhost:3100.
- **Check:** `npm run lint`, then `npm run build`. The build writes plain HTML to `out/`.

## Hosting (one-time, done by the owner)

1. Vercel → Add New Project → this repo → **Root Directory `Front-end/roavcorp`**. The framework is detected from `vercel.json`.
2. Vercel → Project → Domains → add `roavcorp.com` and `www.roavcorp.com`.
3. In the domain's DNS (for example Cloudflare), add the records Vercel shows: an A record for the apex and a CNAME for `www`.

`vercel.json`'s `ignoreCommand` skips a Roavcorp build when nothing under this folder changed. A shop-only change never rebuilds this site. This app also has no effect on the shop's Vercel or Railway projects.

## Known gaps
- No Roavcorp logo yet: `src/components/Logo.tsx` draws a text wordmark.
- No `@roavcorp.com` mailboxes yet: contact addresses use `@roavion.com`.
- No contact form, by design: contact is by email, phone or WhatsApp.
