# SweetDream Cloud · ChatGPT integration template

This template is derived from the existing personal plugin. It retains free exploration, named studies, read-only review, pause, and resume. It describes how to negotiate stable pagination, follow cross-study references, and retry writes. Integer pagination remains available against the original service. The template has no live app binding and does not start work by itself.

- **Offline check:** Run `npm test` on Node.js 22.19 or later. It uses a fictional app identifier and a temporary directory and makes no network requests.
- **Configure locally:** Use only an app you are authorized to administer. Set `SWEETDREAM_PLUGIN_NAME`, `SWEETDREAM_APP_ID`, and `SWEETDREAM_PRIVATE_SITE` (HTTPS), then run `node configure-plugin.mjs <new-local-output-directory>`. Verify your app, identity layer, and D1 before any live deployment. This template contains no live app IDs, personal site URLs, credentials, or records.
- The configurator writes only to a new local directory. It does not create an app, install a plugin, or contact a platform. The actual host requires a separate integration check. The original version number is unchanged.

The source is publicly viewable. No first-party license has been selected; public visibility does not grant additional permissions to use, modify, or redistribute it. Third-party materials follow their included terms. This template is not published to npm and does not claim production acceptance.

The local Codex runtime and the [Cloud record service](../README.md) are separate. This plugin cannot read local files directly.
