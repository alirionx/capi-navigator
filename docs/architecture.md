# Architecture

This document explains how CAPI Navigator works behind the UI: which clusters are involved,
which resources the app writes, which controllers turn them into machines and Helm releases, and
where each part lives in the code. It complements the binding [requirements](requirements.md) and
the [architecture decisions](adr/README.md).

The one idea to keep in mind: **the app writes standard Kubernetes resources; controllers in the
management cluster do the actual work.** The app never creates a VM, never installs Kubernetes on
a node and never runs `helm install`. It writes a `Cluster`, a `KubeadmControlPlane` or a
`HelmChartProxy`, and Cluster API, the providers and CAAPH reconcile them. That is why clusters
stay manageable with `kubectl` and `clusterctl` after the app is removed.

## The three kinds of clusters

![CAPI Navigator: clients, home cluster, management cluster with the Cluster API providers, infrastructure and workload clusters](images/architecture.png)

The source of the diagram is [images/architecture.drawio](images/architecture.drawio). After
changing it in draw.io, export it again as `images/architecture.png` (PNG, zoom 200 %), so that
the image in this file and in the README stays current.

| Cluster                | Role                                                                                  | What the app does there                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Home cluster**       | Runs the app and holds its own state (there is no database)                           | Reads and writes the app's CRDs, Secrets and ConfigMaps in its namespace (`NAVIGATOR_NAMESPACE`)                                                                                                                             |
| **Management cluster** | Runs Cluster API and the providers; holds the CAPI resources of the workload clusters | Installs providers, stores cloud credentials, writes the CAPI resources of workload clusters and the add-ons                                                                                                                 |
| **Workload cluster**   | A cluster created through CAPI                                                        | Mostly nothing directly. The app reads it for the dashboard, opens node shells, issues tokens for managed namespaces and cleans up before deletion, using the kubeconfig Secret that CAPI writes into the management cluster |

A workload cluster can also be a **host for hosted control planes** (FP-24, experimental): k0smotron
runs the control planes of other k0s clusters there as pods, reaching it with its Cluster API
kubeconfig; the app only reads it ([hosted-control-planes.md](hosted-control-planes.md),
[ADR-0034](adr/0034-hosted-control-planes-with-k0smotron.md)).

The home cluster can also be a management cluster (connection "Home cluster",
`homeClusterAsManagementCluster` in the Helm chart). In local development, the kind cluster is
both.

## Components

```
Browser (Vue 3 SPA)  ──REST + SSE + WebSocket──▶  NestJS backend  ──Kubernetes API──▶  home / management / workload clusters
        │                                              │
        └──────────── packages/shared (Zod schemas, catalogs, transformation, presets) ────────┘
```

| Part       | Path                                          | Responsibility                                                                                                                                                                                  |
| ---------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend   | [apps/frontend/src](../apps/frontend/src)     | Views, forms and previews. One Pinia store per domain ([stores](../apps/frontend/src/stores)); texts in [i18n](../apps/frontend/src/i18n). Never talks to Kubernetes and never sees credentials |
| Backend    | [apps/backend/src](../apps/backend/src)       | REST API, permission checks, audit, all Kubernetes access, live updates, background jobs                                                                                                        |
| Shared     | [packages/shared/src](../packages/shared/src) | Zod schemas (types, form and API validation, CRD schemas), catalogs of providers and versions, the pure transformation from cluster spec to CAPI resources, add-on presets                      |
| Deployment | [deploy](../deploy)                           | Generated CRDs, Helm chart, access manifests for management clusters                                                                                                                            |

Because frontend and backend import the same Zod schemas from `packages/shared`, a field is
defined once: the wizard validates it, the API validates it again, and the CRDs are generated
from it (`pnpm crds:generate`).

### Backend modules

One NestJS module per domain:

