# 7. SQL Terminal

Block `forwp-advanced-code/sql` ("4WP SQL Terminal"). Module option `forwp_ac_module_sql` (default on).
Practice tool for the course `wordpress-database-architecture`.

## Decisions

- **Browser only.** The engine is our own JavaScript. No query reaches the server or the site database.
- **Training database**: 12 WordPress core tables with their real indexes, `wp_wc_orders`, `wp_actionscheduler_actions` and a table of a deleted plugin. Sample rows are generated from rules in JSON.
- **One planner for EXPLAIN and for execution.** Rows are read by the plan and counted ("rows examined"), so a new index changes both.
- **MySQL 8 behaviour**: result values, error codes and texts, ONLY_FULL_GROUP_BY, strict mode, `utf8mb4_unicode_520_ci` comparison.
- `NOW()` is fixed by `now` in the database JSON, so results never change with the date.
- A query stops after 4 seconds or 2 million joined rows (error 3024).

## Supported

SELECT (joins, subqueries, derived tables, WITH, UNION, GROUP BY, HAVING, CASE), INSERT, UPDATE, DELETE (multi-table too), CREATE / ALTER / DROP / RENAME / TRUNCATE TABLE, CREATE / DROP INDEX, SHOW TABLES / COLUMNS / INDEX / CREATE TABLE / TABLE STATUS, DESCRIBE, EXPLAIN, transactions, `information_schema.tables`.

Not supported: window functions, recursive WITH, views, triggers, procedures, FULLTEXT, EXPLAIN ANALYZE. The terminal says so in its own message, without a MySQL error code.

## Files

| Path | Role |
|------|------|
| `src/blocks/sql/parser.js` | SQL → statements |
| `src/blocks/sql/values.js` | Types, comparison, functions |
| `src/blocks/sql/table.js` | Tables, indexes, sample row generator |
| `src/blocks/sql/planner.js` | Access paths, join order, EXPLAIN |
| `src/blocks/sql/engine.js` | `Database`: run, explain, reset |
| `src/blocks/sql/check.js` | Step rules (list at the top of the file) |
| `src/blocks/sql/sql-app.js` | UI |
| `src/shared/practice-ui.js` | Editor and helpers shared with GraphQL Terminal |
| `includes/class-sql-profiles.php` | Reads profiles and databases |
| `assets/data/sql/databases/{name}.{sql,json}` | Tables + sample rows |
| `assets/data/sql/profiles/*.json` | Profiles (`_template.json` = format) |

LMS4WP lessons: `<module>/sql/<lesson>.json` in the course package + fence ` ```sql-terminal ``` ` → profile `lms4wp-lesson-sql` (served through `forwp_ac_sql_profile_data`).
Sample rows: `{ "same": "column", "every": n }` repeats the values of another table, so an order has the same total in `wp_postmeta` and `wp_wc_orders`.

Filters: `forwp_ac_sql_profile_data`, `forwp_ac_sql_profiles`, `forwp_ac_sql_profiles_dir`, `forwp_ac_sql_database`, `forwp_ac_sql_databases_dir`.

## Checks

- `npm run check:sql` — every solution passes, no starter passes.
- `MYSQL=… SOCKET=… node bin/compare-sql-mysql.mjs` — runs `bin/sql-cases.sql` here and in a real MySQL. Use a separate empty server: the script drops databases `wordpress`, `wordpress_1`…

Compared with MySQL 8.0.35 on 2026-12-23: 151 queries, all results and errors the same; EXPLAIN the same in 80 of 82. Known differences: MySQL reads `PRIMARY` (type `index`) where we show `ALL` in one GROUP BY join, and "Range checked for each record" is shown as a hash join. The `rows` and `filtered` columns are estimates and are not compared.
