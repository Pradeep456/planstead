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

- Open `/demo` to try the showroom. Select the hearts on Tower A Flats 5 and 6, choose **Create QR code**, confirm the sales contact, then choose **Open buyer view**. Try “What do I get for 112 extra sq ft?” Use fictional information to request a visit.
- Open `/demo/workspace` in the original showroom browser and choose **Buyer inbox** to see the request. Sample accounts are temporary and have separate sessions.
- Open `/signup` to create a builder account. Add a community, set the sales contact and choose whether to enable hosting. Upload the original sample brochure to preview all seven previously modeled layouts. Review and approve each one to enable the offline HTML download and showroom. The downloaded tour works directly in a WebGL browser. QR sharing, inquiries and Q&A use the server.
- Use **Hosting & FAQs** to manage answers and hosting. Turning off hosting suspends existing links. Answers use local matching against the approved FAQs and plan details. The buyer can send an unanswered question to the assigned sales contact through the inbox. Pricing is illustrative and billing is simulated.

## Storage and configuration

A new installation creates an empty SQLite database at `~/.local/share/planstead/planstead.sqlite`. Uploaded PDFs are stored in that database. Staged tours are stored in the adjacent `models` directory. Keep the data directory private and persistent. Back up SQLite using its backup API or stop the server before copying the entire data directory.

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP port, default 4317 |
| `PLANSTEAD_DATA` | Directory for this installation's database and model storage. Use the same setting for the server and studio commands. |
| `PLANSTEAD_SECURE` | Set to `1` for secure cookies behind HTTPS. |
| `PLANSTEAD_EMBED_ORIGIN` | Optional trusted HTTPS parent origin for an embedded preview. Enables secure, partitioned session cookies. Leave unset for standalone use. |

## Prepare a new layout

The project page importer checks one public HTTPS page for PDF links. Direct PDF submission accepts up to 40 MiB. Only an exact match to the reviewed sample PDF loads the bundled previews. Other submissions require a modeler to produce and check a tour.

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
