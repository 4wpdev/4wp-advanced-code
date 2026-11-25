# 1. Advanced Code Block

Where the plugin started. Enhances code on the frontend without content migration.

## Two entry points

- **`core/code` wrapper**: `Block_Wrapper` hooks `render_block` and replaces `core/code` output. Existing posts get the features with no edits.
- **`forwp/advanced-code` block**: own block (root `block.json`, editor `src/index.js`), dynamic, rendered by `includes/render.php`.

Both call `Block_Wrapper::build_enhanced_block()`, so the markup is the same.

## Features

- Highlight.js (bundled, `assets/highlight.min.js`) with auto-detection; extra languages incl. GraphQL and Liquid (`src/languages.js`).
- Copy and share buttons, anchors.
- Themes: `light`, `dark`, `terminal`.
- SEO: `Seo_Handler` collects snippets on `the_content` (priority 5) and prints one JSON-LD `WebPage` → `mainEntity[]` of `SoftwareSourceCode` in `wp_head` (priority 20).

## Settings

Admin → 4WP Advanced Code → **Code Block** (`forwp-advanced-code-code`).

| Option | Default |
|--------|---------|
| `forwp_advanced_code_default_language` | `auto` |
| `forwp_advanced_code_theme` | `light` |
| `forwp_advanced_code_seo_enabled` | `true` |

## Files

`includes/class-block-wrapper.php`, `includes/render.php`, `includes/class-seo-handler.php`, `src/index.js`, `src/languages.js`, `assets/frontend.js`.

## WP.org

This is the only tool released on WordPress.org (1.0.0 → 1.0.1). Everything else lives in 2.x in Git.
