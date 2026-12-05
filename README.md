# x-read

A read-only relay for public X (Twitter) posts, built as a Cloudflare Pages Worker (`_worker.js`). It fetches public post data from `api.fxtwitter.com` (falling back to an `api.vxtwitter.com` preview when no long-form article exists). Public data only: no login, no cookies, no account session.

Live instance: https://xread.madebyyong.com

## Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/?url=<X post URL>` or `/?u=<username>&id=<post ID>` | Plain-text full post/article, readable by humans and simple fetchers |
| GET | `/api/read?url=<X post URL>` | Structured JSON: author, stats, title, typed paragraphs, full text |
| POST | `/mcp` | Stateless MCP server (JSON-RPC over Streamable HTTP). Tools: `read_x_post`, `search`, `fetch` (all annotated read-only) |
| GET | `/openapi.json` | OpenAPI schema for Custom GPT Actions (fallback path) |

## Safety properties

- The server only requests mirror-API URLs it builds itself from a validated username + post ID. It never fetches arbitrary caller-supplied URLs, so it is not an open proxy.
- Post results are cached with the Cache API for 600 seconds.
- `/api/read` and `/mcp` are rate-limited per IP (120 requests / 10 minutes, best-effort per isolate).
- Only public posts are readable. Private, deleted, or login-gated content returns an error.

## Use it from ChatGPT (MCP connector)

1. ChatGPT on the web → Settings → Security & login → enable **Developer mode** (paid plans).
2. Open chatgpt.com/plugins → **+ (Add)** → **Create MCP App**.
3. Name: `X Read`. Connection: Server URL `https://xread.madebyyong.com/mcp`. Authentication: **No Authentication**. Create it.
4. In any normal chat, open the **+ menu → Developer mode → enable X Read**, then paste an X post link and ask for a summary or analysis.

Fallback (Custom GPT Actions): create a Custom GPT and import `https://xread.madebyyong.com/openapi.json` as an Action with Authentication: None. That only works inside that GPT.

## Self-hosting

1. Fork or clone this repo.
2. Create a Cloudflare Pages project connected to your fork (production branch `main`, no build command, output directory `/`).
3. Deploy. Optionally attach a custom domain.
4. No secrets or environment variables are required.

## How it works

`_worker.js` validates the username/post ID from the request, builds the FxTwitter API URL server-side, normalizes the response into typed paragraphs (text, headings, media), and serves it as plain text, JSON, MCP tool results, or an OpenAPI-described endpoint. Long X Articles are returned in full when the upstream provides them; otherwise the VxTwitter preview is used and the response is marked partial.

## License

MIT — see [LICENSE](LICENSE).

Built by [Made by Yong](https://madebyyong.com).
