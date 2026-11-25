# 4. IDE Wizard

Block `forwp-advanced-code/ide` ("4WP IDE Wizard"). Module option `forwp_ac_module_ide`.
A code editor with a step-by-step wizard. Run is simulated: PHP is not executed.

## Modes

- **Hooks tour**: one wizard per WordPress hook (read → example → practice → quiz → done). Hook data: `assets/data/ide-quiz/*.json` (`_template.json` is the format).
- **Practice profile**: lesson tasks loaded from `GET /ide/practice/{profile}` (LMS4WP `ide.json`).

## Attributes

`hookType`, `hookSlug`, `tourMode`, `selectedHooks`, `practice`.

## Step kinds

`read`, `example`, `practice`, `quiz`, `done`.

## Check rules (practice step)

```json
"check": {
  "must":     [ { "text": "add_filter", "hint": "..." }, { "regex": "return\\s+\\$", "output": "..." } ],
  "must_not": [ { "text": "echo" } ]
}
```

`text` is a plain substring (comments ignored), `regex` is a RegExp source. Run shows a prepared output or the issues list.

## REST (`forwp-advanced-code/v1`)

`/ide/hooks`, `/ide/hooks/{type}/{slug}`, `/ide/hooks-group/{type}/{slug}`, `/ide/hooks-set`, `/ide/practice/{profile}`.

## Files

`src/blocks/ide/*`, `includes/class-ide-*.php`.

## Reuse for GraphQL

The wizard and Check rules can already validate a GraphQL query as text. Missing: Run label for `.graphql` (now `$ php`), variables panel, JSON response view. See tool 6.
