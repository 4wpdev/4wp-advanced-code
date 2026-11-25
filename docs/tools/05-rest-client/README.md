# 5. REST Client (Postman-style) — planned

Status: **later** (author decision 2026-11-19). Until then, REST API lessons use `curl` on a local site.

## Goal

A request builder for the `rest-api-for-wordpress-developers` course: method, URL, headers, auth, JSON body → simulated response (status, headers, body).

## Draft scope

- Scenarios in JSON, same idea as terminal profiles: request matcher → response.
- Matcher: method + route pattern (`/wp/v2/posts/{id}`) + optional body / header rules.
- Responses: status code, headers, JSON body, error variants (401, 403, 404, `rest_invalid_param`).
- Wizard steps with hints and reveal, like the terminal challenge.
- Shares UI parts with tool 6 (editor, response panel).

## Open questions

- Separate block or a mode of the GraphQL tool (shared "API client" core)?
- Live requests to the current site (read-only, own namespace) or simulation only?
