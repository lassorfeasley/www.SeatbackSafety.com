# Scan from the hosted admin on a Mac

Install the helper once on the Mac connected to your scanner. In a checkout of this repository, with Node.js and the Xcode Command Line Tools installed, run:

```sh
npm ci
npm run scanner:install
```

Open the card in the Seatback Safety admin, choose **Scan from device**, and allow Safari to open the helper window. **Preview** is optional and can be used before choosing any panels. For cards with panels, select every front or back face on the glass to enable **Scan side**. After scanning, review the image and choose **Approve side**. After approval, choose **Scan another side** to repeat the workflow or **Add scans to card** to finish. Adding the scans returns the approved batch to the original browser tab. Keep that tab and the helper window open through the transfer.

The helper starts at login and listens on this Mac at `127.0.0.1:49327`. The hosted tab handles the upload with your existing admin session. Originals are saved in `~/Pictures/Seatback Scans`.

To remove the helper, finish any active scan, then run:

```sh
launchctl bootout "gui/$(id -u)/com.seatbacksafety.scanner"
rm ~/Library/LaunchAgents/com.seatbacksafety.scanner.plist
rm -r "$HOME/Library/Application Support/Seatback Scanner"
```