| Module             | Path                                                                       | What it does                                                                                                                                                                                                                                                         |
| ------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`             | [auth](../apps/backend/src/auth)                                           | Local users (`NavigatorUser` CRs, password hashes in Secrets) with role assignments, custom roles (`NavigatorRole`), sign-in with rate limit, OpenID Connect sign-in with group mappings (`NavigatorGroup`), sessions as signed cookies, the global permission guard |
| `audit`            | [audit](../apps/backend/src/audit)                                         | Interceptor that writes an `AuditEvent` for every mutating request and sensitive reads; cleanup after the retention period                                                                                                                                           |
| `store`            | [store](../apps/backend/src/store)                                         | Typed access to the app's CRDs (informer-backed cache, so reads do not hit the API server), Secrets and ConfigMaps in the home cluster                                                                                                                               |
| `kube`             | [kube](../apps/backend/src/kube)                                           | Kubernetes client helpers: server-side apply and dry runs, diffs, conflict parsing, error translation, Leases, live channels (watches → SSE)                                                                                                                         |
| `connections`      | [connections](../apps/backend/src/connections)                             | Management cluster connections (`ManagementCluster` CR + Secret with kubeconfig or token), connection tests, one cached client per connection                                                                                                                        |
| `operator`         | [operator](../apps/backend/src/operator)                                   | Prerequisites (cert-manager, CAPI Operator), ORC, provider CRs of the CAPI Operator                                                                                                                                                                                  |
| `credentials`      | [credentials](../apps/backend/src/credentials)                             | Cloud credentials on the management cluster; tests and lookups (images, flavors, networks) against the cloud                                                                                                                                                         |
| `infra-providers`  | [infra-providers](../apps/backend/src/infra-providers)                     | Credential plugins for OpenStack (`clouds.yaml`, Keystone/Nova/Neutron client), AWS, Google Cloud and Proxmox VE (API token, CA, machine sizes)                                                                                                                      |
| `clusters`         | [clusters](../apps/backend/src/clusters)                                   | Create, change, scale, label and delete workload clusters; status and resource tree; rollout controller; Calico manifest                                                                                                                                             |
| `blueprints`       | [blueprints](../apps/backend/src/blueprints)                               | Cluster blueprints (`ClusterBlueprint` CRs): checked saving, creating clusters from a blueprint without a preview (ADR-0035)                                                                                                                                         |
| `backup`           | [backup](../apps/backend/src/backup)                                       | Backup of the home cluster (FP-38): recipient keys (`NavigatorBackupSettings`), the app's objects as an OpenPGP-encrypted tar.gz, built in memory (ADR-0044); backup of a management cluster for `clusterctl move --from-directory` (FP-39, ADR-0047)                |
| `helm`             | [helm](../apps/backend/src/helm)                                           | Helm repositories (`HelmRepository` CRs), chart browsing, add-ons as `HelmChartProxy`, CCM/CSI/kured presets and the kube-vip presets for LoadBalancer Services on Proxmox                                                                                           |
| `dashboard`        | [dashboard](../apps/backend/src/dashboard)                                 | Read-only view into a workload cluster, polled while someone looks at it; workload logs on request with `clusters.logs`, audited (ADR-0036)                                                                                                                          |
| `node-shell`       | [node-shell](../apps/backend/src/node-shell)                               | Root shell on a node through a temporary privileged pod, relayed over a WebSocket                                                                                                                                                                                    |
| `health`, `config` | [health](../apps/backend/src/health), [config](../apps/backend/src/config) | Liveness/readiness and health of connections; environment variables validated with Zod                                                                                                                                                                               |

## Where state lives

| State                              | Stored as                                                                                                                                                                                                                                                                                                                                                                                 | Where                   |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| OIDC provider settings             | `NavigatorAuthSettings` CR `oidc`, client secret in a Secret                                                                                                                                                                                                                                                                                                                              | Home cluster            |
| OIDC group mappings                | `NavigatorGroup` CR (provider group → role assignments)                                                                                                                                                                                                                                                                                                                                   | Home cluster            |
| Custom roles                       | `NavigatorRole` CR                                                                                                                                                                                                                                                                                                                                                                        | Home cluster            |
| API tokens of technical users      | `NavigatorToken` CR with the SHA-256 hash of the token (never the token)                                                                                                                                                                                                                                                                                                                  | Home cluster            |
| Users and role assignments         | `NavigatorUser` CR, password hash in a Secret                                                                                                                                                                                                                                                                                                                                             | Home cluster            |
| Sessions                           | Signed cookie in the browser; the signing key is a Secret                                                                                                                                                                                                                                                                                                                                 | Home cluster (key only) |
| Management cluster connections     | `ManagementCluster` CR (incl. the outbound proxy, FP-29), kubeconfig or token in a Secret                                                                                                                                                                                                                                                                                                 | Home cluster            |
| Helm repositories                  | `HelmRepository` CR, OCI credentials in a Secret                                                                                                                                                                                                                                                                                                                                          | Home cluster            |
| Preset overrides (CCM, CSI, kured) | ConfigMap                                                                                                                                                                                                                                                                                                                                                                                 | Home cluster            |
| Cluster blueprints                 | `ClusterBlueprint` CR: base spec (opaque in the CRD, checked by the backend) and parameters                                                                                                                                                                                                                                                                                               | Home cluster            |
| Audit log                          | `AuditEvent` CRs                                                                                                                                                                                                                                                                                                                                                                          | Home cluster            |
| Backup keys                        | `NavigatorBackupSettings` CR `default`: OpenPGP public keys of the recipients; backups themselves are not stored by the app                                                                                                                                                                                                                                                               | Home cluster            |
| Cloud credentials                  | Secret in the provider namespace (`capo-system`, `capa-system`, `capg-system`, `capmox-system`) plus a cluster-scoped identity listing the allowed namespaces ([ADR-0002](adr/0002-cluster-scoped-provider-identities.md)); CAPG has none, the list is an annotation on the Secret; Proxmox clusters get a copy of the token per cluster ([ADR-0027](adr/0027-proxmox-ve-with-capmox.md)) | Management cluster      |
| A workload cluster                 | **Cluster spec** as annotation `capi-navigator.io/cluster-spec` on the CAPI `Cluster`, plus the generated CAPI resources                                                                                                                                                                                                                                                                  | Management cluster      |
| Rollout and deletion progress      | Fields in the stored spec (`kubernetes.workerVersion`) and the annotation `capi-navigator.io/deletion`                                                                                                                                                                                                                                                                                    | Management cluster      |
| Add-ons                            | `HelmChartProxy` (the source of truth, [ADR-0011](adr/0011-helm-addons.md))                                                                                                                                                                                                                                                                                                               | Management cluster      |

Nothing is kept in the backend process beyond caches. Any replica can serve any request, and a
restarted pod continues where the previous one stopped. Background jobs (rollout controller,
audit cleanup, scheduled backups) run on one replica at a time, elected with a `Lease`
([lease.ts](../apps/backend/src/kube/lease.ts)).

## Who does the work: resources and their controllers

| The app writes                                                                                         | In                 | Reconciled by                                | Result                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | ------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CoreProvider`, `BootstrapProvider`, `ControlPlaneProvider`, `InfrastructureProvider`, `AddonProvider` | Management cluster | CAPI Operator                                | Provider controllers and their CRDs are installed                                                                                                                                                                                                                                                                                                                                                                 |
| `Cluster`                                                                                              | Management cluster | CAPI core                                    | Ties infrastructure and control plane together, writes the kubeconfig Secret of the workload cluster                                                                                                                                                                                                                                                                                                              |
| `OpenStackCluster` / `AWSCluster` / `GCPCluster` / `ProxmoxCluster`                                    | Management cluster | CAPO / CAPA / CAPG / CAPMOX                  | Network, security groups, API load balancer, optional bastion; on Proxmox the node address range (`InClusterIPPool`) and the virtual IP, held by kube-vip on the control plane nodes; optional LoadBalancer addresses as annotation, read by the kube-vip presets ([ADR-0028](adr/0028-proxmox-loadbalancer-services-as-presets.md))                                                                              |
| `RKE2ControlPlane` / `K0sControlPlane` / `KubeadmControlPlane`                                         | Management cluster | Control plane provider                       | Control plane machines, their bootstrap data, version upgrades, rolling replacement                                                                                                                                                                                                                                                                                                                               |
| `MachineDeployment`                                                                                    | Management cluster | CAPI core                                    | `MachineSet`s and `Machine`s per worker pool, rolling replacement                                                                                                                                                                                                                                                                                                                                                 |
| `OpenStackMachineTemplate` / `AWSMachineTemplate` / `GCPMachineTemplate` / `ProxmoxMachineTemplate`    | Management cluster | CAPO / CAPA / CAPG / CAPMOX (per machine)    | VMs with the chosen size, image and disks                                                                                                                                                                                                                                                                                                                                                                         |
| `RKE2ConfigTemplate` / `K0sWorkerConfigTemplate` / `KubeadmConfigTemplate`                             | Management cluster | Bootstrap provider (per machine)             | cloud-init user data that installs and joins Kubernetes                                                                                                                                                                                                                                                                                                                                                           |
| `ClusterResourceSet` + Secret/ConfigMap                                                                | Management cluster | CAPI core                                    | Plain manifests applied into workload clusters: the OpenStack cloud config ([ADR-0004](adr/0004-node-provider-id-and-openstack-cloud-config.md)), for kubeadm Calico ([ADR-0014](adr/0014-kubeadm-on-stock-images.md)), the Google Cloud CCM and CSI driver ([ADR-0023](adr/0023-gcp-ccm-and-csi-as-manifests.md)), and the Proxmox token and CA for CCM and CSI ([ADR-0027](adr/0027-proxmox-ve-with-capmox.md)) |
| `MachineDrainRule` (RKE2)                                                                              | Management cluster | CAPI core                                    | Draining a node skips the Calico operator, which tolerates the cordon taint                                                                                                                                                                                                                                                                                                                                       |
| `HelmChartProxy`                                                                                       | Management cluster | CAAPH                                        | One `HelmReleaseProxy` and one Helm release per matching workload cluster                                                                                                                                                                                                                                                                                                                                         |
| Secret + identity (`OpenStackClusterIdentity`, `AWSClusterStaticIdentity`)                             | Management cluster | CAPO / CAPA (when a cluster references them) | Cloud API access for the provider                                                                                                                                                                                                                                                                                                                                                                                 |

