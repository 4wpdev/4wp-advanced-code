# 3. Terminal

Block `forwp-advanced-code/terminal` ("4WP Terminal"). Module option `forwp_ac_module_terminal`.
Emulates a shell from JSON profiles. Nothing runs on the server.

## Modes

- **Classic profile**: `commands[]` with `command` (exact) or `pattern` (with captures).
- **Stateful scenario**: `state`, `set`, `variants`, `when` (see `hooks.md`).
- **Challenge**: `"type": "challenge"`, `steps[]` with `accepted`, `output`, hints, `reveal_after_attempts`, plus `completion`.

## Attributes

`profile`, `welcomeMessage`, `enableFullView`, `enableSticky`, `stickySide`.

## Profiles

- Bundled (read-only): `assets/data/terminal/*.json`.
- Custom (writable): uploads dir by default; override with `FORWP_AC_TERMINAL_PROFILES_DIR` → filter → option → default.
- Custom overrides bundled with the same slug.
- LMS4WP serves lesson terminals without files via the `forwp_ac_terminal_profile_data` filter.

## REST (`forwp-advanced-code/v1`)

| Route | Purpose |
|-------|---------|
| `GET /terminal-profiles` | List |
| `GET/POST/DELETE /terminal/{slug}` | Load / save / delete custom |
| `POST /terminal/{slug}/duplicate` | Copy template |
| `POST /terminal/{slug}/import` | Import |
| `GET /posts/{post_id}/terminal-data` | Terminal data of a post |

## Limits

One-line commands only. Multi-line input (GraphQL queries, JSON bodies) does not fit; that is why tools 5 and 6 are separate.

## Files

`src/blocks/terminal/*`, `includes/class-terminal-*.php`, `docs/tools/03-terminal/hooks.md`.
