# Assets

Skill Ceiling ships **no third-party assets** and has **no runtime or build dependencies**.

| Kind | Where it comes from | License |
|---|---|---|
| Graphics (sky, clouds, ridges, stars, targets, effects) | Drawn at run time on a canvas by `src/render/*.js` | MIT, part of this repository |
| Icons and logo mark | Hand-written SVG in `src/icons.js` and `icon.svg` | MIT, part of this repository |
| Sound effects and music | Synthesized at run time with the Web Audio API in `src/audio.js` | MIT, part of this repository |
| QR codes | Encoded by `src/qr.js`, written for this project from the public description of the format | MIT, part of this repository |
| Fonts | The device's own system font (`"Segoe UI", system-ui, ...`); no font file is shipped | Not applicable |
| Libraries | None. No framework, no CDN, no npm packages | Not applicable |

The game's name, drill names, rank names, player types and all text are original to this project. It uses no
names, logos, artwork, characters or sounds from any game publisher, esports organization or software vendor.

If a third-party asset is ever added, record it here with its source URL and license before committing it.
