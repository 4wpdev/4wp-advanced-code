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
