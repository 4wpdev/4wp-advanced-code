# GraphQL Terminal — guide for the course agent

For the agent that writes practice for **GraphQL for WordPress Developers**
(`4wp-publish-hub/LMS4WP/courses/graphql-for-wordpress-developers/`, angle: `00-angle.md`).
Read this file first, then `README.md` next to it for the full reference.

## 1. What the tool is

Block `forwp-advanced-code/graphql` (plugin 4wp-advanced-code ≥ 2.4.0).

- The learner writes a query, optional Variables (JSON), presses **Run** and sees a WPGraphQL-like JSON response.
- Everything runs **in the browser** (graphql-js) against a **training schema with sample data**. Nothing hits the site, WPGraphQL is not installed. Works on any host.
- Errors are real GraphQL errors (syntax, `Cannot query field … Did you mean …`, variable type errors).
- **Docs** panel = schema explorer. **Public / Logged in** toggle = simulated auth (mutations need Logged in).
- A profile without `steps` is a **playground**; with `steps` it is a **challenge** (steps, hints, Show solution, completion).

## 2. What you produce

One **profile JSON** per practice (usually one per lesson, 3–8 steps).
Format: `assets/data/graphql/profiles/_template.json`. Working example: `wpgraphql-first-queries.json` (8 steps).

Rules for content:
- Titles, hints, feedback, queries — **English** (course rule: terminals/IDE in English).
- One idea per step. Hint = what to do. `body` = one or two sentences of why.
- Every step with `check` must have `solution` (+ `solution_variables` if it uses variables).
- `starter` must be close but **not** already correct.
- Use only fields that exist in the training schema (section 4). If a lesson needs more, ask the author to extend the schema — do not invent fields.
- Field names, slugs and values in the hint must match the lesson text (ADR 0009 in LMS4WP: same names in text and practice).

## 3. Check rules

`check.must` (all must pass) and `check.must_not` (none may pass). Each rule may have `hint`.

| Rule | Use for |
|------|---------|
| `{ "field": "posts.nodes.title" }` | The learner selected this path. Aliases ignored, fragments expanded. `"*.title"` = anywhere |
| `{ "arg": "posts.first", "value": 3 }` | Argument value (variables are resolved). Nested: `"posts.where.categoryName"` |
| `{ "uses": "variable" }` | `variable`, `fragment`, `alias`, `directive`, `inline-fragment` |
| `{ "operation": "mutation" }` | Operation type |
| `{ "data": "post.title", "value": "…" }` | Response contains this value — proves Variables were set right |
| `{ "error": "not allowed" }` | Step is about reading an error: the response must contain it (regex) |
| `{ "text": "…" }` / `{ "regex": "…" }` | Last resort; prefer AST rules |

Without an `error` rule a step passes only if the query is valid **and** returns no errors.
Prefer `field` / `arg` / `uses` / `data` over `regex`: they accept any formatting and any valid way to write the query.

## 4. Training schema (`wpgraphql-training`)

SDL: `assets/data/graphql/schemas/wpgraphql-training.graphql`. Data: `wpgraphql-training.json`.
Type names follow WPGraphQL (`RootQuery`, `RootMutation`, `RootQueryToPostConnection`, `PostIdType`…).

**Root fields:** `generalSettings`, `viewer`, `node(id)`, `posts`, `post(id, idType)`, `pages`, `page`, `users`, `user`, `categories`, `category`, `tags`, `tag`, `mediaItems`, `mediaItem`.
Connections take `first`, `last`, `after`, `before` (default 10, max 100) and return `nodes`, `edges { cursor node }`, `pageInfo { hasNextPage hasPreviousPage startCursor endCursor }`.

**posts `where`:** `search`, `categoryName` (slug), `categoryId`, `tag` (slug), `author`, `authorName` (slug), `status` (needs Logged in except PUBLISH), `orderby: [{ field: DATE|MODIFIED|TITLE|SLUG, order: ASC|DESC }]`.

