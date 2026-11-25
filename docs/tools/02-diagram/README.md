# 2. Diagram (Mermaid)

Block `forwp/diagram` ("4WP Diagram"). Module option `forwp_ac_module_diagrams`.

## What it does

- Live Mermaid editor in Gutenberg, inline SVG on the frontend.
- PNG copy for SEO / social (uploaded via REST).
- Optional step playback, zoom.
- Markdown ```` ```mermaid ```` fences are converted to this block (`class-diagram-markdown.php`), used by LMS4WP / 4wp-drive imports.

## Attributes

`code`, `svg`, `pngId`, `title`, `description`, `caption`, `theme`.

## REST / GraphQL

- `POST /forwp-advanced-code/v1/diagram/png`
- `GET  /forwp-advanced-code/v1/diagrams/{post_id}`
- If WPGraphQL is active, diagram data is also exposed in the schema (`Diagram_Rest::register_graphql()`).

## Files

`src/blocks/diagram/*`, `includes/class-diagram-*.php`.