## Pinned versions

Every version the app installs or offers (CAPI providers, cert-manager, the CAPI Operator, ORC,
Kubernetes versions per distribution, the preset charts, containerd, runc, Calico, the node shell
image) comes from [versions.yaml](../versions.yaml). `pnpm versions:generate` validates it with a Zod
schema and writes `packages/shared/src/versions.generated.ts`, which the catalogs and the
transformation import, so the app never reads the file at runtime and each app version is
reproducible. Node scripts such as the kubeadm install script are template files
(`packages/shared/src/cluster/templates`), likewise turned into modules. How to update them:
[maintenance.md](maintenance.md) ([ADR-0018](adr/0018-versions-yaml-and-update-report.md)).

## The cluster spec and the transformation

A workload cluster is described by a small typed **cluster spec**
([spec.ts](../packages/shared/src/cluster/spec.ts)): name, distribution and version, topology
(control plane replicas, worker pools), infrastructure (provider, credential, image, network),
add-ons and node customization. The function `transform(spec)`
([transform.ts](../packages/shared/src/cluster/transform.ts)) turns it into the complete list of
CAPI resources. It is pure: no I/O, no cluster access, and the same spec always gives
byte-identical YAML, which snapshot tests pin down.

Providers and distributions are plugins, so the core knows neither OpenStack nor RKE2:

