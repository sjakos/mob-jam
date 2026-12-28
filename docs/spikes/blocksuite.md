# BlockSuite standalone spike

## Decision

**No-go for the first vertical slice; keep BlockSuite as a follow-up option.** A standalone page editor is available, but adopting it means taking its MPL-2.0 package family and a sizable, version-coupled dependency graph. A custom reference card and offline persistence were not validated in this time-box. Use a small React or vanilla implementation for the first view, with app-owned object IDs and a versioned JSON view model; reassess BlockSuite if richer editable documents become the primary product need.

## Package and license findings

Checked against the npm registry in this environment:

- `@blocksuite/presets@0.19.5`: MPL-2.0; described as prebuilt editors; dependencies pin `@blocksuite/*` packages to `0.19.5`.
- `@blocksuite/blocks@0.19.5`: MPL-2.0; depends on core `@blocksuite/*` packages at `0.19.5`.
- `@blocksuite/store@0.19.5`: part of the same pinned dependency set.
- `@blocksuite/affine@0.22.4`: MIT, but it is an umbrella package. Its root entry is `export {}`; it pulls in many `0.22.4` block, widget, model, and component packages and does not itself expose the editor API.
- `@blocksuite/presets@0.22.4` does not exist in the registry; `@blocksuite/presets` latest is `0.19.5`. Avoid mixing the `0.19.5` preset with the `0.22.4` umbrella.

The `0.19.5` preset install completed in `/tmp/bs-spike`. Its `node_modules` occupied about 336 MB. npm emitted an engine warning for `@blocksuite/icons@2.2.17` (requires Node >=18.19 <23; environment is Node 24.24).

## What the package exposes

`@blocksuite/presets@0.19.5` exports `PageEditor`, `EdgelessEditor`, `AffineEditorContainer`, and `createEmptyDoc()`. The helper creates a schema with `AffineSchemas` and initializes a basic page, surface, note, and paragraph. `PageEditor` accepts a document and optional `specs` extension list. This is enough to host a standard BlockSuite page and is a reasonable base for experimenting with existing block types. It does not by itself establish a custom shared reference-card schema/view or an offline persistence lifecycle.

## Reproduction

Run in a disposable directory (the project workspace was not modified):

```sh
mkdir -p /tmp/bs-spike && cd /tmp/bs-spike
npm init -y
npm view @blocksuite/affine version license dependencies --json
npm view @blocksuite/blocks version license dependencies --json
npm view @blocksuite/presets version license dependencies --json
npm install @blocksuite/affine@0.22.4 vite@6 typescript@5 --no-audit --no-fund
npm install @blocksuite/presets@0.19.5 --no-audit --no-fund
```

Useful package inspection:

```sh
cat node_modules/@blocksuite/presets/README.md
cat node_modules/@blocksuite/presets/dist/helpers/index.d.ts
cat node_modules/@blocksuite/presets/dist/editors/page-editor.d.ts
cat node_modules/@blocksuite/affine/src/index.ts
```

`@blocksuite/affine/src/index.ts` contains only `export {};`. The preset helper declaration confirms `createEmptyDoc(): { doc; init() }`; the editor declaration accepts `doc`, `specs`, and `hasViewport`.

A browser smoke test could not be completed: `/usr/bin/chromium --headless --no-sandbox --dump-dom http://127.0.0.1:4173/` failed because its launcher attempts to execute missing `/usr/lib/chromium/chromium`. This means rendered appearance and browser persistence remain unverified.

## Follow-up if reconsidered

Use one consistent release line. First render a built-in bookmark/reference block in a real browser, then implement one custom card through the preset extension/spec APIs. Separately prove document save/reopen across reload using a persistence adapter and test schema/version migration. Recheck MPL obligations and bundle size against the intended distribution model before selecting it.
