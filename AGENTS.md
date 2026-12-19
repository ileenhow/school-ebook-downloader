# Repository Instructions

## Testing

- Keep permanent automated tests focused on core login, session validity, and downloads of textbooks, classroom files, and videos. Cover successful downloads and failures that could allow unauthorized access, leak credentials, or save the wrong file.
- Prefer a small set of tests that exercise the real login and download flows with mocked browser APIs and network responses. Extend an existing test when it already covers the same behavior.
- Verify UI changes during development in the local preview or a browser with the unpacked extension. Check the affected screens and interactions, including relevant loading and error states. Keep UI checks temporary. Do not commit tests for copy, icons, CSS, layout, DOM structure, or snapshots.

## Release

- Only create a release when the user explicitly authorizes it. A release writes a commit and tag and pushes both to GitHub.
- Run `nvm use` first, then create releases from a clean, up-to-date `main` branch with `pnpm release:version <patch|minor|major|x.y.z>`.
- Do not manually edit only one version field. The release command updates both `package.json` and `public/manifest.json`, runs the full release build, commits `release: vX.Y.Z`, creates the matching annotated tag, and atomically pushes `main` and the tag to `origin`.
- A pushed `v*.*.*` tag triggers the Release workflow. After the shared build succeeds, Chrome Web Store and Microsoft Edge Add-ons remain behind their separate GitHub Environment approval nodes.
- Do not approve either store publication unless the user explicitly requests that store to be published.
