# Roavcorp website (roavcorp.com)

The corporate site for Roavcorp, the technology company of the Roavion group. It's a fixed (static) Next.js site and is fully separate from the shop in `Front-end/web`.

- **Edit text:** `src/content/site.ts` (emails, phone, links, services, the Autobacs India case study) and `src/content/people.ts` (leadership). Photos go in `public/people/`.
- **Run locally:** `npm install`, then `npm run dev`, then open http://localhost:3100.
- **Check:** `npm run lint`, then `npm run build`. The build writes plain HTML to `out/`.
- **Zip for upload:** `npm run package`.

## Hosting: Hostinger (same as the Roavion site)

First launch: follow **[LAUNCH-CHECKLIST.md](LAUNCH-CHECKLIST.md)** (DNS, SSL, post-launch checks, facts to confirm).

The site is plain files. Hostinger serves them from the `public_html` folder of roavcorp.com. Nothing deploys by itself: a change goes live only when a new zip is uploaded.

**Make the zip**

`npm run package` builds the site and writes `roavcorp-site.zip` in this folder. The zip is not kept in git.

**Upload it (about 5 minutes)**

1. Log in to Hostinger → **Websites** → roavcorp.com → **Dashboard** → **File Manager**.
2. Open the `public_html` folder.
3. Delete what is in it (the first time, that is only Hostinger's "parked domain" placeholder; later it is the old copy of this site).
4. Click **Upload** → **File** → pick `roavcorp-site.zip`.
5. Right-click the uploaded zip → **Extract** → extract to `.` (this same folder, not a new sub-folder).
6. Check that `index.html` and `.htaccess` now sit directly inside `public_html`, then delete the zip.
7. Open https://roavcorp.com in a private window. Open https://roavcorp.com/about and press refresh: it must still show the About page.

If `.htaccess` is not visible, turn on "show hidden files" in File Manager settings. The site needs it.

**What `public/.htaccess` does**

- `/about` opens `about.html`, on a direct visit and on refresh. `/about.html` and `/about/` move to `/about`.
- Unknown addresses show the site's own 404 page.
- `http://` and `www.` both move to `https://roavcorp.com`.
- Pages are never cached, so an upload shows at once. Hashed JS/CSS/fonts under `/_next/static` are cached for a year, photos for a week.
- Hidden files are blocked and basic security headers are set.

SSL: in hPanel → **Security** → **SSL**, make sure the free certificate is active for roavcorp.com before testing https.

**Automatic upload on every merge (not set up)**

A GitHub Action could upload over FTP or SSH after each merge. It's only worth adding if the site changes often, since a manual upload takes 5 minutes. It needs the owner to save the Hostinger FTP/SSH login as GitHub repository secrets himself; never paste those in chat or commit them.

## Logo

The artwork is `brand/roavcorp-logo-original.png`. `python3 scripts/make-logo-assets.py .` (needs `pip install pillow numpy`) builds every logo file from it (icons come from the CR monogram, `brand/roavcorp-icon-original.png`): `public/logo-on-light.png` (white header), `public/logo-on-dark.png` (footer), `public/logo.png` (search engines), `src/app/favicon.ico`, `src/app/icon.png`, `src/app/apple-icon.png` and the share card `public/og.png` (made from `brand/og-base.png`). Re-run it if the logo changes, and bump `?v=` in `src/lib/meta.ts`.

## Known gaps
- No `@roavcorp.com` mailboxes yet: contact addresses use `@roavion.com`.
- No contact form, by design: contact is by email, phone or WhatsApp.
