# AfterDark — Eporner API v2 discovery interface

Responsive React + Vite front end using the supplied Eporner API v2 OpenAPI description.

## Features
- 18+ confirmation interstitial (basic front-end notice only; not legally sufficient age assurance)
- Searchable catalogue, sorting, category browse and pagination
- Listing detail route (`#/video/{11-character-id}`) using `GET /video/id/`
- Embedded player using the API's `embed` URL
- Performer directory using `GET /pornstars/`
- Save/unsave listings with browser-local storage
- Responsive dark layout, loading and error states

## Run
```bash
npm install
npm run dev
```
Build and preview:
```bash
npm run build
npm run preview
```

## API methods used
- `GET /video/search/`
- `GET /categories/`
- `GET /video/id/`
- `GET /pornstars/`

The API documentation states that requests are keyless GET requests. Browser calls may still fail if the provider's CORS policy blocks your domain. If that happens, route requests through a server-side proxy such as a Vercel Function; do not expose private server credentials in browser code.

## Before public launch
- The age prompt is not robust age verification. Implement age assurance that complies with the laws in every target jurisdiction.
- Review the provider's API terms, content licensing, privacy obligations, takedown/reporting process, hosting policies and payment-provider rules.
- Only link to lawful content involving consenting adults. Never host, link to, or promote underage, non-consensual, exploitative or otherwise illegal material.
- The saved-listings feature stores metadata in the current browser's local storage; it is not a cross-device account feature.