| Plugin         | Interface                                                                                             | Implementations                                                                                                                                                                                                        | Contributes                                                                                                                                                                                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Infrastructure | `InfraTransformPlugin` ([plugins.ts](../packages/shared/src/cluster/plugins.ts))                      | [openstack.ts](../packages/shared/src/cluster/openstack.ts), [aws.ts](../packages/shared/src/cluster/aws.ts), [gcp.ts](../packages/shared/src/cluster/gcp.ts), [proxmox.ts](../packages/shared/src/cluster/proxmox.ts) | Infrastructure cluster, machine templates, provider ID format, firewall rules from the distribution's network needs ([ADR-0012](adr/0012-flavor-network-requirements.md)); the forms of wizard, details and day 2 ([ADR-0021](adr/0021-plugin-described-provider-forms.md)) |
| Distribution   | `BootstrapFlavorPlugin` ([plugins.ts](../packages/shared/src/cluster/plugins.ts))                     | [rke2.ts](../packages/shared/src/cluster/rke2.ts), [k0s.ts](../packages/shared/src/cluster/k0s.ts), [kubeadm.ts](../packages/shared/src/cluster/kubeadm.ts)                                                            | Control plane, bootstrap templates, ports, whether it needs a CNI, how version upgrades run                                                                                                                                                                                 |
| Credentials    | `CredentialPlugin` ([credential-plugin.ts](../apps/backend/src/infra-providers/credential-plugin.ts)) | OpenStack, AWS, Google Cloud, Proxmox VE                                                                                                                                                                               | Storing, testing and cloud lookups for the wizard (backend only, it does I/O)                                                                                                                                                                                               |

The spec is stored on the `Cluster` itself. It is the source of truth for every later change.

## Main flows

### Live updates

Lists and status pages subscribe to server-sent events. The backend opens Kubernetes watches for
the relevant resources; any event triggers a debounced recomputation that is pushed to every
subscriber of that channel. Watches stop when nobody listens
([live-channels.ts](../apps/backend/src/kube/live-channels.ts)). Only the dashboard polls (every
15 s), because metrics cannot be watched ([ADR-0009](adr/0009-dashboard-polling.md)).

### Every request: permission check and audit

1. The global guard ([auth.guard.ts](../apps/backend/src/auth/auth.guard.ts)) verifies the
   session cookie and the permission the endpoint declares with `@Requires` (14 permissions,
   [permissions.ts](../packages/shared/src/permissions.ts)). It reads the user's role assignments
   and the roles from the cache on every request, so changes apply immediately, and checks them
   in the scope of the request: connection and namespace from the route, or the namespace in the
   body when something is created. Assignments limited to connections and namespaces restrict
   actions only; everybody except namespace users (FP-37, ADR-0041) can read everything. The built-in roles viewer, operator and admin
   live in code; custom roles are `NavigatorRole` resources
   ([ADR-0015](adr/0015-permissions-and-scoped-role-assignments.md)). An endpoint without a rule
   is denied. The frontend runs the same check to hide buttons, which is cosmetic only.
   Scripts and pipelines authenticate with an **API token** of a technical user instead
   (`Authorization: Bearer capin_…`, [ADR-0017](adr/0017-api-tokens-for-technical-users.md)): the
   guard looks up the SHA-256 hash of the token in the cached `NavigatorToken` resources, checks
   expiry and the user, and continues with the role assignments of that user. A request with a
   token ignores the session cookie and needs no CSRF header; tokens never reach endpoints that need
   `users.manage` or the node shell.
   People who signed in with the **OpenID Connect provider** carry no user record: their session
   cookie holds their subject and the provider groups that are mapped in the app, and the guard
   takes their role assignments from the cached `NavigatorGroup` resources of these groups, or the
   default role ([ADR-0019](adr/0019-oidc-sign-in-with-group-mapping.md)).