**Post:** `id`, `databaseId`, `title(format)`, `slug`, `uri`, `link`, `date`, `modified`, `status`, `excerpt(format)`, `content(format: RAW|RENDERED)`, `commentCount`, `author { node { … } }`, `featuredImage { node { sourceUrl(size) altText } }`, `categories`, `tags`.
**Page:** same without excerpt/categories/tags. **User:** `name`, `slug`, `username`, `uri`, `description`, `email` (null unless Logged in), `posts`. **Category / Tag:** `name`, `slug`, `uri`, `description`, `count`, `posts`. **MediaItem:** `title`, `altText`, `mimeType`, `sourceUrl(size: THUMBNAIL|MEDIUM|LARGE)`, `mediaItemUrl`.

**Mutations** (Logged in only, changes live in the tab): `createPost`, `updatePost`, `deletePost(forceDelete)`.
Public error: `Sorry, you are not allowed to create posts as this user`.

**Sample data (use these values in tasks):**
- Site: "4WP Training Blog", `https://training.4wp.dev`.
- Posts (newest first): 107 `nextjs-blog-wpgraphql`, 106 `caching-graphql`, 105 `rest-or-graphql`, 104 `cursor-pagination`, 103 `fragments-keep-components-honest`, 102 `first-wpgraphql-query`, 101 `hello-headless`; 108 `securing-graphql-endpoint` is a **draft** (visible only Logged in).
- Pages: 201 `about`, 202 `contact`.
- Users: 1 Ada Admin `ada` (viewer when Logged in), 2 Ben Builder `ben`, 3 Cara Coder `cara`.
- Categories: `headless`, `graphql` (5 posts), `rest-api`, `performance`. Tags: `nextjs`, `fragments`, `pagination`, `caching`.
- Global ID = base64 of `post:101` / `user:1` / `term:3`, e.g. `cG9zdDoxMDE=`.

## 5. What fits the terminal (by course section)

| Section | Fits | Not in the terminal |
|---------|------|---------------------|
| 1. Fundamentals | fields and shape, Docs explorer, reading errors, `node(id)` and global IDs, GraphQL vs REST (one request for related data) | introspection queries (`__schema`) — work, but keep them short |
| 2. Queries, Fragments, Mutations | arguments, `idType`, variables, aliases, fragments, `edges`/`nodes`, cursor pagination, `where`, mutations + auth | real auth flows (JWT, Application Passwords) — explain in text |
| 3. Extending the Schema | *query side only* (e.g. "query the new field") after the schema is extended | `register_graphql_field` code → **IDE** practice |
| 4. Security and Performance | private fields (`email` null), drafts hidden for public, `first` limits | depth limits, persisted queries, caching headers — explain in text |
| 5. Testing | — | PHPUnit / `wp-graphql-testcase` → **IDE** practice |

Section 3 needs fields that are not in the training schema (e.g. a custom `readingTime` on Post). Ask the author to add them to the SDL + resolver data before writing those steps.

## 6. Verify before handing over

```bash
cd ~/Projects/4wpdev/4wp-advanced-code
npm run check:graphql -- path/to/your-profile.json
```

Each step must print `OK`: the solution passes, the starter does not. Fix every `FAIL`.

## 7. Where the profile goes (current status)

**LMS4WP integration is not built yet.** Terminal and IDE already have it (`terminal.json` / `ide.json` per module, ADR 0006 / 0010, ```` ```terminal ```` / ```` ```ide ```` fence in the lesson). The GraphQL equivalent is planned the same way:

- per module: `graphql.json` → `{ "lessons": { "<lesson-file>": { …profile… } } }`;
- in the lesson: a ```` ```graphql-terminal ```` fence;
- LMS4WP serves it through the `forwp_ac_graphql_profile_data` filter (already in the plugin).

Until that ADR is done and implemented (author's decision):
1. Write profiles as `module-N-*/graphql/<lesson-file>.json` in the course folder of the hub.
2. Check them with `npm run check:graphql`.
3. The author places them in the plugin or on a page manually.

Do not edit plugin code, LMS4WP code, or import anything to the site without the author's permission.
