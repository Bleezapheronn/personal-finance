# Provider catalog asset provenance

The current provider-catalog marks are private-pilot presentation assets. They are not provider logos or a representation of any provider's official brand identity.

| Catalog entries | Bundled asset | Provenance | Public-release status |
| --- | --- | --- | --- |
| Equity, KCB, Co-operative, Absa, NCBA, I&M, DTB, Stanbic, Standard Chartered, Family, HFCB, National Bank | `public/provider-assets/{key}.svg` | App-owned single-letter monogram, created for Personal Finance on 2026-09-09. No third-party logo source used. | Replace with a rights-reviewed asset or retain the app fallback. |
| M-Pesa, Airtel Money, T-Kash | `public/provider-assets/{key}.svg` | App-owned single-letter monogram, created for Personal Finance on 2026-09-09. No third-party logo source used. | Replace with a rights-reviewed asset or retain the app fallback. |
| ZiiDi, Fuliza, M-Shwari, KCB M-Pesa | `public/provider-assets/{key}.svg` | App-owned single-letter monogram, created for Personal Finance on 2026-09-09. No third-party logo source used. | Replace with a rights-reviewed asset or retain the app fallback. |
| PayPal, Payoneer, Skrill, Pesapal | `public/provider-assets/{key}.svg` | App-owned single-letter monogram, created for Personal Finance on 2026-09-09. No third-party logo source used. | Replace with a rights-reviewed asset or retain the app fallback. |
| Cash and any unknown, removed, or failed provider asset | `public/provider-assets/cash.svg` or `fallback.svg` | App-owned generic account mark, created for Personal Finance on 2026-09-09. | May remain in public distribution. |

The UI always falls back to `fallback.svg` if an asset cannot load. A user's existing stored account image has higher priority than every catalog asset. A future branded asset must record its exact public source URL, retrieval date, rights/review decision, and replacement/fallback path here before it is bundled. A wider/public release cannot infer rights from the private-pilot allowance.

## PF-130 private walkthrough

The private walkthrough uses opt-in artwork staged outside Git under `provider-assets/pilot/`. Standard builds use the app-owned catalog marks. A missing pilot image falls back to the catalog mark and then to the generic mark. Review the provenance and usage rights of each provider’s artwork before adding it to a public release.
