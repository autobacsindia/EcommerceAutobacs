# Roavcorp.com launch checklist

For launch day. About 30 minutes, most of it waiting for the security certificate (SSL).

The site was checked on 11 Dec 2026. All 8 pages and the "page not found" page work on computer and phone. No links or photos are broken. Each page has its own title, description and share picture.

## What we already know about the domain

- **roavcorp.com is registered with Hostinger** (it renews in Nov 2031).
- **Its DNS is already run by Hostinger**: the nameservers are `artemis.dns-parking.com` and `hermes.dns-parking.com`.
- Today the address shows Hostinger's "Parked domain" page. That changes once the site is uploaded.

Because the domain, DNS and hosting are all at Hostinger, you won't need to change anything at another company.

---

## Before launch: please confirm these facts

The site shows these facts. I did not make any of them up, but please check them, because I can't confirm them myself. To change one, tell Claude which one, or edit `src/content/site.ts`.

1. **Office address:** "9th Floor, Jomer Symphony, Vyttila, Kochi, Kerala, India".
   - This address was taken off the autobacsindia.com contact page during the rebrand. Is it still the right office for Roavcorp?
   - The address has no PIN code. Please send it.
2. **Company registration details.** Indian company law expects a company's website to show its **CIN** and **registered office address**. Please send:
   - the CIN of Roavion Automotive Private Limited;
   - its registered office address (if different from the office above);
   - the GSTIN, if you want it shown (optional).
3. **Legal name in the footer:** "© 2026 Roavion Automotive Private Limited. Roavcorp is a Roavion company." Is that the right legal name?
4. **Contact details:**
   - The email is `info@roavion.com` (careers: `careers@roavion.com`), because no `@roavcorp.com` mailboxes exist yet.
   - The phone and WhatsApp number is +91 98952 57905, the same number the Autobacs store uses.
   - The hours are Monday to Saturday, 10:00 to 18:00.

   Are all of these right?
5. **Numbers on the home page:** 940+ products, 35+ global brands, 45+ installation partners, All-India delivery. They match the Roavion site. Are they still current?
6. **Investors page:** it says our software "already runs a **profitable**, national e-commerce business". Only say this if it's true. If not, we'll soften it to "a national e-commerce business".
7. **Leadership page:** Sachin Thankaraj, Pathumwadee Manu, Herald Winston Pottipati and Shyamnadh R, with the same photos and titles as the Roavion site. Is anyone missing, or is any title out of date?
8. **LinkedIn link:** it points to the **Roavion** LinkedIn page. Is that right, or is there a Roavcorp page?

Small fixes take about 10 minutes, plus a new zip.

---

## Launch day, step by step

### Step 1: Get the website file (1 minute)

The ready-to-upload file is **`roavcorp-site.zip`** on your Mac's Desktop. It was built on 11 Dec 2026 from the checked code.

If any fact above changes, it needs a fresh zip. A developer or Claude makes it like this:

```bash
cd Front-end/roavcorp && npm ci && npm run package
```

That writes a new `roavcorp-site.zip` in the `Front-end/roavcorp` folder.

### Step 2: Make sure roavcorp.com has a website slot in Hostinger (2 minutes, only you can do this)

1. Log in to **hpanel.hostinger.com** (the Hostinger login is yours alone, and Claude never sees it).
2. Go to **Websites**.
   - **If roavcorp.com is listed:** go to step 3.
   - **If it isn't listed:** click **Add website**, pick **roavcorp.com**, and when it offers a builder or WordPress, choose to **start with an empty website** (the wording varies; skip any website builder or WordPress install). Hostinger points the domain at the new website itself, because it already runs the DNS.

### Step 3: Upload the site (5 minutes)

1. Go to **Websites → roavcorp.com → Dashboard → File Manager**.
2. Open the **`public_html`** folder.
3. Delete everything inside it. Today that's only Hostinger's placeholder page, such as `default.php` or `index.php`.
4. Click **Upload → File** and pick `roavcorp-site.zip`.
5. Right-click the zip → **Extract**. When it asks where, type **`.`** (a single dot), so the files land in `public_html` itself, not in a new folder.
6. Check that **`index.html`** and **`.htaccess`** now sit directly inside `public_html`.
   - If you can't see `.htaccess`, turn on **Show hidden files** in the File Manager settings. The site needs this file.
