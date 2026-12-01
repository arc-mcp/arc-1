# UIPG — Launchpad Page Template

SAP ADT reports `UIPG/TYP`. The ADT for VS Code 1.2.1 language server (generic object types and blues modules 3.62.1) registers `UIPG/TYP`, discovery term `uipgtyp` and `ServerDrivenObjectCreationAdapter`. SAP documents the title field and the source editor. [SAP creation workflow](https://help.sap.com/docs/ABAP_PLATFORM_NEW/c238d694b825421f940829321ffa326a/551482ac5d2b45bab5089b6b5052365c.html) · [SAP editor workflow](https://help.sap.com/docs/abap-cloud/abap-development-tools-user-guide/editing-page-templates)

## Observed ADT contract

| Resource | Method and result |
| --- | --- |
| `/sap/bc/adt/discovery` | GET advertised collection `/sap/bc/adt/fiori/uipgtyp` and blues v2 on SAP_BASIS 816 SP01 and on BTP ABAP 2611 (921 SP03). The tested 758 SP02 and 750 SP02 discovery documents lacked the collection. |
| `<collection>/<lowercase-name>` | GET blues v2 metadata returned 200, with subtype, real package and version. `/source/main` returned AFF JSON. Explicit version access requires metadata confirmation because SAP can substitute an available version for a missing one. |
| `<collection>/$new/schema` | GET with `framework=newObjectTypes.v1` returned a required `title`, maximum length 100. |
| `<collection>/$schema` and `<object>/schema` | GET with `framework=objectTypes.v1` returned the complete source schema. |
| `<collection>[?corrNr=<request>]` | POST blues v2 with the wizard title in additional creation properties returned 201 and an inactive shell. Read-back confirmed the title is `source.generalInformation.title`. |
| `<object>/source/main?lockHandle=<handle>[&corrNr=<request>]` | Under the object lock, PUT JSON returned 200 and saved an inactive draft. Under the same context, unlock finished the mutation. |
| `/sap/bc/adt/activation` | Explicit activation published the reordered source. On 816 an invalid tile saved to the inactive draft and failed activation. The active source remained unchanged. |
| `/sap/bc/adt/deletion/check`, then `<object>` | The deletion check and locked DELETE returned 200. Fresh blues v2 metadata returned 404. |

On 816 the positive visualization sequence used two existing references from a read-only page. Fresh active JSON matched after changing only their order. The recording-package run also verified a dedicated modifiable request contained the exact `R3TR UIPG` object. An intentionally malformed PUT returned 400 after a confirmed create. Unlock succeeded, and the original inactive shell remained intact. The tested cloud package was a non-recording development child under `ZLOCAL`. Cloud transport recording remains unqualified.

On BTP ABAP 2611 the public lifecycle activated a page, reordered its sections and activated the revision. A subsequent draft referencing a nonexistent launchpad app descriptor item failed activation. The active source and the rejected draft were both preserved. The delivered visualization references tried in the disposable package failed activation, so the positive cloud test used sections.

The activation and save observations are direct backend evidence. The Eclipse wizard required a fresh sign-in before an editor-originating create could be captured. SAP's wizard documentation describes the editor's final state as active, while the direct create POST required explicit activation.
