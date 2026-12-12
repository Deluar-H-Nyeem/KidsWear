# KidsWear

## Run locally

Open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\server.ps1
```

Then open `http://127.0.0.1:8000/`. Section files are fetched by the page, so use the local server instead of opening `index.html` directly.

## Project layout

- `sections/featured/` — featured hero, carousel fireworks, timed offer popups
- `sections/collection/` — collection markup and product-card styles
- `sections/product/` — product-detail page shell and styles
- `sections/checkout/` — checkout markup and styles
- `sections/confirmation/` — order confirmation markup and styles
- `sections/listing/` — listing page layout
- `sections/shared/` — shared error state
- `scripts/` — section loader and site-wide interactions
- `styles/` — shared styles, localization, and responsive rules
- `data/` — product catalog
- `assets/products/` — dress images
- `assets/winter/` — glass-like falling snow crystal
- `assets/fonts/` — local Bengali font