2. The audit interceptor ([audit.interceptor.ts](../apps/backend/src/audit/audit.interceptor.ts))
   writes an `AuditEvent` with actor, action, target and outcome for every mutating request.
3. Kubernetes errors are translated into a message with a hint; the original stays expandable.

### Sign-in with an OpenID Connect provider

1. The login page offers "Sign in with …" when OpenID Connect is enabled on the Authentication
   page (`NavigatorAuthSettings` resource `oidc` plus Secret, [ADR-0020](adr/0020-oidc-settings-in-the-web-ui.md); changes apply
   without restart). The button opens
   `/api/auth/oidc/login`; the backend ([oidc.service.ts](../apps/backend/src/auth/oidc.service.ts),
   `openid-client`) creates `state`, `nonce` and a PKCE verifier, keeps them in a short-lived signed
   cookie and redirects to the provider.
2. The provider redirects back to `<PUBLIC_URL>/api/auth/oidc/callback` (`PUBLIC_URL` is the only
   deployment setting). The backend exchanges the
   code with the client secret, validates the ID token (signature from the provider's JWKS, issuer,
   audience, expiry, nonce) and reads the groups claim (or UserInfo).
3. It keeps only the groups that have a `NavigatorGroup` mapping; without one and without a default
   role the sign-in is refused. It sets the normal session cookie and records `auth.oidc.login`.
   The provider's tokens are dropped. Sign-out returns the provider's end-session URL.

### Connecting a management cluster and installing providers

1. The admin adds a connection with a kubeconfig or a service account token (access manifests in
   [deploy/management-cluster](../deploy/management-cluster)). The app stores it in the home
   cluster and tests it. Every later call for that management cluster uses exactly these
   credentials ([management-cluster-clients.ts](../apps/backend/src/connections/management-cluster-clients.ts)).
2. The providers page checks cert-manager and the CAPI Operator and shows install commands if
   they are missing.
3. Installing a provider writes a provider CR of the CAPI Operator with the version from the
   catalog ([providers.ts](../packages/shared/src/catalog/providers.ts)), after a preview. The
   operator downloads the provider's components and installs them; the page follows the progress
   live.
4. Behind a proxy (FP-29), the connection holds an outbound proxy; providers that need the
   internet (CAAPH, CAPA, CAPG) get it in their provider CR as environment variables, with the CA
   of a TLS-inspecting proxy mounted by a patch ([ADR-0029](adr/0029-outbound-proxy-for-app-and-providers.md)).
   The app itself reads the standard proxy variables set through its Helm values.

### Creating a cluster

1. The wizard builds a cluster spec. Selection lists (images, sizes, networks) come from the cloud
   through the stored credential; the browser never sees the credential.
2. **Preview** (`POST …/clusters/preview`): the backend runs `transform(spec)`, adds the helper
   objects the cluster needs (cloud config, the add-on presets of its namespace, the Calico
   ClusterResourceSet for kubeadm), checks blockers (missing or unready providers and ORC, a credential that is missing, untested or not allowed in the namespace) and
   runs a server-side **dry run** of all objects. The user sees the YAML.
3. **Create** (`POST …/clusters`): the same plan is applied with server-side apply, field manager
   `capi-navigator` ([clusters.service.ts](../apps/backend/src/clusters/clusters.service.ts)).
4. From here on, the controllers take over. CAPO/CAPA create network and load balancer. The
   control plane provider creates the first machine, whose bootstrap data installs Kubernetes
   at first boot on the stock image. CAPI writes the kubeconfig Secret. Then the workers join.
5. The labels on the `Cluster` select the add-ons: CAAPH installs CCM and CSI (and kured, if
   chosen) as Helm releases into the new cluster; the ClusterResourceSets deliver the cloud config
   and, for kubeadm, Calico. Nodes become `Ready` once the CNI runs and the CCM has initialised
   them.

**Air-gapped clusters** (FP-29, [ADR-0030](adr/0030-air-gapped-nodes-from-an-internal-registry.md)):
the wizard copies the connection's internal registry into the spec. The preview looks up the
binaries of each version in that registry and pins their layer digests in the spec before
`transform(spec)` runs, so the transformation stays pure; a missing artifact is a blocker with
the push commands. The bootstrap data then fetches the binaries by digest (sha256 checked) instead
of downloading them from the internet, and configures the container runtime to pull every image
through the registry. Upgrades resolve and pin the new version the same way. kubeadm has no
artifacts ([ADR-0032](adr/0032-kubeadm-on-capi-images.md)): its nodes run on a Cluster API image
of exactly their version, check that before `kubeadm init` or `join` (or stop), and get only the
registry mirrors and CA; its upgrades carry the image of the new version, which the worker pools
take when they follow (`kubernetes.workerImage`). Online, the same image works: the install script
finds kubeadm of the selected version and installs nothing.
Hosted control planes run air-gapped on an air-gapped host with the same registry
([ADR-0037](adr/0037-air-gapped-hosted-control-planes.md)): the tenant's workers are ordinary
air-gapped k0s nodes, the control plane pods in the host pull their pinned k0s and etcd images
through the host's mirrors, and the registry contents of the host list them per tenant, with the
images its pods run now read from the host.

