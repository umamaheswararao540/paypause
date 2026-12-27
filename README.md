# PayPause (prototype)

## Install
1. Download `PayPause.apk` (Android 7 or newer). It is a separate app from the old "AI Guard" build; uninstall that one.
2. Open it and allow "Install unknown apps" if asked; turn that off again afterwards.
3. It is signed with a demo key. It is not a Play Store build.

## Gemini API key
Create one at https://aistudio.google.com/apikey, then app → **Settings** → paste → **Save**.
Without a key, the fraud check, the rule-based explainer and the signature check still work.

## Security
- The key is encrypted with **AES-256-GCM**; the AES key lives in Android Keystore.
- Page code never gets the key back. Android code adds it to the HTTPS request.
- App backup is off. No key is stored in the code or on GitHub.
- Limit: no encryption fully protects a rooted or malware-infected phone.
- **If a key leaks:** delete it in AI Studio, create a new one, save it in the app.

## Data on GitHub
1. Upload these files to a public repo (never a key).
2. App → Settings → Your GitHub repository link: `https://github.com/<user>/<repo>` (the app reads its `data/` folder)
3. Repo → Settings → Actions → General → allow read and write; then Actions → Update news → Run workflow.
4. Turn on 2-factor authentication: whoever changes these files changes the app's results.

## Model
`gemini-3.8-flash`, fixed in the app with high thinking level (stable, accepts video, free tier, no shutdown date announced as of the docs copy of 2 Nov 2026). It is a general model, not a security-specialised one; the risk level comes mainly from our rules. AI video observations are hints, not proof. On the free tier Google may use what is sent to improve its products, and daily limits apply (see AI Studio).

## If Gemini is busy
On 429 or 5xx the app retries, then tries `gemini-3.6-flash` and `gemini-3.5-flash-lite` (a lighter, weaker model). If all four tries fail, wait and try again.

## Screens
| Screen / button | What happens | What leaves the phone |
|---|---|---|
| Home → Scan a message or payment | rules, UPI link, AutoPay, ₹1, look-alike links, registry, orders, news | nothing |
| Home → UPI verification | SEBI's check page opens inside the app with steps; the UPI ID is copied if one was typed | what you type on SEBI's page |
| Home → Check a video | C2PA signature; Gemini words and editing hints after consent | the video, only for AI analysis |
| Home → Explain a tip | rules; Gemini if ticked (numbers and IDs removed, names not) | the text |
| History | past results and alerts you marked wrong; no message text | nothing |
| Report | call 1930, cybercrime.gov.in, complaint summary to copy | nothing |
| Settings | Gemini key, your GitHub repository link | list downloads |

## Message warnings (notification access)
**Not in the normal APK**: Play Protect blocks sideloaded apps that ask for notification access. To include it, build with
`WARNINGS=1 sh android/build.sh` and install with `adb install -r android/build/PayPause.apk`.

Off by default. Settings → Message warnings → Turn on, then allow notification access. The app then reads new
notifications, checks them with the bundled `data/rules.json` words, and posts its own warning. Nothing is sent or saved.
It does not use the GitHub copy of the rules. On Android 13+ a sideloaded APK may first need
App info → ⋮ → Allow restricted settings. Google Play restricts this permission.

## Push to GitHub
```
cd PayPause
git init && git add . && git commit -m "PayPause"
git branch -M main
git remote add origin https://github.com/<user>/<repo>.git
git push -u origin main
```
Use a public repo, then paste its link in app → Settings → Save.

Warning words are detected in English, Telugu and Hindi messages; the app itself is in English.

## API
The APK calls `POST https://generativelanguage.googleapis.com/v1beta/interactions` (header `x-goog-api-key`).

Optional Cloudflare Worker (`worker/`, not needed by the APK): `GET /health`,
`POST /claims {consent,text}`, `POST /transcript {consent,mime,data}`.
Deploy: set ALLOWED_ORIGIN in `wrangler.toml`, then `npx wrangler secret put GEMINI_API_KEY && npx wrangler deploy`, and set the URL in `js/config.js`.

## Data sources
| File | Source | State now |
|---|---|---|
| rules.json | our own warning words and points; links go to official sites, not yet to exact pages | filled |
| registry.json | SEBI lists → `python3 scripts/import_sebi.py list.xlsx` | **empty** |
| orders.json | SEBI orders, added by hand: entity, date, title, url | **empty** |
| news.json | Google News RSS (India), daily GitHub Action | **empty** until the Action runs |
| official.json | official websites | filled |

SEBI @valid IDs look like `name.brk@validbank` or `name.mf@validbank`
(https://www.sebi.gov.in/sebi_data/attachdocs/oct-2025/1759322811695.pdf).
The format alone is not proof; confirm at https://siportal.sebi.gov.in/intermediary/sebi-check

## Files to put in the GitHub `data/` folder
All are JSON with these exact names. There is no SEBI API or route: the app reads these files.

**registry.json** (make it with the script below)
```json
{"updated":"YYYY-MM-DD","entries":[{"name":"","registration_no":"","type":"Research Analyst","upi_id":""}]}
```
Source: https://www.sebi.gov.in/sebiweb/other/OtherAction.do?doRecognised=yes (Research Analyst, Investment Adviser, Stock Brokers).
`python3 scripts/import_sebi.py file1.xlsx file2.csv` accepts CSV or XLSX with a name column and a registration number column.

Download directly from SEBI (opens a browser and reads every page):
`pip install playwright && playwright install chromium`, then `python scripts/sebi_download.py`.
Tested on a stand-in page, not on SEBI itself.

**orders.json**
```json
{"updated":"YYYY-MM-DD","items":[{"entity":"","date":"YYYY-MM-DD","title":"","url":"https://www.sebi.gov.in/..."}]}
```
**news.json** filled by the GitHub Action. **rules.json** and **official.json**: already filled.

## Differences from the NISM deck
- The app is English only; the deck promises testing in Indian languages (message detection covers Telugu and Hindi).
- Video only: the deck says video and voice.
- No editing-detection forensics: only a C2PA signature mismatch shows that a file changed.
- The official-channel comparison is manual (a link), not automatic.
- No server (deck slide 7 says a small cloud server) and no on-device model. A disputed alert is only noted on the phone. No FIR lookup.

## Tested and not tested
Tested: unit and Worker tests; screen tests in Chromium on the APK's files with a stand-in for Android
and a fake Gemini reply; C2PA on locally made videos (signed, signed as AI-made, altered, unsigned); APK signature.
C2PA test videos were signed with a public test certificate, not by a real camera or company.

Not tested: a real phone, Android Keystore, a real Gemini call, sharing from WhatsApp, Worker deployment.

## Build and test
`sh android/build.sh` · `node --test tests/*.test.js` · `python3 tests/browser_test.py`
