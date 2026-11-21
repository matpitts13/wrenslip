# ADR 0001: Read any CSV; known column names only pre-fill the choices

**Date:** 2026-11-20
**Status:** Accepted

## Context

Packing slips are built from marketplace order exports. TikTok Shop doesn't publish its export's full column list, Etsy's column order changes between years, eBay's headings differ by country, and sellers also use Shopify and other tools. We had no real export to test against.

## Options considered

1. **One fixed parser per marketplace.** Pros: no setup for the user. Cons: breaks silently when a marketplace renames a column; no support for anything else; needs real files we don't have.
2. **Read the headings dynamically, like a spreadsheet, and let the user say which column fills each slip field, pre-selected from a list of known names.** Pros: works with any CSV, including ones we've never seen; a renamed column shows as an unmatched field, not wrong output; the choice is remembered per set of headings. Cons: an unknown file needs a one-time choice.
3. **Ask the user to map every column every time.** Pros: simplest code. Cons: tedious, and the seller this is for isn't technical.

## Decision

Option 2, because it works for files we can't see in advance while still being zero-setup for the common marketplaces.

## Consequences

- Positive: any CSV works; unknown columns can be added to slips with a checkbox.
- Negative: matching by name means a misleading heading could be picked; generic names ("Name", "Full Name" as buyer) are deliberately left out of the guess lists.
- Follow-up: XLSX is not read (it would need a dependency); the app tells the user to export or save as CSV. Revisit if sellers struggle with that.
