# Planstead

Planstead helps homebuilders turn floor plans into walkable 3D tours and share them with buyers through QR links, chat and follow-up requests.

The private pilot includes personalized buyer shortlists and community sales inquiries. The server serves the built website and its API on the same origin. The package includes seven models under the fictional community name Planstead Heights.

## Run the site

Use Node.js 24.12 or later in the 24.x line. From the extracted project directory, run the following commands.

```sh
npm ci
npm test
npm run build
npm start
```

Open `http://127.0.0.1:4317` locally. The standalone HTTP server listens on loopback. For other devices, use the Vercel deployment or put an HTTPS reverse proxy on the same host and set `PLANSTEAD_SECURE=1`. Open that HTTPS address before generating QR codes. The QR code encodes that origin and a random shortlist token. Anyone with the link can see the selected homes and ask questions while hosting is active.

Set `PLANSTEAD_LIVE_TESTS=1` when running `npm test` to exercise Aspen Ridge against the current Pulte website. This also checks both floors, concurrent conversion, private assets and the approved download.

- Open `/demo` to try the showroom. Select the hearts on Tower A Flats 5 and 6 and choose **Compare**. Choose **Open buyer view** to try the sample chat and request a visit using fictional contact details.
- Open `/demo/workspace` in the original browser and choose **Buyer inbox** to see the request. The sample dashboard is read-only. Choose **Builder login** or **Create account** to manage communities and plans, download approved tours, enable hosting, configure chat, create personal QR links and update leads.
- Open `/signup` to create a builder account. Add a community, set the sales contact and choose whether to enable hosting. Upload the original sample brochure to preview all seven previously modeled layouts. Review and approve each one to enable the offline HTML download and showroom. The downloaded tour works directly in a WebGL browser. QR sharing, inquiries and Q&A use the server.
- To try the URL workflow, create **Aspen Ridge** in Lyon Township, MI. Choose **Add plan → Project URL**, paste [the community URL](https://www.pulte.com/homes/michigan/detroit/lyon-township/aspen-ridge-211406) and choose **Find floor plans**. Check both drawings on each card. Select **Convert to 3D** on Newberry, switch floors, then choose **Review → Approve → Download**. The HTML runs offline with WebGL 2.
- Use **Hosting & FAQs** to manage answers and hosting. Turning off hosting suspends buyer links and website chat.

Pilot pricing is $199 for the first layout and $149 for each additional layout in the same order. Each layout includes all floors and one revision. Optional hosting costs $20 per community per month. The pilot simulates billing.

## Review drawings and try buyer chat

Supply `GEMINI_API_KEY` to the server through your process environment before starting Planstead. The key stays on the server. Without a key, plan and FAQ matching still works, and existing drawing reviews remain accessible.

1. On a design card choose **Read drawings with Gemini**, or choose **Read PDF with Gemini** under **Submissions**. This sends the selected sheets or PDF to Gemini. Compare each draft with its original, including measurements, openings and optional features.
2. For a new PDF, choose **Layout to prepare**, check room sizes and units, then choose **Approve layout & prepare 3D**. Each layout keeps its own notes. If preparation is interrupted, use **Prepare 3D preview** under **Floor plans** or **Submissions**. For a calibrated design, use **Approve & convert to 3D**. For bundled or manually staged models, use **Save notes for** to assign notes to one plan. Check the walkthrough and choose **Review → Approve** to unlock downloads and make the plan available for sharing and website chat.
3. Enable hosting, approve a tour and open **Website chat**. Enter the builder website URL, choose the plans and select **Create embed code**. Try the preview, then paste the script once before the closing `</body>` on the website. The launcher checks the exact origin, including the subdomain and port. Use HTTPS for the builder site and Planstead. Local testing also supports HTTP on localhost or 127.0.0.1. Changing the site or plan list requires replacing the script. **Disable website chat** retires it and preserves past conversations.
4. Try a room question, a follow-up and a lot availability question. Gemini receives the question, the last six exchanges and approved facts for the selected plans and community. It selects facts for a cited response. If the service fails, Planstead uses local matching. Buyers can send unresolved questions to sales and share their details with consent.
5. Open **Buyer inbox** to read the conversation and follow-up request. This includes messages sent from the widget preview. The chat session is scoped to the browser tab. **New chat** starts a separate conversation. Sharing a buyer link shares the selected plans and keeps the visitor's messages private.

## Storage and configuration

The hosted app uses a dedicated Supabase project. PostgreSQL stores builder accounts, password hashes, sessions, communities, plan metadata, reviews, buyer links, chat history and leads in the private `planstead` schema. The server uses the `planstead_app` role and checks ownership or the buyer's share on each request. Keep the schema out of the exposed Data API schemas. The existing Planstead sign-in and session cookies continue to work.

Builders upload PDFs up to 40 MiB directly to the private `planstead-uploads` bucket using a temporary signed URL. Each builder can have four pending PDFs across all communities. The server validates the uploaded version, saves the accepted bytes under a separate immutable path in `planstead-files` and removes that version from staging. New requests reclaim uploads abandoned for over three hours. Drawings, generated images and compressed HTML tours use the same permanent bucket. The seven bundled sample tours ship with the application.

Supply the following values through the server's environment. Configure the three Supabase variables together for the server and studio. Keep credentials out of client-side variables, including all `VITE_*` variables.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port, default 4317 |
| `PLANSTEAD_DATABASE_URL` | PostgreSQL URL for the restricted role. Use the project's transaction pooler on port 6543 with user `planstead_app.PROJECT_REF`, a URL-encoded password and database `postgres`. Omit query parameters. The driver verifies TLS with the bundled public Supabase CA. |
| `PLANSTEAD_SUPABASE_URL` | Project URL in the form `https://PROJECT_REF.supabase.co`. |
| `PLANSTEAD_SUPABASE_SECRET_KEY` | Server-only secret API key from the same Supabase project for private Storage operations. |
| `PLANSTEAD_DATA` | Local SQLite and model directory when all three Supabase variables are unset. Defaults to `~/.local/share/planstead`. |
| `PLANSTEAD_SECURE` | Set to `1` for secure cookies behind HTTPS. |
| `PLANSTEAD_EMBED_ORIGIN` | Optional trusted HTTPS parent origin for an embedded preview. Enables secure, partitioned session cookies. Leave unset for standalone use. |
| `GEMINI_API_KEY` | Server credential for vision and conversational answers. |
| `PLANSTEAD_GEMINI_MODEL` | Optional model ID, default `gemini-3.5-flash-lite`. The model must support images, PDFs and structured JSON output. |

### Initialize or migrate a Supabase project

For an existing Planstead Supabase installation, run `npm run supabase:init` **before deploying the updated server**. Use the three variables above with the project's administrator database URL for this command. The repeatable setup creates `planstead.tour_reviews`, applies server-only access policies and removes the old shared-email restriction on leads. Run the app with the restricted `planstead_app` role. Local SQLite installations upgrade automatically on startup.

1. For a new project, set the three variables above using its administrator database URL for initialization. Run `npm run supabase:init` once to install the schema, role, row-level policies and two private buckets. Use a secure password prompt such as `\password planstead_app` in an administrator psql session to assign the runtime password. Store the application URL in a secret manager.
2. For an existing local installation, stop writes and back up the whole data directory, including `planstead.sqlite` and `models/`. Keep this backup private. Use a destination with empty Planstead tables. Run the following commands with the same backup path.

   ```sh
   npm run supabase:import -- /path/to/backup
   npm run supabase:verify -- /path/to/backup
   ```

   Import uploads and verifies the files, then inserts all rows in a single transaction. A retry reuses identical objects. A populated destination is compared with the snapshot, and differences stop the import. Verification compares all rows and SHA-256 hashes and should run before accepting new writes.
3. Switch to the restricted database URL for runtime use. Start Planstead and confirm a saved buyer link and builder workspace. After cutover, use the hosted database and both private buckets as the source of truth for backups.

Local tests use temporary SQLite databases by default. To exercise PostgreSQL and Storage, point the server variables at a dedicated test project and run `PLANSTEAD_SUPABASE_TESTS=1 npm test`. Add `PLANSTEAD_LIVE_TESTS=1` for the live Aspen Ridge flow. The tests create and remove temporary accounts and objects.

### Vercel

Choose the branch containing the application, the repository root, the Vite preset and Node 24.x. Set the three Supabase variables with the restricted database URL, `GEMINI_API_KEY` and `PLANSTEAD_SECURE=1` in the deployment environment. Use separate data for preview deployments. Vercel runs `npm run build` and serves `dist`. The Express function handles API and widget paths, including per-site framing permissions. Other deep links open the app. Vercel requires Supabase configuration and the function reuses a small connection pool per instance.

## Prepare a new layout

The importer checks public HTTPS project pages for linked PDFs. Direct PDF submission accepts up to 40 MiB. An exact match to the reviewed sample PDF loads the bundled previews. On supported Pulte community pages the importer also reads up to six distinct design cards and retrieves the base first- and second-floor drawings. The catalog depends on the live site and its image CDN. Retry a missing drawing from its card.

For uploaded PDFs, Planstead renders the selected page with PDFium. Gemini locates the chosen drawing and then reads room and furnishing positions from that crop. Planstead traces heavy, axis-aligned walls, checks scale against approved room dimensions, and verifies walking routes before saving a private single-floor preview. Check the estimated openings, 9 ft ceilings, positions and finishes against the original. Ambiguous variants, unreadable dimensions and blocked routes can require a clearer drawing. The studio handles layouts requiring separate floor outlines around an open courtyard.

Open **Review** on a generated tour. Select a room or choose **Add pin** and tap a spot in Walk, Dollhouse or Plan view. The private chat can check the selected PDF drawing and propose lighting, flooring, furnishing, glazing or divider changes. Check the draft under **Changes**. Choosing **Generate revised preview** uses the included revision once the new walkthrough is saved. Compare it with **Original** before approving. On smaller screens switch between **Original** and **Revised**. For measurements, unsupported models or further corrections, choose **Request changes from the studio**. Only the approved tour is available for download and buyer sharing.

Newberry is the first calibrated URL design. The converter matches the exact pair of drawings, traces their heavy wall strokes, applies separately measured scales and annotations for doors, windows, fixtures and furniture, checks the walking routes and bundles a standalone Three.js viewer. The two static preview images come from the same model. The first floor uses the listed 9 ft ceiling. The estimated 8 ft upper ceiling, stairs, openings, placement and finishes need builder review. The floor selector connects the two levels.

Use the local studio commands on the server. Replace uppercase placeholders with actual IDs and paths.

```sh
npm run studio -- pending
npm run studio -- notes SOURCE_ID
npm run studio -- export SOURCE_ID original.pdf
npm run studio -- stage SOURCE_ID MODEL_DIRECTORY
```

Export applies to PDF submissions and requires a new destination file. Stage one trusted layout per directory. Include a self-contained `tour.html`, overhead `plan.webp`, cutaway `doll.webp` and a `plan.json` like this one.

```json
{
  "name": "The Oak",
  "sqft": 2310,
  "beds": 3,
  "baths": 2.5,
  "facing": "East",
  "rooms": [{ "label": "Living Room", "value": "18 ft × 14 ft" }]
}
```

Refresh the builder dashboard to review the preview. For a requested revision, set `replace` in the new metadata to the plan ID in the studio queue's revision column. Stage the corrected directory against the same source. Reuse an approved layout in another community through **Add plan → Reuse plan**.
