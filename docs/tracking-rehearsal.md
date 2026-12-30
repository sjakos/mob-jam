# Shared tracking rehearsal

Use three participants in the same room. Keep the microphone off and leave Beads promotion unconfigured. Use disposable notes and avoid real credentials or private information.

1. Have A publish an Action and B accept it. Open Tasks on each seat and inspect the source. Confirm the draft in A's composer remains private while inspecting.
2. Have B start work and send it for review. Have C resolve it. Check the shared status and owner on all seats. Confirm no worker starts and no Beads promotion control appears.
3. Publish a second Action and link it to the first. Before resolving the prerequisite, verify that starting dependent work is refused.
4. Give two seats the same display name. Disconnect one and join again with that name. Check that the old owner remains associated with the historical participant. Explicitly choose the new participant and obtain fresh acceptance.
5. With two replicas offline, edit the same proposal independently. Reconnect and check that the conflict is visible. Reconcile explicitly, then verify the same result on every seat.
6. Leave an unpublished draft and verify that it appears only on the local seat. Reload and check that the draft is cleared while published work remains. Inspect the Action again and verify that no worker or issue is created.

The browser task test covers shared status and an unpublished draft. Its three-replica fixture covers conflicting ownership, dependency gates and explicit reassignment. The group test exercises a three-seat handoff without a worker. Beads preview and connector tests cover isolated approval, cancellation, retry and export boundaries. Group tests require the local LiveKit test server and Chromium.
