# Research handoff

The initial source review was static. The engineering trial will establish whether the editor can be embedded independently, how agents wake up, and how peers recover. The candidate architecture remains open.

| Question | Source inspected | What to carry forward |
| --- | --- | --- |
| Can one document host interactive cards? | [BlockSuite view registry](https://github.com/toeverything/AFFiNE/blob/58a4a51/blocksuite/framework/std/src/extension/block-view.ts) and [document transport](https://github.com/toeverything/AFFiNE/blob/58a4a51/blocksuite/framework/sync/src/doc/source.ts) | Try a single reference block with shared Yjs state. Measure standalone package coupling and check the selected package licenses. |
| What does a canvas extension need? | [tldraw ShapeUtil](https://github.com/tldraw/tldraw/blob/4ef85f2/packages/editor/src/lib/editor/shapes/ShapeUtil.ts) and [license](https://github.com/tldraw/tldraw/blob/4ef85f2/LICENSE.md) | Study geometry and interaction hooks. Review production terms before selecting a dependency. |
| How should an object appear in multiple views? | [Anytype routes](https://github.com/anyproto/anytype-heart/blob/ba5737b/core/api/v2/router.go) and [Any-Sync trees](https://github.com/anyproto/any-sync/blob/ff025ea/commonspace/object/tree/objecttree/objecttree.go) | Separate object identity, relations, queries and view configuration. Evaluate replication independently. |
| Can agents modify existing interfaces? | [Space Agent widget storage](https://github.com/agent0ai/space-agent/blob/10f4ffd/app/L0/_all/mod/_core/spaces/storage.js) | Allow durable edits to views. A participant's agent should never gain arbitrary execution on another peer. |
| How should generated components bind to data? | [A2UI surface model](https://github.com/a2ui-project/a2ui/blob/929c45e/typescript/core/web_core/src/state/surface-model.ts) | Try a versioned catalog and explicit bindings to room objects. Validate actions locally and restore views without repeating operations. |
| What belongs in an external application? | [MCP Apps bridge](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce/src/app-bridge.ts) and [sample storage](https://github.com/modelcontextprotocol/ext-apps/blob/28501ce/examples/basic-host/src/storage.ts) | Separate the workspace MCP server for agents from an optional host for external panels. Keep private view state and shared object data separate. |

The first trial can use an existing video call. Later work can add a consent-based observer for live audio and video. The participating engineers retain control over what leaves their devices and which changes get applied.
