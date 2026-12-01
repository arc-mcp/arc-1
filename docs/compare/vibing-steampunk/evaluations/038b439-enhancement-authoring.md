# Enhancement Framework source plug-ins

- **Priority**: Medium
- **Sources**: [`038b439`](https://github.com/oisee/vibing-steampunk/commit/038b439), [`bb848a4`](https://github.com/oisee/vibing-steampunk/commit/bb848a4)
- **ARC-1 component**: SAPWrite ENHO and partial-create evidence

## Upstream behavior

v2.59.0 adds source code plug-in and BAdI authoring. v2.60.0 rolls back the newly created BAdI object on an identified post-create failure and reports cleanup.

## ARC-1 on main

[ARC-1 ENHO reads](../../../../src/adt/enhancements.ts) expose metadata and qualified source plug-in reads. [SAPWrite](../../../../src/handlers/write/create.ts) supports BAdI creation and reports an unconfirmed outcome after a failed save or unlock.

## Assessment and decision

PARTIAL. [FEAT-03](../../../../docs_page/roadmap.md#feat-03) already covers authoring beyond BAdIs. A rollback would need proof of object identity, safe reauthorization, and a known failed rather than unconfirmed save.
