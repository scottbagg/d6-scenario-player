# District Six Scenario Player

iPad web app for running District Six EMS lab scenarios: section-by-section case script, full-screen student view for scene photos, findings and a live patient monitor, tap scoring (85% pass + critical fails), Google Sheet gradebook, and an EMCE-ready summary.

Case content is encrypted (AES-GCM, PIN-derived key). Without the instructor PIN the site shows only a sign-in box.

- Site files are at the repository root (served by GitHub Pages).
- `source/src` holds the app source; `source/build` holds the build script, the data builder and the Apps Script gradebook receiver.
- Rebuild: `source/build/build.sh <PIN> <GRADEBOOK_URL> <GRADEBOOK_KEY>` from a checkout that has the case files.
