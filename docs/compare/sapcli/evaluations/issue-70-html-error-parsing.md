# sapcli issue #70: parse server errors reported in HTML

- Issue: https://github.com/jfilak/sapcli/issues/70
- State: Closed (2022-10-05)
- Topic: Non-XML SAP error handling (e.g., UCON/forbidden HTML pages)

## What sapcli implemented
When SAP/ICM/UCON returns HTML instead of ADT XML payloads, sapcli now extracts meaningful message text instead of surfacing opaque parser errors.

## ARC-1 assessment

**PARTIAL**. ARC-1 recognizes HTML logon and generic SICF error pages and emits classified,
redacted diagnostics. An exact parity claim for other HTML error templates needs evidence
from the supported SAP release. [HTTP authentication handling](../../../../src/adt/http.ts),
[error classification](../../../../src/adt/errors.ts).