### Day-2 changes, drift and template rotation

Every change (machine size, image, scaling, pools, node customization, upgrade, bastion, and the
infrastructure settings an infrastructure plugin declares as changeable, FP-33) works the same
way:

1. The form produces a change; the backend applies it to the **stored spec**, not to YAML.
2. `transform(newSpec)` generates the new objects and the backend diffs them against the live
   ones. Only objects the change itself touches are applied: those whose generated output differs
   between the old and the new spec, both generated by the current code. Objects that differ only
   because a newer app version generates them differently are left alone and named in the
   preview ([ADR-0025](adr/0025-changes-apply-only-what-they-touch.md)); otherwise a label change
   after an app update could replace the control plane.
3. A dry-run server-side apply reveals fields that another field manager (e.g. `kubectl edit`)
   owns. These are shown as **drift**; the user must confirm taking them over, nothing is
   silently overwritten.
4. Changes that affect machines never edit an existing template: the transformation names
   templates after a hash of their content, so a change creates **new** templates and switches
   the references. CAPI then replaces machines one at a time (rolling update). The preview shows
   which groups will roll.
5. Only one rollout runs per cluster at a time; a second change is blocked until the first one
   has finished.

k0s follows the same rule: k0smotron replaces control plane machines for version upgrades too
(`updateStrategy: Recreate`); it needs k0smotron v2.3.0 or later, and v2.3.1 replaces control
planes with three or five nodes one node at a time
([ADR-0013](adr/0013-k0s-control-plane-replacement.md)).

### Kubernetes upgrades and the rollout controller

An upgrade must reach the control plane before the workers. The change sets the new
`kubernetes.version` and keeps the old one in `kubernetes.workerVersion`, so only the control
plane rolls. The **rollout controller**
([rollout-controller.service.ts](../apps/backend/src/clusters/rollout-controller.service.ts),
every 20 s, one replica via Lease) watches for the control plane to report the new version with
all replicas ready, then removes `workerVersion` through the normal change pipeline, and the
workers follow. When nothing rolls, it deletes templates that nothing references anymore
([ADR-0010](adr/0010-rollout-controller.md)).

### Add-ons

An add-on is a `HelmChartProxy` in one namespace of the management cluster with chart, version,
values and a **label selector**. Assigning an add-on to a cluster means adding the selector's
labels to the `Cluster`. CAAPH finds all clusters in the same namespace whose labels match and
creates one `HelmReleaseProxy` and one Helm release per cluster. The cluster's add-on tab shows
these releases. Presets (OpenStack CCM and Cinder CSI, AWS CCM and EBS CSI, kured) are add-ons the
app creates per namespace, selected by reserved labels that the transformation sets
([addons.ts](../packages/shared/src/cluster/addons.ts)). Admins can override their version and
values ([ADR-0011](adr/0011-helm-addons.md)).

**Manifest add-ons** (FP-30, [ADR-0024](adr/0024-manifest-addons-through-caaph.md)) are plain
Kubernetes objects, such as a `ClusterIssuer` or a `Gateway`, rolled out the same way: each is a
`HelmChartProxy` for the generic chart
[capi-navigator-manifests](../deploy/helm/capi-navigator-manifests/README.md), with the manifests
in its `valuesTemplate`, so CAAPH resolves templates like `{{ .Cluster.metadata.name }}` per
cluster and Helm owns, updates and removes the objects. The chart is released with the app and
pulled from ghcr.io, or from a Helm repository of the app that an admin sets as chart source of the
connection (`ManagementCluster.spec.manifestChartRepository`, e.g. a mirror); the backend checks
that the chart version of the app exists there. Secrets are refused, since the values are stored in
plain text in the `HelmChartProxy`.

### Deleting a cluster

Deleting the `Cluster` alone would leave cloud resources behind: load balancers and volumes that
the CCM and CSI created inside the workload cluster are unknown to CAPO/CAPA. With cleanup (the
default), the backend first deletes workloads, `LoadBalancer` services and PVCs in the workload
cluster while CCM and CSI still run, waits until the cloud resources are gone, and then deletes
the `Cluster`; CAPI cascades to machines and infrastructure. Progress and a sign of life are
kept in an annotation on the `Cluster`; after a restart the rollout controller continues a deletion
that no backend works on ([cluster-deletion.service.ts](../apps/backend/src/clusters/cluster-deletion.service.ts),
[ADR-0006](adr/0006-cluster-deletion-with-cleanup.md)).

