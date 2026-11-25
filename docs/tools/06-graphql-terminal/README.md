# 6. GraphQL Terminal

Block `forwp-advanced-code/graphql` ("4WP GraphQL Terminal"). Module option `forwp_ac_module_graphql` (default on).
Main practice tool for `LMS4WP/courses/graphql-for-wordpress-developers`.

## Decision (ADR-001, 2026-11-25)

- **Browser only.** GraphQL.js (`graphql` v16, MIT) parses, validates and executes queries in the browser. No server part, no REST calls, no WPGraphQL plugin: works on any host.
- **Training schema** with WPGraphQL type names (`RootQuery`, `RootQueryToPostConnection`, `PostIdType`…) and sample data. Not connected to the site.
- **Real errors**: syntax and validation messages come from GraphQL.js, the same reference implementation WPGraphQL uses (`Cannot query field "titel" on type "Post". Did you mean "title"?`).
- **Task check** = valid query + AST rules (field paths, arguments, fragments, variables, response data).
- Rejected: live GraphiQL / WPGraphQL (prod load and risk), server-side graphql-php (needs the server), terminal `curl` (one-line only).

## UI

Run (Ctrl/Cmd + Enter), Prettify, Reset, Docs explorer, Variables (JSON), Response with timing, error lines marked in the gutter, simulated auth toggle (Public / Logged in). Challenge panel: steps, feedback, Show solution after N attempts, completion. Progress is kept in `sessionStorage`.

## Files

| Path | Role |
|------|------|
| `src/blocks/graphql/graphql-app.js` | UI, run loop, docs explorer |
| `src/blocks/graphql/mock-resolvers.js` | Resolvers over sample data: global IDs, connections, idType, auth-gated mutations |
| `src/blocks/graphql/check.js` | Step rules |
| `src/blocks/graphql/highlight.js` | GraphQL / JSON tokenizers |
| `includes/class-graphql-profiles.php` | Reads profiles and schemas |
| `includes/blocks/class-graphql-block-render.php` | Shell + JSON payload (profile, SDL, data) |
| `assets/data/graphql/schemas/wpgraphql-training.{graphql,json}` | Schema SDL + sample data |
| `assets/data/graphql/profiles/*.json` | Profiles (`_template.json` = format) |

Bundle: `view.js` ≈ 175 KB minified, ≈ 46 KB gzip, loaded only on pages with the block.

## Profile format

See `assets/data/graphql/profiles/_template.json`. No `steps` → playground. Top level: `title`, `description`, `schema`, `endpoint`, `auth`, `starter`, `variables`, `steps[]`, `completion`.
Step: `title`, `hint`, `body`, `auth`, `starter`, `variables`, `check`, `feedback_wrong`, `feedback_correct`, `reveal_after_attempts`, `solution`, `solution_variables`.

## Check rules (`check.must` / `check.must_not`)

| Rule | Meaning |
|------|---------|
| `{ "field": "posts.nodes.title" }` | Selection path (aliases ignored, fragments expanded); `*.title` = any path ending in title |
| `{ "arg": "posts.first", "value": 5 }` | Argument, variables resolved; nested input: `posts.where.categoryName` |
| `{ "operation": "mutation" }` | Operation type |
| `{ "uses": "fragment" }` | `fragment`, `variable`, `alias`, `directive`, `inline-fragment` |
| `{ "data": "post.title", "value": "…" }` | Response data path |
| `{ "error": "regex" }` | Response must contain this error (then invalid queries are allowed) |
| `{ "text": "…" }`, `{ "regex": "…" }` | Raw text, comments ignored |

Every rule may have `hint`. Without an `error` rule a step passes only if the query is valid and returns no errors.

## Hooks

| Hook | Type | Purpose |
|------|------|---------|
| `forwp_ac_graphql_profile_data` | filter `( ?array $data, string $slug )` | Serve a profile without a file (LMS4WP lessons) |
| `forwp_ac_graphql_schema` | filter `( ?array $schema, string $name )` | Provide `{ sdl, data }` without files |
| `forwp_ac_graphql_profiles` | filter `( array $list )` | Editor dropdown list |
| `forwp_ac_graphql_profiles_dir`, `forwp_ac_graphql_schemas_dir` | filter | Directories |

## Bundled profiles

- `wpgraphql-playground` — free playground.
- `wpgraphql-first-queries` — 8 steps: settings, list, reading an error, single by slug, related data, variables, fragments + pagination, mutation + auth.

## Next

- SEO JSON-LD for the block (open).
- More schema coverage (menus, comments, ACF-style fields) when the course needs it.
- Shared "API client" core with tool 5 (REST Client).
