# AC Beverage 5S backend pilot

The pilot scanner is `pilot/index.html`. Keep it on a dedicated HTTPS preview origin, separate from the live scanner. Use fake badges and photos for the pilot. The production project and its storage are independent.

1. Create a separate Apps Script project. Copy in `apps-script/Code.gs`. Set Script Properties `TEST_SHEET_ID`, `TEST_PHOTO_FOLDER_ID` and `GATEWAY_SECRET`. The test resources are named **AC Beverage 5S Pilot — TEST** and **AC Beverage 5S Photos — TEST**.
2. Deploy the test Apps Script to execute as its owner and allow the gateway's server-to-server requests. If the gateway has no Google session this requires the **Anyone** web-app access option. Every save is gated by timestamp and HMAC before either storage service is opened. Verify an unsigned POST returns `UNAUTHORIZED`.
3. Deploy `gateway/server.mjs` on an HTTPS Node.js 22+ host. Set `SCANNER_ORIGIN` to the exact preview origin without a trailing slash. Set `APPS_SCRIPT_URL` to the test deployment's /exec URL. Inject `GATEWAY_SECRET`, `SESSION_SECRET` and `ENROLLMENT_CODE` from the hosting provider's secret store. Generate each independently using at least 32 cryptographically random bytes. Only the designated scanner setup staff need the enrollment code. Rotating the session secret revokes existing scanner sessions.
4. Set the gateway constant in the pilot HTML to the gateway's HTTPS origin. Publish the pilot to the selected preview host. The setup code and signing keys belong in the secret store, never in the HTML or a commit.
5. On the pilot page, open Scanner setup and activate the scanner. The activation is kept in that browser tab's session for up to 12 hours. Staff use their own badges and do not need individual Google sign-in.
6. Using fictional badges, test START, duplicate START, COMPLETE with another badge, authorized transfer with two badge scans, then COMPLETE with the incoming badge. Verify leading zeros, the original session ID, elapsed seconds from START, two photos, and no duplicate records on retry. Repeat on iPhone and Android.

The pilot saves JPEG photos resized to 1,600 pixels on the longer side. The private GOOD/BAD reference image display remains in the original Apps Script page. It is outside this pilot save-and-transfer flow.