### Hosted control planes

A tenant's spec has `topology.mode: hosted` and names its host. The k0s plugin generates a
`K0smotronControlPlane` with `remoteHostCluster` instead of control plane machines, and the
infrastructure plugin its infrastructure cluster without API load balancer; k0smotron creates the
pods, the LoadBalancer Service and the etcd volumes in the host and writes the endpoint into the
infrastructure cluster, which waits for it. Before applying, the backend checks the host
([hosting.ts](../apps/backend/src/clusters/hosting.ts)): marked as host, available, same
infrastructure and credential, a worker per replica, and on Proxmox VE a free LoadBalancer address
as fixed tenant address (kube-vip announces a Service only once it has endpoints). Hosts with
tenants cannot be deleted or unmarked. Details and limits:
[hosted-control-planes.md](hosted-control-planes.md).

### Managed namespaces

A managed namespace (FP-36, [ADR-0039](adr/0039-namespaces-as-add-ons.md)) is one `HelmChartProxy`
for the generic manifest chart, generated from a form model that is kept as annotation on it
([managed-namespace.ts](../packages/shared/src/namespaces/managed-namespace.ts)). CAAPH installs
Namespace, quota, LimitRange, Calico tier and policy, service accounts and role bindings. The
backend ([namespaces](../apps/backend/src/namespaces)) reads the workload cluster with the
kubeconfig that CAPI writes, compares the generated fields (drift) and issues tokens through the
TokenRequest API, each bound to a Secret of its own
([ADR-0040](adr/0040-tokens-for-namespaces.md)). Removing the add-on ends the access and keeps the
namespace; deleting it is a separate action. Details: [namespaces.md](namespaces.md).

### Cluster blueprints

A blueprint stores a complete cluster spec and the parameters that may vary
([blueprint.ts](../packages/shared/src/cluster/blueprint.ts)). Saving runs the preview of a new
cluster with the default parameters; a blueprint with blockers is not saved. Creating from a
blueprint is a pure step before the usual creation: the request's parameters are checked against a
Zod schema built from the blueprint, the base spec gets the name, the parameters, the additional
labels and `blueprint: <name>`, and the result goes through `ClustersService.create` without a
preview (ADR-0035). With a pool, the infrastructure plugin's `addressPool` hands out the free part
first: addresses on Proxmox VE, a node network on OpenStack. What counts as used comes from the
provider's infrastructure clusters in the management cluster and, on OpenStack, from the subnets
of the project (ADR-0038); orders of a connection run one after another. The permission guard takes connection and namespace of `clusters.order` or
`clusters.create` (FP40-F-06) from the blueprint. The transformation writes `blueprint` as annotation on the `Cluster`, so every later
apply keeps it; the change pipeline refuses changes of such clusters except upgrade and reapply by
`blueprints.manage`, and worker counts and machine sizes within the blueprint's limits by
`blueprints.manage` (FP40-F-10, `blueprintChangeVerdict`). More workers on Proxmox VE take further
free addresses of the pool (the plugin's `addressPool.grow`); such changes wait in the same queue
per connection as orders (`ClustersService.serialize`). Details: [blueprints.md](blueprints.md).

### Backup of the home cluster

An admin downloads all app data of the home cluster as one file
([backup](../apps/backend/src/backup)). The backend lists the app's CRDs, the Secrets by the names
the app gives them (from its own resources) and the preset ConfigMap; a pure function cleans them
for `kubectl apply` (no namespace, status or server-set metadata) and adds `manifest.json` and
`RESTORE.md`. tar-stream and zlib pack them in memory, openpgp.js encrypts the archive to every
recipient key, and only ciphertext leaves the backend (ADR-0044). Restoring needs no app: `gpg -d`,
`kubectl apply --server-side`. A schedule writes the same file to S3: every replica checks every
30 seconds, the one holding the Lease `capi-navigator-backup` runs a due time once it is later than
`status.lastScheduledAt` and records it first, then uploads and deletes beyond the retention
(ADR-0046). Details: [backup.md](backup.md).

### Backup of a management cluster

The backup of a management cluster reads it with the connection's permissions and changes nothing
there (FP-39, ADR-0047). The backend lists the CRDs with the clusterctl label and all their objects,
finds the workload namespaces by their roots (Cluster, ClusterClass, ClusterResourceSet,
move-hierarchy kinds), reads the Secrets and ConfigMaps there, and the provider resources of the
CAPI Operator with the app's Secrets in the provider namespaces. A pure function
([management-backup.ts](../apps/backend/src/backup/management-backup.ts)) selects and cleans:
the CAPI part keeps `uid` and owner references and pauses every Cluster in the file, so a person
restores it with `clusterctl move --from-directory`; the provider part is cleaned for `kubectl
apply`; clusters with a hosted control plane (named by the bootstrap flavor plugin) are left out
with their whole hierarchy. Packing and encryption are those of the home backup. A kind the
connection cannot read stops the backup instead of leaving objects out.

### OpenAPI description and Swagger UI

The API description is generated from the code, not written by hand
([ADR-0016](adr/0016-openapi-from-zod-and-route-metadata.md),
[openapi.ts](../apps/backend/src/openapi/openapi.ts)). Nothing has to be kept in sync manually:

1. **Find the controllers.** `collectControllers(AppModule)` walks the static `@Module` metadata
   (`imports`, `controllers`) from the root module. No app instance is needed, so the same code
   runs in the backend, in tests and in `pnpm openapi:generate`.
2. **Read each route from its decorators.** For every handler method, NestJS has stored
   `@Get`/`@Post`/… (method and path), `@HttpCode` (status), `@Sse` (live updates), and our own
   `@Requires`/`@SignedIn`/`@Public` (access rule). The parameter decorators keep their pipes: a
   `@Body(new ZodValidationPipe(CreateUserRequestSchema))` tells the generator the request schema,
   a `@Query(new ZodValidationPipe(…))` the query parameters. These are the very schemas that
   validate the request, so the description cannot drift from the validation.
3. **Add what only the author knows.** `@Api({ summary, description, response })` on each
   endpoint gives a one-line summary and the response: a Zod schema from `packages/shared` for
   JSON, `liveEvents(schema)` for server-sent events, a content type for downloads, or `'empty'`.
   A test fails for any endpoint without it.
4. **Turn Zod into JSON Schema.** Zod 4's `z.toJSONSchema` (draft 2020-12, the dialect of OpenAPI
   3.1) converts the schemas. Every schema exported from `packages/shared` as `…Schema` is
   registered under its name, so it becomes a named component (`UserSchema` →
   `#/components/schemas/User`) and nested shared schemas become `$ref`s. Requests are converted
   as input (fields with defaults are optional), responses as output; where the two shapes differ,
   the input gets its own component (`…Input`).
