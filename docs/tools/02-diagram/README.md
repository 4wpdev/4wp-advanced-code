# 2. Diagram (Mermaid)

Block `forwp/diagram` ("4WP Diagram"). Module option `forwp_ac_module_diagrams`.

## What it does

- Live Mermaid editor in Gutenberg, inline SVG on the frontend.
- Static PNG in the Media Library: direct URL + text description for pages, AI agents, API and cross-posting.
- Optional step playback, zoom.
- Markdown ```` ```mermaid ```` fences are converted to this block (`class-drive-capabilities.php`), used by LMS4WP / 4wp-drive imports.

## Static PNG (since 2.6.0)

- **Editor** renders a separate SVG without `<foreignObject>` (it taints the canvas) at the viewBox size ×2 and uploads it. Retries when the block has no PNG.
- **Admin → 4WP Adv. Code → Diagrams → Generate missing PNGs**: renders every diagram without an up-to-date PNG in the admin's browser and attaches it (`POST /diagram/attach`).
- Attachment meta `_forwp_ac_diagram_code_hash` = hash of the source; status `ready | missing | stale`.
- **Empty title / description** come from the text around the diagram: heading above (numbered when several) → post title; paragraph right before / after → description built from the Mermaid nodes. Block fields always win.
- File name: post title + diagram title (Cyrillic transliterated).
- **Page**: under the figure — description + link to the PNG, `data-forwp-png-url`. Option "Show description and PNG link" (default on); off = `screen-reader-text`, still in the HTML for agents.

## Checklist: change the logo on diagram PNGs

The plugin has no logo field of its own. It takes the site logo (option `site_logo`), else the theme's `custom_logo`, else the site icon; with none of them it writes the site name.

- [ ] Change the logo: Appearance → Editor → header → Site Logo block → Replace → Save. This changes the logo of the whole site, not only of the diagrams.
- [ ] The logo file is in the Media Library of the same site (a file from another domain is skipped).
- [ ] 4WP Adv. Code → Diagrams → "Logo on diagram images (Site Identity)" is on → Save settings.
- [ ] Same page → "Generate missing PNGs". After a logo change the old PNGs count as stale and are redrawn. Keep the tab open until it ends.
- [ ] Open one new PNG and check the logo at the bottom right.

The logo is only on the PNG. The live diagram on the page (SVG) has none. Turning the option off does not redraw old PNGs.

## Cross-posting (4WP Social ≥ 0.10.0)

Filter `forwp_social_article_body` replaces ```` ```mermaid ```` fences (and untagged Mermaid fences) with `![description](png-url)` + caption. The fence is matched to the post's diagram block by source hash. No ready PNG → `WP_Error` (409): API posting stops, the extension gets the error text.

## Attributes

`code`, `svg`, `pngId`, `title`, `description`, `caption`, `theme`. Uses context `postId`.

## REST / GraphQL

- `POST /forwp-advanced-code/v1/diagram/png` — `dataUrl`, `title`, `alt`, `postId`, `pngId`, `code`.
- `POST /forwp-advanced-code/v1/diagram/attach` — `postId`, `hash`, `pngId` (edit_post).
- `GET  /forwp-advanced-code/v1/diagrams/missing` — manage_options.
- `GET  /forwp-advanced-code/v1/diagrams/{post_id}` — public for viewable posts (no SVG), full for editors.
- `forwp_diagrams` on `/wp/v2/{type}/{id}` for every public REST post type (filter `forwp_ac_diagram_rest_post_types`): `title`, `description`, `caption`, `alt`, `pngUrl`, `width`, `height`, `mime`, `status`, `code`.
- WPGraphQL: `forwpDiagrams` on `ContentNode` with the same fields.

## Files

`src/blocks/diagram/*`, `src/admin/diagram-png.js`, `includes/class-diagram-*.php` (`class-diagram-images.php` — PNG lookup, context, Markdown).
