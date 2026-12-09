# Gramilk

Gramilk is an AI proofreading extension for Microsoft Edge. It checks the text field you’re writing in, underlines individual suggestions, and lets you review changes before applying them. It connects to a provider you configure, such as OmniRoute, Ollama, or OpenRouter.

**[Download Gramilk v0.1.0 for Edge](https://raw.githubusercontent.com/sathwikcherott/Gramilk/main/downloads/gramilk-v0.1.0.zip)** · [SHA-256 checksum](downloads/gramilk-v0.1.0.zip.sha256)

## Quick start

1. Download and extract the ZIP.
2. In desktop Edge, open `edge://extensions` and enable **Developer mode**.
3. Select **Load unpacked**. Choose the extracted folder that directly contains `manifest.json`.
4. Open **Gramilk → Settings → All Settings** from the toolbar popup. Choose a provider, enter its API base URL and model ID, and add an API key if the provider requires one.
5. Click **Test connection**, then **Save settings**. Refresh any webpage that was already open before installation.
6. Type a sentence into a regular text box. After a short pause, Gramilk checks it. If it finds an issue, click an underline or use the review card beside the text box.

This GitHub build installs as an unpacked extension. To update it, extract a newer package over the same installation folder, click **Reload** in `edge://extensions`, and refresh open webpages. Keep the same folder path to retain the unpacked extension ID and its settings.

## Choose an AI provider

Gramilk expects an OpenAI-compatible API. The connection test calls `GET /models` on the base URL. Proofreading and writing tools call `POST /chat/completions`.

| Provider | API base URL | What to configure |
| --- | --- | --- |
| OmniRoute | `http://localhost:20128/v1` | Start OmniRoute and enter one of its configured model IDs. Supply a key if your setup requires one. |
| Ollama | `http://localhost:11434/v1` | Start Ollama and enter the ID of a model you’ve installed. |
| OpenRouter | `https://openrouter.ai/api/v1` | Enter an OpenRouter API key and a model ID ending in `:free`. Enable cloud consent. |
| Custom | Your server’s HTTP or HTTPS base URL | Use an OpenAI-compatible endpoint, allow access to the requested host in Edge, and enable cloud consent for remote hosts. |

The base URL should end at the provider’s API path, typically `/v1`. Leave out `/models`, `/chat/completions`, credentials, query parameters, and fragments. Use the provider’s direct endpoint because Gramilk rejects redirects. A connection test confirms the server can list models. To verify a specific model can generate a correction, also try a short sentence in a supported field.

Gramilk doesn’t bundle a model or run an AI server. A local server must be running and reachable from the browser on each device. A local router may still forward requests upstream depending on how you configure it.

## How to use Gramilk

| Feature | How it works |
| --- | --- |
| Inline review | Red wavy underlines identify suggested changes. Click an underline to jump to it. The card shows the original wording and a corrected preview. |
| Apply one correction | Use **Accept**, **Dismiss**, or the navigation arrows. You can also type the suggested replacement yourself. The card advances when Gramilk recognizes that edit. |
| Floating badge | The purple G sits at the bottom-right of the active field. Drag it to the other side if it covers something you need. |
| Quick settings | Open the gear on the review card. Pause checking for the current site or change languages, shortcuts, and tool preferences. Click outside to close it. |
| Writing languages | Choose multiple preferred languages and optionally detect others. Gramilk checks whole sentences and paragraphs, preserves language and script, and applies lighter rules to short queries and fragments. Quality varies by model. |
| Writing tools | Select text for a rewrite, draft a reply with context you enter, or enable double-click definitions and synonyms inside writing fields. Gramilk shows the result for review. |
| Personal glossary | Under **All Settings → My glossary**, enter terms as `term = definition`, one per line. Select a saved term in a writing field to look it up. |

## Correction history and device sync

The gear popup shows **words corrected on this page** and **in total**. The counter includes accepted suggestions and matching manual corrections. Dismissed suggestions and punctuation-only changes don’t increase it. **All Settings → Correction history** shows up to 30 days with activity. The history records dates and counts, with no original or corrected text and no page URLs.

Device sync is optional and off by default:

1. Sign in to Edge with the **same Microsoft account** on each device and enable browser sync.
2. Install Gramilk with the **same extension ID** on each device. Different unpacked folder paths can produce different IDs, even from the same ZIP.
3. In **All Settings → Device sync**, turn on **Sync Gramilk on this device** on each installation. Use **Sync now** to write pending data to Edge’s sync storage.

| Included in device sync | Kept out of device sync |
| --- | --- |
| Writing preferences, preferred languages, and glossary entries | API keys, model and provider settings, cloud consent, and per-site settings |
| Correction totals and recent daily counts | Drafts, selected text, checked text, and URLs |

Gramilk saves records per device so combined counts can be added without counting the local device twice. Edge handles transfer and timing. A separate Gramilk account isn’t required. Turning off Device sync stops future sync on that device and retains its local data. Sync merging was tested with a simulated second device. Live transfer between two signed-in devices is still unverified.

## Privacy and browser access

- Gramilk checks the **focused, supported editor** after about 1.1 seconds without typing. Password, email, telephone, numeric, payment, and one-time-code inputs are skipped. It also skips a conservative set of banking and payment hostnames. Use the site toggle when you want checking paused.
- The extension needs access to ordinary webpages to draw underlines and show its review card. Built-in provider access covers localhost and OpenRouter. Custom servers use an optional host permission requested when you save or test them.
- Writing checks send the editor’s text to the configured provider. On-demand writing tools send the selected word or text, or the reply context you enter. Remote requests require cloud consent. Your provider’s own data handling also applies.
- Provider settings and API keys are stored in the browser profile using extension-local storage. The background service worker handles provider requests. The extension has no separate Gramilk server or telemetry service.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| No badge after installing or reloading | Refresh the webpage, click a writable field, and check that the extension is enabled and allowed on that site. Browser settings pages and some custom editors may be unsupported. |
| “Choose a model first” | Enter the provider’s exact model ID and save. The model list from **Test connection** can help. |
| Connection fails | Check the base URL, server status, model ID, API key, and cloud consent. If Edge asks to grant access to a custom host, approve it. |
| Suggestions appear late or disappear | Checks wait for a typing pause. Results for older text are discarded. Fields longer than 6,000 characters are skipped. |
| Sync data does not appear on another device | Confirm the Microsoft account, browser sync setting, Gramilk extension ID, and Gramilk’s Device sync toggle on both devices. Run **Sync now** and give Edge time to transfer the data. |

## Build from source

Use Node.js 22 or newer with npm.

```sh
git clone https://github.com/sathwikcherott/Gramilk.git
cd Gramilk
npm ci
npm test
npm run build
```

Load the generated `dist/` folder through **Load unpacked**. `npm run dev` rebuilds on source changes. Reload the unpacked extension and refresh open pages after a rebuild.

| Path | Purpose |
| --- | --- |
| `src/content/` | Editor integration, underlines, preview cards, and in-page settings |
| `src/background/` | Provider calls, browser permissions, correction totals, and sync |
| `src/settings/`, `src/popup/` | Full settings tab and toolbar popup |
| `src/shared/` | Settings types, validation, and suggestion logic |
| `public/` | Extension manifest, injected stylesheet, and icons |
| `tests/` | Regression tests for corrections, context, word counts, and provider configuration |

Edge is the tested target. Chromium-based browsers may be able to load the package, but Chrome has not been verified. Rich-text changes are applied to individual ranges, and complex editors or native text-field styles can affect how underlines and replacements appear.
