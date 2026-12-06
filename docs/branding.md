# SEIKO TAILORS branding

The application name is **SEIKO TAILORS**. Jinam remains the assistant's name.

The approved full logo is `public/brands/seiko-logo-approved.webp` (large initial S). Documents use its background-compatible `seiko-logo-document.svg` rendition. Do not substitute the old thin-letter `seiko-logo.png` or `seiko-logo-transparent.png` assets.

Favicons, installation icons and the access-screen mark use the approved logo's collar motif: deep navy, gold and cream. Their editable sources are `public/favicon.svg` and `public/app-icon.svg`; PNG variants provide browser and mobile compatibility. The app uses the Seiko theme rather than the old black Jinam monogram identity.

Keep metadata, web manifest, touch icons and service-worker asset versions aligned when changing application identity.

Keep the manifest link stable at `/manifest.webmanifest?v=5`; the explicit app ID `/` matches the original root start URL. Increment icon asset URLs when changing identity. Chrome may ask users to review name/icon changes in its app menu. Settings → App & Updates exposes installation and a user-triggered reload; normal releases remain shared with the Cloudflare URL, with no forced mid-entry reload.
The standard collar artwork fills more of the icon canvas and has a transparent background. Standard PNG exports retain alpha. Version 8 also provides separate opaque cream Apple-touch and maskable exports; maskable artwork has additional safe-area padding. Do not replace the transparent standard icons with the maskable exports.
The collar buttons use the same gold as the top collar band, not cream or white.

Installed-icon compatibility: metadata, manifest, access mark and Settings share `app/lib/app-icons.ts` paths mirrored in the manifest and service worker. Use physically versioned filenames under `public/icons/`, not only query-string revisions. Retain existing asset paths for old installations. The stable ID `/`, start URL `/` and manifest URL are unchanged. Apple touch metadata explicitly selects the 180px icon; launcher adoption must still be checked on real desktop, Android and iOS installations. Reloading app content is not proof that a stored shortcut icon updated.

## Public installation branding access — 6 December 2026

Cloudflare Access originally redirected anonymous requests for the Apple-touch icon and manifest to its HTML sign-in page. Correct HTML metadata and valid PNG exports alone did not resolve that delivery failure.

The live Cloudflare Access application **SEIKO Public Install Branding** (`2f193456-e3e3-4704-bca8-4446b71a5089`) uses the **Public SEIKO Branding Only** policy (`bdaff7e8-8a1f-4448-be86-b8b7f6047dd2`, Bypass / Include Everyone) for these destinations only:

- `seiko-system-v2-app.jinampanc.workers.dev/icons/*`
- `seiko-system-v2-app.jinampanc.workers.dev/manifest.webmanifest`
- `seiko-system-v2-app.jinampanc.workers.dev/apple-touch-icon.png`

These paths contain public application branding, not customer media or business records. The original Worker Access application and its account-member policy remain unchanged. Do not expand this exception to the root, `/api/`, uploads, document exports or other business data.

Verification must use anonymous HTTP requests with redirects disabled. On 6 December 2026, both `/icons/seiko-collar-gold-v8-180.png` and `/apple-touch-icon.png` returned HTTP 200, `image/png`, and bytes matching the committed assets. `/manifest.webmanifest?v=5` returned HTTP 200, `application/manifest+json`, matching the committed manifest. The root, `/api/erp/orders` and `/api/erp/billing` still redirected to Cloudflare Access sign-in. An HTTP 200 HTML sign-in response after following redirects is not a successful icon check.

This is a live Access configuration change; it requires no app redeployment. Final iPhone confirmation is Safari → reload the authenticated app → Share → Add to Home Screen. Check that preview before replacing an existing shortcut. Existing Home Screen icons may retain their previous artwork.
