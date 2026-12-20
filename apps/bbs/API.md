# RM 文库 API

`https://bbs.herkules.dev/api/v1` is a read-only JSON API over the archive. Version 1 only gains
routes, parameters and fields. A change that would break a reader gets a new version, so ignore
fields you do not know.

The unversioned `/api` routes belong to the site and change with it.

## Authentication

Create a token on the [account page](https://bbs.herkules.dev/account) and send it with every
request:

```sh
curl -H "Authorization: Bearer $RM_WENKU_TOKEN" \
  "https://bbs.herkules.dev/api/v1/search?q=底盘"
```

- A token is shown once. It has no expiry; revoke it on the account page.
- It reads the archive as you, here and on the MCP server `https://herkules.dev/mcp/bbs`. It cannot
  create or revoke tokens.
- It stops working within 20 seconds of your account being disabled.
- A member can have 20 tokens.

## Routes

| Route                      | Answer                                                             |
| -------------------------- | ------------------------------------------------------------------ |
| `/articles`                | Articles, newest first                                             |
| `/articles/{id}`           | One article with its HTML, text, links and images                  |
| `/articles/{id}/content`   | The body alone, as `?format=text` (default), `markdown` or `html`  |
| `/articles/{id}/ai`        | Model-written overview, knowledge-base entry and image captions    |
| `/search`                  | Articles ranked for `q`, with highlighted snippets                 |
| `/tags`                    | Tags (`group/name`) and groups with article counts                 |
| `/kb/browse`               | Knowledge-base cards, with counts per domain, robot type and genre |
| `/kb/entities`             | Parts, boards, algorithms and teams, with article counts           |
| `/kb/entities/{name}`      | One entity and the articles that mention it                        |
| `/rules`                   | Seasons of rules answers, and the five newest answers              |
| `/rules/{season}`          | Every answer of a season, newest first                             |
| `/rules/{season}/{number}` | One answer with its attachments                                    |
| `/resources`               | The tree of official documents                                     |
| `/resources/{id}`          | One official document as HTML, with its attachments                |
| `/status`                  | Archive counts and crawl times                                     |

`{id}` of an article is its archive id or the post number in its forum link. Times are ISO 8601 in
UTC. [`tests/fixtures/api-v1-fields.json`](tests/fixtures/api-v1-fields.json)
lists every
field of every answer.

## Parameters

- `/articles` and `/search`: `q`, `scope` (`all`, `title` or `kb`), `tag` (`group/name`), `group`,
  `limit` (up to 100) and `cursor`. `/search` requires `q`. Every word of `q` must occur.
- `/kb/browse`: `q`, `domain`, `robot`, `genre` and `limit` (up to 1000).
- `/kb/entities`: `q` and `limit` (up to 500).

`/articles` and `/search` answer `{ items, nextCursor }`. Pass `nextCursor` back as `cursor`, with
the same other parameters, until it is `null`.

## Errors

Errors are `{ "error": "<code>", "error_description": "<text>" }`. Match on `error`.

| Status | `error`                                            | Meaning                                       |
| ------ | -------------------------------------------------- | --------------------------------------------- |
| 400    | `invalid_request`, `invalid_cursor`, `empty_query` | Fix the request                               |
| 401    | `invalid_token`, or none was sent                  | Create a new token                            |
| 404    | `not_found`                                        | No such route or row                          |
| 503    | `unavailable`                                      | The token could not be checked. Retry shortly |
