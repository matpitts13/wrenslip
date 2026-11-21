<img src="build/brand/pigeonslip-icon.svg" alt="Flockton pigeon logo" width="96" height="96">

# Wrenslip

**Website:** https://wrenslip.ravenburst.com · **Download:** [Wrenslip-Portable.exe](https://github.com/matpitts13/wrenslip/releases/latest/download/Wrenslip-Portable.exe) (or the [installer](https://github.com/matpitts13/wrenslip/releases/latest/download/Wrenslip-Setup.exe))

A free Windows app that turns your order export into printable packing slips. Part of [Flockton](https://flock-ton.ravenburst.com), free tools for small online sellers.

Export your orders from TikTok Shop, Etsy, eBay, Shopify or anywhere else as a CSV file, drop it on Wrenslip, and print one slip per order: your shop name and logo, the order number, who it's going to, a checklist of every item with its option and SKU, the buyer's note, and your thank-you message.

## Use it

1. **Export your orders as CSV** from your marketplace:
   - **TikTok Shop:** Seller Center > Orders > Manage orders > Export orders (choose CSV).
   - **Etsy:** Shop Manager > Settings > Options > Download Data > Order Items.
   - **eBay:** Seller Hub > Orders > Download report.
2. **Drop the file on the window** (or click **Choose file…**).
3. **Check the columns.** Wrenslip reads whatever headings your file has, like a spreadsheet does, and picks the right column for each part of the slip when it recognises the name. If it doesn't, choose the column from the list; it remembers your choice for files like that one. Any other column can be printed next to each item.
4. **Choose your paper:** letter (one or two slips per page), A4, or a 4 × 6 in label for thermal printers. Untick orders you don't want.
5. Click **Print slips** (Ctrl+P), keeping the scale at **100% / Actual size**, or **Save PDF** (Ctrl+S).

Long orders continue on a second slip instead of being cut off.

**TikTok Shop note:** when TikTok provides the shipping label, its export hides the buyer's address (it shows `J*** S***`). Wrenslip then prints the buyer's username instead of an address, which is all a slip inside the box needs.

## Run from source

Needs Node.js 22 or newer.

```
npm install
npm start          # run the app
npm test           # unit tests
npm run smoke      # load the sample exports in test/fixtures, fail on any console error, write .smoke/ screenshots and PDFs
npm run smoke -- orders.csv   # try your own export
npm run dist       # build the Windows installer and portable .exe into dist/
```

## Privacy

Everything happens on your computer. The app has no network access, no accounts and no analytics. Order data is only held in memory while the app is open; it remembers your slip settings and column choices, never your orders.

## License

MIT. Font: IBM Plex Sans (SIL Open Font License). Not affiliated with TikTok, Etsy, eBay or Shopify.
