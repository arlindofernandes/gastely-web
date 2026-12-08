# Gastely Design System

## Design principles

Gastely is calm, clear, and dependable. The interface prioritizes financial clarity, restrained hierarchy, meaningful feedback, and keyboard-accessible interactions. Use semantic roles rather than raw colours so components stay consistent as the product evolves.

## Brand identity and colour palette

| Token                      | Value     | Intended use                        |
| -------------------------- | --------- | ----------------------------------- |
| `--gds-brand-primary-dark` | `#0B1F44` | High-emphasis brand identity        |
| `--gds-brand-primary-blue` | `#0D6EFD` | Primary actions and links           |
| `--gds-brand-accent-green` | `#22C55E` | Decorative/non-text positive accent |
| `--gds-brand-soft-green`   | `#DCFCE7` | Positive container background       |

Neutral references are background `#F8FAFC`, surface `#FFFFFF`, border `#E2E8F0`, and muted `#64748B`. The green accent is not used for small text on white because it lacks sufficient contrast.

## Semantic colour tokens

| Role                       | Token                                                    | Source / value                                |
| -------------------------- | -------------------------------------------------------- | --------------------------------------------- |
| Background                 | `--gds-color-background`                                 | Material surface (`#F8FAFC`)                  |
| Surface                    | `--gds-color-surface`                                    | Material surface-container-lowest (`#FFFFFF`) |
| Primary and secondary text | `--gds-color-text-primary`, `--gds-color-text-secondary` | Material on-surface roles                     |
| Border                     | `--gds-color-border`                                     | Material outline-variant                      |
| Success                    | `--gds-color-success`, `--gds-color-success-container`   | `#166534` on `#DCFCE7`                        |
| Error                      | `--gds-color-error`, `--gds-color-error-container`       | Material error roles                          |
| Alert                      | `--gds-color-alert`, `--gds-color-alert-container`       | `#9A3412` on `#FFEDD5`                        |
| Interaction                | `--gds-color-interactive`, `--gds-color-on-interactive`  | Primary action and foreground                 |
| Focus                      | `--gds-color-focus`                                      | `#0D6EFD`                                     |

Do not convey a status using colour alone; pair it with plain-language text and, where helpful, an icon.

Custom components consume only `--gds-brand-*` for identity treatments and `--gds-color-*` for semantic roles. `--mat-sys-*` remains the source of Material component roles and is not redefined by Gastely.

## Typography and icons

Inter is the primary family with a system sans-serif fallback chain. The scale is `xs` 12px, `sm` 14px, `md` 16px, `lg` 18px, `xl` 20px, `2xl` 24px, `3xl` 30px, and `4xl` 36px. Material typography uses the same stack.

Material Symbols Outlined is the default icon set. Use an icon next to an accessible text label, or give an icon-only control an `aria-label`:

```html
<span class="material-symbols-outlined" aria-hidden="true">add</span>
```

## Spacing, radius, and elevation

Spacing uses a 4px base: 0, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, and 96px (`--gds-space-*`). Radius tokens are 4px, 8px, 12px, 16px, and full. Elevation is limited to `--gds-shadow-sm`, `--gds-shadow-md`, and `--gds-shadow-lg`; use the smallest shadow that creates hierarchy.

## Responsive breakpoints

Use mobile-first layouts. Breakpoints are `sm` 576px, `md` 768px, `lg` 1024px, and `xl` 1280px. Matching `--gds-breakpoint-*` values are documentation tokens only because custom properties cannot be used in media-query conditions.

## Angular Material theming strategy

`src/styles/_theme.scss` uses the public Material 3 `mat.theme` API. A complete custom tonal palette supplies the Gastely primary colour and neutral scale; Material green is tertiary. It emits system variables while standalone Material components include their own styles when imported, avoiding unused global component CSS. GDS semantic tokens reference Material system variables instead of creating competing values. The theme is rooted at `:root` and is light-only. Its structure permits a future dark theme without changing component APIs.

## Accessibility guidelines

Use native semantic elements, labels for controls, visible keyboard focus, and text alternatives. The global focus indicator is a 3px blue outline with an offset. Reduced-motion preferences shorten animations and disable smooth scrolling.

Verified WCAG contrast ratios (relative luminance, rounded):

| Foreground | Background |   Ratio | Result         |
| ---------- | ---------- | ------: | -------------- |
| `#0B1F44`  | `#FFFFFF`  | 16.23:1 | AA normal text |
| `#0D6EFD`  | `#FFFFFF`  |  4.50:1 | AA normal text |
| `#166534`  | `#DCFCE7`  |  6.49:1 | AA normal text |
| `#9A3412`  | `#FFEDD5`  |  6.38:1 | AA normal text |
| `#64748B`  | `#FFFFFF`  |  4.76:1 | AA normal text |

These checks cover the documented static pairings only. Automated accessibility testing and component-level contrast checks remain required as UI is added; this document does not claim full WCAG or AXE conformance.

## Font and icon loading strategy

Fonts are self-hosted under `public/fonts/`, so they are copied to `/fonts/` in the production artifact and work with the application's root-relative base href. `InterVariable.woff2` is the official Inter variable font (352,240 bytes), supports the required Brazilian Portuguese glyphs, and is licensed under SIL Open Font License 1.1; its license is retained at `public/fonts/licenses/Inter-OFL-1.1.txt`. It covers weights 100–900 and uses `font-display: swap` with the existing system fallback chain.

`MaterialSymbolsOutlined.woff2` is the official Google Material Symbols Outlined browser WOFF2 distribution (723,716 bytes), licensed under Apache License 2.0; its license is retained at `public/fonts/licenses/Material-Symbols-Apache-2.0.txt`. The complete outlined font is intentionally retained because the application has not yet established a stable icon inventory. It uses `font-display: block` to avoid showing ligature names in place of icons during loading. The two WOFF2 files total 1,075,956 bytes before HTTP compression and are loaded only when their font families are used.

No Google Fonts stylesheet, preconnect hint, runtime request, or build-time font download remains. A later icon inventory can justify subsetting Material Symbols to reduce its 723,716-byte cost.

## Tonal palette provenance and interactive states

The Material 3 palette in `src/styles/_theme.scss` is hand-authored, not generated from a seed-colour tool. Brand primary blue `#0D6EFD` is primary tone 40; custom interactive hover `#005BD3` and active `#0047AD` are the same palette's tones 35 and 30. Their foreground is white. The palette is structurally compatible with Angular Material 21.2.14 and is supplied through the public `mat.theme` API.

The documented normal-text contrast checks are deterministic calculations from the CSS values. A browser-level stylesheet test for all emitted Material system variables is deferred: JSDOM does not reliably resolve custom-property chains emitted by `mat.theme`. Until a real-browser accessibility suite is introduced, build output inspection remains the appropriate verification for Material-emitted values.

## Usage example

```scss
.summary-card {
  padding: var(--gds-space-6);
  border: 1px solid var(--gds-color-border);
  border-radius: var(--gds-radius-lg);
  background: var(--gds-color-surface);
  box-shadow: var(--gds-shadow-sm);
}

.summary-card__status {
  color: var(--gds-color-on-success-container);
  background: var(--gds-color-success-container);
}
```

## Known limitations

- Only the light theme is implemented; dark mode is intentionally deferred.
- Material Symbols contains the complete outlined inventory and has a 723,716-byte transfer cost when first used.
- This foundation does not replace component-level accessibility or visual-regression tests.
