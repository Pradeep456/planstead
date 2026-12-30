# Planstead

Private pilot for walkable floor plans, personalized buyer shortlists and community sales inquiries. The server serves the built website and its API on the same origin. The package includes seven models under the fictional community name Planstead Heights.

## Run the site

Use Node.js 24.12 or later in the 24.x line. From the extracted project directory, run the following commands.

```sh
npm ci
npm test
npm run build
npm start
```

Open port 4317 in a browser. For QR codes, visit the site from an origin the buyer's phone can reach. The QR code encodes that origin and a random shortlist token. Anyone with the link can see the selected homes and ask questions while hosting is active.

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
2. Add verified rooms or layout descriptions to **Builder notes**. Edit them before approving. For a PDF with multiple layouts, choose the exact plan under **Save notes for** to make its notes available to chat. The modeling team can read submission notes with the studio command below. For a calibrated design, **Approve & convert to 3D** opens the model for review. Calibration controls the geometry. Approving notes and approving the tour are separate steps.
3. Enable hosting, approve a tour and open **Website chat**. Enter the builder website URL, choose the plans and select **Create embed code**. Try the preview, then paste the script once before the closing `</body>` on the website. The launcher checks the exact origin, including the subdomain and port. Use HTTPS for the builder site and Planstead. Local testing also supports HTTP on localhost or 127.0.0.1. Changing the site or plan list requires replacing the script. **Disable website chat** retires it and preserves past conversations.
4. Try a room question, a follow-up and a lot availability question. Gemini receives the question, the last six exchanges and approved facts for the selected plans and community. It selects facts for a cited response. If the service fails, Planstead uses local matching. Buyers can send unresolved questions to sales and share their details with consent.
5. Open **Buyer inbox** to read the conversation and follow-up request. This includes messages sent from the widget preview. The chat session is scoped to the browser tab. **New chat** starts a separate conversation. Sharing a buyer link shares the selected plans and keeps the visitor's messages private.

## Storage and configuration

A new installation creates an empty SQLite database at `~/.local/share/planstead/planstead.sqlite`. Uploaded PDFs and imported drawings are stored in that database. Staged and generated tours are stored in the adjacent `models` directory. Keep the data directory private and persistent. Back up SQLite using its backup API or stop the server before copying the entire data directory.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port, default 4317 |
| `PLANSTEAD_DATA` | Directory for this installation's database and model storage. Use the same setting for the server and studio commands. |
| `PLANSTEAD_SECURE` | Set to `1` for secure cookies behind HTTPS. |
| `PLANSTEAD_EMBED_ORIGIN` | Optional trusted HTTPS parent origin for an embedded preview. Enables secure, partitioned session cookies. Leave unset for standalone use. |
| `GEMINI_API_KEY` | Server credential for vision and conversational answers. |
| `PLANSTEAD_GEMINI_MODEL` | Optional model ID, default `gemini-3.5-flash-lite`. The model must support images, PDFs and structured JSON output. |

## Prepare a new layout

The importer checks public HTTPS project pages for linked PDFs. Direct PDF submission accepts up to 40 MiB. An exact match to the reviewed sample PDF loads the bundled previews. On supported Pulte community pages the importer also reads up to six distinct design cards and retrieves the base first- and second-floor drawings. The catalog depends on the live site and its image CDN. Retry a missing drawing from its card.

Newberry is the first calibrated design. The converter matches the exact pair of drawings, traces their heavy wall strokes, applies separately measured scales and annotations for doors, windows, fixtures and furniture, checks the walking routes and bundles a standalone Three.js viewer. The two static preview images come from the same model. The first floor uses the listed 9 ft ceiling. The estimated 8 ft upper ceiling, stairs, openings, placement and finishes need builder review. The floor selector connects the two levels. Other drawings require modeling and review before they can be converted.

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
