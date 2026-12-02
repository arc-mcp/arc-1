# Table type mapping and round-trip

**Priority** · Medium
**Source** · [`d84b275`, 2026-10-18](https://github.com/jfilak/sapcli/commit/d84b275),
[`8fc24aa`, 2026-10-18](https://github.com/jfilak/sapcli/commit/8fc24aa),
and [`c7ba124`, 2026-11-18](https://github.com/jfilak/sapcli/commit/c7ba124)
**ARC-1 component** · [TTYP mapper and builder](../../../../src/adt/ddic-xml.ts)

## Upstream change

sapcli models TTYP row type, access type, primary and secondary keys, and value helps. The
local checkout/check-in maps DD40V and DD42V XML, warns when secondary keys cannot be
round-tripped, and resets the description after fetching the created or existing metadata.

## ARC-1 assessment

**PARTIAL**. ARC-1 creates and updates table types, reads stored key definitions and refuses some
ambiguous complex replacements. Its supported update is bounded. sapcli's local format is
useful evidence about fields, with its own loss limits.
[ARC-1 live TTYP evidence](../../../research/abap-types/types/ttyp.md).

## Decision

Retain [FEAT-78](../../../../docs_page/roadmap.md#feat-78). The next step is a qualified
native update that preserves the complete backend definition for the chosen shape.
