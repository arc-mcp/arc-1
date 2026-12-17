# SAP BTP: Start Here

Use this page to choose the correct ARC-1 topology and documentation path before creating services,
destinations, or role collections. It is a map, not a second deployment runbook. The canonical
commands remain in [BTP Cloud Foundry Deployment](btp-cloud-foundry-deployment.md).

**Documentation version:** the website and repository `main` can be newer than your deployment.
For an existing installation, use the guides and examples from the source revision used to build
its artifact; ask the deployment owner if that revision is unknown. Proposed settings in
`docs/plans/` or `docs/research/` are not setup requirements.

!!! tip "Recommended starting path"

    For most teams connecting ARC-1 to one or more on-premise SAP systems, start with a
    **read-only BTP Cloud Foundry deployment using XSUAA and Principal Propagation**:

    Follow [BTP Cloud Foundry Deployment](btp-cloud-foundry-deployment.md). Step 4 selects a
    single-PP or multi-PP example from the same checkout. You can use a
    [prebuilt release MTAR](btp-cloud-foundry-deployment.md#choose-an-mtar) with either profile.
    Follow the runbook through acceptance.

    **Optional, not a prerequisite:** if teams need different target lists, especially in a larger
    landscape, use [target filtering](multi-target-authorization.md#when-to-use-it). It follows IAM
    assignments, not automatic discovery of SAP accounts. The multi-PP profile alone keeps standard
    access: every reader may see/try all targets, and SAP still checks the user's access.
    Choose the filtered path before assigning restricted users; no IAS change is needed to start.

    If a shared SAP identity is acceptable for one target, use the
    [single-Basic profile](btp-cloud-foundry-deployment.md#single-target-read-only-shared-basic-profile)
    in the same runbook. XSUAA still authenticates the MCP users.

    Start with the topology table below only when that recommendation does not fit your landscape.

For custom MCP, SAP's reference architecture is the main design and control baseline. The
[API-policy assessment](sap-api-policy-and-architecture.md) explains the conditional path, remaining
controls and the ADT-specific clarification required for ARC-1. Technical setup alone does not
establish policy permission.

## Choose the topology

| Your SAP landscape | ARC-1 shape | SAP identity | Continue with |
|--------------------|-------------|--------------|---------------|
| One on-premise SAP system/client | One `/mcp` endpoint | Principal Propagation recommended; shared Basic supported | Cloud Foundry Deployment — [single-PP](btp-cloud-foundry-deployment.md#single-target-read-only-pp-profile) or [single-Basic](btp-cloud-foundry-deployment.md#single-target-read-only-shared-basic-profile) |
| Several on-premise systems or clients, read access and optional scoped PP writes | Pinned `/<SYSTEM>/<CLIENT>/mcp` routes plus `/multi/mcp` | Principal Propagation recommended; shared Basic is an explicit exception | [Cloud Foundry Deployment](btp-cloud-foundry-deployment.md) — multi-PP profile |
| One general `/mcp` endpoint beside mutation-free multi-target routes | Standard access (`standard`) only; opt-in target enforcement rejects this topology | Configure each path independently | Read the [side-by-side risks](multi-target-administration.md#optional-single-target-mcp) before deployment |
| BTP ABAP Environment | One `/mcp` endpoint | `OAuth2UserTokenExchange` | [BTP ABAP Environment](btp-abap-environment.md) |
| S/4HANA Public Cloud developer extensibility | One `/mcp` endpoint | Per-user SAML/OAuth exchange | [S/4HANA Public Cloud](s4hana-public-cloud.md) |
| Writable access to several SAP systems with stronger isolation | One ARC-1 instance and MCP connection per target | Identity and safety policy per instance | [Separate instances](multi-target-administration.md#when-separate-instances-are-safer) |

!!! note "Writes require a separate pinned PP connection"

    Aggregate and Basic routes stay mutation-free. The [pinned write guide](multi-target-writes.md)
    adds `SAPWrite` and `SAPActivate` (activate) through target-filtered PP routes,
    with server, destination and exact user grants. CTS/Git management and plugins remain unavailable.
    An independent single-target `/mcp` can coexist only in standard read multi-target mode.

## Follow the setup in this order

<a id="1-deploy-the-btp-application-boundary"></a>
<a id="2-configure-who-may-call-arc-1"></a>
<a id="3-configure-how-each-call-reaches-sap"></a>
<a id="4-add-multi-system-routing-only-when-required"></a>
<a id="5-hand-over-operations"></a>

Follow the [deployment runbook](btp-cloud-foundry-deployment.md) from prerequisites through
acceptance. It brings in the Destination, Connector, Basis and IAM owners at the required steps;
the selected single-target destination or destination pair must exist before the configured app
starts. Do not treat the specialist pages as additional deployments to perform afterward.

For an existing deployment, use the [task map below](#find-the-right-page-quickly) to add a target,
change access, diagnose a failure or plan an upgrade. Destination changes and role changes have
different activation rules; the linked administration guides own those details.

## Keep each value in one place

| Control plane | Store here | Do not store here |
|---------------|------------|-------------------|
| Repository `mta.yaml` | Product defaults, service topology, bindings, role templates and collections | Customer destinations or secrets |
| Customer `.mtaext` | Durable route, instance count, selected topology, target-authorization mode, and application safety ceilings | Destination credentials or per-user target assignments |
| BTP subaccount destination | SAP URL/client, authentication mode, Cloud Connector location, and supported target-local multi-target policy | Global ARC-1 authorization or write policy |
| XSUAA roles and role collections | Human ARC-1 scopes; with opt-in enforcement, roles also carry `arc1_targets` grants | SAP users/passwords; target attributes do not restrict standard (`standard`) access |
| Cloud Connector and SAP | Network resources, trust, certificate mapping, SAP roles | MCP OAuth roles |
| MCP client | ARC-1 endpoint URL and OAuth registration state | Destination or SAP credentials |

The BTP Destination administrator and XSUAA role administrator control different boundaries. Keep
that separation: a destination says how ARC-1 reaches one SAP target; a role collection says what
the authenticated human may ask ARC-1 to do.

## Minimum customer acceptance

Before handing the endpoint to users:

- [ ] The deployed version and customer `.mtaext` are recorded and reproducible.
- [ ] Every expected XSUAA role collection exists, contains roles from the current XSUAA instance,
      and has been tested after new application sign-in, including expected denials.
- [ ] A read-only pilot user can complete a safe read and cannot call data, SQL, or mutation actions:
      ordinary Viewer for standard access; an exact-target collection for filtered access.
- [ ] Principal Propagation identifies the real SAP user; shared Basic identifies only the approved
      technical user and remains an explicitly accepted exception.
- [ ] Multi-target Admin diagnostics explain every accepted and excluded destination without
      exposing credentials or internal URLs.
- [ ] If opting into target authorization, its [readiness and acceptance checks](multi-target-authorization.md)
      pass, including permitted/denied targets and Admin diagnostics without execution grants.
- [ ] Rate limits, SAP concurrency, instance count, audit access, upgrade, and rollback ownership are
      documented.
- [ ] Unsupported capabilities are explicit to users and MCP client owners.

For the full commands and evidence checklist, continue with
[service verification](btp-cloud-foundry-deployment.md#10-verify-the-service-in-layers) and
[handover](btp-cloud-foundry-deployment.md#11-handover-and-ongoing-operation).

## Find the right page quickly

For a shared customer handoff, the [optional worksheet](btp-setup-worksheet.md) records inputs and
results. It does not add setup steps.

| Question | Page |
|----------|------|
| Can I deploy without building locally? | [Choose a prebuilt MTAR or a local build](btp-cloud-foundry-deployment.md#choose-an-mtar) |
| Which destination fields and authentication modes are valid? | [BTP Destination Reference](btp-destination-setup.md) |
| How do I configure Cloud Connector and SAP certificate mapping? | [Principal Propagation](principal-propagation-setup.md) |
| How do roles, scopes, and the instance ceiling interact? | [Authorization & Roles](authorization.md) |
| Why does XSUAA login, DCR, or a role assignment fail? | [XSUAA](xsuaa-setup.md) |
| How do I add several system/client targets? | [Multi-Target Setup](multi-target-setup.md) |
| How do I restrict each user to selected systems and clients? | [Target access setup and example](multi-target-authorization.md) |
| Why was a destination excluded or quarantined? | [Multi-Target Administration](multi-target-administration.md) |
| Does this change need restart, restage, or redeploy? | [BTP Administration](btp-administration.md#change-and-restart-matrix) |
| How do I update or roll back ARC-1? | [Updating](updating.md) and [BTP Administration](btp-administration.md) |
| How do I upgrade OAuth callbacks and keep existing URLs? | [XSUAA upgrade table](xsuaa-setup.md#upgrading-an-existing-deployment) |
| What should I inspect in logs? | [Log Analysis](log-analysis.md) |
