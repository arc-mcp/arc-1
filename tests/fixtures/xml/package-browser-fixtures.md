# Package-browser fixtures

Captured read-only on 22 October 2026 with main `d3c0191c`, direct Basic auth:

- `package-browser-750-*`: SAP_BASIS 750 SP02, `SABP_UNIT_CORE`.
- `package-browser-758-*`: SAP_BASIS 758 SP02, `SABP_UNIT_CORE_RUNTIME`.

These are projections, not complete package inventories. Root fixtures retain all
native type folders but omit category labels. Expansion fixtures retain at most
two objects per type, their names, technical names, URIs and native descriptions;
other metadata is omitted. All names are standard SAP repository objects.

The actual combined expansions returned 105 and 152 objects respectively. 750
omitted descriptions; 758 returned them, but the direct browser must not expose
them because nodestructure descriptions have previously been misaligned.

Further native controls verified namespace objects on both releases, missing
package empty bodies, more than 16 type folders, and the `AMSD/TYP` folder returning
`AMSD/ASD` objects on 758. Synthetic unit fixtures isolate these cases. No 740
fixture or validation is implied.

The `package-browser-921-*` projections come from the same package root and
expansion on SAP BTP ABAP Environment (SAP_BASIS 921 SP03), 1 December 2026,
using direct named-user OAuth. They retain one of seven immediate subpackages,
one of two package interfaces, and the native folder IDs. Names, URI identifiers
and descriptions are replaced. The expansion's ID differs from the root ID.
An independently verified empty package and a missing name both returned
HTTP 200 with a zero-byte root on this system. See the [qualification record](../../../docs/research/2026-12-01-direct-package-browser-qualification.md).

The `package-browser-816-*` projections come from one package root and its
combined four-folder expansion on SAP_BASIS 816 SP01, 8 December 2026, captured
with the same request through the RFC endpoint `SADT_REST_RFC_ENDPOINT`. The
expansion's first node is SAP's load error for the `VIEW/DV` folder: no type, no
URI, and a localized message as name. Its technical name carried an unrelated
message text and is replaced, as are object names and descriptions. The
`VIEW/DV` folder expanded alone returned only that node and no `OBJECT_TYPES`.
See [#1425](https://github.com/arc-mcp/arc-1/issues/1425).
