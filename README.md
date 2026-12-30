# Waypost

Self-hosted link pages for your channels: links, images and free downloads on one page, with an admin UI and an MCP endpoint for AI agents.

![A public page next to the admin](docs/admin.png)

One Waypost serves many pages. Give each channel or brand its own host name (`links.example.com`), look and files. Visitors of one page cannot tell which other pages run on the same server from what Waypost sends them.

## What it does

- **Pages** made of links, downloads, headings and text, with card images, a profile image, a banner, social links, colours and three fonts.
- **Downloads** served by Waypost itself: PDF, ZIP, DOCX, XLSX, PPTX and images.
- **Admin** in English and Hungarian, with a live preview.
- **MCP endpoint** with 12 tools, so Claude Code and other MCP clients can edit pages.
- **Anonymous statistics**: daily totals of views and clicks. No cookies, no visitor identifiers.
- **Privacy notice** page per channel.
- **Small**: one container, one data folder, SQLite, no runtime dependencies, no requests to third parties.

## Quick start

You need Docker with the Compose plugin.

```bash
git clone https://github.com/WalkeU/waypost.git
cd waypost
docker compose up -d --build
docker compose logs waypost
```

The log prints a one-time setup code. Open <http://localhost:3000/admin>, enter the code and create your account.

Without Docker you need Node.js 24 or newer: `npm start`.

## Going online

1. Copy `.env.example` to `.env`. Set `ADMIN_HOST` to the host name of the admin, for example `waypost.example.com`, and `TRUST_PROXY=1`.
2. Point both the admin host and the page hosts at your reverse proxy. With Caddy:

   ```
   waypost.example.com, links.example.com {
       reverse_proxy 127.0.0.1:3000
   }
   ```

3. In the admin, open a page, set its **Host** under Settings, and publish it.

With `ADMIN_HOST` set, the admin, the API and MCP answer only on that host. Page hosts serve only their own published page and files, and unknown hosts get a 404. The admin does not have to be public: `ADMIN_HOST` can be a LAN or VPN address such as `192.168.1.10`, with only the page hosts sent through the proxy.

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_HOST` | empty | Host name of the admin, the API and MCP |
| `TRUST_PROXY` | `0` | `1` reads `X-Forwarded-For` and `X-Forwarded-Proto`. Only behind a proxy that sets them |
| `MAX_UPLOAD_MB` | `25` | Largest upload |
| `BIND`, `PORT` | `127.0.0.1`, `3000` | Published address in Docker Compose. Without Docker only `PORT` applies |
| `DATA_DIR` | `./data` | Database and uploads. Fixed to the volume in Docker |

**Backup:** stop the container and copy the data volume. It holds everything.

## Connect an AI agent

Create a token in the admin under **API tokens**. Waypost shows the full command once:

```bash
claude mcp add --transport http --scope user waypost "https://waypost.example.com/mcp" \
  --header "Authorization: Bearer waypost_..."
```

A token can edit and delete every page, but it cannot create other tokens. Any MCP client that supports Streamable HTTP and a custom header works. There is no OAuth login.

The same token works on the HTTP API, which is the better way to upload files:

```bash
curl --data-binary @guide.pdf -H "Authorization: Bearer waypost_..." \
  "https://waypost.example.com/api/pages/1/files?name=guide.pdf"
```

## Development

```bash
npm install     # TypeScript and Node types, for checking only
npm run dev     # restarts on change
npm run check   # typecheck and tests
```

Node runs the TypeScript in `src/` directly, there is no build step. `public/` holds the admin and the page styles as plain HTML, CSS and JavaScript.

## License

[MIT](LICENSE). The bundled [Archivo](https://github.com/Omnibus-Type/Archivo) font is under the [SIL Open Font License](public/fonts/OFL.txt).