7. Delete the zip from `public_html`.

### Step 4: DNS records (check only, 2 minutes)

Go to **Domains → roavcorp.com → DNS / Nameservers → DNS records**. You should see:

| Type  | Name  | Points to                                      |
|-------|-------|------------------------------------------------|
| A     | `@`   | your Hostinger website's IP address (shown in **Websites → roavcorp.com → Dashboard**, under the plan details) |
| CNAME | `www` | `roavcorp.com`                                 |

- If the **A** record still shows the parking address `2.57.91.91`, and the dashboard shows a different IP, change it to the dashboard IP. Usually Hostinger does this by itself in step 2.
- Delete any **second** A record for `@` or `www` that points somewhere else.
- Don't touch any **MX** records. There are none today, and the site doesn't need them.

DNS changes usually show within 15 minutes, but can take a few hours.

### Step 5: SSL, the padlock (5 to 30 minutes, mostly waiting)

1. Go to **Websites → roavcorp.com → Security → SSL**.
2. If the free certificate isn't **Active**, click **Install SSL** and choose the free one, covering `roavcorp.com` and `www.roavcorp.com`.
3. Wait until it says **Active**. It can take up to about 30 minutes after the DNS points correctly.
4. Leave **Force HTTPS** off or on as you like. The site's own `.htaccess` file already sends every visitor to `https://roavcorp.com`.

### Step 6: Check it's live (5 minutes)

Open a **private / incognito** window on the computer, and then on your phone:

- [ ] **https://roavcorp.com** shows the home page ("Technology for the automotive aftermarket.") with a padlock.
- [ ] **http://roavcorp.com** and **https://www.roavcorp.com** both end up at **https://roavcorp.com**.
- [ ] **https://roavcorp.com/about** opens the About page, and still shows it after you press **refresh**. If refresh shows an error, `.htaccess` is missing: redo step 3.6.
- [ ] Click every menu item: About, Brands, Leadership, Careers, Press, Investors, Contact. On the phone, use the ☰ menu.
- [ ] Leadership: all 4 photos show.
- [ ] **https://roavcorp.com/xyz** shows the site's own "This page doesn't exist." page.
- [ ] On Contact, tap the phone number (it should start a call) and WhatsApp (it should open a chat).
- [ ] **https://roavcorp.com/sitemap.xml** lists 8 addresses. **https://roavcorp.com/robots.txt** shows `Allow: /`.
- [ ] Paste `https://roavcorp.com` into a WhatsApp chat to yourself. A dark preview card with the Roavcorp name should appear.

If any box fails, send Claude a screenshot and the address you opened.

### Step 7: After launch (optional, 10 minutes, only you can do these)

- **Google Search Console:** add `roavcorp.com` as a property. Hostinger can add the verification record for you. Then submit `https://roavcorp.com/sitemap.xml`, so Google finds the site in days, not weeks.
- **LinkedIn:** add `https://roavcorp.com` as the website on the company page.
- **Roavion site:** link to roavcorp.com from roavion.com, if you want the group sites to point at each other.

---

## Things only you can do

- **Log in to Hostinger** (hPanel) and do the upload, DNS and SSL steps above. Never paste the password into a chat.
- **Domain:** it's registered at Hostinger, so there's nothing to do at another registrar. Auto-renew is worth switching on (it expires Nov 2031).
- **Email:** there are no `@roavcorp.com` mailboxes. To create them, go to **Hostinger → Emails** and create, for example, `info@roavcorp.com`, which adds the MX records itself. Then tell Claude, and the site's addresses will be switched in `src/content/site.ts`. Until then, the site uses `info@roavion.com`, which already works.
- **Logo:** the site uses a text logo, "R ROAVCORP". If you have a designed logo, send it and it will replace the text logo.

## Known limits (by design)

- **No contact form.** People reach you by email, phone or WhatsApp, so there's no form to spam.
- **No analytics or cookies.** That's why there's no cookie banner. Analytics can be added later if you want visitor numbers.
- **Updates go live only when a new zip is uploaded.** Nothing updates by itself.
