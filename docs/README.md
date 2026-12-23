# 4WP Advanced Code — Documentation

The plugin is a set of interactive tools for technical content and LMS4WP courses.
It started as one thing: a wrapper over `core/code` (August 2025, "weekend challenge", see `history/`).

## Tools

| # | Tool | Block | Module option | Status |
|---|------|-------|---------------|--------|
| 1 | [Advanced Code Block](tools/01-code-block/README.md) | `forwp/advanced-code` + `core/code` wrapper | `forwp_ac_module_code` | Released (WP.org 1.0.x) |
| 2 | [Diagram (Mermaid)](tools/02-diagram/README.md) | `forwp/diagram` | `forwp_ac_module_diagrams` | In repo (2.x), not on WP.org |
| 3 | [Terminal](tools/03-terminal/README.md) | `forwp-advanced-code/terminal` | `forwp_ac_module_terminal` | In repo (2.x), not on WP.org |
| 4 | [IDE Wizard](tools/04-ide-wizard/README.md) | `forwp-advanced-code/ide` | `forwp_ac_module_ide` | In repo (2.x), not on WP.org |
| 5 | [REST Client (Postman-style)](tools/05-rest-client/README.md) | — | — | Planned (later, decision 2026-11-19) |
| 6 | [GraphQL Terminal](tools/06-graphql-terminal/README.md) | `forwp-advanced-code/graphql` | `forwp_ac_module_graphql` | In repo (2.x), MVP |
| 7 | [SQL Terminal](tools/07-sql-terminal/README.md) | `forwp-advanced-code/sql` | `forwp_ac_module_sql` | In repo, not released |

## Tool ↔ courses (LMS4WP)

| Tool | Courses in `4wp-publish-hub/LMS4WP/courses/` |
|------|----------------------------------------------|
| Code Block | all courses (code sections) |
| Diagram | all courses (Mermaid in lessons) |
| Terminal | `git-for-wordpress-developers`, `woocommerce-development` (WP-CLI) |
| IDE Wizard | `woocommerce-development`, `php-for-wordpress-developers` (hooks practice) |
| REST Client | `rest-api-for-wordpress-developers` |
| GraphQL Terminal | `graphql-for-wordpress-developers` |
| SQL Terminal | `wordpress-database-architecture` |

## Shared rules

- All interactive tools are **simulators**: scenarios in JSON, no code runs on the server.
- Every tool has its own module toggle (Settings → 4WP Advanced Code).
- Every tool has its own SEO handler (JSON-LD) where it makes sense.
- REST namespace: `forwp-advanced-code/v1`.

## Other files

- `tools/03-terminal/hooks.md` — terminal hooks and scenario fields.
- `tools/06-graphql-terminal/COURSE-GUIDE.md` — how a course agent writes GraphQL practice (schema, data, rules, `npm run check:graphql`).
- `history/` — the original roadmap, checklist and course notes from the first version (kept as-is, source for the plugin story series).
