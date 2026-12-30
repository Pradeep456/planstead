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

- Open `/demo` to try the showroom. Select the hearts on Tower A Flats 5 and 6, choose **Create QR code**, confirm the sales contact, then choose **Open buyer view**. Try “What do I get for 112 extra sq ft?” Use fictional information to request a visit.
- Open `/demo/workspace` in the original showroom browser and choose **Buyer inbox** to see the request. Sample accounts are temporary and have separate sessions.
- Open `/signup` to create a builder account. Add a community, set the sales contact and choose whether to enable hosting. Upload the original sample brochure to preview all seven previously modeled layouts. Review and approve each one to enable the offline HTML download and showroom. The downloaded tour works directly in a WebGL browser. QR sharing, inquiries and Q&A use the server.
- To try the URL workflow, create **Aspen Ridge** in Lyon Township, MI. Choose **Add plan → Project URL**, paste [the community URL](https://www.pulte.com/homes/michigan/detroit/lyon-township/aspen-ridge-211406) and choose **Find floor plans**. Check both drawings on each card. Select **Convert to 3D** on Newberry, switch floors, then choose **Review → Approve → Download**. The HTML runs offline with WebGL 2.
- Use **Hosting & FAQs** to manage answers and hosting. Turning off hosting suspends existing links. Answers use local matching against the approved FAQs and plan details. The buyer can send an unanswered question to the assigned sales contact through the inbox. Pricing is illustrative and billing is simulated.

## Storage and configuration

A new installation creates an empty SQLite database at `~/.local/share/planstead/planstead.sqlite`. Uploaded PDFs and imported drawings are stored in that database. Staged and generated tours are stored in the adjacent `models` directory. Keep the data directory private and persistent. Back up SQLite using its backup API or stop the server before copying the entire data directory.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port, default 4317 |
| `PLANSTEAD_DATA` | Directory for this installation's database and model storage. Use the same setting for the server and studio commands. |
| `PLANSTEAD_SECURE` | Set to `1` for secure cookies behind HTTPS. |
| `PLANSTEAD_EMBED_ORIGIN` | Optional trusted HTTPS parent origin for an embedded preview. Enables secure, partitioned session cookies. Leave unset for standalone use. |

## Prepare a new layout

The importer checks public HTTPS project pages for linked PDFs. Direct PDF submission accepts up to 40 MiB. An exact match to the reviewed sample PDF loads the bundled previews. On supported Pulte community pages the importer also reads up to six distinct design cards and retrieves the base first- and second-floor drawings. The catalog depends on the live site and its image CDN. Retry a missing drawing from its card.

Newberry is the first calibrated design. The converter matches the exact pair of drawings, traces their heavy wall strokes, applies separately measured scales and annotations for doors, windows, fixtures and furniture, checks the walking routes and bundles a standalone Three.js viewer. The two static preview images come from the same model. The first floor uses the listed 9 ft ceiling. The estimated 8 ft upper ceiling, stairs, openings, placement and finishes need builder review. The floor selector connects the two levels. Other drawings require modeling and review before they can be converted.

Use the local studio commands on the server. Replace uppercase placeholders with actual IDs and paths.

```sh
npm run studio -- pending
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