5. **Assemble the document.** Paths use OpenAPI syntax (`:name` → `{name}`); each operation gets
   tag (controller), summary, the access rule in words plus `x-permission`, the CSRF header for
   mutating requests, the response and a common error body. `info.version` is the app version.
6. **Serve and commit it.** The backend renders the document once per process at
   `GET /api/openapi.json`. `pnpm openapi:generate` writes the same document to
   [docs/api/openapi.json](api/openapi.json) (with version `0.0.0-dev`), and a test fails when the
   committed file differs from what the code produces, so API changes show in pull requests.

Swagger UI under `/api/docs` is a small page of our own
([assets/swagger-ui](../apps/backend/assets/swagger-ui)) that loads the `swagger-ui-dist` files from
the same server, so the Content Security Policy stays `script-src 'self'`. "Try it out" sends
requests from the browser with its session cookie and the CSRF header; permissions, preview and
audit apply as for the app. Both paths are public and can be switched off (`API_DOCS_ENABLED`).

### Dashboard, node shell and kubeconfig

These are the only features that touch the workload cluster directly, always with the kubeconfig
Secret that CAPI maintains:

- **Dashboard**: read-only lists of nodes, workloads, services, ingresses, routes and metrics;
  never Secrets or ConfigMaps ([ADR-0009](adr/0009-dashboard-polling.md)).
- **Logs**: the newest lines of one container of a workload, read on request for users with
  `clusters.logs`, audited and passed through without logging or caching
  ([ADR-0036](adr/0036-workload-logs-in-the-dashboard.md)).
- **Node shell**: a privileged pod on the chosen node, `nsenter` into the host, relayed over a
  WebSocket; deleted when the session ends ([ADR-0008](adr/0008-node-shell-via-privileged-pod.md)).
- **Kubeconfig**: view and download for operators, every access audited
  ([ADR-0005](adr/0005-workload-kubeconfig-view-and-download.md)).

## Security boundaries

- Only the backend talks to Kubernetes. The browser gets display data, never credentials;
  Secret values in previews are masked.
- Permissions are enforced in the backend for every endpoint and for the node shell WebSocket.
- Each management cluster is accessed with the credentials of its connection only; the minimal
  access manifest limits what the app can do there.
- Sessions are signed cookies (Secure, HttpOnly) with a fixed lifetime; sign-in is rate-limited.
- Backups hold every credential of the app; they leave the backend only encrypted to OpenPGP
  public keys, and the app holds no private key (ADR-0044).
- The app sets no owner references or finalizers on CAPI resources and uses only labels and
  annotations under `capi-navigator.io/`, so uninstalling it leaves the clusters intact.

## Further reading

- [requirements.md](requirements.md): goals, feature packs, non-functional requirements.
- [adr/](adr/README.md): decisions that refine or deviate from the requirements.
- [README](../README.md): installation, configuration locations, development commands.
