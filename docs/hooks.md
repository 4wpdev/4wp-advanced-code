# Hooks

## Terminal

| Hook | Type | Args | Purpose |
|---|---|---|---|
| `forwp_ac_terminal_profile_data` | filter | `?array $data`, `string $profile` | Return profile data (same format as the JSON files) to serve `$profile` without a file. `null` — read the JSON file as usual. Used by LMS4WP for lesson terminals built from course chapter data. |
| `forwp_ac_terminal_title` | filter | `string $title`, `string $profile`, `array $attributes` | Terminal header title (default `<profile> — bash`). |
| `forwp_ac_terminal_templates_dir` | filter | `string $dir` | Bundled (read-only) profiles directory. |
| `forwp_ac_terminal_profiles_dir` | filter | `?string $dir` | Custom profiles directory. |
| `forwp_ac_terminal_profile_saved` | action | `string $slug`, `array $data` | After a custom profile is saved. |
| `forwp_ac_terminal_profile_deleted` | action | `string $slug` | After a custom profile is deleted. |

## Terminal scenario (stateful profiles)

Optional profile fields — classic profiles work unchanged.

| Field | Where | Meaning |
|---|---|---|
| `state` | profile | Initial state, flat keys: `{"repo": false, "file": "untracked"}` |
| `persist` | profile | `"session"` (default, sessionStorage) or `"none"` |
| `stateKey` | profile | Memory key shared by terminals (default: profile slug) |
| `pattern` with `{name}` | command | Captures one token or a quoted string; `{name...}` — the rest of the line. Literal parts are case-insensitive |
| `example` | command | Runnable sidebar example for a pattern |
| `variants` | command | `[{ "when": {...}, "output", "tip", "set" }]` — first matching variant wins, else the entry itself |
| `when` | variant | Exact value, `"~"` non-empty, `"!"` empty/false/0, `">0"` number above |
| `set` | command / variant | State changes after the command; `"+1"` increments; values may use templates |
| `reset` | command / variant | `true` — back to the initial state |

Templates in `output`, `tip`, `set`: `{name}` (capture), `{state.key}`, `{name|basename}` (last path segment without `.git`).
Without `{…}` placeholders a `pattern` is a prefix match and `{param}` is the 4th word (legacy).
Focus never scrolls the page (`preventScroll`).
