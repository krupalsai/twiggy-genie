# UI redesign: pending patch (two files)

Status: the branch `ui/mobile-first-redesign` builds and renders, but these two
edits could not be committed through the GitHub web UI (its commit dialog does
not submit in this session; the upload page only creates new paths). Apply them
with a checkout and a normal `git commit`, then delete this file.

## 1. src/app/globals.css

Replace the two grid rules (they are in the storefront block near the top):

```css
.rg-grid { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); }
@media (min-width: 720px) { .rg-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4); } }

.dish-grid { display: grid; gap: var(--s-3); grid-template-columns: minmax(0, 1fr); }
@media (min-width: 720px) { .dish-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--s-4); } }
```

The `minmax(0, 1fr)` is the fix: with auto columns a dish card can grow past the
viewport on a 390px screen and the "Add" button is clipped on the right.

Append to the end of the file:

```css
/* ---- Second pass: mobile top bar tidy, hero footer, grid overflow ---- */
.hero-foot {
  display: flex;
  align-items: center;
  gap: var(--s-2);
  flex-wrap: wrap;
  margin-top: var(--s-3);
  padding-top: var(--s-3);
  border-top: 1px solid var(--line-subtle);
}
.hero-foot .profile-pill { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip-xs { min-height: 30px; padding: 4px 12px; font-size: 12px; }
.hero-link {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--accent);
  text-decoration: none;
  margin-left: auto;
}
.hero-link:hover { text-decoration: underline; }
@media (max-width: 560px) {
  .topbar p { display: none; }
  .topbar { flex-wrap: nowrap; }
  .brand { flex: 1; min-width: 0; }
  .brand > div { min-width: 0; }
  .brand-title-row h1 { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .menu-hero-body h2 { display: none; }
}
```

## 2. src/app/page.tsx

In the top bar, replace the profile block

```tsx
          <div className="profile-bar">
            {profileLabel && <span className="profile-pill">{profileLabel}</span>}
            <button className="chip" disabled={busy} onClick={() => resetProfile()}>Change profile</button>
            <button
```

with

```tsx
          <div className="profile-bar">
            <button
```

and inside the home hero, directly after the closing `</div>` of `chip-row`, add

```tsx
              <div className="hero-foot">
                {profileLabel && <span className="profile-pill">{profileLabel}</span>}
                <button className="chip chip-xs" disabled={busy} onClick={() => resetProfile()}>
                  Change profile
                </button>
                <a className="hero-link" href="/guardrails">How guardrails work</a>
              </div>
```

## Verified locally before writing this

`npm run typecheck`, `npm run build` and `npm test` (82/82) all pass with both
edits applied. The clipping itself was observed on the deployed branch before
these edits; after applying them, re-screenshot the 390px menu to confirm the
Add button sits inside the card.
