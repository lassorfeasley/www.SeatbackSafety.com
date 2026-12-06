# Scan from the hosted admin on a Mac

Install the helper once on the Mac connected to your scanner. In a checkout of this repository, with Node.js and the Xcode Command Line Tools installed, run:

```sh
npm ci
npm run scanner:install
```

Open the card in the Seatback Safety admin, choose **Scan from device**, and allow Safari to open the helper window. Preview, scan, select face labels, and approve pages as usual. **Add scans to card** returns the approved batch to the original browser tab. Keep that tab and the helper window open through the transfer.

The helper starts at login and listens on this Mac at `127.0.0.1:49327`. The hosted tab handles the upload with your existing admin session. Originals are saved in `~/Pictures/Seatback Scans`.

To remove the helper, finish any active scan, then run:

```sh
launchctl bootout "gui/$(id -u)/com.seatbacksafety.scanner"
rm ~/Library/LaunchAgents/com.seatbacksafety.scanner.plist
rm -r "$HOME/Library/Application Support/Seatback Scanner"
```
