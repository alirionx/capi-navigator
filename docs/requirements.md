# CAPI Navigator – Requirements Specification

Oct 16, 2026 · @Daniel Quilitzsch

## 1. About this document

This document specifies **CAPI Navigator**, a web application that simplifies installing, configuring and using Cluster API through a graphical interface.

**Audience:** software developers, DevOps engineers and site reliability engineers, as well as AI coding agents such as Claude Code. Every feature pack is therefore self-contained, has a unique ID and testable acceptance criteria.

**How to read this document:**

- Requirements carry IDs in the format `FP<n>-<type>-<no>`, e.g. `FP2-F-03` (F = functional, NF = non-functional).
- **MUST** = mandatory for the feature pack, **SHOULD** = strongly recommended, **MAY** = optional.
- Feature packs are implemented strictly in order, starting with FP-0. A pack is done only when all MUST acceptance criteria are met.

### Glossary

| Term | Meaning |
| --- | --- |
| CAPI | Cluster API, the Kubernetes project for declarative cluster lifecycle management |
| Home cluster | Kubernetes cluster in which CAPI Navigator runs and stores all of its own state (CRDs, Secrets, ConfigMaps); often the same as the management cluster |
| Management cluster | Kubernetes cluster that runs CAPI and its providers and manages workload clusters |
| Workload cluster | Kubernetes cluster created and managed by CAPI |
| CAPI Operator | Cluster API Operator, manages CAPI providers declaratively through its own CRDs |
| Core provider | CAPI core components (`CoreProvider` CR) |
| Infrastructure provider | Provider for the infrastructure, e.g. CAPO (OpenStack), CAPA (AWS) |
| ORC | OpenStack Resource Controller, a prerequisite of current CAPO versions |
| Bootstrap provider | Generates the bootstrap configuration for nodes, e.g. kubeadm, RKE2, k0s |
| Control plane provider | Manages the control plane of a workload cluster, e.g. KubeadmControlPlane, RKE2ControlPlane, K0sControlPlane |
| k0smotron | Project providing the CAPI bootstrap and control plane providers for k0s |
| Add-on provider | Installs add-ons into workload clusters; here CAAPH (Cluster API Add-on Provider for Helm) |
| CCM / CSI | OpenStack Cloud Controller Manager and Cinder CSI driver, installed into workload clusters |
| Worker pool | A group of identical worker nodes, implemented as one `MachineDeployment` |
| Template rotation | Changing nodes by creating a new machine or bootstrap template and switching the reference, which makes CAPI replace the nodes in a rolling update |
| Node customization | Extra cloud-init configuration per control plane or worker pool: files and commands before or after the Kubernetes installation |
| ClusterClass | CAPI template for reusable cluster topologies |
| Cluster spec | The simplified, typed input model of this app (see section 5) |
| cloud-init | Standard for initial configuration of VMs at first boot |

## 2. Background and goals

Cluster API is the de facto standard for lifecycle management of Kubernetes clusters on infrastructure clouds, but its modularity makes it hard to get started. CAPI Navigator makes the key workflows visible and usable through forms, instead of doing everything with YAML and `kubectl`.

### Positioning

CAPI Navigator is a showcase and entry point for Cluster API, not a competitor to commercial platforms such as Rancher. It helps DevOps engineers and SREs understand how Cluster API works, and it is a practical option for small cluster fleets.

Because everything it creates is standard Cluster API, clusters stay open to other tools: `kubectl`, `clusterctl`, and future CAPI-aware platforms (e.g. Rancher with its CAPI integration) can read and manage them.

- **POS-01** MUST create only standard upstream resources (CAPI, CAPO, RKE2 provider, CAAPH) for workload clusters. The app's own CRDs hold app state only and are never needed for a cluster to run.
- **POS-02** MUST NOT set owner references or finalizers from its own resources on CAPI resources, so the app can be uninstalled without affecting any cluster.
- **POS-03** MUST use only neutral, documented labels and annotations (`capi-navigator.io/...`) that other tools can ignore.
- **POS-04** SHOULD show for every form field which CAPI resource and field it maps to, with a link to the official documentation (“learn mode”).
- **POS-05** SHOULD document how to continue managing clusters without the app, e.g. with `clusterctl` or by moving them to another management cluster (`clusterctl move`).
- **POS-06** Target size: small fleets of up to about 50 workload clusters per management cluster (see NF-12).

### Problem

- CAPI consists of many components (core, infrastructure, bootstrap, control plane and add-on providers), and how they interact is hard to grasp.
- Even managing providers through the CAPI Operator CRDs is tedious via the plain Kubernetes API.
- The CAPI manifests for a single cluster are large, provider-specific and error-prone.
- Vanilla Kubernetes with kubeadm requires prebuilt OS images (Image Builder), which is laborious and inflexible.
- Rolling out add-ons such as CNI, CSI or ingress to many workload clusters needs extra tooling.

### Goals

1. **Provider management via UI:** check whether the CAPI Operator is installed on a management cluster, and install, configure, upgrade and remove official providers through it.
2. **Cluster creation via forms:** create a standard workload cluster (control plane and worker pools, or a single all-in-one node) on VMs in a dedicated virtual network, starting with OpenStack on Infomaniak Public Cloud and Amazon Web Services (AWS).
3. **Standard OS images:** Kubernetes is installed via cloud-init on official cloud images, with RKE2 or k0s. Prebuilt Kubernetes images are not required.
4. **Ready-to-use clusters:** OpenStack Cloud Controller Manager and Cinder CSI are rolled out with each cluster and can be deselected.
5. **Day-2 operations with rolling updates:** Kubernetes version upgrades, scaling, flavor changes and node rebuilds from new cloud images. Nodes are replaced instead of patched, so no OS patch management is needed.
6. **Abstraction instead of YAML:** a simplified, typed cluster model is translated automatically into valid CAPI manifests.
7. **Transparent YAML:** every resource the app shows can be viewed live as YAML (read-only), similar to the Rancher UI. Changes go through forms that update the cluster spec.
8. **Helm add-ons:** Helm charts are managed centrally and assigned to workload clusters via the Cluster API Add-on Provider for Helm (CAAPH).
9. **No separate datastore:** all app state lives in Kubernetes (CRDs, Secrets, ConfigMaps), the way Rancher does it.
10. **Extensibility:** further infrastructure providers (e.g. Azure, GCP) and Kubernetes distributions can be added as modules without changing the core.
11. **Secure access:** local user accounts with roles from day one; an external identity provider may follow later.

### Non-goals (for now)

- Competing with commercial platforms such as Rancher (multi-tenancy, enterprise features, support)
- Full coverage of all CAPI providers and all configuration options
- General workload management inside workload clusters (deployments, pods); only Helm add-ons are in scope
- Building OS images
- Multi-tenant billing or cost management

## 3. Roles and user stories

The app has three built-in roles. The permissions apply across all feature packs. Since FP-19, admins can also define their own roles from a fixed set of permissions and assign roles per management cluster connection and namespace.

| Role | Can |
| --- | --- |
| Viewer | View management clusters, providers, workload clusters and Helm add-ons; read status and YAML |
| Operator | Additionally create, scale and delete workload clusters; assign Helm add-ons; run day-2 operations (scaling, flavor, upgrades, rebuilds, node customization) |
| Admin | Additionally connect management clusters; install, configure and remove providers; manage Helm repositories, users and roles |

### User stories

- **US-01** As an admin, I want to register an existing Kubernetes cluster as a management cluster via kubeconfig or service account token so the app can work with it.
- **US-02** As an admin, I want to see at a glance whether the CAPI Operator and cert-manager are installed, and in which version.
- **US-03** As an admin, I want to pick official providers from a list, set version and configuration, and install them with one click.
- **US-04** As an admin, I want to store credentials for an infrastructure provider (e.g. OpenStack `clouds.yaml`) securely.
- **US-05** As an operator, I want to create a workload cluster through a guided wizard with only a few required fields, choosing RKE2 or k0s.
- **US-06** As an operator, I want to preview the generated CAPI manifests as YAML before applying them, and download them.
- **US-07** As an operator, I want to follow cluster creation in a live status view (cluster, machines, conditions).
- **US-08** As an operator, I want to download the kubeconfig of a ready workload cluster.
- **US-09** As an operator, I want to scale worker pools and delete a cluster.
- **US-10** As a viewer, I want a graphical overview of which providers are installed and which clusters use them.
- **US-11** As an operator, I want to open the live YAML of any resource shown in the app, and change safe values such as replicas and flavor through a form.
- **US-12** As an admin, I want to add Helm repositories and define Helm charts with default values.
- **US-13** As an operator, I want to assign a Helm chart to one or more workload clusters by label, override values, and see the release status per cluster.
- **US-14** As an operator, I want to upgrade the Kubernetes version of a cluster with a rolling update.
- **US-15** As an operator, I want to rebuild the nodes of a cluster from a new cloud image, so I do not need OS patch management.
- **US-16** As an operator, I want to add extra cloud-init configuration (files, commands) per control plane or worker pool.

## 4. Architecture and tech stack

CAPI Navigator is a single-page app (Vue 3) with a NestJS backend that is the only component talking directly to the Kubernetes API of the management clusters. The browser never has direct access to clusters or credentials.

&#91;embedded content: Architecture · browser, backend, management cluster, OpenStack\]

The browser calls only the backend (REST and server-sent events). The backend translates the cluster spec into manifests and talks to the management cluster via the Kubernetes API; there, CAPI, CAPO with ORC and CAAPH create the resources in OpenStack and the Helm releases (including CCM and CSI) in the workload clusters. The app's own state lives in the home cluster as CRDs and Secrets.

### Tech stack

| Area | Technology | Note |
| --- | --- | --- |
| Language | TypeScript (strict) in Backend, Frontend and shared package | Recommended over JavaScript: typing the cluster model is the core of the app, and NestJS is TypeScript-first |
| Backend | NestJS (current LTS), Node.js 26 LTS (24 until 2026-11-08) | One module per feature pack |
| Kubernetes client | `@kubernetes/client-node` | Official client maintained by Kubernetes SIG API Machinery |
| Validation | Zod, shared by backend and frontend | One schema source for types, form and API validation |
| Persistence | None: Kubernetes API of the home cluster (CRDs, Secrets, ConfigMaps) | No database, like Rancher; see “State storage” below |
| Frontend | Vue 3 (Composition API, `<script setup>`), Vite |  |
| State | Pinia | One store per domain (auth, connections, providers, clusters, addons) |
| Routing | Vue Router | Routes with role guards |
| UI | Vuetify 4 (ADR-0031) | Light/dark theme, form components, steppers for wizards |
| YAML editor | Monaco Editor with `monaco-yaml` | Read-only YAML view with syntax highlighting; also used for Helm values in FP-8 |
| YAML | `yaml` (npm) | Generating and rendering manifests |
| Live status | Server-sent events fed by Kubernetes watches | Simpler than WebSockets, sufficient for status views |
| Tests | Vitest (unit), Playwright (E2E), kind (integration) |  |

Vue 3, Pinia, Vue Router and Vuetify fit the goal of a lean stack well: little configuration, a clear component structure, and ready-made form and stepper components.

### Repository layout (monorepo with pnpm workspaces)

```
capi-navigator/
├── apps/
│   ├── backend/          # NestJS
│   │   └── src/
│   │       ├── auth/             # FP-1: local users, sessions, roles
│   │       ├── store/            # typed access to own CRDs, Secrets, ConfigMaps
│   │       ├── connections/      # FP-2: management clusters
│   │       ├── operator/         # FP-3: CAPI Operator, ORC and providers
│   │       ├── credentials/      # FP-4: provider credentials
│   │       ├── clusters/         # FP-5/6: workload clusters, generic
│   │       ├── infra-providers/
│   │       │   ├── openstack/    # FP-5: OpenStack plugin
│   │       │   └── aws/          # FP-5: AWS plugin
│   │       ├── resources/        # FP-7: YAML view, safe edits
│   │       ├── addons/           # FP-5/8: Helm add-ons (CAAPH), CCM/CSI presets
│   │       └── kube/             # Kubernetes client factory, informers, watches
│   └── frontend/         # Vue 3 + Vuetify
│       └── src/{views,components,stores,router,api}
├── packages/
│   └── shared/           # Zod schemas, types, provider catalog
├── deploy/
│   ├── crds/             # CRDs of CAPI Navigator
│   └── helm/capi-navigator/
└── docs/
```

### State storage (no separate datastore)

CAPI Navigator keeps no database. All of its own state lives in the home cluster as Kubernetes resources in a dedicated namespace (default `capi-navigator-system`), under its own API group `navigator.capi-navigator.io/v1alpha1`.

| Data | Stored as | Sensitive parts |
| --- | --- | --- |
| Users and roles | `NavigatorUser` CR (username, role, disabled flag) | Password hash (bcrypt or argon2) in a Secret |
| Management cluster connections | `ManagementCluster` CR (name, API server URL, auth type, status) | kubeconfig or service account token + CA in a Secret |
| Helm repositories | `HelmRepository` CR (name, URL, type HTTP/OCI) | Repository credentials in a Secret |
| Add-on presets (CCM, CSI) | ConfigMap with default chart, version and values | – |
| App settings | ConfigMap `capi-navigator-settings` | Session signing key in a Secret |
| Cluster blueprints (FP-34) | `ClusterBlueprint` CR (base spec, parameters with limits) | – |
| Audit log | `AuditEvent` CR with retention (default 90 days, cleaned up by the backend) | – |
| Cluster spec | Annotation on the CAPI `Cluster` object in the management cluster | – |
| Provider credentials | Secret in the management cluster, in the format the provider expects | All |

- **STATE-01** MUST access all state only through the Kubernetes API; no local files or databases.
- **STATE-02** MUST ship the CRDs with OpenAPI schemas generated from the Zod schemas in `packages/shared`.
- **STATE-03** MUST use informers (cached watches) for reading, so the UI does not query the API server on every request.
- **STATE-04** MUST keep the backend stateless so it can run with more than one replica; sessions are signed cookies, not server-side sessions.
- **STATE-05** SHOULD rely on Kubernetes encryption at rest for Secrets and document how to enable it.

### Operations

- **MUST** ship as a single container image (the backend serves the built frontend statically).
- **SHOULD** publish each release from a version tag: the image `ghcr.io/<owner>/capi-navigator:<version>`, the Helm chart as OCI artifact `oci://ghcr.io/<owner>/charts/capi-navigator` and the packaged chart as a GitHub release asset, with chart version and app version equal to the tag.
- **MUST** run locally with `pnpm dev` and a kind cluster as home and management cluster; the backend uses `KUBECONFIG` for the home cluster.
- **MUST** be installable into a Kubernetes cluster via Helm chart, including CRDs, RBAC and the in-cluster service account as home cluster access.
- **MUST** let the Helm chart expose the app through a Service of type `ClusterIP`, `NodePort` or `LoadBalancer` (with annotations and load balancer settings), an optional Ingress and an optional Gateway API `HTTPRoute`, alone or combined. When an Ingress or HTTPRoute is enabled, the app trusts `X-Forwarded-For` from private proxy addresses by default; the Secure cookie flag can be disabled only explicitly for plain-HTTP test setups.
- **MUST** take configuration exclusively from environment variables and the settings ConfigMap (12-factor).

## 5. Abstraction layer: cluster spec and transformation

The user describes a cluster with a small, typed **cluster spec**; pure functions translate it deterministically into complete CAPI manifests. This is the central design principle of the app.

### Principles

- **Single source of truth:** the cluster spec is defined as a Zod schema in `packages/shared`. TypeScript types, frontend form validation and backend API validation are all derived from it.
- **Generic part + provider part:** the spec consists of a provider-independent core and a provider-specific block (`infrastructure`), typed as a discriminated union on `provider`.
- **Pure transformation:** `transform(spec) → KubernetesObject[]` has no side effects and no cluster access. The same input yields byte-identical YAML, which makes it testable with snapshot tests.
- **Sensible defaults:** only a few fields are required; everything else has documented defaults.
- **Preview before apply:** generated manifests are always shown first and applied via server-side apply only after confirmation.
- **The spec stays the source of truth:** the app never edits YAML directly. Day-2 changes (replicas, flavor) go through forms that update the stored spec first (FP-7). Changes made outside the app are detected and shown as drift, never silently overwritten.

### Cluster spec (draft)

```typescript
// packages/shared/src/cluster-spec.ts (simplified)
type NodeCustomization = {
  files?: { path: string; content: string; permissions?: string; owner?: string }[];
  preCommands?: string[];       // before Kubernetes install (RKE2: preRKE2Commands, k0s: preStartCommands)
  postCommands?: string[];      // after Kubernetes install (RKE2: postRKE2Commands, k0s: postStartCommands)
};

type MachineGroup = {
  machineSize: string;          // flavor
  image?: string;               // overrides infrastructure.image for this group
  customization?: NodeCustomization;
};

type ClusterSpec = {
  name: string;                 // DNS-1123, max. 40 characters
  namespace: string;            // default: "default"
  labels?: Record<string, string>;  // set on the Cluster; used to assign Helm add-ons (FP-8)
  kubernetes: {
    flavor: "rke2" | "k0s" | "kubeadm";     // k0s from FP-9, kubeadm from FP-10
    version: string;            // e.g. "v1.31.4+rke2r1" or "v1.31.4+k0s.0"
    podCidr: string;            // default: "10.42.0.0/16"
    serviceCidr: string;        // default: "10.43.0.0/16"
  };
  topology: {
    mode: "standard" | "all-in-one";
    controlPlane: MachineGroup & { replicas: 1 | 3 | 5 };
    workerPools: (MachineGroup & {
      name: string;             // e.g. "default", "gpu"
      replicas: number;
      nodeLabels?: Record<string, string>;
    })[];                        // empty for all-in-one
  };
  rollout?: {
    rebuildRequestedAt?: string;  // ISO timestamp; changing it rebuilds all nodes (FP-7)
    maxSurge?: number;            // workers, default 1
    maxUnavailable?: number;      // workers, default 0
  };
  addons: {
    cloudControllerManager: boolean;  // default: true (OpenStack CCM)
    csiDriver: boolean;               // default: true (Cinder CSI)
  };
  sshPublicKeys?: string[];
  infrastructure: OpenStackInfra | AwsInfra;   // discriminated union on `provider`
};

type OpenStackInfra = {
  provider: "openstack";
  credentialRef: string;        // reference to stored clouds.yaml credentials (FP-4)
  image: string;                // default standard cloud image, e.g. Ubuntu 24.04
  externalNetwork: string;      // for router and floating IP
  network: { nodeCidr: string; dnsNameservers: string[] };  // dedicated network per cluster
  apiServerLoadBalancer: boolean;  // Octavia, default: true
  failureDomain?: string;       // availability zone
  sshKeyName?: string;
};

type AwsInfra = {
  provider: "aws";
  credentialRef: string;        // reference to stored AWS credentials = AWSClusterStaticIdentity (FP-4)
  region: string;               // e.g. "eu-central-1"
  image?: string;               // AMI ID; default: official Canonical Ubuntu 24.04 AMI of the region
  network: { vpcCidr: string; availabilityZones?: string[] };  // dedicated VPC per cluster, managed by CAPA
  apiServerLoadBalancer: boolean;  // AWS load balancer for the API server, default: true
  sshKeyName?: string;          // EC2 key pair
};
```

### Transformation (example: OpenStack + RKE2)

| Part of the spec | Generated CAPI resources |
| --- | --- |
| `name`, `namespace`, `labels`, CIDRs | `Cluster` (cluster.x-k8s.io) referencing infrastructure and control plane |
| `infrastructure.*` | `OpenStackCluster` with network, subnet, router, security groups, API load balancer, `identityRef` |
| `topology.controlPlane` + `kubernetes` | RKE2: `RKE2ControlPlane`; k0s: `K0sControlPlane`; plus `OpenStackMachineTemplate` for control plane nodes |
| `topology.workerPools[]` + `kubernetes` | Per pool: `MachineDeployment` + bootstrap template (RKE2: `RKE2ConfigTemplate`, k0s: `K0sWorkerConfigTemplate`) + `OpenStackMachineTemplate` |
| `machineSize`, `image` per group | Fields of that group's `OpenStackMachineTemplate`; a change creates a new template (template rotation) |
| `customization` per group | `files` and pre/post commands of that group's bootstrap config; a change creates a new bootstrap template |
| `kubernetes.version` | Version field of control plane and `MachineDeployments`; CAPI rolls out control plane first, then workers |
| `rollout.rebuildRequestedAt` | `rolloutAfter` where the provider supports it, otherwise template rotation with unchanged content |
| `addons.cloudControllerManager` | Kubernetes configured for an external cloud provider + add-on label on the `Cluster`, matched by the CCM preset `HelmChartProxy` |
| `addons.csiDriver` | Add-on label on the `Cluster`, matched by the Cinder CSI preset `HelmChartProxy` |
| `sshPublicKeys` | cloud-init user data in the bootstrap config |
| `credentialRef` | Reference to a secret containing `clouds.yaml` in the cluster's namespace; CCM and CSI receive a cloud config derived from it |

With `mode: "all-in-one"`, no `MachineDeployment` and no worker templates are generated; control plane nodes stay schedulable for workloads.

### Transformation (AWS + RKE2)

The generic part (`Cluster`, control plane, `MachineDeployments`, bootstrap templates, add-on labels) is the same as for OpenStack; the AWS plugin replaces the infrastructure part. Exact CAPA field names are verified against the CAPA CRDs in FP-5.

| Part of the spec | Generated CAPI resources |
| --- | --- |
| `infrastructure.*` | `AWSCluster` with region, dedicated VPC and subnets, API server load balancer, `identityRef` to the `AWSClusterStaticIdentity` |
| `topology.*` groups | `AWSMachineTemplate` per group: instance type (`machineSize`), AMI, IAM instance profile created by the CAPA IAM prerequisites, SSH key |
| `addons.cloudControllerManager` | External cloud provider + add-on label matched by the AWS cloud controller manager preset `HelmChartProxy` |
| `addons.csiDriver` | Add-on label matched by the AWS EBS CSI driver preset `HelmChartProxy` |
| `credentialRef` | `identityRef` of the `AWSCluster`; the identity's `allowedNamespaces` includes the cluster's namespace |

### Provider plugin interface

Each infrastructure provider is a plugin implementing this interface. New providers (AWS etc.) require no changes to the core.

```typescript
interface InfraProviderPlugin<TInfra> {
  id: string;                          // "openstack"
  capiProviderName: string;            // name in the CAPI Operator, e.g. "openstack"
  infraSchema: ZodType<TInfra>;        // form + validation
  credentialSchema: ZodType<unknown>;  // e.g. clouds.yaml fields
  lookups?: Record<string, (cred) => Promise<Option[]>>;  // images, flavors, networks for dropdowns
  transformInfra(spec: ClusterSpec): KubernetesObject[];
  machineTemplate(role: "control-plane" | "worker", spec: ClusterSpec): KubernetesObject;
}
```

Kubernetes distributions are likewise interchangeable through an analogous `BootstrapFlavorPlugin` interface: RKE2 in FP-5, k0s in FP-9, kubeadm in FP-10. Each plugin maps `NodeCustomization`, version and rollout settings to its own bootstrap and control plane resources.

## 6. Feature packs

Implementation proceeds in eleven core feature packs (FP-0 to FP-10) that build on each other, plus optional packs (FP-17 to FP-20, FP-22, FP-23) specified below; further ideas are in the outlook (section 8). Each pack ends in a working, tested state.

| Pack | Content | Depends on |
| --- | --- | --- |
| FP-0 | Project scaffold | – |
| FP-1 | Authentication and authorization | FP-0 |
| FP-2 | Management cluster connections | FP-1 |
| FP-3 | CAPI Operator and provider management | FP-2 |
| FP-4 | Infrastructure provider credentials (OpenStack, AWS) | FP-3 |
| FP-5 | Create workload clusters: OpenStack and AWS + RKE2 | FP-4 |
| FP-6 | Cluster lifecycle and visualization | FP-5 |
| FP-7 | Live YAML view and day-2 operations | FP-6 |
| FP-8 | Helm add-ons via CAAPH | FP-7 |
| FP-9 | k0s as second Kubernetes distribution | FP-7 |
| FP-10 | Vanilla Kubernetes with kubeadm on stock images | FP-8 |
| FP-19 | Role management: custom roles and scoped role assignments (optional) | FP-1 |
| FP-20 | Version maintenance: versions.yaml and update report (optional) | FP-10 |
| FP-22 | API tokens for technical users (optional) | FP-19, FP-23 |
| FP-23 | OpenAPI description and Swagger UI (optional) | FP-19 |
| FP-26 | All-in-one clusters with three or five nodes (optional) | FP-7 |
| FP-30 | Manifest add-ons through CAAPH (optional) | FP-8 |
| FP-31 | Proxmox VE as infrastructure provider (optional) | FP-5, FP-8 |
| FP-32 | Services of type LoadBalancer on Proxmox VE with kube-vip (optional) | FP-31, FP-33 |
| FP-33 | Day-2 changes of infrastructure settings (optional) | FP-7, FP-31 |
| FP-29 | Air-gapped workload clusters; management side behind a proxy (optional) | FP-3, FP-8 |
| FP-24 | Hosted control planes with k0smotron (optional, experimental) | FP-9, FP-31, FP-32, FP-33 |
| FP-34 | Cluster blueprints (optional) | FP-7, FP-19, FP-22 |
| FP-36 | Namespaces and service accounts in workload clusters (optional) | FP-8, FP-19, FP-30 |
| FP-37 | Self-service for namespace users (optional, planned) | FP-14, FP-36 |
| FP-38 | Backup of the home cluster (optional) | FP-19, FP-29 |
| FP-39 | Backup of the management clusters (optional) | FP-38 |
| FP-40 | Blueprints in the web UI (optional) | FP-34 |
| UX | UI and UX improvements (recurring) | – |

### FP-0: Project scaffold

**Goal:** an empty but fully wired monorepo on which all further packs build.

- **FP0-F-01** MUST set up the monorepo as described in section 4 with pnpm workspaces (`apps/backend`, `apps/frontend`, `packages/shared`).
- **FP0-F-02** MUST configure TypeScript strict, ESLint and Prettier consistently.
- **FP0-F-03** MUST provide a backend endpoint `GET /api/health`; the frontend shows a Vuetify layout with navigation and calls it.
- **FP0-F-04** MUST provide a multi-stage Dockerfile that builds a single image.
- **FP0-F-05** MUST include a CI pipeline (e.g. GitHub Actions) for lint, typecheck, tests and image build.
- **FP0-F-06** SHOULD ship a script for a local kind cluster acting as management cluster.

**Acceptance criteria**

- [x] `pnpm install && pnpm dev` starts backend and frontend; the start page shows “Backend: OK”.
- [x] `pnpm test` and `pnpm lint` run without errors.
- [x] `docker build` produces a working image.

### FP-1: Authentication and authorization

**Goal:** only signed-in users can use the app, and every action is checked against a role.

- **FP1-F-01** MUST provide local user accounts stored as `NavigatorUser` resources with password hashes in Secrets (see “State storage”). No external identity provider in this pack.
- **FP1-F-02** MUST create an initial admin on first start from a Secret or environment variable, and force a password change on first login.
- **FP1-F-03** MUST keep sessions in signed, HttpOnly, Secure, SameSite cookies (key from a Secret); no tokens in local storage and no server-side session store.
- **FP1-F-04** MUST enforce the viewer, operator and admin roles (section 3) on every endpoint via a NestJS guard.
- **FP1-F-05** MUST let admins create, disable and delete users, assign roles and reset passwords in the UI.
- **FP1-F-06** MUST keep an audit log of all mutating actions as `AuditEvent` resources (who, what, when, on which cluster).
- **FP1-F-07** MUST show or hide routes and controls in the frontend by role; enforcement always happens in the backend.
- **FP1-F-08** SHOULD isolate authentication behind an interface so that OIDC can be added later without changing the guards.

**Acceptance criteria**

- [x] Unauthenticated calls to `/api/*` (except health and login) return 401.
- [x] A viewer receives 403 on mutating endpoints.
- [x] The initial admin can log in, change the password, and create a viewer and an operator.
- [x] After a backend restart, users and sessions still work (state only in the home cluster).
- [x] Every mutating action creates an `AuditEvent`.

### FP-2: Management cluster connections

**Goal:** admins register one or more management clusters for the app to work with.

- **FP2-F-01** MUST create, edit and delete connections by either kubeconfig (upload or input) or service account token (API server URL, token, CA certificate).
- **FP2-F-02** MUST store each connection as a `ManagementCluster` resource with its credentials in a Secret in the home cluster, and never return credentials to the frontend.
- **FP2-F-03** MUST offer the home cluster itself as a connection (in-cluster service account), so a single cluster can act as home and management cluster.
- **FP2-F-04** MUST test a connection: reachability, Kubernetes version, permissions (via `SelfSubjectAccessReview`), and store the result in the resource status.
- **FP2-F-05** MUST make the active connection globally selectable in the frontend (Pinia store, visible in the app bar).
- **FP2-F-06** MUST explain missing permissions clearly instead of showing raw API errors.
- **FP2-F-07** SHOULD provide a ready-made ServiceAccount, ClusterRole and token Secret manifest for preparing a management cluster.

**Acceptance criteria**

- [x] A kind cluster can be added via kubeconfig and via service account token; the test shows version and status “reachable”.
- [x] Credentials exist only as Secrets in the home cluster and never appear in API responses.
- [x] An invalid kubeconfig or token produces a clear error message.

### FP-3: CAPI Operator and provider management

**Goal:** admins see the state of CAPI on a management cluster and install and configure official providers through the CAPI Operator.

**Detection**

- **FP3-F-01** MUST check whether cert-manager is installed and ready (a prerequisite of the operator).
- **FP3-F-02** MUST check whether the CAPI Operator is installed (CRDs of the `operator.cluster.x-k8s.io` API group and a running deployment) and show its version.
- **FP3-F-03** MUST show clear instructions with installation commands (Helm) if the operator or cert-manager is missing.
- **FP3-F-04** MAY install the operator and cert-manager directly from the app via Helm (separate follow-up pack if complex).
- **FP3-F-04a** MUST check whether the OpenStack Resource Controller (ORC) is installed and ready, since CAPO requires it. If missing, MUST offer to install it from its official release manifest before CAPO is installed, and show the ORC version compatible with the selected CAPO version.

**Provider catalog**

- **FP3-F-05** MUST maintain a provider catalog in `packages/shared`: name, type (core, infrastructure, bootstrap, control plane, add-on), description, recommended version, `fetchConfig` URL where needed, dependencies.
- **FP3-F-06** MUST include at least: core (cluster-api), kubeadm bootstrap and control plane, RKE2 bootstrap and control plane, OpenStack infrastructure, Helm add-on provider (CAAPH, as `AddonProvider`). AWS infrastructure (CAPA) MUST be installable as well, as it is needed by FP-4 and FP-5. The k0smotron bootstrap and control plane providers (k0s) MUST be added by FP-9.
- **FP3-F-07** SHOULD load available versions from the GitHub releases of each provider.
- **FP3-F-07a** MUST maintain a version catalog per Kubernetes distribution (available RKE2 and k0s versions and which provider versions support them), used by the wizard and by upgrades in FP-7.

**Installation and configuration**

- **FP3-F-08** MUST list installed providers: type, name, namespace, version, status conditions.
- **FP3-F-09** MUST install providers through a dialog: version, namespace, optional configuration variables (as `configSecret`) and feature flags (`manager.featureGates`).
- **FP3-F-10** MUST show the generated provider manifest (e.g. `InfrastructureProvider`) as a YAML preview before applying.
- **FP3-F-11** MUST ensure the core provider is installed before other providers and show dependencies in the dialog.
- **FP3-F-12** MUST change provider version and configuration (upgrade) and remove providers; removal requires confirmation and warns if clusters still use the provider.
- **FP3-F-13** MUST show installation progress live (watch on the provider CRs).

**Acceptance criteria**

- [x] On a kind cluster with cert-manager and CAPI Operator, ORC, core, RKE2 bootstrap, RKE2 control plane, OpenStack and CAAPH can be installed via the UI.
- [x] The AWS infrastructure provider (CAPA) can be installed via the UI.
- [x] Installing CAPO without ORC is blocked with a hint to install ORC first.
- [x] All providers and ORC reach the Ready state and are shown as such.
- [x] A provider version upgrade via the UI is carried out by the operator.
- [x] Without an installed operator, the installation instructions appear instead of an error.

### FP-4: Infrastructure provider credentials (OpenStack, AWS)

**Goal:** OpenStack and AWS credentials are stored securely once and only referenced by clusters.

**OpenStack**

- **FP4-F-01** MUST capture OpenStack credentials via `clouds.yaml` upload or a form (auth URL, region, project, domain, application credential ID and secret).
- **FP4-F-02** SHOULD prefer application credentials over username and password, and recommend them in the form.
- **FP4-F-03** MUST store credentials as a Kubernetes secret in the target namespace of the management cluster, in the format CAPO expects (key `clouds.yaml`, optionally `cacert`). Refined by ADR-0002: one Secret in the CAPO namespace plus an `OpenStackClusterIdentity` that lists the allowed namespaces.
- **FP4-F-04** MUST test the credentials (obtain a token, read the project) and show the result.
- **FP4-F-05** MUST use the credentials to populate selection lists for cluster creation: images, flavors, external networks, availability zones, SSH key pairs.
- **FP4-F-06** MUST never return secret contents to the frontend in plain text after saving.

**AWS**

- **FP4-F-07** MUST capture AWS credentials of a dedicated IAM user (access key ID and secret access key) plus a default region via a form, and recommend a dedicated IAM user with only the CAPA permissions instead of personal or root credentials.
- **FP4-F-08** MUST store the access key in a Secret in the format CAPA expects and create an `AWSClusterStaticIdentity` that references it; `allowedNamespaces` lists the namespaces that may use the credentials.
- **FP4-F-09** MUST test the credentials (identity of the caller) and check that the IAM prerequisites of CAPA (roles, policies and instance profiles as created by `clusterawsadm bootstrap iam create-cloudformation-stack`) exist. If they are missing, MUST show the `clusterawsadm` command instead of creating IAM resources itself. Refined by ADR-0043: the command attaches the EBS CSI driver policy to the control plane role, and the test warns if that role cannot take EBS snapshots.
- **FP4-F-10** MUST use the AWS credentials to populate selection lists for cluster creation: regions, availability zones, instance types, the official OS AMIs of the region (Ubuntu LTS as default; Rocky Linux and Debian from their publishers' accounts, with the RKE2 support level), and EC2 key pairs.
- **FP4-F-06** applies to AWS credentials as well.

**Acceptance criteria**

- [x] Against Infomaniak Public Cloud, credentials from a downloaded clouds.yaml can be created and tested successfully.
- [x] Images, flavors and external networks appear as selection lists.
- [x] The secret exists in the management cluster and is accepted by CAPO.
- [x] AWS credentials of an IAM user can be created and tested; missing CAPA IAM prerequisites are reported with the `clusterawsadm` command.
- [x] Regions, instance types, Ubuntu AMIs and key pairs appear as selection lists.
- [x] The `AWSClusterStaticIdentity` and its Secret exist in the management cluster and are accepted by CAPA.

### FP-5: Create workload clusters (OpenStack and AWS + RKE2)

**Goal:** an operator creates a standard Kubernetes cluster on OpenStack or AWS through a wizard, without writing YAML and without prebuilt Kubernetes images.

**Wizard (Vuetify stepper)**

1. **Basics:** name, namespace, labels, Kubernetes distribution (RKE2; k0s from FP-9; kubeadm from FP-10) and version.
2. **Topology:** standard (control plane with 1, 3 or 5 nodes + one or more worker pools) or all-in-one (1, 3 or 5 nodes since FP-26); per group: replicas, machine size, optional image override.
3. **Infrastructure:** provider (OpenStack or AWS) and credentials; OpenStack: image, external network, node CIDR, DNS servers, API load balancer yes/no, availability zone, SSH key; AWS: region, availability zones, VPC CIDR, AMI (default: Ubuntu 24.04), API load balancer yes/no, key pair.
4. **Add-ons:** cloud controller manager and CSI driver of the selected provider (OpenStack CCM and Cinder CSI, or AWS cloud controller manager and EBS CSI driver), both preselected and individually deselectable; shows chart version and lets the user override values.
5. **Node customization (collapsed):** per control plane and per worker pool, extra files and commands before or after the Kubernetes installation.
6. **Advanced (collapsed):** pod and service CIDR, additional SSH public keys, rollout settings (max surge, max unavailable).
7. **Preview:** summary + generated manifests as YAML (readable, copyable, downloadable).
8. **Create:** server-side apply, then redirect to the status view.

**Requirements**

- **FP5-F-01** MUST implement the cluster spec and the OpenStack plugin as described in section 5.
- **FP5-F-02** MUST validate every field in the frontend with the same Zod schema as the backend.
- **FP5-F-03** MUST create a dedicated network, subnet and router per cluster on OpenStack (via `OpenStackCluster`).
- **FP5-F-04** MUST install Kubernetes via RKE2 using cloud-init; a standard cloud image (e.g. Ubuntu 24.04) must be sufficient.
- **FP5-F-05** MUST check that the required providers (core, RKE2 bootstrap and control plane, OpenStack with ORC, and CAAPH when add-ons are selected) are installed and ready, and otherwise point to FP-3.
- **FP5-F-06** MUST label all generated resources with a common label (e.g. `capi-navigator.io/managed-by`) so the app can find them again.
- **FP5-F-07** MUST store the cluster spec as an annotation on the `Cluster` object so the app can read and edit it later.
- **FP5-F-08** SHOULD run a dry run (`dryRun=All`) against the Kubernetes API before creating, and show errors in the wizard.
- **FP5-F-09** MUST roll out OpenStack CCM and Cinder CSI when selected, via preset `HelmChartProxy` resources (CAAPH) that match an add-on label on the `Cluster`. The presets are created on first use; FP-8 later makes them editable.
- **FP5-F-10** MUST configure RKE2 for an external cloud provider when the CCM is selected, and provide CCM and CSI with a cloud config derived from the cluster's `clouds.yaml` credentials.
- **FP5-F-11** MUST work with Infomaniak Public Cloud defaults (standard OpenStack APIs, Octavia load balancer, regions and availability zones).
- **FP5-F-12** MUST support multiple worker pools, each as its own `MachineDeployment` with its own templates, size and optional node labels.
- **FP5-F-13** MUST apply node customization per group as files and pre/post commands of the bootstrap config, and show the resulting cloud-init content in the preview.
- **FP5-F-14** MUST restrict node customization to operator and admin, record it in the audit log, and warn against putting secrets into file content inline. SHOULD support file content from a Secret where the bootstrap provider supports it.
- **FP5-F-15** MUST implement the AWS plugin (`InfraProviderPlugin`) as described in section 5, without AWS-specific logic in generic modules (hard rule 10).
- **FP5-F-16** MUST create a dedicated VPC with subnets per AWS cluster (via `AWSCluster`) and install RKE2 via cloud-init on the official Canonical Ubuntu AMI; a prebuilt Kubernetes AMI must not be required.
- **FP5-F-17** MUST roll out the AWS cloud controller manager and the AWS EBS CSI driver via preset `HelmChartProxy` resources when selected, analogous to FP5-F-09.
- **FP5-F-18** MUST check that the AWS infrastructure provider is installed and ready, and that the selected credentials passed their test (FP-4), and otherwise point to FP-3 or FP-4.
- **FP5-F-19** MUST make the root disk of every machine group configurable (size and, optionally, type), with an option to use the same root disk for all groups. OpenStack: without a size the node uses the flavor's local disk; with a size it boots from a Cinder volume (`rootVolume.sizeGiB`, `rootVolume.type` from the Cinder volume types of the cloud); flavors without local disk require a size. AWS: EBS root volume (`rootVolume.size`, default 50 GB; `rootVolume.type` gp3 or gp2, default gp3).
- **FP5-F-20** SHOULD offer an optional bastion host per cluster for SSH access to the nodes, using the provider's built-in bastion (CAPO/CAPA): configurable in the wizard and switchable as a day-2 change without rebuilding nodes; AWS restricts SSH to allowed source networks; the detail view shows the bastion address and an `ssh -J` command per machine (ADR-0007).
- **FP5-F-21** (added 2026-11-05) SHOULD help to avoid overlapping node networks on OpenStack: the wizard suggests the first /24 from `10.6.0.0/24` on that no subnet of the project uses (default without the list), and the preview of a new cluster warns about an overlap with another cluster of the same credentials. A warning, not a blocker: every cluster has its own network and router, and overlaps are fine on many clouds (two clusters with `10.6.0.0/24` came up side by side on Infomaniak on 2026-11-05), while a restricted OpenStack refused them; clusters from blueprints share the blueprint's network and get no preview.

**Acceptance criteria**

- [x] Snapshot tests cover the transformation for the standard topology (3 control plane + 2 workers), all-in-one, and with and without add-ons.
- [x] A standard cluster is created on Infomaniak Public Cloud from an unmodified Ubuntu cloud image and reaches the Provisioned state.
- [x] With CCM and CSI selected, all nodes are initialized, a `LoadBalancer` service gets an external IP, and a PVC is bound to a Cinder volume.
- [x] An all-in-one cluster is created and can run workloads.
- [x] Invalid input (e.g. overlapping CIDRs) is reported in the wizard before anything is created.
- [x] Snapshot tests cover the AWS transformation for the standard topology and all-in-one, with and without add-ons.
- [x] A standard cluster is created on AWS from the official Ubuntu AMI and reaches the Provisioned state; with CCM and CSI, a `LoadBalancer` service gets an address and a PVC is bound to an EBS volume. Tests that create real AWS resources run only after explicit confirmation and delete everything afterwards.
- [x] Root disk size and type are configurable per group and for all groups at once on OpenStack and AWS; snapshot tests cover a Cinder root volume with type on a flavor with local disk and an EBS root volume with gp2 (FP5-F-19).

### FP-6: Cluster lifecycle and visualization

**Goal:** existing clusters are clearly visible and can be managed day to day.

- **FP6-F-01** MUST show a cluster list per management cluster: name, provider, distribution, version, node count, phase, labels.
- **FP6-F-02** MUST show a detail view with live status: `Cluster`, control plane, worker pools (`MachineDeployments`), individual `Machines` with phase, image, flavor and conditions, related events.
- **FP6-F-03** MUST render the resource tree of a cluster graphically (cluster → infrastructure, control plane, MachineDeployments → machines), with a status color per node.
- **FP6-F-04** MUST offer the workload cluster kubeconfig (secret `<name>-kubeconfig`) for download; operator and admin only.
- **FP6-F-05** MUST scale worker pools.
- **FP6-F-06** MUST delete a cluster, confirmed by typing the cluster name.
- **FP6-F-07** MUST edit cluster labels (used for Helm add-on assignment in FP-8).
- **FP6-F-08** SHOULD offer an overview page per management cluster: installed providers and the clusters using them, as a graphic.
- Version upgrades, flavor changes and node rebuilds are covered by FP-7.

**Acceptance criteria**

- [x] Status changes appear in under 5 seconds without reloading the page.
- [x] Scaling from 2 to 3 workers creates a new machine that appears in the view.
- [x] After deletion, all OpenStack resources of the cluster are removed and the cluster disappears from the list.

A deletion survives a restart of the backend: its progress and a sign of life are in an annotation on the `Cluster`, and the background controller continues one that nobody works on (within 90 seconds and one controller run). It never skips the cleanup then; if the workload cluster does not come back within ten minutes, it stops with "Cleanup did not finish". Verified on 2026-11-25 by killing the backend during the cleanup (0.20.0 left such a cluster behind).

Note from the FP-5 live tests: CAPO does not remove load balancers, floating IPs and volumes that the OpenStack CCM and Cinder CSI created for `LoadBalancer` services and PVCs; they block the deletion of the cluster's router. The delete flow therefore removes workloads, these services and PVCs in the workload cluster first, while CCM and CSI still run (ADR-0006). CAPA removes the CCM's load balancers itself, but not EBS volumes with a `Retain` policy.
- [x] A viewer sees no kubeconfig download and no delete or scale buttons.

### FP-7: Live YAML view and day-2 operations

**Goal:** every resource shown in the app can be inspected as live YAML, read-only, similar to “View YAML” in the Rancher UI. Day-2 changes run through forms that update the cluster spec; anything that affects machines uses CAPI's rolling updates. Nodes are replaced, never patched in place, so no OS patch management is needed.

**Viewing (read-only)**

- **FP7-F-01** MUST provide a “View YAML” action on every resource the app shows (provider CRs, clusters, machines, templates, secrets metadata, HelmChartProxies, HelmReleaseProxies).
- **FP7-F-02** MUST update the displayed YAML live via watch.
- **FP7-F-03** MUST hide `metadata.managedFields` by default (toggle to show).
- **FP7-F-04** MUST never show secret `data` values; secrets show keys only.
- **FP7-F-05** MUST allow copying and downloading the YAML. Free-form YAML editing is out of scope.

**Day-2 operations via forms**

- **FP7-F-06** MUST scale the control plane (1, 3 or 5) and each worker pool, and add or remove worker pools. Scaling the control plane down MUST require an extra confirmation with a warning about etcd quorum.
- **FP7-F-07** MUST change the flavor (machine size) per group, picked from the flavor list of the cluster's credentials (FP-4).
- **FP7-F-08** MUST upgrade the Kubernetes version (RKE2 or k0s) with a rolling update: pick a version from the version catalog (FP3-F-07a), only upgrades, at most one minor version per step. The control plane is upgraded first, worker pools afterwards.
- **FP7-F-09** MUST run pre-checks before an upgrade: all machines healthy, installed providers support the target version, no other rollout running.
- **FP7-F-10** MUST rebuild the nodes of a group from a new image picked from the image list of the credentials (immutable infrastructure instead of OS patching).
- **FP7-F-11** MUST offer “Rebuild nodes” without any change, replacing all nodes of a group with fresh ones (via `rolloutAfter` where supported, otherwise template rotation).
- **FP7-F-12** SHOULD detect when a newer image of the same OS appears in OpenStack (by name pattern or image properties such as `os_distro` and `os_version`) and suggest a rebuild.
- **FP7-F-13** MUST edit node customization per group; the change is rolled out by rebuilding that group's nodes.
- **FP7-F-14** MUST apply every change by updating the stored cluster spec first and then regenerating and applying the manifests through the same transformation as cluster creation. Only the objects the change touches are applied; differences that come from a newer app version are left alone and shown (ADR-0025).
- **FP7-F-15** MUST implement all machine-affecting changes by template rotation: create new machine and bootstrap templates with new names and switch the references. Existing templates are never modified. Old templates SHOULD be deleted after the rollout.
- **FP7-F-16** MUST show a preview before applying: manifest diff, which nodes will be replaced, in which order, with which surge settings.
- **FP7-F-17** MUST allow only one rollout per cluster at a time, and show its progress live (old and new machines, current step).
- **FP7-F-18** SHOULD let the user set max surge and max unavailable for worker pools.
- **FP7-F-19** MUST detect changes made outside the app (e.g. with `kubectl`) to app-managed resources, show them as drift, and offer “reapply from spec”.
- **FP7-F-20** MUST record every change in the audit log.
- **FP7-F-21** SHOULD change the cluster's SSH public keys (`sshPublicKeys`) as a day-2 change with preview. The keys reach the nodes only through the bootstrap configuration at first boot, so the change creates new bootstrap templates (hard rule 5) and replaces all nodes one after another, the control plane included (a hosted control plane has no nodes). Keys follow the rules of the wizard (OpenSSH format, at most 20). Blueprint clusters refuse it like every change outside the blueprint's parameters (FP34-F-07).

**Acceptance criteria**

- [x] The YAML of every listed resource type opens, updates live and offers no edit option.
- [x] Changing worker pool replicas from 2 to 3 via form creates a new machine that appears in the view.
- [x] Upgrading RKE2 by one minor version replaces control plane nodes first, then workers, and the cluster stays available.
- [x] Selecting a newer Ubuntu cloud image rebuilds all nodes of the group; no existing template is modified.
- [x] “Rebuild nodes” replaces all workers of a pool with fresh machines.
- [x] A file added via node customization exists on all new nodes of that pool after the rollout.
- [x] A downgrade or a jump of two minor versions is rejected in the form.
- [x] A replica change made with `kubectl` shows up as drift.
- [x] A viewer sees the YAML but no edit forms.
- [x] Changing the SSH keys of a cluster shows the replaced nodes in the preview; after the rollout a new key logs in on every node and a removed key no longer does (FP7-F-21). Verified live on OpenStack (Infomaniak) with RKE2 on 2026-12-02: the preview listed the control plane and the worker as replaced and showed the changed `ssh_authorized_keys`; after the rollout the new key logged in as the image's default user on both new nodes and the old key was refused. RKE2, k0s and kubeadm are covered by tests (new bootstrap templates, control plane and MachineDeployments switch over).

### FP-8: Helm add-ons via CAAPH

**Goal:** Helm charts are managed centrally and rolled out to workload clusters via the Cluster API Add-on Provider for Helm (CAAPH), using `HelmChartProxy` resources and label selectors.

**Prerequisites and repositories**

- **FP8-F-01** MUST check that CAAPH is installed and ready (`AddonProvider` via FP-3) and otherwise point to FP-3.
- **FP8-F-02** MUST let admins manage Helm repositories (name, URL, HTTP or OCI), stored as HelmRepository resources in the home cluster.
- **FP8-F-03** MUST support private OCI registries with credentials stored in a Secret, and custom CA certificates, using the credentials and TLS options of HelmChartProxy.
- **FP8-F-04** MUST let users browse charts and versions of a repository (backend reads the index) and show the chart's default `values.yaml`.

**Assignment**

- **FP8-F-05** MUST create a `HelmChartProxy` via form: name, chart, repository URL, version, release name and namespace, values, cluster selector.
- **FP8-F-06** MUST edit values in Monaco Editor and support CAAPH's values templating (e.g. cluster name); show an example.
- **FP8-F-07** MUST define the cluster selector by labels and show live which clusters currently match.
- **FP8-F-08** SHOULD offer a quick “assign to this cluster” action on the cluster detail view, which adds a matching label.
- **FP8-F-09** MUST let the user choose the reconcile strategy (continuous or install once).
- **FP8-F-10** MUST show the generated `HelmChartProxy` YAML as a preview before applying.

**Status and lifecycle**

- **FP8-F-11** MUST list `HelmReleaseProxy` objects per chart and per cluster: cluster, release, chart version, revision, status, conditions.
- **FP8-F-12** MUST show the Helm add-ons of a cluster on its detail view.
- **FP8-F-13** MUST upgrade chart version and values, and remove a `HelmChartProxy` with a warning that releases will be uninstalled from all matching clusters.
- **FP8-F-14** MUST make the OpenStack CCM and Cinder CSI presets from FP-5 viewable and editable (chart version, default values), and SHOULD allow admins to define further presets.

**Acceptance criteria**

- [x] A chart from a public repository (e.g. ingress-nginx) is rolled out to two labelled workload clusters, and both releases show as deployed.
- [x] Adding the label to a third cluster installs the release there automatically.
- [x] Changing values updates the releases on all matching clusters.
- [x] Deleting the `HelmChartProxy` removes the releases after confirmation.

Verified on 2026-10-18 with podinfo 6.15.0 instead of ingress-nginx (retired in March 2026) on two OpenStack clusters and an AWS cluster in one namespace, plus a private OCI registry with credentials and a custom CA (ADR-0011). Deferred: admin-defined presets (SHOULD part of FP8-F-14).

Volume snapshots (2026-11-26, user request for Velero): the AWS EBS CSI chart adds its snapshot sidecar only when the snapshot CRDs exist at install time, and RKE2 installs them after the CSI driver. The preset therefore sets `sidecars.snapshotter.forceEnable` per cluster from the label `capi-navigator.io/volume-snapshots`. A distribution that brings the snapshot CRDs and controller (RKE2) sets it; for k0s and kubeadm the wizard offers a switch, and the CRDs and controller come from the user's own tooling. The app creates no VolumeSnapshotClass. Existing clusters get the label with "Reapply from spec". The image list of air-gapped clusters includes the sidecar.

### FP-9: k0s as second Kubernetes distribution

**Goal:** k0s becomes an alternative to RKE2. Like RKE2, it is installed via cloud-init on official cloud images, using the k0smotron bootstrap and control plane providers with the control plane running on regular machines (not hosted).

- **FP9-F-01** MUST add the k0smotron bootstrap and control plane providers to the provider catalog and install them via FP-3.
- **FP9-F-02** MUST implement the `BootstrapFlavorPlugin` for k0s, generating `K0sControlPlane` and `K0sWorkerConfigTemplate`.
- **FP9-F-03** MUST map node customization to the k0s equivalents (files, pre-start and post-start commands).
- **FP9-F-04** MUST support CCM and CSI with k0s (external cloud provider configuration).
- **FP9-F-05** MUST support all day-2 operations from FP-7 for k0s clusters: scaling, flavor change, version upgrade, rebuild.
- **FP9-F-06** MUST let the wizard choose between RKE2 and k0s, with RKE2 as default.
- **FP9-F-07** MUST NOT require changes to the cluster spec core or to the OpenStack plugin; only the new flavor plugin is added.

**Acceptance criteria**

- [x] Snapshot tests cover k0s for the standard topology and all-in-one.
- [x] A k0s standard cluster is created on Infomaniak Public Cloud from an unmodified Ubuntu cloud image, with CCM and CSI working.
- [x] A k0s cluster can be upgraded by one minor version and rebuilt from a new image via FP-7. **History:** the upgrade works (control plane in place via k0s autopilot, workers replaced). A new image reaches the worker pools, and with k0smotron v2.3.0 also control planes with one node; control planes with three or five nodes stay blocked, because k0smotron v2.3.0 removes all old nodes at once and etcd runs on one member for minutes (ADR-0013, update 2026-10-20). OS updates of control plane nodes run via unattended-upgrades and the kured preset. **Update 2026-10-28:** k0s control planes are replaced for every change, upgrades included, and for all sizes with k0smotron v2.3.0; the short loss of etcd redundancy with three or five nodes is accepted until the upstream fix is released (ADR-0013). **Update 2026-10-31:** met with k0smotron v2.3.1 (fix #1705): three control plane nodes upgraded live from v1.35.9 to v1.36.5 on Infomaniak, replaced one node at a time, etcd never below three members, the API always reachable (ADR-0013).

Verified on 2026-10-18 on Infomaniak (3 control plane nodes + 1 worker, v1.34.11+k0s.1 → v1.35.8+k0s.1, Ubuntu 22.04 → 24.04 for workers). Deviations: ADR-0012 (distributions declare their network needs), ADR-0013 (control plane replacement; in-place upgrades until 2026-10-28).

### FP-10: Vanilla Kubernetes with kubeadm on stock images

**Goal:** offer upstream Kubernetes via the official kubeadm providers without prebuilt images. Containerd, kubelet and kubeadm are installed at first boot on an official Ubuntu cloud image via `preKubeadmCommands`. This is not an officially supported CAPI path, so the app first marked it as experimental; since ADR-0033 kubeadm is supported like RKE2 and k0s, and the wizard explains the trade-offs of installing at first boot.

- **FP10-F-01** MUST implement the `BootstrapFlavorPlugin` for kubeadm, generating `KubeadmControlPlane` and `KubeadmConfigTemplate` (providers already in the catalog from FP-3).
- **FP10-F-02** MUST generate an install script in `preKubeadmCommands` that prepares the node (kernel modules, sysctl, swap off), installs containerd, and installs kubelet and kubeadm of exactly the selected version from the official package repository `pkgs.k8s.io`, holding the packages against automatic updates. On a Cluster API image that already contains kubeadm of exactly the selected version, the script installs nothing and leaves containerd and its configuration alone; with Kubernetes packages of another version it changes only kubelet, kubeadm and kubectl to the selected version. A failed installation stops the node's bootstrap, so `kubeadm init` or `join` never runs on a half-installed node (ADR-0032).
- **FP10-F-03** MUST support Ubuntu LTS cloud images only at first; other distributions MAY follow.
- **FP10-F-04** MUST roll out a CNI, since kubeadm ships none: a preset via CAAPH (e.g. Calico or Cilium), selectable in the wizard's add-on step and preselected for kubeadm clusters.
- **FP10-F-05** MUST map node customization to `files`, `preKubeadmCommands` (after the install script) and `postKubeadmCommands`.
- **FP10-F-06** MUST support CCM and CSI (kubelet configured for an external cloud provider).
- **FP10-F-07** MUST support all day-2 operations from FP-7. A version upgrade works by template rotation: new machines run the install script with the new version.
- **FP10-F-08** MUST explain in the wizard, before creation, the trade-offs of installing at first boot: longer node start, dependency on reachable package repositories, not covered by official CAPI support; and recommend a Cluster API image of the selected version for production and air-gapped clusters (ADR-0033; until 2026-11-02 kubeadm was labelled experimental).
- **FP10-F-09** SHOULD allow a custom package mirror URL for environments without direct internet access.

**Acceptance criteria**

- [x] Snapshot tests cover the kubeadm flavor including the generated install script.
- [x] A kubeadm standard cluster is created on Infomaniak Public Cloud from an unmodified Ubuntu cloud image, with CNI, CCM and CSI working.
- [x] Upgrading by one minor version replaces all nodes, and the new nodes run the new kubelet version.
- [x] The wizard shows the trade-offs of installing at first boot before creation (until ADR-0033 with an experimental label).

Verified on 2026-10-18 on Infomaniak with `fp10-kubeadm-c` (1 control plane, 1 worker): created from stock Ubuntu 24.04 with kubeadm v1.34.12; Calico, OpenStack CCM (load balancer with public IP) and Cinder CSI (volume bound and mounted) working; pod traffic across nodes by pod IP and service name. Upgrade to v1.35.9 replaced both nodes (control plane first) without API downtime; changing the image of control plane and workers to Debian 13 created new templates and left existing ones unchanged; then deleted with cleanup. Refinements (ADR-0014): containerd and runc come as checksum-verified release binaries, so Debian and Rocky/Alma images work as well (FP10-F-03); Calico is delivered by a `ClusterResourceSet` instead of CAAPH, because its CRD chart exceeds the 1 MiB Helm release limit (FP10-F-04).

Highly available control plane verified on 2026-11-02 on Proxmox VE (ADR-0033): three control plane nodes and one worker from the stock Debian 13 template with v1.35.9, all Ready after 271 s; the upgrade to v1.36.6 through the app replaced the control plane one node at a time and then the worker (476 s), with three etcd members afterwards; 5 of 157 API probes failed, right after the node holding the kube-vip address was deleted. kubeadm is no longer experimental (ADR-0033).

### FP-17: Node shell (implemented ahead of FP-7)

**Goal:** a root shell on any node of a workload cluster or of the management cluster from the web UI, for troubleshooting, without SSH keys (ADR-0008).

- **FP17-F-01** MUST open a terminal (xterm.js over WebSocket) on a node through a short-lived privileged pod that enters the host namespaces with `nsenter`.
- **FP17-F-02** MUST allow workload cluster nodes for operators and admins and management cluster nodes for admins only; the backend enforces the roles and a same-origin check on the WebSocket. Since FP-19 these are the permissions `nodes.shell` (in the cluster's connection and namespace) and `managementNodes.shell`.
- **FP17-F-03** MUST delete the pod when the session ends, after 15 minutes without input, and at the latest after one hour (`activeDeadlineSeconds`), and remove leftovers.
- **FP17-F-04** MUST record start and end of every session as `AuditEvent`, without terminal content.
- **FP17-F-05** SHOULD make the pod image configurable for mirrors (FP-16).
- A web SSH terminal through the bastion host (FP5-F-20) is on hold.

**Acceptance criteria**

- [x] An admin opens a shell on a management cluster node (kind) and runs commands as root in the host namespaces; the pod is gone after closing.
- [x] Operators see a shell button per machine with a node; viewers see none and the backend refuses their WebSocket.
- [x] A WebSocket without the app's origin is refused.

### FP-18: Read-only cluster dashboard (implemented ahead of FP-7)

**Goal:** a quick read-only overview of what runs inside a workload cluster (ADR-0009).

- **FP18-F-01** MUST show CPU and memory per node and for the cluster: usage (metrics-server), requests and limits relative to the allocatable capacity, and pod counts.
- **FP18-F-02** MUST show workloads (Deployments, StatefulSets, DaemonSets, running or failed Jobs) with ready/desired, unhealthy ones first, and pods with problems (CrashLoopBackOff, image pull errors, unschedulable, failed, many restarts).
- **FP18-F-03** MUST show LoadBalancer and NodePort services with their external addresses, ingresses and HTTPRoutes with hosts, TLS and backends.
- **FP18-F-04** MUST show the newest events of the cluster, filterable by namespace and to warnings.
- **FP18-F-05** MUST be readable by viewers and offer no actions; Secret and ConfigMap content is never read.
- **FP18-F-06** SHOULD refresh while open and work without metrics-server (requests and limits only).
- **FP18-F-07** (added 2026-11-04, [ADR-0036](adr/0036-workload-logs-in-the-dashboard.md)) MUST show the logs of a workload or problem pod in a dialog for users with the permission `clusters.logs` (operator, admin; scopable): pods found through the workload's selector, the most interesting one (not ready, most restarts) and its default container first; pod, container, number of newest lines (100 to 5,000, at most 2 MiB) and the previous container selectable; filter, timestamps, line wrap and download in the browser. Every read is audited like the kubeconfig; the logs are neither logged nor cached by the backend and are dropped when the dialog closes. Viewers keep the dashboard without logs (FP18-F-05).

**Acceptance criteria**

- [x] On an RKE2 cluster on Infomaniak, usage and requests match `kubectl top nodes` and `kubectl describe node`.
- [x] A viewer opens the dashboard and sees nodes and workloads; no action buttons.
- [x] Without metrics-server the dashboard still works and says so.
- [x] An operator opens the logs of a Deployment and of a crashing pod (previous container) on a real cluster; a viewer sees no logs button and the backend refuses the request with 403; every read appears in the audit log.

Verified on 2026-11-04 on Infomaniak with `logs-test` (k0s all-in-one from the blueprint `opst-k0s-aio`): a Deployment with two pods and a sidecar opened on the `app` container through `kubectl.kubernetes.io/default-container`, the sidecar selectable; a crashing Deployment showed as a problem pod with its panic marked as an error; a DaemonSet in `kube-system` read through its selector; "previous container" of a pod without restarts gave the API server's hint instead of an error. For a container that lives only milliseconds the kubelet answers "unable to retrieve container logs" for the previous container, exactly as `kubectl logs --previous`. Every read is an `AuditEvent` `cluster.logs.view` with user and token; the viewer's 403 and the missing button are covered by the Playwright test against the backend. While the Konnectivity agent of a fresh k0s cluster is not connected yet, the read fails with "No agent available" (shown under details). The live test also found that a container terminated with an exit code but not yet in back-off was not listed as a problem pod; FP18-F-02 now covers it. Repeated on 2026-11-04 on Proxmox VE with an RKE2 all-in-one cluster through the API: container choice, tail and truncation, `previous` of a crashing pod, `403` for a viewer token while its dashboard answered `200`, one `cluster.logs.view` per read including a failed one. Found: once a crashing container restarted again, the kubelet answered `previous` with `200` and the line "unable to retrieve container logs for containerd://…" (as `kubectl logs --previous`), shown as a log line; it is now a hint.

### FP-19: Role management (optional)

**Goal:** admins define their own roles as a set of permissions and assign roles to users, optionally limited to management cluster connections and namespaces (e.g. operator only in `home/team-a`). The three built-in roles stay and behave exactly as before (ADR-0015).

**Permissions**

| Permission | Allows | Built-in role | Scopable |
| --- | --- | --- | --- |
| `view` | Read everything: clusters, status, YAML, dashboard, providers, add-ons, events | viewer | – (reading is global, see FP19-F-04) |
| `clusters.create` | Create workload clusters, incl. cloud lookups in the wizard and allowing a credential in the cluster's namespace | operator | yes |
| `clusters.change` | Day-2 changes incl. upgrades and infrastructure settings (FP-33), scaling, labels (which also assigns add-ons), bastion | operator | yes |
| `clusters.order` | Create workload clusters from cluster blueprints only, in the blueprint's namespace (FP-40) | operator | yes |
| `clusters.delete` | Delete workload clusters | operator | yes |
| `clusters.kubeconfig` | View and download workload kubeconfigs | operator | yes |
| `clusters.access` | Create, change and delete managed namespaces and their service accounts, issue and revoke tokens for them (FP-36) | operator | yes |
| `clusters.logs` | Read the logs of workloads in workload clusters (audited, FP18-F-07) | operator | yes |
| `nodes.shell` | Node shell on workload cluster nodes | operator | yes |
| `addons.manage` | Create, change and delete add-ons (Helm and manifest, FP-30); browse charts | operator | yes |
| `presets.manage` | Override and roll out the presets (CCM, CSI, kured, kube-vip for LoadBalancer Services, FP-32) | admin | no |
| `providers.manage` | Install, change and remove ORC and providers; apply the outbound proxy to them (FP-29) | admin | no |
| `credentials.manage` | Manage and test cloud credentials and their machine sizes | admin | no |
| `connections.manage` | Connect management clusters; set their outbound proxy and internal registry (FP-29) | admin | no |
| `helmRepositories.manage` | Manage Helm repositories | admin | no |
| `managementNodes.shell` | Node shell on management cluster nodes | admin | no |
| `users.manage` | Manage users, roles and role assignments | admin | no |
| `blueprints.manage` | Manage cluster blueprints, upgrade clusters created from them (FP-34) and change their worker counts and machine sizes within the blueprint's limits (FP-40) | admin | no |

Built-in roles: viewer = `view`; operator = viewer plus all `clusters.*`, `nodes.shell` and `addons.manage`; admin = all permissions.

**Requirements**

- **FP19-F-01** MUST define the permissions above once in `packages/shared`; the built-in roles viewer, operator and admin are fixed in code, cannot be changed or deleted and grant exactly the access of FP-1.
- **FP19-F-02** MUST store custom roles as `NavigatorRole` resources in the app namespace of the home cluster (display name, description, permissions; every role includes `view`, except the built-in `namespace-user` of FP-37, ADR-0041).
- **FP19-F-03** MUST give each user one or more role assignments (bindings), each optionally limited to management cluster connections and namespaces. An assignment without a limit applies everywhere. A limited assignment may only grant scopable permissions.
- **FP19-F-04** MUST apply the limits to actions only: every signed-in user with `view` can read all clusters, add-ons and events; lists are not filtered.
- **FP19-F-05** MUST check permissions in the backend on every endpoint and on the node shell WebSocket instead of fixed roles (hard rule 9). The scope comes from the route (connection, namespace) or, for creation, from the requested namespace. An endpoint that names a connection but no namespace (e.g. cloud lookups, chart browsing) requires the permission for at least one namespace of that connection. Endpoints without a rule stay denied.
- **FP19-F-06** MUST resolve permissions on every request from the cached users and roles, so changes to roles and assignments apply without signing in again.
- **FP19-F-07** MUST keep existing users working after the update: a stored `role` becomes one unlimited assignment of that role.
- **FP19-F-08** MUST refuse deleting a role that is still assigned (the message names the users) and changes that would leave no enabled user with an unlimited `users.manage`.
- **FP19-F-09** MUST provide a roles page for users with `users.manage`: built-in and custom roles, permissions grouped with help texts, the users of each role, creating a role as a copy of another; and editing role assignments in the user management.
- **FP19-F-10** MUST show actions in the frontend according to the permissions for the respective cluster or namespace (cosmetic only); the wizard offers only namespaces in which the user may create clusters.
- **FP19-F-11** MUST record creating, changing and deleting roles and changes to role assignments as `AuditEvent`s.
- **FP19-F-12** SHOULD keep the mapping open for FP-14, where group claims of an identity provider become role assignments.

**Acceptance criteria**

- [x] A test lists every endpoint with its permission and checks that viewer, operator and admin get exactly the access they had before FP-19; all existing tests pass unchanged.
- [x] A custom role with `view` and `clusters.change` can scale a cluster but cannot create or delete clusters or read the kubeconfig: the backend answers 403 also to direct API calls, and the UI hides these actions.
- [x] An assignment "operator in `home/team-a`" can change clusters in `team-a` and gets 403 in another namespace, also for the node shell; the wizard offers only `team-a`.
- [x] Changing a role takes effect without signing in again; an assigned role and the built-in roles cannot be deleted; the last user with unlimited `users.manage` cannot be removed or limited.
- [x] Existing users keep their access after the update without manual steps.
- [x] Role and assignment changes appear as `AuditEvent`s.
- [x] A Playwright test covers the custom role case.

Verified on 2026-10-18 with unit, HTTP and Playwright tests and on the local kind cluster (users from before FP-19 keep their access; screenshots of the roles page, the assignment editor and the wizard with limited namespaces). The endpoint matrix test was checked to fail on a deliberate change. Open for later: filtering what users can read by their scope, and group claims of FP-14 (FP19-F-12).

### FP-20: Version maintenance (optional)

**Goal:** every version the app pins lives in one human-readable file, and a report on demand shows which newer versions exist, so the maintainers can update deliberately. No bot opens pull requests: the app has no team that reviews updates daily, and blind provider updates are risky (ADR-0018).

- **FP20-F-01** MUST keep all pinned versions of the app in `versions.yaml` at the repository root: CAPI providers, cert-manager, CAPI Operator, ORC per CAPO minor, the Kubernetes versions per distribution, the charts of the add-on presets, containerd and runc, the Calico manifest (version and SHA-256), and the node shell image. Each entry names its source (GitHub releases, Helm repository, container registry) and may carry a note (verified on, coupled with).
- **FP20-F-02** MUST validate `versions.yaml` with a Zod schema and turn it into a typed TypeScript module in `packages/shared` at build time (`pnpm versions:generate`); the app reads no file at runtime, so an app version stays reproducible. A test fails when the generated module is outdated.
- **FP20-F-03** MUST remove every other copy of these versions from the code, scripts and Helm values; the generated module is their only source. The generated manifests stay byte-identical (existing snapshot tests unchanged).
- **FP20-F-04** MUST check coupled versions with tests: the CAPI core and kubeadm providers share one version, the RKE2 bootstrap and control plane providers share one, the k0smotron providers share one, ORC exists for the CAPO minor version, and every distribution has exactly one default Kubernetes version.
- **FP20-F-05** MUST provide `pnpm versions:report`: Renovate in a pinned container image, `--platform=local`, read-only on the repository, finds newer versions for `versions.yaml` (custom manager in `renovate.json`) and for the GitHub Actions and Docker images of the repository. The script writes `docs/versions-report.md` with the date: "App versions" (from `versions.yaml`, grouped) and a short appendix for Actions and Docker, each with current version, newest version, update type (patch, minor, major) and where to change it (`versions.yaml` path or file). npm packages are not part of the report: `pnpm outdated -r` shows them and `pnpm up` updates all `package.json` files and the lockfile. Run by hand and committed; no scheduled job, no pull requests.
- **FP20-F-06** MUST use the local GitHub CLI login (`gh auth token`) for GitHub release lookups only for the duration of the run, never store it, and note sources that could not be checked without it in the report.
- **FP20-F-07** MUST turn the kubeadm install script into a template file (`kubeadm-install.sh.tmpl`) with placeholders, turned into a TypeScript module at build time and checked by `shellcheck` in CI; the transformation stays pure and the snapshots unchanged.
- **FP20-F-08** MUST document the procedure in `docs/maintenance.md` (when to run the report, how to update a version, what to verify: tests and snapshots for every update; for minor updates of CAPI, providers, CCM and CSI additionally a dry run on kind and a short live test) and link it from the README.

**Acceptance criteria**

- [x] `versions.yaml` holds every pinned version; searching the code, scripts and Helm values finds no second copy.
- [x] Changing a version in `versions.yaml` and running `pnpm versions:generate` changes the app; the tests detect an outdated generated module and broken couplings.
- [x] All snapshot tests pass unchanged after the move.
- [x] `pnpm versions:report` writes `docs/versions-report.md` with the app versions and the Actions/Docker appendix, without changing anything else in the repository.
- [x] The kubeadm install script is a template file and passes `shellcheck` in CI.
- [x] `docs/maintenance.md` exists and the README links to it.

Verified on 2026-10-19: all 36 pinned versions (32 entries) moved to `versions.yaml`, checked to equal the previous values; no snapshot changed (the generated manifests and node scripts are byte-identical). Renovate 44.133.0 finds all entries; the first report showed the RKE2 provider v0.27.0, containerd 2.4.2, alpine 3.24 and all GitHub Actions one or two majors behind. A test that a provider update without re-verified Kubernetes versions fails was checked to fail. Remaining version strings in code are comments naming what an implementation was verified against (see `docs/maintenance.md`).

### FP-22: API tokens for technical users (optional)

**Goal:** CI pipelines, GitOps tools and scripts call the REST API without a browser session. Admins create technical users ("API only") with role assignments (FP-19) and generate tokens for them in the user management (ADR-0017). Tokens for human users may follow later.

- **FP22-F-01** MUST let users with `users.manage` create technical users ("API only"): no password, sign-in refused, marked as technical in the user list; their access comes from role assignments like for every user.
- **FP22-F-02** MUST let users with `users.manage` generate, list and revoke tokens of technical users in the user management; tokens for human users are refused. A token has a name, an optional description, an expiry date (default 90 days, at most 365 days) and shows when it was last used.
- **FP22-F-03** MUST show a token exactly once after generating it. Tokens start with the prefix `capin_` (detectable by secret scanners) and carry 256 bits of randomness; only their SHA-256 hash is stored.
- **FP22-F-04** MUST accept `Authorization: Bearer <token>` on the REST API. A token acts with the role assignments of its technical user, resolved on every request (FP19-F-06); an expired or revoked token, or one of a disabled or deleted user, is refused with 401. Requests with a bearer token use no session cookie and need no CSRF header.
- **FP22-F-05** MUST refuse token requests to endpoints that need `users.manage` (users, roles, tokens), so a token can never extend its own access, and MUST refuse tokens on the node shell WebSocket.
- **FP22-F-06** MUST slow down repeated failed token attempts per client like failed logins (NF-04).
- **FP22-F-07** MUST record the token in the audit log of every mutating request (`actor` is the technical user, `token` the token name) and audit generating and revoking tokens.
- **FP22-F-08** MUST describe the bearer authentication in the OpenAPI document; Swagger UI accepts a token via "Authorize".
- **FP22-F-09** SHOULD update "last used" at most once per hour per token, so API calls do not cause constant writes to the home cluster.

**Acceptance criteria**

- [x] An admin creates a technical user with the role "operator in `home/team-a`", generates a token in the UI and sees it once.
- [x] With the token, `curl -H "Authorization: Bearer …"` reads clusters and changes a cluster in `team-a` without CSRF header and gets 403 in another namespace and on `/api/users`.
- [x] A revoked or expired token, and the token of a disabled technical user, answer 401; the technical user cannot sign in to the UI.
- [x] Tokens are stored only as hashes; the token value appears in no API response except the one after generating, and in no log or audit event.
- [x] Audit events of token requests name the technical user and the token.
- [x] Swagger UI "Authorize" with a token runs a request.
- [x] A Playwright test covers creating the technical user and the token in the UI and using the token.

Verified on 2026-10-19 with unit, HTTP and Playwright tests and with `curl` against the dev backend: reading 200, a change in `team-a` passed the permission check, `team-b` and `/api/users` 403, the token of a deleted user 401; the cluster held only the hash. Failed token attempts are throttled per client, but a valid token always passes (ADR-0017).

### FP-23: OpenAPI description and Swagger UI (optional)

**Goal:** a machine-readable OpenAPI 3.1 description of the REST API and a Swagger UI in the app, so users and scripts can explore and try the API, generated from the same Zod schemas that validate the requests (ADR-0016).

- **FP23-F-01** MUST generate an OpenAPI 3.1 document from the backend's controllers at runtime: paths, methods and parameters from the NestJS route metadata, request bodies and query parameters from the Zod schemas of the validation pipes (no second definition, hard rule 2), JSON Schema output of Zod 4, no new generator dependency.
- **FP23-F-02** MUST describe every operation with a short summary, a tag per domain, the required permission and its scope (FP-19), and the response: a named Zod schema from `packages/shared` for JSON responses, `text/event-stream` for live updates, no body for 204; errors use the common error body.
- **FP23-F-03** MUST describe the authentication: session cookie plus the CSRF header `x-capi-navigator: 1` for mutating requests, and API tokens of technical users (FP-22).
- **FP23-F-04** MUST serve the document at `GET /api/openapi.json` and Swagger UI at `GET /api/docs`, both without sign-in. Swagger UI is shipped with the app (`swagger-ui-dist`, no CDN, no inline scripts, unchanged Content Security Policy). "Try it out" uses the browser's session and adds the CSRF header to mutating requests; permissions, preview and audit apply unchanged.
- **FP23-F-05** MUST commit the generated document as `docs/api/openapi.json` (`pnpm openapi:generate`); a test fails when it is outdated or when an endpoint lacks summary, permission or (for JSON responses) response schema.
- **FP23-F-06** MUST be switchable off with the Helm value `apiDocs.enabled` (environment variable `API_DOCS_ENABLED`, default on); when off, both paths answer 404.
- **FP23-F-07** SHOULD link the API documentation from the user menu of the app.

**Acceptance criteria**

- [x] `/api/openapi.json` is a valid OpenAPI 3.1 document covering every endpoint; a test fails for an endpoint without summary, permission or response schema.
- [x] For a sample endpoint, a test shows that the documented request schema is the one the validation uses.
- [x] `docs/api/openapi.json` is committed and checked to be current.
- [x] `/api/docs` shows Swagger UI without external sources; "Try it out" works with the session for reading and mutating requests, and missing permissions still answer 403.
- [x] Every operation shows its required permission.
- [x] With `apiDocs.enabled=false` both paths answer 404.
- [x] A Playwright test opens Swagger UI and runs `GET /api/auth/me` with "Try it out".

Verified on 2026-10-19 with unit, HTTP and Playwright tests, in `pnpm dev` and in the built container image (document, Swagger UI, CSP unchanged). The image test also showed that `apps/backend/assets` was missing from the published images (Calico manifest of FP-10); fixed separately. Swagger UI sends the CSRF header from the documented parameter; its start script adds it as a fallback.

### FP-14: Sign-in with an OpenID Connect provider (optional)

**Goal:** people sign in to the web UI with the organisation's identity provider (any OpenID Connect provider, e.g. Okta, Auth0, Dex, Keycloak or Rancher). Access comes from the provider's groups, mapped to roles in the app; nobody has to be created in the app first. Local users stay available (break-glass admin, technical users of FP-22).

- **FP14-F-01** MUST support one OpenID Connect provider per installation. Users with `users.manage` configure it in the web UI (ADR-0020): issuer URL (discovery via `/.well-known/openid-configuration`), client ID, client secret, scopes, the name of the groups claim (also URL-like names such as Auth0's namespaced claims), the claim for the display name (default `preferred_username`, then `email`, then `sub`), the label of the sign-in button and a default role. Only the app's public URL is a deployment setting (Helm value `publicUrl`). No provider is hard-coded; anything beyond OpenID Connect Core and Discovery is configuration.
- **FP14-F-02** MUST sign in with the authorization code flow with PKCE, `state` and `nonce`, run by the backend as a confidential client. The backend validates the ID token (signature from the provider's JWKS, issuer, audience, expiry, nonce). Tokens of the provider never reach the browser and are not stored; the app issues its own session cookie (FP1-F-03) as for local users.
- **FP14-F-03** MUST build the redirect URI from the configured public URL (`<publicUrl>/api/auth/oidc/callback`), never from request headers, and refuse to enable OIDC while no public URL is configured.
- **FP14-F-04** MUST let users with `users.manage` map provider groups, and single people of the provider, to role assignments (role plus optional scope of connections and namespaces, as in FP-19), stored as `NavigatorGroup` custom resources in the home cluster. A person is identified by the subject (`sub`) and the issuer it was mapped for, never by a name; mappings of a person do not apply to another issuer. A person's access is the union of the assignments of their groups and of their person mapping, resolved on every request (FP19-F-06): changing or removing a mapping and adding a person mapping apply at once; a new group mapping and a changed group membership apply with the next sign-in. People signed in with OIDC see their subject in the user menu, and it is in the audit event of the sign-in, so admins can map providers without groups (e.g. Rancher with local accounts).
- **FP14-F-05** MUST give a person whose groups have no mapping the configured default role (default `viewer`) with unlimited scope, or refuse the sign-in with an understandable message if no default role is configured.
- **FP14-F-06** MUST keep the session cookie small: it holds the person's subject, display name and only those groups that are mapped in the app, and the same lifetime as local sessions (`SESSION_TTL_HOURS`).
- **FP14-F-07** MUST keep local sign-in available. The sign-in page shows the local form and, when OIDC is configured, a button "Sign in with …" below it. OIDC users and local users are separate; an OIDC user is shown as `<name> (oidc)` in the user menu and in the audit log (with the subject).
- **FP14-F-08** MUST NOT give OIDC users API tokens or a password; their user menu shows their groups instead of "Change password".
- **FP14-F-09** MUST audit successful and failed OIDC sign-ins (without tokens or codes) and every change of group mappings.
- **FP14-F-10** SHOULD sign the person out at the provider too when it offers an `end_session_endpoint`.
- **FP14-F-11** MUST document the setup, including the redirect URI and the groups claim, with examples in this order: Okta and Auth0, then Dex and Keycloak, then Rancher (explaining that Rancher can itself act as an OpenID Connect provider). Examples use placeholder URLs only.
- **FP14-F-12** MUST offer a page "Authentication" under Administration with the settings, the redirect URI to register at the provider, a test that runs the discovery with the entered values and shows what the provider offers (endpoints, scopes, end-session), and a switch to turn OIDC on and off without losing the settings. Saving shows a preview of the change and writes an `AuditEvent`.
- **FP14-F-13** MUST store the settings as a `NavigatorAuthSettings` resource and the client secret in a Secret in the home cluster, and apply changes without a restart on all replicas.
- **FP14-F-14** MUST treat the client secret as write-only: no API response, log or audit event contains it; the page shows only whether one is set and can replace it.
- **FP14-F-15** MUST list the recent OpenID Connect sign-ins of the configured provider for users with `users.manage` (name, subject, last sign-in, outcome and where the person's access comes from: group, person mapping, default role or none), taken from the audit log, with an action that opens the person mapping prefilled. The audit event of a sign-in records the issuer.

**Acceptance criteria**

- [x] With Dex, a person in a group mapped to "operator in `home/team-a`" signs in with the button, changes a cluster in `team-a` and gets 403 in `team-b`; nobody was created in the app beforehand.
- [x] A person without a mapped group gets the default role; with no default role the sign-in is refused with a message.
- [x] Removing a group mapping takes effect on the next request; local sign-in keeps working with OIDC enabled.
- [x] Wrong issuer, wrong audience, an expired ID token, a wrong `nonce` or `state` and a replayed callback are refused (tests against a test provider).
- [x] No provider token or authorization code appears in API responses, logs, the audit log or the browser.
- [x] The setup guide covers Okta, Auth0, Dex, Keycloak and Rancher, in this order.
- [x] A Playwright test signs in through a test provider.
- [x] A person without groups (Dex user carol) gets a person mapping as operator and has that access on the next request; the mapping does not apply after switching to another issuer.
- [x] An admin maps a person from the list of recent sign-ins without typing the subject; sign-ins of another provider are not listed.
- [x] An admin configures Dex on the Authentication page, runs the test, saves, and the sign-in button appears without a restart; switching OIDC off hides it again.
- [x] The client secret appears in no API response, log or audit event.

Verified on 2026-10-20 with HTTP tests against an in-process test provider (all failure cases), a Playwright test against Dex v2.46 in kind (`pnpm dex:up`) and live checks: an OIDC operator of `team-a` passed the permission check in `team-a` and got 403 in `team-b` and on `/api/users`. The tests showed that `openid-client` accepts ID tokens with a foreign signature from the token endpoint unless `enableNonRepudiationChecks` is set; it is set (ADR-0019). The settings moved to the web UI the same day (ADR-0020): `pnpm dex:up` configured a running backend without restart, and a Playwright test saves, switches off and on again on the Authentication page. Person mappings followed for providers without groups: tested in HTTP tests (issuer binding, immediate effect), in Playwright (Dex user carol mapped in the UI) and by hand with Rancher local accounts.

### FP-25: Google Cloud as third infrastructure provider (optional)

**Goal:** workload clusters on Google Cloud (Compute Engine) with the Cluster API provider for GCP (CAPG), for RKE2, k0s and kubeadm on stock images, managed like those on OpenStack and AWS. Before GCP, the forms of the UI become plugin-driven, so a further provider needs no provider checks in the frontend.

Order of work: credentials first (so real credentials can be stored early), then the UI rework, then the transformation, CCM and CSI, live tests.

- **FP25-F-01** MUST add CAPG to the provider catalog (`versions.yaml`, verified version), installable and upgradable on the Providers page like CAPO and CAPA.
- **FP25-F-02** MUST offer a credential type "Google Cloud": a service account key (JSON) is uploaded and stored once as a Secret with the key `credentials` in the CAPG namespace; clusters reference it with `GCPCluster.spec.credentialsRef`. The allowed namespaces work as for OpenStack and AWS. The key never reaches the browser, logs or audit events (hard rule 8).
- **FP25-F-03** MUST test a Google Cloud credential without new dependencies: an access token from the key (JWT signed with `node:crypto`), the project, whether the Compute Engine API is enabled, and the permissions CAPG needs (`testIamPermissions`); missing permissions are named with a hint.
- **FP25-F-04** MUST provide lookups for the wizard: regions, zones, machine types (vCPUs, memory), networks and images from public image families (e.g. Ubuntu, Debian, Rocky Linux).
- **FP25-F-05** MUST make the provider-specific forms plugin-driven before GCP is added: each infrastructure plugin describes its fields (type, lookup, help text with default, the CAPI resource and field for learn mode, POS-04) for the wizard, machine groups, bastion, credentials, cluster details and day 2; the frontend renders them and contains no checks for a specific provider. Forms and behaviour for OpenStack and AWS stay unchanged.
- **FP25-F-06** MUST generate `GCPCluster` and `GCPMachineTemplate` (field names verified against the pinned CAPG release): network, firewall rules derived from the distribution's `FlavorNetwork` (ADR-0012), the API load balancer, image or image family, machine type and boot disk, labels, `credentialsRef`; with snapshot tests for RKE2, k0s and kubeadm, standard and all-in-one.
- **FP25-F-07** MUST set provider ID and node name from cloud-init instance data in the form the GCP cloud controller manager expects (`gce://<project>/<zone>/<instance>`, ADR-0004), verified live.
- **FP25-F-08** MUST roll out the GCP cloud controller manager (kubernetes/cloud-provider-gcp) and the Compute Engine persistent disk CSI driver (kubernetes-sigs/gcp-compute-persistent-disk-csi-driver) as presets. Neither project publishes a Helm chart, so the manifests are pinned with a checksum and applied with a ClusterResourceSet, as for Calico (FP-10); versions in `versions.yaml`, decision in an ADR.
- **FP25-F-09** SHOULD support the bastion host where CAPG offers one, otherwise document the alternative (e.g. SSH through Identity-Aware Proxy).
- **FP25-F-10** MUST document the Google Cloud setup (project, Compute Engine API, service account and its roles, key, quota, the organisation policy that may block key creation) and list Google Cloud in the README, the architecture overview and the UI tour.

**Acceptance criteria**

- [x] An admin installs CAPG, stores a service account key and the test shows project, Compute Engine API and permissions; the key appears in no API response, log or audit event.
- [x] The wizard offers regions, zones, machine types and images from the project.
- [x] The frontend has no provider-specific checks (checked by a test); the existing OpenStack and AWS tests pass unchanged.
- [x] A cluster with RKE2, one with k0s and one with kubeadm come up on Google Cloud with CCM and CSI: a LoadBalancer service gets an address and a PVC is bound.
- [x] Upgrade, rebuild of a worker pool and deletion work; deletion leaves no resources in the project.
- [x] Snapshot tests cover all three distributions on GCP.

### FP-26: All-in-one clusters with three or five nodes (optional)

**Goal:** small highly available clusters without separate workers: the control plane nodes run the workloads too, with 1, 3 or 5 nodes for the etcd quorum.

- **FP26-F-01** MUST offer 1, 3 or 5 nodes for the all-in-one topology in the wizard; all nodes are control plane nodes without the control plane taint.
- **FP26-F-02** MUST allow scaling the control plane of an all-in-one cluster between 1, 3 and 5 nodes as a day-2 change with preview, as for standard clusters (FP-7).
- **FP26-F-03** MUST keep the rules of the providers and distributions: several nodes need the API load balancer (OpenStack); changes that k0smotron cannot apply safely stay blocked with their reason (ADR-0013), and scaling down is refused where it would remove etcd members faster than the distribution keeps quorum.
- **FP26-F-04** SHOULD point out in the preview that all nodes carry workloads and etcd, so larger machines and SSD disks are advisable.

**Acceptance criteria**

- [x] The wizard creates an all-in-one cluster with three nodes; workloads are scheduled on all three.
- [x] An all-in-one cluster is scaled from one to three nodes and back in the app, with preview.
- [x] Snapshot tests cover all-in-one with three nodes for RKE2, k0s and kubeadm.

### FP-30: Manifest add-ons (optional)

**Goal:** besides Helm charts, users keep plain Kubernetes manifests in the app – typically the objects that complete an installed chart, such as a cert-manager `ClusterIssuer` or a Gateway API `Gateway` – and assign them to clusters by label. They are rolled out through CAAPH with a small generic chart of the project, so assignment, status and removal work like Helm add-ons (FP-8) and everything stays upstream (ADR-0024).

**Chart and source**

- **FP30-F-01** MUST provide a generic chart `capi-navigator-manifests` in the repository that renders the manifests passed in its values unchanged; the release workflow publishes it with every app release as OCI artifact next to the app chart (`oci://ghcr.io/<owner>/charts/capi-navigator-manifests`), with the app version as chart version.
- **FP30-F-02** MUST use that chart source by default and let admins override it per management cluster connection (e.g. a mirror in an internal registry, with the credentials and CA options of FP-8); the app shows the `helm pull` and `helm push` commands for mirroring the matching version.
- **FP30-F-03** SHOULD check that the chart version belonging to the app exists at the configured source and otherwise show a clear hint, instead of failing releases in the clusters.

**Manifest add-ons**

- **FP30-F-04** MUST let users create, edit and delete manifest add-ons: name, manifests (multi-document YAML in Monaco), release namespace, cluster selector and reconcile strategy, as for Helm add-ons (FP8-F-05 to FP8-F-09). Each manifest add-on becomes one `HelmChartProxy` for the generic chart; one Helm release per matching cluster.
- **FP30-F-05** MUST validate the manifests before saving: valid YAML, every document a Kubernetes object with `apiVersion`, `kind` and `metadata.name`, and no object listed twice.
- **FP30-F-06** MUST refuse objects of kind `Secret`, with a hint (e.g. External Secrets or `kubectl`): their content would be stored in plain text in the `HelmChartProxy` (hard rule 8). Support for secrets may follow.
- **FP30-F-07** MUST support CAAPH's values templating inside the manifests (e.g. `{{ .Cluster.metadata.name }}` in a host name) and show an example; MUST offer examples for a `ClusterIssuer` and a `Gateway`.
- **FP30-F-08** SHOULD warn when an object of the add-on is also part of another manifest add-on whose selector matches the same clusters, since Helm refuses the second release.
- **FP30-F-09** MUST show the generated `HelmChartProxy` and the objects as a preview before applying (hard rule 6), list status per cluster like Helm add-ons (FP8-F-11, FP8-F-12) and warn before deletion that the objects are removed from all matching clusters.
- **FP30-F-10** MUST use the permissions and audit of Helm add-ons (`addons.manage`, scoped by connection and namespace): whoever may roll out manifests is close to cluster-admin on the matching clusters.

**Acceptance criteria**

- [x] After cert-manager is rolled out as Helm add-on, a manifest add-on with a `ClusterIssuer` is assigned to a labelled cluster and the issuer is ready there; removing the label removes the issuer. (Verified live on 2026-10-22, kubeadm on OpenStack.)
- [x] A manifest with `{{ .Cluster.metadata.name }}` renders the cluster's name in two clusters. (Verified live on 2026-10-22: kubeadm on OpenStack and RKE2 on AWS; CAAPH retried until cert-manager brought the CRDs.)
- [x] Manifests with a `Secret` or with an object listed twice are refused before saving.
- [x] With the chart source of a connection pointed to a mirror, releases are installed from the mirror; a missing chart version is reported in the app. (Verified live on 2026-10-22 with an HTTP repository as mirror, see the chart README.)
- [x] The chart is published with a release and installable with `helm install` from ghcr.io. (Since v0.9.0.)

### FP-31: Proxmox VE as infrastructure provider (optional)

**Goal:** workload clusters on Proxmox VE with the Cluster API provider [CAPMOX](https://github.com/ionos-cloud/cluster-api-provider-proxmox) (IONOS, Apache-2.0), for on-premises and homelab environments, managed like those on the clouds. Proxmox has no load balancer, no flavors and no address management of its own; the app adds them in a way that stays upstream: kube-vip for the API endpoint, sizes kept per credential, node addresses from the in-cluster IPAM provider (ADR-0027).

Order of work: provider catalog and credentials, then the transformation with kube-vip for RKE2 (priority) and k0s, then CCM and CSI, live tests, kubeadm last.

Spike findings (2026-10-23, RKE2 and k0s all-in-one on Proxmox VE 9.2, CAPI v1.14.3), which these requirements build on:

- CAPMOX v0.9.1 (API `v1alpha2`, contract v1beta2) and the in-cluster IPAM provider v1.1.1 run with the app's CAPI version, installed through the CAPI Operator. CAPMOX skips TLS verification by default; one root CA for the manager (`--proxmox-root-cert-file`, `PROXMOX_INSECURE=false`, volume added by a JSON patch).
- CAPMOX creates the `InClusterIPPool` from `ProxmoxCluster.spec.ipv4Config` itself; `vmIDRange` keeps its VMs in a range of their own; the bootstrap data comes as a NoCloud ISO.
- Templates must not have a Proxmox cloud-init drive (cloud-init read it instead of CAPMOX's ISO: no static IP, no bootstrap).
- CAPMOX's scheduler counts the configured memory of all VMs of a node, stopped ones included (`schedulerHints.memoryAdjustment`, 0 disables the check); a failed placement is terminal for that machine. In the live test the check refused VMs on a host with 20 GiB free memory because of stopped VMs, so the app turns it off by default.
- CAPMOX makes the credentials Secret owned by the `ProxmoxCluster`; deleting the only cluster that references it deletes the Secret.
- kube-vip v1.3.1 in ARP mode as DaemonSet held the VIP and detected the interface itself. k0s advertises the VIP for the `kubernetes` Service, so there it must use the node's admin kubeconfig (`/var/lib/k0s/pki/admin.conf`), otherwise it can never reach the API. On RKE2 in-cluster credentials (as the kube-vip docs show for DaemonSets) worked in the spike, but the first live rollout (step 7) showed they must not be used: kube-vip in ARP mode does not check the API server on the leader (kube-vip issues #800, #1787), so the old leader kept renewing its lease through the `kubernetes` Service after its own API server had stopped, held the VIP for a dead endpoint and blocked the rollout. As a workaround kube-vip always uses the node's admin kubeconfig through localhost (RKE2: `/etc/rancher/rke2/rke2.yaml`), so a node without a local API server loses the lease (ADR-0027).
- `providerID` `proxmox://<SystemUUID>` (cloud-init `instance_id`) matches the machine; k0smotron sets it itself. qemu-guest-agent installed on first boot is enough.
- Scaling down an RKE2 worker pool never finished draining: the Calico operator RKE2 ships (`tigera-operator`) tolerates every taint, the cordon taint included, so each evicted replica was scheduled back onto the node being drained. This applies to RKE2 on every provider; the RKE2 flavor therefore adds a `MachineDrainRule` per cluster that skips this pod (it moves once the machine is gone, Calico itself runs as a DaemonSet); it is removed with the cluster.
- The Proxmox CCM takes node addresses from the kubelet (`--node-ip`, annotation `alpha.kubernetes.io/provided-node-ip`, network mode `default`). RKE2 sets `--node-ip` itself; k0s does not, and from Kubernetes 1.36 its kubelets with an external cloud provider reported no address at all (konnectivity agents fail with "host IP unknown"). The infrastructure plugin therefore provides a shell command for the node address (source address towards the gateway) that k0s passes as `--node-ip`. The CCM's guest agent mode (`qemu`) is no alternative: it also reports the VIP and CNI addresses, and its exclusions did not take effect in v0.16.1 (live test step 7).
- Live tests (2026-10-23/24, steps 7 and 8): RKE2 all-in-one, k0s standard and kubeadm all-in-one and 1+1 with the [Proxmox CCM](https://github.com/sergelogvinov/proxmox-cloud-controller-manager) (`features.provider: capmox`) and the [Proxmox CSI plugin](https://github.com/sergelogvinov/proxmox-csi-plugin): region and zone labels set, PVCs bound and their data kept across node replacements, upgrade, rebuild with VIP failover in 13–25 s, scale up and down, deletion without VMs, disks, ISOs or IP addresses left. A user-built RKE2 cluster with three control plane nodes and two workers came up after the memory check was turned off. Volumes on local storage stay on their Proxmox node; shared storage such as Ceph or NFS can move. kubeadm's first node uses `super-admin.conf` for kube-vip during `kubeadm init` only and switches back to `admin.conf` afterwards.

Requirements:

- **FP31-F-01** MUST add CAPMOX and the in-cluster IPAM provider to the provider catalog (`versions.yaml`, verified versions) and install them through the CAPI Operator with TLS verification against the CAs of the stored Proxmox credentials; the operator part learns the `IPAMProvider` kind.
- **FP31-F-02** MUST offer a credential type "Proxmox VE": API URL, API token ID and secret, optional CA certificate (PEM), stored as a Secret; never in API responses, logs or audit events.
- **FP31-F-03** MUST test a Proxmox credential: version, reachability with TLS verification, and the token's effective privileges against those CAPMOX, the CCM and the CSI driver need (`/access/permissions`), naming missing ones.
- **FP31-F-04** MUST keep machine sizes per Proxmox credential (name, vCPUs, memory), editable by admins, with four defaults (2 vCPU/4 GiB, 4/8, 8/16, 8/32); the wizard offers them as machine sizes.
- **FP31-F-05** MUST provide lookups for the wizard: nodes, templates (with a warning when a template has a cloud-init drive or no QEMU guest agent enabled), bridges and storages with content type. Since 2026-11-04 the template list also names each template's boot disk, which the wizard takes, and the preview refuses a boot disk the template lacks for new clusters (CAPMOX grows only that disk; found in the UX review: a `virtio0` template with the default `scsi0` kept its 8 GB root disk) and warns for existing ones.
- **FP31-F-06** MUST generate `ProxmoxCluster` and `ProxmoxMachineTemplate` (field names verified against the pinned CAPMOX release): template, source and allowed nodes, storage, boot disk size, bridge, VM ID range, memory scheduling (`memoryAdjustment`, default 0 = off), node IP range per cluster with prefix, gateway and DNS servers, and the control plane endpoint.
- **FP31-F-07** MUST provide the API endpoint as a virtual IP held by kube-vip (ARP, control plane only), rendered by one pure function and delivered per distribution: RKE2 through its manifests, k0s through its manifest deployer, kubeadm as static pod, always with the node's admin kubeconfig through localhost (never in-cluster credentials, so the VIP leaves a node whose API server stops). The infrastructure plugin declares that the distribution provides the endpoint (no `apiLoadBalancer`); no distribution-specific code in generic modules.
- **FP31-F-08** MUST refuse in the preview a VIP inside the node range or outside its subnet, and a node range or VIP that overlaps those of another Proxmox cluster of the management cluster.
- **FP31-F-09** MUST give every cluster its own copy of the credentials Secret (CAPMOX owns and deletes it with the cluster); the stored credential is never referenced directly.
- **FP31-F-10** MUST set the provider ID and install qemu-guest-agent on first boot through the plugin hooks (`nodeIdentity`, `nodePreparation`), so stock cloud images without a cloud-init drive work as templates.
- **FP31-F-11** MUST roll out the Proxmox CCM (`features.provider: capmox`) and the Proxmox CSI plugin as presets, with their Proxmox credentials delivered into the workload cluster as a Secret by ClusterResourceSet (as ADR-0004), never in Helm values; the CSI StorageClass uses the storage chosen in the wizard.
- **FP31-F-12** MUST support RKE2 and k0s in both topologies; kubeadm SHOULD follow with the static pod variant.
- **FP31-F-13** MUST document the Proxmox setup (token and privileges, template without cloud-init drive, guest agent, IP range and VIP, memory scheduling, CA) and list Proxmox VE in the README, the architecture overview and the provider tables.

**Acceptance criteria**

- [x] An admin installs CAPMOX and the IPAM provider, stores a Proxmox credential with CA and the test shows version and privileges; the token appears in no API response, log or audit event.
- [x] The wizard offers nodes, templates (with the cloud-init drive warning), bridges, storages and the sizes of the credential.
- [x] A cluster with RKE2 and one with k0s come up on Proxmox VE with CCM and CSI: the API answers on the VIP, nodes carry region and zone labels, and a PVC is bound.
- [x] Overlapping node ranges or VIPs are refused in the preview.
- [x] Scaling, upgrade, rebuild of a pool and deletion work; deletion leaves no VMs, ISOs or IP addresses behind, and the stored credential survives.
- [x] Snapshot tests cover RKE2, k0s and kubeadm on Proxmox VE in both topologies.

### FP-32: Services of type LoadBalancer on Proxmox VE with kube-vip (optional)

**Goal:** Services of type `LoadBalancer` get an address on Proxmox VE, which has no load balancer, so workloads are reachable as on the clouds. An optional range "LoadBalancer addresses" next to the node addresses and the VIP; [kube-vip](https://kube-vip.io) announces the Services by ARP and [kube-vip-cloud-provider](https://github.com/kube-vip/kube-vip-cloud-provider) hands out the addresses from that range. Per address the traffic goes through one node (no load distribution, as with MetalLB in L2 mode). MetalLB was not chosen: it would add a second ARP component next to the kube-vip of the API endpoint.

Spike findings (2026-10-24, RKE2 with one control plane node and one worker on Proxmox VE 9.2):

- A second kube-vip DaemonSet on all nodes for Services only (`cp_enable=false`, `svc_enable=true`, `svc_election=true`, in-cluster credentials with the RBAC of kube-vip's docs, metrics on another port than the control plane instance, both host network) runs next to the control plane instance without conflict; workers hold Service addresses themselves.
- [kube-vip-cloud-provider](https://github.com/kube-vip/kube-vip-cloud-provider) v0.0.13 hands out addresses from the ConfigMap `kube-system/kubevip` (`range-global`) in order and sets `kube-vip.io/loadbalancerIPs`; when the range is used up, the Service stays pending with the event "no addresses available". The Proxmox CCM runs no service controller (`enabledControllers`: `cloud-node`, `cloud-node-lifecycle`), so the two do not compete.
- Failover: after the holding worker was powered off, the control plane node took the lease after about 15 s and the Service answered steadily again after 29 s (one backend on each node). kube-vip withdraws an address while its Service has no ready endpoints, so a Service whose pods all ran on the failed node stays unreachable until they are rescheduled (pod eviction after about 5 minutes).

Verified for the delivery (2026-10-24):

- Both components have charts in the kube-vip Helm repository (`https://kube-vip.github.io/helm-charts`): `kube-vip` 0.11.1 (a DaemonSet driven by `env`, so the services-only setting of the spike is a values change; the image tag is set to the kube-vip version the API endpoint uses) and `kube-vip-cloud-provider` 0.2.10 (Deployment, RBAC identical to the upstream manifest of v0.0.13, the range in `cm.data`). Rendered with the planned values, both match the manifests of the spike.
- kube-vip-cloud-provider reads its ConfigMap on every sync of a Service, so a changed range applies without a restart; ranges are always `start-end` (a single address is written as `a-a`).
- CAAPH v0.6.4 reconciles a `HelmChartProxy` on every change of a selected `Cluster` and renders its `valuesTemplate` again, so a changed range becomes a Helm upgrade; a cluster that is no longer selected gets its release uninstalled.
- Delivery by ClusterResourceSet was rejected for the same reasons as in ADR-0024: it never removes objects from a workload cluster and has no status, so a range could never be removed (ADR-0028).
- Live test (2026-10-24, RKE2 with one control plane node and one worker on Proxmox VE 9.2, range of two addresses): both presets came up with the cluster and the range arrived in the cloud provider's ConfigMap; two Services got the two addresses and answered, a third stayed pending with "no addresses available". Adding a second range previewed as an update of the `Cluster` and the `ProxmoxCluster` only, CAAPH upgraded the cloud provider release, the third Service got an address after about two minutes (the service controller's retry backoff), no machine was replaced, and a reapply found no drift. Removing part of the ranges, a range overlapping the node addresses and a new cluster overlapping the range were refused. Removing all ranges uninstalled both releases; the Services keep their address in their status (nothing clears it), it stopped answering within a minute (ARP caches). Adding the range again reinstalled both and the Services answered on their old addresses at once. Deletion left no VM, ISO or IPAM object.

Requirements:

- **FP32-F-01** MUST offer an optional field "LoadBalancer addresses" for Proxmox VE clusters (addresses, ranges `a-b` or networks, as the node addresses); without it nothing is rolled out.
- **FP32-F-02** MUST refuse in the preview LoadBalancer addresses outside the node network, overlapping the node addresses, the gateway or the VIP, and overlapping the node addresses, VIP or LoadBalancer addresses of another Proxmox cluster of the management cluster (extends FP31-F-08).
- **FP32-F-03** MUST roll out kube-vip for Services (all nodes, ARP, `svc_election`, in-cluster credentials, metrics on a port other than the API endpoint instance) and kube-vip-cloud-provider as CAAPH presets selected by a cluster label, with chart versions and images pinned in `versions.yaml`; the same for RKE2, k0s and kubeadm, without distribution-specific code.
- **FP32-F-04** MUST pass the cluster's range to the cloud provider preset from the infrastructure cluster (annotation read by the `valuesTemplate`), so one preset per namespace serves all clusters.
- **FP32-F-05** MUST declare the field as day-2 setting (FP-33): ranges can be added; removing some of them is refused (Services may hold those addresses); removing all of them switches the feature off, which uninstalls both presets, with a note that Services of type `LoadBalancer` lose their addresses.
- **FP32-F-06** MUST show the range in the infrastructure facts of the cluster and document the feature (range, one node per address, failover times, pods on surviving nodes) in the Proxmox guide.

**Acceptance criteria**

- [x] An RKE2 cluster on Proxmox VE with a LoadBalancer range: a Service of type `LoadBalancer` gets the first address of the range and answers on it.
- [x] A range added on the running cluster is used by the next Service once the first range is used up; no machine is replaced.
- [x] Overlapping ranges (own node addresses, VIP, another cluster) are refused in the preview; removing part of the ranges is refused.
- [x] Removing the range uninstalls both presets from the workload cluster.
- [x] Snapshot tests cover RKE2, k0s and kubeadm on Proxmox VE with a range; clusters without a range are unchanged.

### FP-33: Day-2 changes of infrastructure settings (optional)

**Goal:** settings of the infrastructure cluster that the provider lets change after creation can be changed in the app like every other day-2 change, so nobody has to patch them with `kubectl` (which shows as drift and is set back by the next reapply). Follow-up to FP-31, where Proxmox's memory scheduling had to be patched by hand.

Verified (2026-10-24) against the pinned releases:

- CAPMOX v0.9.1: the `ProxmoxCluster` update webhook only validates the control plane endpoint; CAPMOX reads `schedulerHints` and `allowedNodes` when it places a VM, writes `dnsServers` into the network configuration of new VMs, and updates its `InClusterIPPool` from `ipv4Config`. The in-cluster IPAM provider v1.1.1 refuses a pool update that drops addresses in use; CAPMOX would retry it forever.
- CAPO v0.15.0: of the fields the app sets, only `managedSubnets[].dnsNameservers` may change; CAPO then updates the Neutron subnet.
- CAPA and CAPG: none of the fields the app sets is useful to change; their forms declare none.
- Live test (2026-10-24, RKE2 all-in-one on Proxmox VE 9.2): memory scheduling 0 → 150 and a node address added in one change; the preview showed only the `Cluster` and the `ProxmoxCluster`, no rollout; CAPMOX extended the `InClusterIPPool` to three addresses, the machine stayed, a reapply found no drift; removing an address and changing the VIP were refused. Deletion left no VM, ISO or IPAM object (the address claim is released after CAPMOX's 60 s reuse grace period).

Requirements:

- **FP33-F-01** MUST let each infrastructure plugin declare per form field whether it may change after creation (`day2`), with a note on what the change does; only fields whose change the pinned provider release accepts and acts on are declared. Generic modules contain no provider checks.
- **FP33-F-02** MUST refuse values the provider would accept but cannot apply, through a check the plugin gives with the field (Proxmox: node addresses can only be added).
- **FP33-F-03** MUST apply the change through the day-2 flow of FP-7: stored spec first, preview with diff and drift, server-side apply of the touched objects, audit event, permission `clusters.change`; the validation and address checks of the wizard (FP31-F-08) apply as well.
- **FP33-F-04** MUST show the declared fields with their current values in the cluster's configuration tab (operators, as in FP-7) and open a form with exactly these fields; providers without such fields show nothing.
- **FP33-F-05** MUST declare memory scheduling, allowed nodes, DNS servers and node addresses for Proxmox VE, and the DNS servers for OpenStack.
- **FP33-F-06** MUST name in the maintenance checklist that the declared fields are verified again with every update of an infrastructure provider.

**Acceptance criteria**

- [x] Changing Proxmox memory scheduling on a running cluster updates only the `ProxmoxCluster` (and the stored spec); no machine is replaced.
- [x] Added node addresses appear in the cluster's `InClusterIPPool`; removing an address is refused in the preview.
- [x] A field the plugin does not declare is refused by the API.
- [x] The OpenStack DNS change previews as an update of the `OpenStackCluster` only (tested without a live cloud).
- [x] A viewer gets no form (the configuration tab is for operators, as in FP-7) and the API refuses the change.

### UX: UI and UX improvements (recurring)

**Goal:** a place to collect improvements of the web interface as they come up, without interrupting the current feature pack. The list is reviewed before every release that raises the minor or major version (in `0.x`: every minor release): items are done, postponed or dropped, and done items are ticked with the release they shipped in. Items keep their ID; new ones are appended.

- **UX-01** (done in 0.10.0) Credentials page: the "Add …" buttons (one per provider) wrap badly next to the page title once there are four providers. One "Add credential" button with a menu of the providers, as for "New add-on" (FP-30).
- **UX-02** (done in 0.10.0) Overview of a management cluster on the home page: next to the providers, one row per workload cluster with its infrastructure (provider, name, state), its control plane nodes and its worker nodes (per pool) as small boxes with their state, so the shape of every cluster is visible at a glance; a click leads to the cluster or machine.
- **UX-03** (done in 0.11.0) Machines tab: the internal address of every machine as a column, from `Machine.status.addresses` (the infrastructure provider fills them). The app gives nodes no public addresses on purpose (outbound through NAT, inbound through load balancers; per-node floating or elastic IPs were rejected, FP-28), so only internal addresses are shown.
- **UX-04** (done in 0.11.0) Home page: the nodes of each workload cluster (UX-02) sit in the provider graph next to their cluster, linked to it, instead of in a card of their own below.
- **UX-05** (done in 0.13.0) Air-gapped clusters (FP-29) are recognizable only by the "Registry contents" button on the cluster page. An "Air-gapped" tag next to the cluster's name in the cluster list, on the home page and on the cluster page, with the internal registry as tooltip.
- **UX-06** (done in 0.13.0) Forms look overloaded: every field carries a permanent hint (help text, default, CAPI field) of one to five lines below it. The help text moves behind an info icon in the field or next to its label, shown on hover, focus or click; section explanations move next to their heading. Hints that describe a condition (alerts) stay visible.
- **UX-07** (done in 0.13.0) Vertical spacing of forms is uneven: hints of different length shift fields in a row, and every dialog has its own margins. Fields reserve no space below unless they show an error, and stacked fields are evenly spaced (one rule for all forms).
- **UX-08** (done in 0.14.0) The cluster list and the cluster page do not show where a cluster runs (which OpenStack cloud, Proxmox VE, region of a public cloud). Both name the credentials entry and the region or node: OpenStack the region of the credential, AWS and Google Cloud the region (and project) of the spec, Proxmox VE the node; the list search finds them.
- **UX-09** (done in 0.16.0) Dashboard (FP-18): exposed services and ingresses are two separate lists, without telling whether anything answers behind them. One services overview in the style of the workloads: per service its routes (Ingress hosts and paths, HTTPRoutes, TLS), the external address and ports, the ready pods behind the selector and the workloads owning them; services without ready pods first, "Only exposed" filters LoadBalancer, NodePort and routed services, and routes to a missing service show as an error. Endpoints come from the pods already read, so no further API is needed.
- **UX-10** (done, user request 2026-11-04) Cluster list and cluster page: hosts and tenants of hosted control planes (FP-24) look like any other cluster. A chip next to the name, like the air-gapped chip: "HCP host" for hosts, "HCP · <host>" for tenants, with a tooltip.
- **UX-11** (done, review 2026-11-04) Logs dialog (FP18-F-07): the labels of the fields in the first row (pod, container, lines) are cut off at the top.
- **UX-12** (done, review 2026-11-04) Overview of a tenant (FP-24): the infrastructure table lists size, image and root disk for the control plane, which has no machines; it says that the control plane runs as pods in the host. Long kinds such as `K0smotronControlPlane` wrap between their words instead of being cut off in the status cards.
- **UX-13** (done, review 2026-11-04) Cluster list: with long generated names and labels (e.g. from a service broker) the list is wider than the page and status and age are cut off. The namespace goes below the name and the distribution below the version; location, labels (two, the rest behind "+n" with a tooltip) and node counts stay on one line.
- **UX-14** (done, review 2026-11-04) Wizard, air-gapped (FP-29): the public DNS default is only flagged in the preview. The DNS field warns at once.
- **UX-15** (done, review 2026-11-04) Blueprint list (FP-34): name and display name are shown twice when they are the same.
- **UX-16** (done, user request 2026-11-25) Wizard: the image of the cluster (Infrastructure) and "Image for this group" (Topology) looked like the same input twice, and the exception came before the default. Image, and what its list depends on (region on AWS and Google Cloud, boot disk on Proxmox VE), are now asked for at the top of Topology as "All nodes"; the groups have "Other image (optional)".
- **UX-17** (done, user request 2026-11-25) Home page: the graph shows the managed namespaces (FP-36) next to the nodes of each cluster, one card per cluster with up to three names and the number; a name leads to the cluster's namespaces. The column appears only when there are any.
- **UX-18** (done, user request 2026-11-25) Managed namespaces: the role "Edit" of an account looked like a button. The accounts have column headings, the roles read "edit (read and write)" and "view (read only)".
- **UX-19** (done, user request 2026-11-26) Node customization (wizard and configuration tab): file contents and the commands before and after the installation are edited in the code editor of the add-on values, highlighted by file name (YAML, shell, INI) and as shell. Highlighting only; the content is not checked.

**Review log**

| Release | Done | Postponed |
| --- | --- | --- |
| 0.10.0 | UX-01, UX-02 | – |
| 0.11.0 | UX-03, UX-04 | – |
| 0.12.0 | – | UX-05 |
| 0.13.0 | UX-05, UX-06, UX-07 | – |
| 0.14.0 | UX-08 | – |
| 0.15.0 | – (no open items; row added with 0.16.0) | – |
| 0.16.0 | UX-09 | – |
| 0.17.0 | UX-10 to UX-15 | – |
| 0.21.0 | UX-16 to UX-18 | – |

### FP-29: Air-gapped workload clusters (optional)

**Goal:** workload clusters in networks without internet access. The app and the management cluster reach the internet through an HTTP(S) proxy (part A); the nodes of the workload clusters reach no internet at all and get everything from an internal OCI registry (part B). Running the registry and mirroring into it is not the app's task; the app names what has to be mirrored. Both parts are delivered (part B: ADR-0030); NTP servers for air-gapped nodes (FP29-F-18) are postponed.

Agreed scope (2026-10-26; replaces the artifact bundles of the earlier outlook):

- One internal OCI registry the nodes reach, at first without authentication. Images come through the registry mirror configuration of the container runtime, so image names stay unchanged and users' own workloads use the same registry.
- The RKE2 and k0s binaries are OCI artifacts in the same registry (`oras push`); no second store such as an HTTP server or S3. kubeadm was left out at first (it installs from packages); since 2026-10-30 it runs air-gapped on Cluster API images that contain everything (ADR-0032).
- Helm charts need no mirror: CAAPH runs in the management cluster and reaches the repositories through the proxy.
- Internal DNS and NTP servers exist; Proxmox VE templates contain `qemu-guest-agent`.

Findings for part A (2026-10-26 and 2026-10-27, kind and a single-node k3s as home and management cluster, behind a proxy that inspects TLS):

- The backend (Node.js 24 and 26) honours `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` only with `NODE_USE_ENV_PROXY=1`; a proxy that inspects TLS needs its CA in `NODE_EXTRA_CA_CERTS`. `NO_PROXY` takes host names, `.domain` suffixes, single IPs and IP ranges `a-b`, no CIDRs; the ranges work for `https.request` (Helm repositories, OCI registries, the OpenStack and Proxmox VE clients), not for `fetch` (GitHub releases, the ORC manifest, Google Cloud, the OpenID Connect provider), where only exact hosts and IPs match. The Kubernetes client uses its own agent and never goes through the proxy. The AWS SDK ignores the proxy variables (not tested further; AWS is no target of air-gapped setups, though nodes without internet were tested on AWS, see below).
- The CAPI Operator chart (v0.30.0) takes the proxy through `env.manager` and the CA through `volumes` and `volumeMounts.manager`; both lists replace the chart's defaults, so the volume of the webhook certificate (Secret `capi-operator-webhook-service-cert`) must be repeated. With it, the operator fetched the components of all thirteen catalog providers through the proxy.
- The provider controllers (Go) read the same variables; their `NO_PROXY` takes CIDRs, no ranges. client-go sends its own calls to the API server through the proxy unless the ClusterIP of `default/kubernetes` is in `NO_PROXY`. `SSL_CERT_DIR` adds a mounted CA to the system trust store (checked with the distroless image of CAAPH v0.6.4); `SSL_CERT_FILE` replaces the store.
- The CAPI Operator merges `spec.deployment.containers[].env` into the environment of the provider's components and applies `spec.patches` with a target of kind `Deployment` without a name; every catalog provider has one Deployment with the manager as first container.
- CAAPH installed a chart from an HTTP repository and one from an OCI registry (ghcr.io) through the proxy; without the CA both failed with an x509 error, with the CA in `SSL_CERT_DIR` and a host in `NO_PROXY` the direct download with a public certificate still worked.

Findings for part B (2026-10-26 to 2026-10-28; node spike with RKE2 v1.35.9+rke2r1 and k0s v1.35.8+k0s.1 on Proxmox VE, each one control plane node and one worker; the default route pointed to an address that does not route, DNS came from an internal server; the internal registry was Harbor with one proxy-cache project per upstream registry):

- Both clusters came up without internet access: every image came through the registry mirror configuration with unchanged names (RKE2 24 images, k0s 16, including Calico, kube-vip and the Proxmox VE CCM and CSI), nodes became Ready, the CCM removed its taint, a volume of the Proxmox VE CSI driver was bound and a user pod pulled an image from `docker.io` through the mirror.
- Binaries as OCI artifacts: `oras push` of files without a path gives one layer per file whose digest is the sha256 of the file. Nodes fetch the blob by that digest and check it with `sha256sum -c`; the app pins the layer digest, not the manifest digest a registry UI shows. Harbor needs its anonymous bearer token even for public projects (`401` with `WWW-Authenticate: Bearer realm=…/service/token`, the token is fetched without credentials). `curl` is present on the stock cloud images; Python's `urllib` is a fallback (cloud-init brings Python).
- RKE2 (provider v0.27.0): `agentConfig.airGapped: true` replaces the download from `get.rke2.io` by `INSTALL_RKE2_ARTIFACT_PATH=/opt/rke2-artifacts sh /opt/install.sh`; `preRKE2Commands` place `rke2.linux-amd64.tar.gz`, `sha256sum-amd64.txt` and `install.sh` there. `privateRegistriesConfig.mirrors` takes an endpoint and a `rewrite` per upstream registry, which maps them to registry projects. **`airGappedChecksum` is broken upstream**: it renders a `runcmd` entry starting with `[[`, the user data becomes invalid YAML and cloud-init ignores all of it ([rancher/cluster-api-provider-rke2#1128](https://github.com/rancher/cluster-api-provider-rke2/issues/1128)); the app must not set it, the checks of its own download cover the files.
- k0s (k0smotron v2.3.0, `v1beta2` fields `preK0sCommands`, `postK0sCommands`): `preInstalledK0s: true` skips the download; `preK0sCommands` place the binary in `/usr/local/bin/k0s`. Mirrors through the drop-in `/etc/k0s/containerd.d/cri-registry.toml` (`config_path` of the CRI registry) and one `hosts.toml` per upstream registry with `override_path = true`, since containerd's `hosts.toml` has no `rewrite`. Files without a mode made k0smotron write an empty one, cloud-init ended "degraded" and CAPMOX reported failed provisioning (fixed in the app: default `0644`).
- Proxmox VE: CAPMOX reads the cloud-init status through the QEMU guest agent; without the agent in the template the machine stays at "WaitingForCloudInit", and installing the agent on first boot (`apt-get`, FP31-F-10) needs the internet. The templates for air-gapped clusters therefore contain the agent; the spike baked it into the Debian 13 cloud image (`qemu-nbd`, `chroot`, `apt-get install qemu-guest-agent`). Likewise `kernel-modules-extra` for RHEL 10 (RKE2 preparation) must be in such a template.
- Image lists: RKE2 publishes them per release (`rke2-images.linux-amd64.txt`, `rke2-images-calico.linux-amd64.txt`); k0s publishes an image bundle and prints its list with `k0s airgap list-images`. A pull-through cache (Harbor proxy-cache projects) fills itself while the registry reaches the internet, which hides gaps; a registry without that needs the full list. k3s, like RKE2, falls back to the upstream registry unless `disable-default-registry-endpoint` is set, which hides mirror errors while the internet is reachable.

Findings for kubeadm (2026-10-30; Proxmox VE 9.2, CAPMOX v0.9.1, Harbor; ADR-0032):

- Cluster API images built with `virt-customize` from stock Ubuntu 26.04 and Debian 13 cloud images (containerd and runc release binaries, Kubernetes packages of one version, QEMU guest agent, conntrack, socat; containerd with `config_path = /etc/containerd/certs.d` and the pause image kubeadm expects) boot with NoCloud and run `kubeadm init` without preflight warnings, also in GitHub Actions. osism's OpenStack images boot on Proxmox VE as well but lack the guest agent and hold every package.
- Air-gapped: a kubeadm cluster from such an image came up without a route to the internet, from the YAML of the online transformation without install script and online preparation, plus `hosts.toml` files for the internal registry; control plane after about 2 minutes, worker after 3; Calico, Proxmox CCM and CSI, kube-vip and a `docker.io` image came through the mirror.
- Online on a Cluster API image: with the same version the install script only repeats work, but overwrites containerd's configuration (`config_path` empty in containerd 2.4's default). With another version apt refuses the held packages, cloud-init goes on and `kubeadm init` deploys the new control plane with the old kubelet, without any error shown.

Requirements (part A):

- **FP29-F-01** MUST honour `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` in the backend (`NODE_USE_ENV_PROXY=1` in the image) and let the Helm chart add environment variables, volumes and mounts (`extraEnv`, `extraVolumes`, `extraVolumeMounts`), so the CA of a proxy goes in through `NODE_EXTRA_CA_CERTS`; the README documents it including the `NO_PROXY` syntax.
- **FP29-F-02** MUST store an optional outbound proxy per management cluster connection: HTTPS proxy, HTTP proxy (default: the HTTPS proxy), `NO_PROXY` in Go syntax and the CA of a proxy that inspects TLS; proxy URLs with credentials are refused. Admins change it on the providers page.
- **FP29-F-03** MUST pass the proxy to a provider controller on install and update through its provider CR (environment, the CA as Secret mounted by a patch, `SSL_CERT_DIR`), with a switch per provider whose default comes from the catalog (on for CAAPH, CAPA and CAPG); the app adds `localhost`, `127.0.0.1`, `.svc`, `.cluster.local` and the ClusterIP of `default/kubernetes` to `NO_PROXY`; the generated YAML is shown first.
- **FP29-F-04** MUST show which providers use outdated proxy settings and apply the current ones with an update to the same version; switching the proxy off for a provider removes the environment, the patch and the app's CA Secret.
- **FP29-F-05** SHOULD name the CA of the proxy in certificate errors of the backend when a proxy is set.

Requirements (part B; kubeadm on Cluster API images, ADR-0032):

- **FP29-F-10** MUST store an optional internal registry per management cluster connection: host, optional CA certificate, the path per upstream registry (`docker.io`, `registry.k8s.io`, `ghcr.io`, `quay.io`, more can be added) and the path of the binary artifacts; no registry credentials at first.
- **FP29-F-11** MUST offer "air-gapped" in the wizard for RKE2, k0s and kubeadm when the connection has an internal registry (default off since 2026-11-08, before on: a connection with a registry also serves clusters with internet), and store the registry settings and the pinned artifacts in the cluster spec, so the transformation stays pure and existing clusters do not change when the connection does. For kubeadm the wizard asks for a Cluster API image of exactly the selected version and explains why (kubelet and kubeadm in the image, version skew) and where such images come from (FP29-F-20).
- **FP29-F-12** MUST resolve, for RKE2 and k0s, the artifacts of the chosen version in the internal registry when the preview is built (`<artifacts path>/rke2-artifacts:<version>` with the files `rke2.linux-amd64.tar.gz`, `sha256sum-amd64.txt`, `install.sh`; `<artifacts path>/k0s-amd64:<version>`; `+` in the tag as `-`) and pin their layer digests; a missing artifact is a blocker with a copyable block of commands that downloads the files from the upstream release, checks them and pushes them with `oras push` under the expected names and tags (the project publishes no artifacts of its own).
- **FP29-F-13** MUST download the artifacts on the nodes by digest from the internal registry (anonymous bearer token where the registry asks for one; `curl`, otherwise Python), verify each with sha256 and stop the installation on a mismatch.
- **FP29-F-14** MUST configure the container runtime of every node to pull all images through the internal registry with unchanged names: RKE2 through `airGapped` (without `airGappedChecksum`) and `privateRegistriesConfig` with `rewrite`, k0s through `preInstalledK0s` and containerd `hosts.toml` files with `override_path`, kubeadm through the same `hosts.toml` files in `/etc/containerd/certs.d` of the image; the registry's CA certificate where set.
- **FP29-F-15** MUST leave out node preparation that needs the internet for air-gapped clusters (on Proxmox VE the guest agent installation) and tell in the wizard what the image or template must contain (Proxmox VE: QEMU guest agent; RHEL 10: `kernel-modules-extra`; kubeadm: a Cluster API image, which on Proxmox VE contains the guest agent).
- **FP29-F-16** MUST treat a version upgrade of an air-gapped cluster like any other (FP-7): the artifacts of the new version are resolved and pinned, the templates rotate (hard rule 5). For kubeadm the upgrade asks for the Cluster API image of the new version together with the version.
- **FP29-F-17** SHOULD show per cluster the images and artifacts the internal registry must hold (distribution images of the version, for kubeadm those of `kubeadm config images list`, presets of the cluster, for hosts the control plane images of their tenants, FP24-F-14) with copyable commands from the upstream sources (`skopeo copy` for images; download and `oras push` for artifacts); the image lists are generated from the versions in `versions.yaml` (release lists, `k0s airgap list-images`, `helm template` of the presets), not looked up at runtime.
- **FP29-F-18** (postponed on 2026-10-28) SHOULD offer NTP servers for air-gapped clusters (RKE2 `agentConfig.ntp`; k0s through a `systemd-timesyncd` drop-in).
- **FP29-F-19** MUST, for air-gapped kubeadm nodes, run no install script and no online node preparation, but check that `kubeadm version` equals the cluster's version and stop the bootstrap otherwise (`exit 1`), so a wrong image never yields a cluster with mixed versions.
- **FP29-F-20** SHOULD document where Cluster API images come from: OpenStack: the images of osism (`github.com/osism/k8s-capi-images`); other infrastructures: the official Image Builder (`image-builder.sigs.k8s.io`); Proxmox VE: two recipes, the QEMU guest agent added to an osism image and an image built with `virt-customize` from a stock Ubuntu or Debian cloud image. The project publishes no supported images.
- **FP29-F-21** SHOULD check in the preview of an air-gapped cluster, per upstream registry it uses, that one of its images can be pulled anonymously through the mirror, as the nodes pull; a refused (401/403) or missing (404) image is a warning naming the mirror path, a registry the app cannot reach one hint (the nodes' network may differ). Added on 2026-11-08 after a release test whose clusters hung on a Harbor project that was not public.


**Acceptance criteria**

- [x] The app installed with Helm behind a proxy that inspects TLS lists provider versions from GitHub and tests Helm repositories (HTTP and OCI) through the proxy; without the proxy CA it reports an untrusted certificate.
- [x] With a proxy on the connection, CAAPH installs a chart from an HTTP repository and from an OCI registry through the proxy; changed settings mark the provider as outdated; switching the proxy off removes it from the controller.
- [x] Snapshot tests cover the provider manifests with a proxy, with a proxy CA and together with the CA bundle of Proxmox VE.
- [x] An RKE2 and a k0s cluster created in the wizard on Proxmox VE without outbound traffic come up from the internal registry alone; CCM, CSI and kube-vip run. Verified on 2026-10-28 with one-node clusters (RKE2 v1.35.9, k0s v1.36.4) created through the app's create endpoint, the gateway pointing to an address that does not route: a pod could not reach the internet, all pods ran, the CCM set the provider ID, a volume of the CSI driver was bound, the API answered on the kube-vip address and `alpine` came from `docker.io` through the mirror.
- [x] A missing artifact is a blocker in the preview with the push command; a changed artifact (other digest) stops the node installation. The blocker was seen live before the artifacts were pushed (2026-10-28); a changed file and a missing artifact end the node's download script with exit code 1 without leaving a file behind (test of the script against a local registry).
- [x] An upgrade of an air-gapped cluster to the next minor version pins the new artifacts and rotates the templates. Verified on 2026-10-28 on Proxmox VE with all-in-one clusters of one node: RKE2 v1.35.9 → v1.36.5 (control plane replaced in about four minutes) and k0s v1.35.8 → v1.36.4 (now replaced too, ADR-0013). Found: k0s 1.36 ships containerd 2, which needs the version 3 drop-in format for the registry mirror (fixed); on a one-node k0s cluster the CoreDNS rollout k0s starts while two nodes exist can stay pending afterwards (required anti-affinity of the running pod), until that pod is deleted.
- [x] Snapshot tests cover RKE2 and k0s, air-gapped, on Proxmox VE and OpenStack; clusters without the setting are unchanged.
- [x] A kubeadm cluster created in the wizard on Proxmox VE from a Cluster API image comes up without outbound traffic from the internal registry alone; CCM, CSI and kube-vip run. Verified on 2026-10-30 through the app's preview and create endpoints (API token, as the wizard calls them): `debian-13-kube-v1.36.5` built with `virt-customize`, one control plane and one worker, gateway to an address that does not route; preview without blockers or artifacts and with 19 images in the registry contents; both nodes Ready after 170 s with kubelet v1.36.5, provider IDs set by the CCM, all pods running, a `docker.io` image pulled through the mirror, no internet from a pod.
- [x] An air-gapped kubeadm node on an image of another Kubernetes version stops its bootstrap; online, the same image is changed to the selected version. Verified on 2026-10-30: an upgrade without image was refused; an upgrade to v1.37.1 with the v1.35.9 template created a control plane machine whose bootstrap stopped with the image check's message (cloud-init error, CAPMOX `VMProvisionFailed`), kubeadm never ran and the old control plane and the worker kept running. Online, a v1.36.5 cluster created from the v1.35.9 template changed only the Kubernetes packages, kept containerd and its mirror configuration, and both nodes ran kubelet v1.36.5.
- [x] The preview of an air-gapped cluster warns about a mirror the nodes cannot pull from (FP29-F-21). Verified on 2026-11-08 against Harbor: with the path of a project that is not public for `registry.k8s.io`, the preview of a kubeadm cluster on Proxmox VE named the refused image (HTTP 401), the path and the 11 further images affected; with the public project, no warning. Unit tests cover 200, 401, 404, an unreachable registry and the CA.
- [x] Snapshot tests cover kubeadm air-gapped on Proxmox VE and OpenStack and the image-aware install script; online kubeadm clusters change only by the install script.
  Also verified live on OpenStack on 2026-10-30 (kolla, Octavia, `debian-13-kube-v1.36.5` uploaded to Glance, created through the app): both nodes Ready after 207 s, OpenStack CCM (provider IDs) and Cinder CSI (volume bound) running, every image through the internal registry while the nodes had no internet (egress firewall from node customization; it covered the nodes, not the pods, since the image has no `nft`). An online test on Infomaniak with its own Cluster API images (`Kaas Ubuntu 2604 Kube V1.36`, image property `kubernetes_version`) did not get past the API load balancer, which Octavia left in ERROR twice. **Repeated on 2026-10-31** with the osism image `ubuntu-2404-kube-v1.36.6` uploaded to Glance (kubeadm v1.36.6, online, created through the app): the install script found kubeadm preinstalled and installed nothing (containerd 2.3.2 and its config from the image kept), cloud-init without errors, both nodes Ready after about 6.5 min (most of it the Octavia load balancer), OpenStack CCM (provider IDs) and Cinder CSI (volume bound) running.

Test on AWS (2026-11-04, eu-central-1, not a target of FP-29): a k0s v1.35.9 cluster with one control plane node and one worker, created through the app's create endpoint with a `registry:3` on a separate EC2 instance as internal registry (own CA). The cluster's VPC created by CAPA has NAT gateways, so a network ACL on its private subnets allowed only the VPC and the registry, and interface endpoints for `ec2` and `elasticloadbalancing` replaced the public APIs for CCM and EBS CSI. Available after 387 s; `get.k0s.sh` and an unmirrored image timed out, every image and the k0s artifact came from the registry; an EBS volume was bound, a LoadBalancer Service (classic ELB) answered, `logs` and `exec` worked; nothing was left on AWS. Found and fixed: `public.ecr.aws` (EBS CSI) is mirrored by default; the image list no longer holds the test hook of the EBS CSI chart; a registry CA without the keyUsage extension, rejected by Python 3.13 on Debian 13 so that the first attempt hung silently, is refused when saved and a warning in the preview. Hosted control planes air-gapped on AWS are not tested.

### FP-24: Hosted control planes with k0smotron (optional, experimental)

**Goal:** the control plane of a k0s workload cluster (the **tenant**) runs as pods in a **host cluster** that the app created before; only the workers run as machines. Clusters come up faster and cost less, and a control plane upgrade is a pod rollout instead of a machine replacement (ADR-0013). The outlook placed the control planes in the management cluster; the host is an ordinary workload cluster of the app instead, reached through its Cluster API kubeconfig ([ADR-0034](adr/0034-hosted-control-planes-with-k0smotron.md)). The feature is experimental.

- **FP24-F-01** MUST let a cluster be marked as host when it is created and as a day-2 change (label `capi-navigator.io/hcp-host` on the `Cluster`), and unmark it only while no tenant uses it. A host carries only tenant control planes; before marking, the app checks that it runs a cloud controller manager or, on Proxmox VE, has LoadBalancer addresses (FP-32), and a CSI driver with a default StorageClass, and recommends at least three workers.
- **FP24-F-02** MUST offer the topology mode "hosted" for k0s on OpenStack, Proxmox VE and AWS, labelled experimental with its trade-offs before creation. Google Cloud is not offered, with the reason: CAPG creates its own API load balancer for every cluster and overwrites the control plane endpoint with its address (ADR-0034).
- **FP24-F-03** MUST place a tenant only on a host of the same infrastructure provider with the same credential, with one or three control plane replicas fixed at creation (scaling makes k0smotron's etcd split, ADR-0034) and an etcd volume size (default 1 GiB).
- **FP24-F-04** MUST generate a `K0smotronControlPlane` (k0smotron v1beta2, field names verified against the pinned release) with `remoteHostCluster.kubeconfigRef` to the host's Cluster API kubeconfig Secret, a Service of type LoadBalancer, etcd storage with `autoDeletePVCs`, the external cloud provider, fixed resource requests without limits (k0s controller 100m CPU and 512 MiB, etcd 50m and 128 MiB per replica), and a hard topology spread per host node for the controller pods (`topologySpreadConstraints`) and the etcd pods (`patches`); the workers come from the k0s plugin, there is no control plane machine template.
- **FP24-F-05** MUST let the infrastructure plugins generate their infrastructure cluster without an API load balancer, waiting for the endpoint k0smotron writes: OpenStack without managed load balancer and with `apiServer.enableFloatingIP: false`; AWS with `controlPlaneLoadBalancer.loadBalancerType: disabled` and the tenant workers with the Cluster API control plane instance profile, because CCM and EBS CSI controller run on them (the wizard warns that pods on the workers can use these rights); Proxmox VE with `externalManagedControlPlane: true`.
- **FP24-F-06** MUST give a tenant on Proxmox VE a fixed API address from the host's LoadBalancer address range, proposed as the first free address and changeable in the wizard, set as `externalAddress` and as the `kube-vip.io/loadbalancerIPs` annotation of the Service (through `patches`): kube-vip announces a Service only once it has endpoints, and k0smotron creates the pods only once the Service has an address.
- **FP24-F-07** MUST run the tenant's CCM and CSI controller on its workers: the presets branch on `K0smotronControlPlane` and drop their control plane node selector in the form the chart needs (a key removed with `null` where the chart sets it, an empty map otherwise).
- **FP24-F-08** MUST take tenants into account in the address checks (FP31-F-08): a tenant endpoint from the host's LoadBalancer range is no conflict of the host, but two tenants or a tenant and another cluster must not share an address.
- **FP24-F-09** MUST refuse to delete a host while tenants use it, naming them. Deleting a tenant removes its pods, Service and volumes in the host (k0smotron) and its objects in the management cluster.
- **FP24-F-10** MUST support the version upgrade of a tenant as a day-2 change with preview (control plane as pod rollout, then the workers by template rotation) and the other day-2 changes of k0s clusters except scaling and machine settings of the control plane.
- **FP24-F-11** MUST show in the tenant's detail view that its control plane runs in the host (pods, Service address, volumes, link to the host), and on the host its tenants and the resources they request.
- **FP24-F-12** SHOULD show in the wizard how much of the host's allocatable CPU and memory tenant control planes already request.
- **FP24-F-13** MUST document setup and limits: host sizing (at least three workers for three replicas), no PodDisruptionBudgets (do not drain several host nodes at once), short API gaps of tenants while host nodes are replaced (load balancer failover; on Proxmox VE about 15 s for kube-vip), hosts on AWS with all nodes in one availability zone, Google Cloud not supported.
- **FP24-F-14** MUST run hosted control planes air-gapped ([ADR-0037](adr/0037-air-gapped-hosted-control-planes.md)): an air-gapped tenant needs an air-gapped host with the same internal registry (host, mirror paths, artifacts path, CA; a blocker otherwise), its workers take the air-gap setup of k0s (FP29-F-12 to FP29-F-14), the images of the control plane are pinned in the `K0smotronControlPlane` (`image`, `storage.etcd.image` from `versions.yaml`), and the registry contents of a host list the control plane images of its tenants, including those their pods run now (FP29-F-17). A host without internet may serve tenants with internet.

**Acceptance criteria**

- [x] Snapshot tests cover hosted k0s tenants on OpenStack, Proxmox VE and AWS with one and three replicas.
- [x] Snapshot tests cover air-gapped tenants on Proxmox VE (one replica) and OpenStack (three replicas); the preview refuses an air-gapped tenant on a host with internet or with another registry (FP24-F-14).
- [x] On Proxmox VE an air-gapped tenant on an air-gapped host comes up without a route to the internet, with one and with three replicas, and is upgraded by one minor version; every pull goes through the internal registry (FP24-F-14).

Live acceptance air-gapped (Proxmox VE 9.2 with Harbor as internal registry, 2026-11-04, through the app's API; nodes without route to the internet through a gateway that does not route, internal DNS): host `acc-ag-host` (k0s v1.35.9, one control plane node and three workers) Available after 179 s; a pod on it timed out on `https://get.k0s.sh` and reached Harbor. Tenant `acc-ag-t1` with one replica: the preview named the two control plane images the host must hold, the tenant was Available after 225 s, its worker had no internet either, `kubectl logs` and `exec` worked through Konnectivity, and the k0s and etcd images of its pods were in Harbor's proxy cache. Upgrade v1.35.9 → v1.36.5 through the app: the preview named the new k0s image and that the earlier one stays needed; done after 248 s including the worker. As expected, the `dns-check` init container of etcd kept `k0s:v1.35.9-k0s.0`, and the registry contents of the host listed both k0s images. With one replica the tenant API was unreachable for about 90 s while k0smotron replaced its only controller pod (15 of 68 probes failed); with three replicas the earlier acceptance had one failed probe. Deleting the tenant took 14 s and left nothing in the host. Tenant `acc-ag-t3` with three replicas Available after 207 s, controllers and etcd on the three host workers, one etcd cluster with three members. Deleting it took 15 s, the host 45 s; nothing was left on Proxmox VE. Harbor's proxy cache answered one blob request with 500 once; the next pull worked.
- [x] On OpenStack, Proxmox VE and AWS a cluster is marked as host in the app and a tenant with three replicas is created through the wizard: workers Ready, CCM and CSI running in the tenant, a LoadBalancer Service and a volume work, `kubectl logs` and `exec` work.
- [x] A tenant is upgraded by one minor version through the app, with single failed API probes at most.
- [x] A host is upgraded through the app; the tenant's etcd stays one cluster, its API pauses only during load balancer failover.
- [x] Deleting a host with a tenant is refused; deleting the tenant leaves nothing behind in the host and on the infrastructure.

Live acceptance on Proxmox VE 9.2 (2026-11-02, through the app's API as the wizard calls it): host `acc-host` (k0s, one control plane node and three workers) created as host, Available after 223 s; its host view showed three schedulable nodes, 6 CPU and 11.2 GiB allocatable and the free addresses .78 to .80. Tenant `acc-tenant` with three replicas and the proposed address .78 Available after 201 s; controllers and etcd on three host nodes with the fixed requests, one etcd cluster, Proxmox CCM and CSI from the regular presets on the workers, a volume and a LoadBalancer Service (kube-vip) working. Tenant upgrade v1.35.9 → v1.36.5: 1 of 658 probes failed; the workers did not follow at first (the rollout controller looked for a K0sControlPlane, fixed), then 0 of 63. Host upgrade through the app: 0 of 131 probes failed, etcd stayed one cluster. Deleting and unmarking the host were refused while the tenant existed; scaling the tenant's control plane was refused. Deleting the tenant took 35 s and left nothing in the host, deleting the host 36 s; nothing was left on Proxmox VE.

Live acceptance on OpenStack (Infomaniak, 2026-11-02, same flow): the first host failed because Octavia put its API load balancer into ERROR (provider issue, as before); deleted and recreated through the app, its load balancer was ACTIVE after 103 s and the host Available after 427 s. Tenant `acc-os-tenant` with three replicas Available after 416 s; controllers and etcd on three host nodes, one etcd cluster, the tenant API behind an Octavia load balancer of the host's CCM; OpenStack CCM and Cinder CSI from the regular presets on the workers, a Cinder volume, an Octavia LoadBalancer Service, `logs` and `top` working. Tenant upgrade v1.35.9 → v1.36.5 including the workers: 1 of 154 probes failed. Host upgrade: 11 of 159 probes failed, each one alone (never two in a row) while host workers were replaced and Octavia still sent single requests to removed members; etcd stayed one cluster. Deleting the host was refused while the tenant existed. Deleting the tenant left nothing in the host, but the app skipped the cleanup inside the tenant because its first request hit one of these failed requests (`fetch failed`), so the Octavia load balancer's floating IP and the test volume stayed behind and CAPO waited 25 minutes for the router interface; the app now retries starting the cleanup for up to a minute. Deleting the host took 142 s.

Live acceptance on AWS (eu-central-1, 2026-11-02, same flow, one availability zone): host Available after 452 s. The tenant hung because no Konnectivity agent of the host had connected: the NLB does not preserve client IPs and CAPA v2.13.1 allows the NLB's security group on the control plane only for 6443, so the 8132 and 9443 targets failed their health checks (k0s on AWS in general, ADR-0012); fixed in the AWS plugin and applied to the host with "reapply", after which all targets were healthy at once and the tenant was Available 507 s later. Controllers and etcd on three host nodes, one etcd cluster, the tenant API behind a classic ELB of the host's CCM; AWS CCM and EBS CSI from the regular presets on the workers, an EBS volume, a LoadBalancer Service, `logs` and `top` working. Tenant upgrade v1.35.9 → v1.36.5 including the workers: 0 of 154 probes failed. Host upgrade: the new control plane machine of the host booted and started k0s but never registered as a node within an hour; the tenant API had 0 of 956 failed probes meanwhile and etcd stayed one cluster. Cause, found on a separate k0s cluster on AWS through the bastion: k0smotron lets a replacement controller join the first one directly on 9443, which CAPA does not allow between control plane nodes, so every k0s control plane upgrade on AWS hung (FP-9, not specific to hosts); fixed in the AWS plugin (ADR-0012), applied with "reapply" during that upgrade, the controller joined 31 s later and the upgrade finished, nothing was left on AWS after deletion. Deleting the host was refused while the tenant existed; deleting the tenant (with cleanup) took 172 s and left nothing in the host, deleting the host 223 s; nothing was left on AWS.

Findings of the spikes (2026-11-01, k0smotron v2.3.1, hosts with one control plane node and two or three workers, created through the app; tenants as YAML):

- OpenStack (Infomaniak): tenant Available after 6 minutes; Konnectivity, Cinder volume and a tenant Octavia load balancer worked; an upgrade of the tenant had no failed probe. Scaling from one to three replicas split etcd (the init script treats one failed member list as "first member"). Draining a host worker that held two of three etcd pods stopped the tenant API for 82 s.
- Proxmox VE: tenant Available after the fixed address (FP24-F-06); hard spread put etcd and controllers on three host nodes. Tenant upgrade: 3 of 261 probes failed; replacing the host's control plane node: none; replacing the host workers: two gaps of about 15 s, each a kube-vip failover; etcd stayed one cluster.
- AWS: the host's CCM created a Classic ELB for the tenant at once. The host's own Konnectivity agents never connected (ports behind the NLB were allowed only from security groups, while nodes come through the NAT gateways), so k0smotron could not fetch the tenant kubeconfig with `exec`; fixed for all k0s clusters on AWS (FP9-F-04). Host upgrade with control plane and workers replaced: 3 of 171 probes failed, etcd volumes moved within the zone.
- Resource use per replica when idle: k0s controller about 55m CPU and 420 MiB, etcd about 15m and 45 MiB.

### FP-34: Cluster blueprints (optional)

**Goal:** admins define cluster blueprints: a complete, reviewed cluster spec with a few parameters that may vary within limits. A client (first of all a separate Open Service Broker for Cloud Foundry, see the outlook) creates clusters from a blueprint through the API without composing a cluster spec and without a preview per request; the blueprint is what was reviewed in advance (ADR-0035). The first version keeps it small: no blueprint versions, no changes of blueprint clusters except Kubernetes upgrades by admins, no creation from a blueprint in the UI. FP-40 adds the UI, a permission for ordering only, and admin changes within the limits.

**Requirements**

- **FP34-F-01** MUST store blueprints as `ClusterBlueprint` resources in the app namespace of the home cluster, with schemas from Zod in `packages/shared` (hard rule 2): name, display name, description, and a concrete base spec, i.e. a complete cluster spec (its name is only the example for the check when saving) with a fixed management cluster connection, namespace, credential, infrastructure provider, distribution, topology, add-ons and labels.
- **FP34-F-02** MUST offer only a fixed list of parameters, each with a default and limits set in the blueprint: the number of workers per worker pool (minimum and maximum), the machine size per worker pool (a choice the admin picks from the cloud's machine types or flavors, or from the sizes of a Proxmox VE credential) and the Kubernetes version (a choice from the versions of the distribution in the version catalog; not offered for air-gapped clusters, whose artifacts are pinned per version). Parameters the blueprint does not offer keep the value of the base spec.
- **FP34-F-03** MUST provide the parameters of each blueprint as JSON Schema (draft-04, as the Open Service Broker API expects for plan schemas), derived from the same Zod schema that checks the requests.
- **FP34-F-04** MUST check a blueprint when it is saved like a new cluster with the default parameters: the cluster spec checks of the wizard and a dry run on the management cluster (hard rule 6); saving shows the generated YAML and is refused while the check fails. Saving a blueprint needs the new permission `blueprints.manage` (admin, not scopable).
- **FP34-F-05** MUST create a cluster from a blueprint through the API (`POST …/blueprints/{name}/clusters`) with a cluster name, parameters and optional additional labels (e.g. the instance ID of a service broker): the app checks the parameters against the limits, builds the cluster spec from the base spec and applies it without a preview (ADR-0035). The request needs `clusters.create` in the blueprint's namespace (or `clusters.order` since FP40-F-06); additional labels cannot override or remove the blueprint's labels and follow the rules for user labels (no reserved prefixes, FP6-F-07). The audit event names the blueprint.
- **FP34-F-06** MUST store the cluster spec on the cluster as for every other cluster (hard rule 4) and mark the cluster with the annotation `capi-navigator.io/blueprint`; the cluster stays a regular Cluster API cluster that works without the app.
- **FP34-F-07** MUST keep a blueprint cluster bound to its blueprint: the backend refuses scaling, label changes, infrastructure settings, bastion and other day-2 changes with a message that names the blueprint. Only a Kubernetes upgrade, and a reapply from the spec (e.g. after an app update, FP7-F-19), is allowed, with preview, for users with `blueprints.manage`; the workers following an upgrade are part of it. Deleting, kubeconfig, dashboard and node shell work as for every cluster. FP40-F-10 adds changes of worker counts and machine sizes within the blueprint's limits for users with `blueprints.manage`.
- **FP34-F-08** MUST apply changes to a blueprint only to clusters created afterwards; existing clusters stay as they are.
- **FP34-F-09** MUST refuse deleting a blueprint while clusters created from it exist; the message names the clusters.
- **FP34-F-10** MUST filter the cluster list by a label selector (`GET …/clusters?labelSelector=…`), so a client can find its cluster by its own label.
- **FP34-F-11** MUST provide a blueprints page for users with `blueprints.manage`: list, create from the spec of an existing cluster created by the app, change, delete, the parameters with their limits, and the clusters of each blueprint. The cluster detail view shows the blueprint of a blueprint cluster and hides the refused actions (cosmetic, FP19-F-10).
- **FP34-F-12** MUST record creating, changing and deleting blueprints and creating clusters from them as `AuditEvent`s, and describe the new endpoints in the OpenAPI document (FP-23).
- **FP34-F-13** MUST document blueprints (`docs/blueprints.md`): purpose, parameters, permissions for a technical user of a client (`view`, `clusters.create`, `clusters.delete`, `clusters.kubeconfig` in the blueprint's namespace), and what is not possible in the first version.

- **FP34-F-14** MUST give every cluster of a blueprint on a provider where clusters need addresses of their own (Proxmox VE: API address, node addresses, LoadBalancer addresses) free addresses from an address pool of the blueprint: one API address, the nodes plus the largest surge of a rollout, and as many LoadBalancer addresses as the base spec has; orders of a connection run one after another, an exhausted pool refuses the order with `409`. Blueprints of hosted control planes on such providers are not supported. Found in the live acceptance on 2026-11-03: with the fixed addresses of the base spec, a Proxmox VE blueprint served only one cluster at a time.
- **FP34-F-15** (added 2026-11-09, [ADR-0038](adr/0038-node-network-pool-for-openstack-blueprints.md)) MUST let an OpenStack blueprint carry an optional pool of node networks and give every cluster created from it a node network of its own: the first network of the size of the base spec's node network inside the pool that overlaps neither the node network of an OpenStack cluster of the management cluster nor a subnet the credential sees in its project. Orders run one after another as for FP34-F-14; an exhausted pool refuses the order with `409` and a message that names the pool, and an unreadable list of subnets refuses it with `502`. The pool goes through the pool interface of the infrastructure plugin (hard rule 10); it applies to hosted control planes too, the blueprints page suggests the /16 of the node network for a new OpenStack blueprint (separate networks can be routed to each other), and blueprints without a pool keep their fixed network. Found on 2026-11-09: an OpenStack with a routed VRF per project refused the second cluster of a blueprint (`SubnetOverlapInRoutedVRF`).

**Acceptance criteria**

- [x] An admin saves a blueprint for each infrastructure provider; saving shows the YAML and is refused for a blueprint whose dry run fails.
- [x] The JSON Schema of a blueprint lists exactly its parameters with defaults and limits; snapshot tests cover blueprint plus parameters → cluster spec → YAML for one blueprint per provider.
- [x] A technical user with `clusters.create` in the blueprint's namespace creates a cluster from it with `curl`, with parameters and an additional label; values outside the limits, unknown parameters and labels that override the blueprint's are refused with 400, other namespaces with 403.
- [x] The cluster is found with `labelSelector`, carries the blueprint annotation and becomes ready; its kubeconfig can be downloaded with the token.
- [x] Scaling and label changes of the cluster are refused in the backend; an admin upgrades it to the next minor version with preview.
- [x] Changing the blueprint leaves the cluster unchanged; deleting the blueprint is refused while the cluster exists and works after the cluster is deleted.
- [x] Two clusters from one Proxmox VE blueprint run side by side with addresses from its pool.
- [x] Two clusters from one OpenStack blueprint with a node network pool get different node networks, also when ordered one right after the other; subnets of the project made outside the app are skipped (tests).
- [x] An exhausted node network pool answers `409` with a message that names the pool, and nothing is created (tests).
- [x] Blueprints on AWS and Google Cloud, Proxmox VE blueprints and OpenStack blueprints without a pool are unchanged (tests).
- [x] The blueprints page offers the node network pool for OpenStack blueprints and shows the node network of each of their clusters.
- [ ] Live on an OpenStack that refuses overlapping subnets: two clusters of one blueprint with a pool come up side by side.

Live check on Infomaniak (2026-11-09, through the API of the dev backend; Infomaniak accepts overlaps, so this shows the assignment, not the refusal): blueprint `fp34-pool` (RKE2 v1.36.6 all-in-one, node network pool `10.6.50.0/23`, base network `10.6.0.0/24`). Two orders sent at the same time got `10.6.51.0/24` and `10.6.50.0/24`; a third order answered `409` with the pool message and created nothing. Both clusters were Available after about 5.5 minutes, each node had an address of its own network (`10.6.51.126`, `10.6.50.148`), and the project's subnet list showed both networks. Both clusters and their subnets were deleted again. Before, a preview with a subnet of the project as first pool entry skipped it, and a preview with an unreachable cloud answered `502`.
- [x] A Playwright test covers creating a blueprint on the blueprints page.

Live acceptance on Proxmox VE 9.2 (2026-11-03, through the API of the dev backend with the token of a technical admin user): blueprint `acc-small` (RKE2 v1.35.9, one control plane node and one worker, workers 1–2, two sizes, two versions) saved after a check without blockers; orders with too many workers, a changed blueprint label or a control plane parameter answered `400`. The order with an instance label created `acc-bp-1`, found by `labelSelector`, with the annotation `capi-navigator.io/blueprint`, Available after 182 s; the kubeconfig from the API worked. Scaling, labels and a scale change were refused with `409`; the admin upgrade to v1.36.5 replaced the control plane and then the worker (325 s), the annotation stayed. Deleting the blueprint was refused while the cluster existed; the cluster was deleted with cleanup in 20 s, then the blueprint, nothing left on Proxmox VE. Found: the fixed addresses of the base spec let a Proxmox VE blueprint serve one cluster only and refused saving it while that cluster ran; fixed with the address pool (FP34-F-14). Retest: an all-in-one blueprint with the pool .71–.80, two concurrent orders got .71–.73 and .74–.76 and were Available after 105 s; changing the blueprint while they ran passed. The scoped permission of a limited technical user is covered by HTTP tests (a token cannot create users). Saving on the other providers (2026-11-03, against the real clouds through dry runs, nothing created): an OpenStack (Infomaniak) RKE2 all-in-one blueprint saved by the user in the UI; an AWS k0s blueprint (eu-central-1, workers 1–3, two instance types, two versions) and a Google Cloud kubeadm blueprint (europe-west3, workers 1–2, two machine types) passed the check without blockers and were saved; a blueprint with a missing credential was refused with `409`, one with a version outside the catalog with `400`. The Playwright test passed on 2026-11-03 against the dev app with a Proxmox VE all-in-one cluster as source and an address pool; it found that a combobox lost a typed range without Enter, so the address pool is now a text field with comma-separated ranges.


### FP-36: Namespaces and service accounts in workload clusters (optional)

**Goal:** the owner of a workload cluster can optionally divide it into namespaces and hand out access to single namespaces, e.g. to sub-teams ("namespace as a service"). Namespaces, guard rails, service accounts and roles are rolled out as add-ons through CAAPH (rewritten 2026-11-24; the first draft wrote them directly into the workload cluster). Only time-limited tokens and kubeconfigs are issued on request through the API of the workload cluster, with the kubeconfig that CAPI writes, as the dashboard and the node shell already do. Ordering whole clusters stays as it is: the admin kubeconfig (FP6-F-04) remains the access to the whole cluster, and the app offers no cluster-wide roles. Not a multi-tenancy platform: no hierarchical tenants and no self-service for tenants.

**Requirements**

Namespaces as add-ons:

- **FP36-F-01** MUST define a managed namespace as one `HelmChartProxy` for the generic chart `capi-navigator-manifests` (FP-30), created from a form, not from free YAML: name, profile with its values, service accounts with their roles. The form model is kept as annotation on the `HelmChartProxy` (extensible: FP-37 adds the people of an account); the manifests are generated from it by a pure function (hard rule 3). The cluster selector is preset to the one cluster (`cluster.x-k8s.io/cluster-name`); other labels can roll out the same namespace to several clusters, as for every add-on (FP8-F-07). The reconcile strategy is always `Continuous`, because `InstallOnce` never applies later changes. The backend keeps no state (hard rule 1).
- **FP36-F-02** MUST generate for every managed namespace: `Namespace` with Pod Security Admission labels (`enforce: baseline`, `warn` and `audit: restricted`), `ResourceQuota`, `LimitRange` with default requests and limits per container, and the network isolation (FP36-F-03). The profiles are presets in `packages/shared` whose values can be adjusted per namespace; changing them later is a day-2 change with preview. Presets (sums per namespace; decided 2026-11-18):

| Profile | CPU requests / limits | Memory requests / limits | Pods | PVCs / storage | LoadBalancer Services |
| --- | --- | --- | --- | --- | --- |
| small | 2 / 4 | 4 / 8 GiB | 20 | 5 / 20 GiB | 1 |
| medium | 4 / 8 | 8 / 16 GiB | 50 | 10 / 50 GiB | 2 |
| large | 8 / 16 | 16 / 32 GiB | 100 | 20 / 100 GiB | 4 |

  Every profile has the same `LimitRange` defaults per container: requests 100m CPU and 128 MiB, limits 500m CPU and 512 MiB (without them the quota would refuse every pod that sets none).

- **FP36-F-03** MUST isolate the namespace with a Calico policy in a tier of its own ([ADR-0039](adr/0039-namespaces-as-add-ons.md)): `Tier` and `NetworkPolicy` of `crd.projectcalico.org/v1` that deny ingress from pods of other namespaces, except those named in the form (e.g. the one of an ingress controller), and pass everything else on to the standard NetworkPolicies of the team; all egress is allowed, DNS and internet included. A standard `NetworkPolicy` was tested on 2026-11-24 (kind, Calico v3.33.0, VXLAN "Always") and rejected: traffic from outside that another node forwards arrives with the tunnel address of that node, which lies in the pod network, and was blocked. Known limit: a pod reaches a Service that the other team exposes through a NodePort or load balancer, like everybody outside.
- **FP36-F-03a** MUST offer the feature only for clusters whose CNI is Calico. The distribution plugin declares the CNI (hard rule 10; today all three use Calico); clusters with another CNI (FP-21) cannot be selected in the form, and the backend refuses them with a reason. The backend also checks in the cluster that the Calico resources exist. A cluster without them that a label selector matches later gets a failed release, never a namespace without isolation.
- **FP36-F-04** MUST NOT lose data when an add-on is removed or a cluster no longer matches the selector: CAAPH then uninstalls the release. `Namespace`, `ResourceQuota`, `LimitRange` and the Calico objects therefore carry `helm.sh/resource-policy: keep`; service accounts and role bindings are removed, which ends the access. The release name is fixed, so a later add-on of the same name takes over the kept objects (verified 2026-11-24 with Helm 3.20.2, the version of CAAPH v0.6.4). A kept namespace stays visible as "left over".
- **FP36-F-05** MUST delete a namespace with everything in it only as a separate action, per cluster and after typing its name: first the add-on, then the namespace through the API of the workload cluster.
- **FP36-F-06** MUST show the generated `HelmChartProxy` and objects before every create or change (hard rule 6, FP30-F-09). CAAPH upgrades a release only when its chart version or values change or the release failed, so it neither shows nor corrects changes made inside the cluster: the app compares the objects it generated, and of them only the generated fields, with the cluster (whatever else exists in the namespace, e.g. the team's Deployments, is no drift), shows the drift and offers to apply them again (a changed revision in the values triggers the Helm upgrade, which restores deleted and changed objects; verified 2026-11-24).

Service accounts and access:

- **FP36-F-07** MUST create the service accounts in a namespace of their own, `capi-navigator-accounts` (also the release namespace), never in the managed namespace, and bind each by a `RoleBinding` in the managed namespace to the built-in ClusterRole `view` or `edit`. `admin` is not offered in the first version (decided 2026-11-24): it may create role bindings, so its holder could create an account with a token that never expires inside the namespace, outside the maximum lifetime and the revocation. Reason for the separate namespace (checked against the Kubernetes source, 2026-11-24): `edit` may impersonate service accounts, create tokens for them and read and write Secrets in its namespace. With the accounts beside the workloads, a holder of `edit` could take over the other accounts of the namespace, renew its own token without limit, and read the Helm release. Names are unique per cluster (`<namespace>.<account>`; with a hyphen, two pairs could give the same name). No cluster-wide bindings and no custom rules.
- **FP36-F-08** MUST issue tokens through the TokenRequest API with a lifetime chosen per token: default and maximum 7 days, minimum 10 minutes (the lower limit of the API), enforced by the app; the lifetime the API server really grants is shown (`--service-account-max-token-expiration` of RKE2, k0s and kubeadm to be checked). No `Secret` of type `kubernetes.io/service-account-token`: its token never expires; FP30-F-06 (no Secrets in manifest add-ons) stays unchanged.
- **FP36-F-09** MUST be able to revoke a single token: the app creates an empty `Secret` per token in `capi-navigator-accounts`, with account, creator and expiry as annotations, and binds the token to it (`boundObjectRef`); deleting the Secret invalidates the token within seconds (measured 2026-11-24: between 6 and 16 s, the API server caches the authentication); the dialog says so. Secrets of expired tokens are removed when the next token is issued.
- **FP36-F-10** MUST return a token once, as token or as kubeconfig (server and CA from the cluster's kubeconfig, the managed namespace as default), with `Cache-Control: no-store`; the app never stores, logs or streams it. A new ADR extends the exception of ADR-0005 to NF-01 and hard rule 8 for these tokens.

General:

- **FP36-F-11** MUST show per cluster the managed namespaces with profile, add-on status and quota usage, their service accounts with role, and the issued tokens with creator and expiry; revoke a token and remove a service account (which invalidates its tokens).
- **FP36-F-12** MUST require the new permission `clusters.access` (operator and admin; scopable to connections and namespaces of the management cluster, FP-19) and write an `AuditEvent` for every action and every issued token, without the token. `addons.manage` stays needed for free manifests, because they are close to cluster-admin (FP30-F-10); the form only generates the objects above.
- **FP36-F-13** MUST refuse reserved names (`default`, `kube-*`, `capi-navigator-*`, the namespaces of CNI, CCM, CSI and add-ons) and namespaces that already exist in a selected cluster and are not managed by the app.
- **FP36-F-14** MUST refuse a selector that matches a cluster created from a blueprint (FP34-F-07) and warn when one matches later; namespaces for such clusters come with an extension of the service broker, planned separately.
- **FP36-F-15** MUST work on every infrastructure and distribution, including hosted control planes and air-gapped clusters, as long as the CNI is Calico (FP36-F-03a).
- **FP36-F-16** MUST offer every action through the REST API with its OpenAPI description (FP-23), so that a client such as the service broker can later hand out a namespace instead of the admin kubeconfig.
- **FP36-F-17** MUST document the feature (`docs/namespaces.md`): purpose, profiles, roles, tokens, revocation and what happens on removal, and the limits: isolation only as strong as quota, the Calico policy and Pod Security Admission; Services exposed outside are reachable for everybody; not a replacement for multi-tenancy platforms.

**Acceptance criteria**

- [x] A namespace with a profile is rolled out as add-on after a preview; quota, LimitRange, network isolation and Pod Security labels are in place, and snapshot tests cover every profile.
- [x] With the kubeconfig of a service account with role `edit`, a deployment in its namespace works; other namespaces, cluster-wide resources, quota, LimitRange and the Calico policy are refused, and so are tokens, impersonation and Secrets in `capi-navigator-accounts` (`kubectl auth can-i`).
- [x] A pod of one managed namespace cannot reach a pod of another; within the namespace it can. A LoadBalancer Service and, if its namespace is allowed, an ingress controller reach the pods, also through another node. Exceeding the quota is refused by the API server.
- [x] A standard NetworkPolicy of the team still takes effect inside its namespace.
- [x] A cluster whose distribution plugin declares another CNI cannot be selected and is refused by the backend (tests).
- [x] A token stops working after its lifetime and within seconds after it is revoked; other tokens of the account keep working. A second download issues a new token.
- [x] Removing the label or the add-on keeps the namespace with its data, quota and isolation and ends the access; a new add-on of the same name takes the namespace over. Only the separate deletion removes it.
- [x] A quota deleted in the cluster is shown as drift and restored on request.
- [x] No token appears in logs, audit events, live streams or other responses (tests).
- [x] After a restart of the app everything is listed again; removing the app leaves namespaces and accounts working.
- [x] Viewers cannot use the feature, operators only within their scope (permission test).
- [x] Live acceptance with RKE2, k0s and kubeadm on one infrastructure.

Live acceptance on Proxmox VE (2026-11-24, through the API of the dev backend, CAAPH v0.6.4, Kubernetes v1.36.6): RKE2 with two nodes, k0s and kubeadm as all-in-one clusters, 37 to 39 checks each; on k0s also the selector by label, a restart of the backend and the whole flow in the real UI (create, issue, revoke, end access, delete). Releases were installed within 5 to 20 s, 7 days of lifetime were granted in full. Quota exceeded and the lifetime of a token were checked on kind (v1.37.0, Calico v3.33.0). Repeated on 2026-11-25 with CAAPH v0.6.6, RKE2 v1.36.6+rke2r2 and, for kubeadm, Calico v3.33.1: all 37 to 40 checks passed. Findings:

- A token ends up to a minute after the time shown: Kubernetes allows one minute of leeway (measured: valid 55 s, refused 65 s after the expiry; `jwt.DefaultLeeway` in its source). A revoked token is refused within seconds (0 to 16 s).
- The first requests to a NodePort on a fresh cluster sometimes timed out (k0s, once RKE2) and worked from then on; LoadBalancer Services always answered. Found on 2026-11-25: the timeouts come from the path between the test machine (WSL) and the cluster, not from the cluster. At the same moment, three requests from the test machine timed out and six from the Proxmox VE host were answered in under 1 ms. Six namespaces polled for 45 s each, with and without the policy, had no timeout at all.
- `kubectl auth can-i list namespaces` says yes with a namespace as default of the kubeconfig, because `view` may read the own namespace object; listing namespaces is refused.
- Namespaces being deleted were offered for taking over; they are now shown as such.

### FP-37: Self-service for namespace users (optional)

**Goal:** people who work in a managed namespace (FP-36) sign in to the app and get their token or kubeconfig themselves, instead of the cluster owner issuing and passing on a new one at least every 7 days. They see only their own namespaces. A page of its own beside the existing ones, not a filter on them: reading stays global for everybody with `view` (FP19-F-04). Needs FP-36. Two parts; part 2 only after part 1 is done.

**Requirements, part 1: own page and tokens**

- **FP37-F-01** MUST add a built-in role "namespace user" without `view`: it grants nothing but the endpoints of this pack and the person's own account (sign-in, sign-out, password). Every other endpoint and live stream answers 403. Today every role implies `view` (FP19-F-02 and the permission check); this becomes the one exception, with an ADR and a test over all endpoints.
- **FP37-F-02** MUST let the cluster owner assign people to a service account in the namespace form (FP-36): local users, OIDC people (by `sub`, FP-14) and OIDC groups. The owner picks them from a reduced list (user names, mapped groups and persons; no roles, no technical users) that needs `clusters.access`. The assignment is stored with the form model on the `HelmChartProxy`, no new CRD, with the UID of a local user and the issuer of OIDC people and groups; only `clusters.access` sees it (ADR-0041). It grants nothing else in the app and works for people of every role.
- **FP37-F-03** MUST offer a page "My namespaces" to every assigned person: cluster, namespace, role, quota usage, and their own tokens with expiry. The list is filtered in the backend from the assignments, never in the browser; names of other clusters, namespaces, accounts and people do not appear.
- **FP37-F-04** MUST let them issue a token or kubeconfig for an assigned account under the rules of FP36-F-08 to F-10, and revoke only tokens they issued themselves. Cluster owners see and revoke all (FP36-F-11).
- **FP37-F-05** MUST check the assignment on every request, so removing a person takes effect at once for new tokens; tokens already issued stay valid until they expire or are revoked, and the form offers to revoke those of a removed person.
- **FP37-F-06** MUST write an `AuditEvent` for every token issued or revoked (person, cluster, namespace, account; never the token) and limit the number of valid tokens per person and account.
- **FP37-F-07** MUST describe the endpoints in the OpenAPI document (FP-23). API tokens of the app (FP-22) are not available to namespace users.

**Requirements, part 2: dashboard of the own namespace**

- **FP37-F-08** SHOULD show a read-only dashboard of an assigned namespace: workloads, pods, events, quota. Nothing about nodes, other namespaces or the cluster's infrastructure; built as its own query limited to the namespace, not by filtering the cluster dashboard (FP-18).

**Acceptance criteria**

- [x] A test over all endpoints and live streams shows that a namespace user gets 403 everywhere except the endpoints of this pack and the own account; viewer, operator and admin keep their access unchanged.
- [x] A namespace user with one assignment sees exactly this namespace; guessing names of other clusters, namespaces or accounts in the API gives the same answer as for ones that do not exist.
- [x] The person issues a kubeconfig and works with it; a removed person gets no new token.
- [x] Assignment by OIDC group works with Dex.
- [x] Part 2: the dashboard of one namespace shows nothing of another.

Live acceptance of part 1 (2026-11-25, Proxmox VE, RKE2 v1.36.6+rke2r2, a second app instance with Dex): 38 checks through the API and the whole flow in the real UI. Findings:

- Creating a cluster from an unknown blueprint answered 404 instead of 403, so anybody signed in could guess blueprint names; fixed in the guard.
- A revoked token was refused after 11 s; an assignment left the Helm release at its revision.

Part 2 (same day and cluster): the dashboard is read by impersonating the assigned service account, so Kubernetes itself limits it to the namespace. None of 29 pods of other namespaces and no node name or address appeared.

### FP-38: Backup of the home cluster (optional)

**Goal:** an admin backs up the whole state of the app in the home cluster and can restore it into a new home cluster, for example after losing the cluster or moving the app. The backup is an encrypted archive: first downloaded by hand, later written to S3 on a schedule. Backing up the management clusters (CAPI objects, CA secrets, hosted etcd) is a separate pack. Two parts; part 2 only after part 1 is done.

**Requirements, part 1: manual backup and download**

- **FP38-F-01** MUST store the backup settings in one `NavigatorBackupSettings` resource named `default` in the app namespace: the OpenPGP public keys of the recipients and whether audit events are included (default: yes). No new state outside the home cluster (hard rule 1).
- **FP38-F-02** MUST accept only OpenPGP public keys that can encrypt: private keys, expired or revoked keys and keys without an encryption subkey are refused with an understandable message. The settings show fingerprint, user ID and expiry of each key and warn 30 days before a key expires. A backup needs at least one key; it is encrypted to all of them, so each recipient can decrypt it alone.
- **FP38-F-03** MUST include all resources of the app's CRDs in the app namespace, the app's Secrets (management cluster credentials, password hashes, OIDC client secret, Helm repository credentials, session key) and the ConfigMap of the preset overrides. It MUST leave out Leases, the Secret of the initial admin password, Events and the objects of the Helm chart (they come back with `helm install`). The content is selected by the app's labels and known names, never by "everything in the namespace".
- **FP38-F-04** MUST write a `tar.gz` archive, encrypted with OpenPGP (`capi-navigator-home-<UTC time>.tar.gz.gpg`), that can be restored without the app: after `gpg -d`, the YAML files can be applied with `kubectl apply`, numbered in restore order (Secrets and ConfigMaps first). They are cleaned of `uid`, `resourceVersion`, `creationTimestamp`, `managedFields`, `generation` and `namespace`, so they can be restored into another namespace. The archive contains a `manifest.json` (app version, namespace, time, who created it, number of objects per kind, SHA-256 of every file) and a `RESTORE.md`.
- **FP38-F-05** MUST build the archive and encrypt it in the backend's memory before the first byte leaves it: nothing is written to disk, nothing of the content is logged, and the HTTP response carries only ciphertext (buffered instead of streamed, so a failure ends in an error response, ADR-0044). The app never holds a private key (ADR for hard rule 8). The OpenPGP library is openpgp.js (LGPL-3.0+), allowed as a named exception in the license gate (ADR).
- **FP38-F-06** MUST require a new platform permission `backup.manage` (not scopable) for the settings and for every backup. The built-in admin has it; viewer and operator do not (pinned test, hard rule 9).
- **FP38-F-07** MUST write an `AuditEvent` for every backup (who, number of objects, fingerprints of the keys; never the content) and for every change of the settings.
- **FP38-F-08** MUST document the restore and test it: install the chart of the same version into an empty home cluster, scale the backend to zero, decrypt and apply the archive, scale up. Afterwards users, roles, tokens, connections, blueprints and settings work as before. A restore into a newer app version is supported while the CRD version (`v1alpha1`) is the same.
- **FP38-F-09** MUST offer a page "Backup" for admins (keys, content, "Download backup") and describe the endpoints in the OpenAPI document (FP-23). The page explains how to create a fitting key and how to restore, with the commands of the installation filled in; restoring stays outside the app (gpg, helm, kubectl), there is no restore in the web UI.

**Requirements, part 2: scheduled backup to S3**

- **FP38-F-10** MUST add a schedule (cron expression in UTC) and an S3 target to the settings: bucket, prefix, region, optional endpoint and path-style addressing for S3-compatible storage (MinIO, Ceph), optional CA certificate, or no certificate check for self-signed test setups (off by default, with a warning). The access key lives in the Secret `capi-navigator-backup-s3` and is never returned (hard rule 8); this Secret is part of the backup content (FP38-F-03), so a restored app writes to the same target.
- **FP38-F-11** MUST run a scheduled backup in exactly one backend replica (a Lease, as for the audit cleanup). A run missed while the app was down is not repeated; the next one runs on schedule. The upload goes through the app's proxy settings (FP29-F-01).
- **FP38-F-12** MUST keep the last N backups (default 14) and delete only older objects under the prefix whose names the app wrote; other objects in the bucket are never touched.
- **FP38-F-13** MUST show the result of the last runs (time, result, object key, size, error with hint) in the status of the settings and on the page, and write an `AuditEvent` for every run.
- **FP38-F-14** MUST offer "Test connection" (write, read and delete a test object) and "Back up now" to S3.

**Acceptance criteria**

- [x] Part 1: a downloaded backup decrypts with `gpg -d` and the key of every recipient, and contains no plaintext secret before decryption.
- [x] Part 1: restored into a new kind cluster, the app signs in local users with their passwords, accepts the existing API tokens, and reaches its management clusters; the archive contains no Lease, no initial admin password and nothing outside the app's objects.
- [x] Part 1: viewer and operator get 403 on every backup endpoint; every backup writes an `AuditEvent`.
- [x] Part 2: with two backend replicas, a schedule writes exactly one backup per run to S3-compatible storage, and the oldest is deleted beyond the retention; other objects in the bucket remain.
- [x] Part 2: a failed upload is shown with its reason on the page and in the audit log.

Acceptance of part 2 (2026-11-27, ADR-0046): SeaweedFS as S3-compatible storage in the kind cluster (MinIO no longer publishes its images), path-style addressing, two backends against the same home cluster with different pod names and a schedule of every minute. Three due times gave three backups and three `backup.s3.scheduled` events, all from the replica holding the Lease; with a retention of 2 the oldest was deleted, a foreign object below the prefix and a backup-like object outside it remained. An uploaded backup decrypted with gpg. "Test connection" passed with the right key and explained a wrong one; a manual run with a wrong key answered 502, was listed with its reason and audited as failure. The access key never appeared in a response. A CI step now takes a backup with the chart's own RBAC, since the first version listed Secrets, which the chart's Role does not allow.

Acceptance of part 1 (2026-11-27, ADR-0044, ADR-0045): a backup of the development app (1115 objects, 1091 of them audit events) decrypted with `gpg -d`, its SHA-256 sums matched, and it was applied with `kubectl apply --server-side` to a new kind cluster. A second backend against it signed in the admin with the old password, refused a wrong one, accepted an existing API token, and reached its connection after a test; no initial admin password was created. Connections show "Unknown" until tested, because status is not restored (RESTORE.md says so). The E2E test downloads a backup through the page and opens it with gpg and tar. API tokens may download, but not change the keys.

### FP-39: Backup of the management clusters (optional)

**Goal:** an admin backs up what the workload clusters need in a management cluster: the CAPI objects with the CA Secrets, the credentials, the provider installations and the add-ons. After losing a management cluster, a new one takes the workload clusters over without new machines and without new CAs. The app only writes the backup; it is restored with `clusterctl move --from-directory` and `kubectl`, without the app (ADR-0047). Needs FP-38 (keys, settings, S3). Two parts; part 2 only after part 1 is done.

**Requirements, part 1: backup and download per management cluster**

- **FP39-F-01** MUST back up one management cluster per archive, encrypted to the recipient keys of FP-38 (`capi-navigator-mgmt-<connection>-<UTC time>.tar.gz.gpg`), built and encrypted in memory as in FP38-F-05. The app reads through the Kubernetes API with the connection's permissions (NF-02), runs no `clusterctl` and never changes the source: no pause, no labels, no annotations.
- **FP39-F-02** MUST select the CAPI part by a pure function: all objects of CRDs labelled `clusterctl.cluster.x-k8s.io` (storage version) in the workload namespaces, that is namespaces holding a Cluster, ClusterClass, ClusterResourceSet or an object of a CRD labelled `clusterctl.cluster.x-k8s.io/move-hierarchy`, plus cluster-scoped objects of such CRDs. Provider namespaces and the objects of cert-manager are never included.
- **FP39-F-03** MUST add the Secrets and ConfigMaps of the workload namespaces that an included object owns, that carry a CAPI name (`<cluster>-kubeconfig`, `-ca`, `-etcd`, `-sa`, `-proxy`, `-apiserver-etcd-client`), or that carry the app's label `capi-navigator.io/managed-by` (Proxmox credential copies, Helm repository Secrets, cloud configs). The app's own ones get the label `clusterctl.cluster.x-k8s.io/move` in the archive, so clusterctl restores them although nothing owns them.
- **FP39-F-04** MUST add a provider part, restored with `kubectl apply --server-side` before the CAPI part: the provider namespaces, the CAPI Operator provider resources with their configuration Secrets, the CA bundle and proxy CA Secrets the app created there, the credential Secrets (`capi-navigator-credential-<name>`, in the namespace of the infrastructure provider) and the cluster-scoped identities. This part is cleaned like the FP-38 archive (no `uid`, `resourceVersion`, owner references, `managedFields` or status). The identities are also part of the CAPI part, so clusterctl finds every owner. cert-manager, the CAPI Operator and ORC are not backed up; the archive names their versions.
- **FP39-F-05** MUST write the CAPI part in the format `clusterctl move --from-directory` reads: a folder `capi/` with nothing but manifests, one YAML file per namespace and one for cluster-scoped objects. `uid` and `ownerReferences` stay (clusterctl builds the object graph from them); `managedFields`, `resourceVersion`, `generation`, `creationTimestamp` and `status` are removed; every Cluster has `spec.paused: true`. Status is not backed up; the controllers rebuild it (ADR-0047). The archive also contains `manifest.json` (app version, connection, versions of CAPI, providers, cert-manager, CAPI Operator and ORC, objects per kind and namespace, SHA-256 of every file, left-out clusters, warnings) and `RESTORE.md`.
- **FP39-F-06** MUST leave out clusters with a hosted control plane together with every object of their hierarchy, since their etcd lives in a PVC that the backup cannot restore (FP-24). The bootstrap flavor plugin names the hosted control plane kinds (hard rule 10). Preview, archive and run list the left-out clusters by name.
- **FP39-F-07** MUST NOT stop at clusters in the middle of a change (not provisioned, a machine without node, an object being deleted): they are backed up as they are and listed as warnings in the preview, the archive and the run.
- **FP39-F-08** MUST document the restore and test it: install cert-manager and the CAPI Operator in an empty management cluster, apply the provider part and wait until the providers are ready, install ORC where the archive names it, then `clusterctl move --from-directory capi/ --to-kubeconfig <new>` with the clusterctl version of the CAPI minor version in the archive. `RESTORE.md` says that the old management cluster must be gone or its clusters paused, that the target must not contain these objects, that `--dry-run` does nothing in this mode, and how to point the app's connection to the new cluster.
- **FP39-F-09** MUST extend the backup page (FP38-F-09) with a section per management connection: preview (objects per kind, left-out clusters, warnings, missing permissions) and "Download backup". Same permission `backup.manage` (FP38-F-06); every backup writes an `AuditEvent` with connection, number of objects and key fingerprints, never the content. The endpoints are described in the OpenAPI document (FP-23).
- **FP39-F-10** MUST name in the preview every selected kind the connection cannot read and refuse the backup of that connection until it can: a backup without some objects could lose whole parts of the object graph on restore. The minimal ClusterRole of the access manifests (NF-03) gets read access (get, list) to the further API groups whose CRDs carry the clusterctl label (`ipam.cluster.x-k8s.io`, `runtime.cluster.x-k8s.io`, `k0smotron.io`,
`openstack.k-orc.cloud`); it can already read Secrets and ConfigMaps.

**Requirements, part 2: scheduled backup to S3**

- **FP39-F-11** MUST list in the backup settings which management connections are included in the schedule (default: none). A scheduled or manual S3 run backs up the home cluster (FP-38) and each listed management cluster with the same keys, target and schedule.
- **FP39-F-12** MUST store management cluster backups under `<prefix>mgmt/<connection>/` and apply the retention per folder, deleting only names the app wrote (FP38-F-12).
- **FP39-F-13** MUST record the result per target in the runs of the settings (FP38-F-13): a connection that cannot be reached or read fails alone, the others are still written. Every run writes one `AuditEvent` with the result per target.

**Acceptance criteria**

- [x] Part 1: on kind with CAPD, a downloaded backup restored into a new management cluster after deleting the old one adopts the workload cluster: the same machines, the same CA fingerprints, add-ons not reinstalled, scaling works afterwards; the app's credential Secrets and identities are back.
- [x] Part 1: the archive contains no object of cert-manager, no provider-internal Secret and no hosted cluster; hosted clusters and clusters in the middle of a change are listed; the source is unchanged (no `spec.paused`, no new labels).
- [x] Part 1: live on Proxmox VE with RKE2 or k0s and an IP address pool, restored into a new management cluster; for OpenStack and AWS, the credential with its identity is restored and a cluster is reconciled afterwards (with the user's approval for cloud resources).
- [x] Part 1: viewer and operator get 403 on every endpoint; every backup writes an `AuditEvent`; a connection that cannot read a selected kind is named with that kind in the preview, and its backup is refused instead of written incomplete.
- [x] Part 2: a scheduled run writes the home backup and one backup per listed management cluster; an unreachable connection is recorded with its reason while the others are written; the retention deletes only within each folder.

Acceptance of part 1 on kind (2026-11-28, ADR-0047): a management cluster with cert-manager v1.21.3 and the CAPI Operator v0.30.1, six providers installed through it (CAPI, kubeadm bootstrap and control plane, CAPD, CAAPH, IPAM in-cluster, all as the app installs them), a kubeadm workload cluster with Calico through a ClusterResourceSet, metrics-server through CAAPH, an IP pool, an app credential Secret in the provider namespace and one in the workload namespace, and a hosted cluster in a second namespace. The development app was connected with the token of the minimal ClusterRole and read everything; the preview listed the hosted cluster as left out, and the source was not paused. The downloaded archive (42 objects) decrypted with gpg. After deleting the management cluster, a new one got cert-manager and the operator, `providers/` was applied (all six providers ready, the credential Secret back), and `clusterctl move --from-directory capi/` (v1.14.4) restored the rest: the same machines and containers, the same CA fingerprints, the Helm release still at revision 1, the IP pool and the app's Secret back; scaling the workers from 1 to 2 joined a new node. The connection, pointed to the new cluster, showed the cluster as provisioned. Every download wrote a `backup.management.create` event. Live acceptance on OpenStack (Infomaniak) and AWS (eu-central-1), 2026-11-28: one kind management cluster with the CAPI Operator, ORC v2.6.0, CAPO v0.15.2 and CAPA v2.13.1, the credentials `infomaniak` and `aws` with their identities, connected through the minimal ClusterRole; one RKE2 cluster on each cloud (one control plane node, one worker) created through the app and backed up through the app. After deleting the management cluster, a new one got the provider part, the identities and `clusterctl move --from-directory capi/`. Both clusters became available after twelve seconds with the same instances and CAs, and with the same network, subnet, router and load balancer (OpenStack) and VPC, subnets, security groups and ELB (AWS): CAPO and CAPA created nothing new. Scaling the workers to two joined a new AWS node; on OpenStack the new server was refused by the project's core quota (18 of 20 used), after CAPO had authenticated with the restored identity. The first restore attempt found a defect: a label value `off` was written as unquoted YAML 1.2, which clusterctl's YAML 1.1 parser reads as a boolean; both backups now write YAML 1.1 (fixed, test added). Both clusters were deleted with their cloud resources afterwards.

Live acceptance of part 1 on Proxmox VE (2026-11-28): a separate kind management cluster with the CAPI Operator got the providers of the development app (CAPI, RKE2, k0smotron, CAPMOX v0.9.2 with its CA bundle, IPAM, CAAPH) and the Proxmox credential, and was connected through the minimal ClusterRole. A cluster with one control plane node and one worker (template 7211, node addresses from 192.168.10.71–.89) was created through the app, backed up through the app, the management cluster deleted, and the backup restored into a new one with `kubectl apply` and `clusterctl move --from-directory`, once with RKE2 v1.36.6+rke2r2 and once with k0s v1.36.6+k0s.0. Both times the same virtual machines (provider IDs) and the same CAs (RKE2: `ca`, `etcd`, `cca`, `peer-etcd`; k0s: `ca`, `etcd`, `sa`, `proxy`) were adopted, CCM, CSI and kube-vip stayed at Helm revision 1, and scaling the workers to two placed the new machine on the next address of the restored IP pool. With k0s the first restore left the old worker not ready: k0smotron re-applies its bootstrap data Secret without force and conflicted with clusterctl's copy. Since the k0s plugin names `K0sWorkerConfig` (ADR-0047), its data Secrets are left out; the second restore was available after seven seconds without any manual step. The live test also showed that the minimal ClusterRole could not create a cluster in a new namespace (it lacked `patch` on namespaces); fixed.

Acceptance of part 2 on kind (2026-11-28): SeaweedFS 4.55 as S3-compatible storage, a schedule of every minute with a retention of 2, the home cluster plus two management connections: `fp39-src` (a kind management cluster with the CAPI Operator and six providers, through the minimal ClusterRole) and `fp39-gone` (unreachable). Every run uploaded the home backup and the backup of `fp39-src` to `nav/mgmt/fp39-src/`, recorded `fp39-gone` as failed with its reason and hint, and was marked failed overall; the retention kept two backups in each folder and left a foreign file in the management folder alone. A management backup taken from the bucket decrypted with gpg. Every run wrote a `backup.s3.scheduled` event naming what was uploaded and why `fp39-gone` failed.

### FP-40: Blueprints in the web UI (optional)

**Goal:** blueprints become usable without the API and without a real cluster. Admins build and change a blueprint's base spec in the cluster wizard. Users order clusters from blueprints in the UI with a simple form. A new permission lets a role order from blueprints without composing clusters freely, as a guard rail for self-service. Ordering applies without a preview, as through the API: the blueprint is the reviewed preview (ADR-0035, ADR-0048). Needs FP-34. Two parts; part 2 only after part 1 is done.

**Requirements, part 1: blueprints from the wizard**

- **FP40-F-01** MUST offer "Save as blueprint…" in the last step of the wizard, beside "Create cluster" and visually secondary, for users with `blueprints.manage` only. It creates nothing in the management cluster: it opens the blueprint editor (FP34-F-11) with the wizard's cluster spec as base spec. Parameters, limits and pools are set there, and saving needs a check without blockers as before (FP34-F-04). The step says that this path creates no cloud resources.
- **FP40-F-02** MUST offer "Edit base spec in wizard" in the blueprint editor, for new and for saved blueprints: the wizard opens filled from the base spec and returns to the same blueprint with "Save as blueprint…". The name in the wizard stays the example name of the check. Parameters, limits and pools stay in the blueprint editor; a parameter that no longer fits the changed base spec (a removed worker pool, a version outside the catalog) is shown as an error there.
- **FP40-F-03** MUST fill the wizard from a cluster spec completely: for every spec the wizard can create, spec → wizard → spec gives the same spec, checked by a test over the specs of the transformation snapshot tests. Fields the wizard cannot show yet block "Edit base spec in wizard" with a message instead of being dropped.
- **FP40-F-04** MUST let users with `blueprints.manage` open the wizard for a blueprint and use its cloud lookups (machine sizes, images, networks), which so far need `clusters.create` (FP19-F-05). Without `clusters.create` the wizard offers only "Save as blueprint…".
- **FP40-F-05** MUST keep a blueprint created or changed through the wizard a regular blueprint: same CRD, same check, same `AuditEvent`s (FP34-F-12); changes apply only to clusters created afterwards (FP34-F-08).

**Requirements, part 2: ordering in the UI**

- **FP40-F-06** MUST add the permission `clusters.order`: create clusters from blueprints, through the UI and `POST …/blueprints/{name}/clusters`, in the blueprint's namespace. It is scopable, part of the built-in roles operator and admin (operator holds all `clusters.*`), and grants neither the wizard nor `POST …/clusters`. The blueprint endpoint accepts `clusters.order` or `clusters.create`, so existing custom roles and API tokens keep working. The built-in roles keep their access (FP19-F-01, endpoint matrix test). No new built-in role: a role that only orders is a custom role, e.g. `view`, `clusters.order`, `clusters.kubeconfig` and `clusters.delete`, assigned for the blueprint's namespace.
- **FP40-F-07** MUST start "Create cluster" in the cluster list with a choice: "From blueprint" (the blueprints the user may order from, by namespace scope) and "Custom" (the wizard, only with `clusters.create` in at least one namespace). A user with only `clusters.order` goes directly to the blueprints; without any blueprint to order from, the page says so and names the role an admin can assign.
- **FP40-F-08** MUST provide an order form per blueprint: cluster name; per worker pool the number of workers within the limits and the machine size from the blueprint's choices; the Kubernetes version from its list where offered; optional additional labels (rules of FP34-F-05). Everything else is shown read-only: connection, namespace, infrastructure provider, credential, distribution, topology, add-ons and the blueprint's labels. The form validates with the same Zod schema as the API (hard rule 2) and shows the API's messages at their fields. Every field has help text with its default and, in learn mode, the CAPI field it maps to (POS-04).
- **FP40-F-09** MUST create the cluster from the form without a preview (ADR-0035, ADR-0048) and then open its detail view. The form says before ordering that the cluster cannot be changed in self-service and that an admin can change worker counts and machine sizes within the limits of the blueprint (FP40-F-10).
- **FP40-F-10** MUST let users with `blueprints.manage` change the worker count and the machine size of each worker pool of a blueprint cluster within the limits and choices of its blueprint as it is now, with preview (hard rule 6); a new size creates new templates (hard rule 5). Values outside the limits answer `400` and name the limits. Every other change stays refused (FP34-F-07); the Kubernetes upgrade and the reapply stay as they are. On a provider with an address pool (FP34-F-14), more workers take further free addresses from the blueprint's pool, orders and changes of a connection run one after another, and an exhausted pool refuses the change with `409`.
- **FP40-F-11** MUST describe the changed endpoints in the OpenAPI document (FP-23) and write `AuditEvent`s as before: an order through the UI is `cluster.create-from-blueprint`, a parameter change is a cluster change that names the blueprint.
- **FP40-F-12** MUST update `docs/blueprints.md`: saving from the wizard, ordering in the UI, `clusters.order` with an example role, the changes admins can make, and `clusters.order` instead of `clusters.create` as the recommendation for technical users of a client such as a service broker. The API of FP-34 stays unchanged.

**Acceptance criteria**

- [x] Part 1: an admin saves a blueprint from the wizard without creating a cluster; only the dry run reaches the management cluster. Saving is refused while the check has blockers. The button is missing for users without `blueprints.manage`.
- [x] Part 1: spec → wizard → spec is unchanged for every snapshot spec (test); a spec with fields the wizard cannot show blocks "Edit base spec in wizard" with a message.
- [x] Part 1: an admin changes the base spec of a saved blueprint in the wizard (e.g. an added add-on); the blueprint is changed after a check, its existing clusters are not.
- [x] Part 1: a Playwright test covers saving a blueprint from the wizard and editing its base spec in the wizard.
- [x] Part 2: a custom role with `view` and `clusters.order` in `home/team-a` orders a cluster from a blueprint in `team-a`, in the UI and with `curl`. It gets `403` for `POST …/clusters`, for the wizard's cloud lookups and for a blueprint in another namespace; the UI shows no "Custom".
- [x] Part 2: the endpoint matrix test shows unchanged access for viewer, operator, admin and namespace user; a custom role with `clusters.create` still orders from a blueprint.
- [x] Part 2: the order form refuses values outside the limits with the API's messages; the ordered cluster carries the blueprint annotation and becomes ready.
- [x] Part 2: an admin changes the worker count and the machine size of a pool of a blueprint cluster with preview; values outside the limits answer `400`; other changes and changes by users without `blueprints.manage` are refused as before.
- [x] Part 2: scaling a Proxmox VE blueprint cluster up takes free addresses of the blueprint's pool; an exhausted pool answers `409` and changes nothing (tests).
- [x] Part 2: live on Proxmox VE and OpenStack, a user with only `clusters.order` orders a cluster in the UI or with `curl`, and an admin scales it within the limits (on Proxmox VE taking further addresses of the pool).
- [x] Part 2: a Playwright test covers ordering from a blueprint.

Acceptance of part 1 (2026-11-30): the wizard's spec is built in `packages/shared` (`specFromDraft`), and `draftFromSpec` fills the wizard again; `wizardGaps` builds the spec once more and names every difference. All specs of the transformation snapshot tests (OpenStack, AWS, Google Cloud, Proxmox VE; RKE2, k0s, kubeadm; standard, all-in-one with one, three and five nodes, hosted, air-gapped, bastion, root disks, node customization, mirrors, LoadBalancer addresses) and the base specs of the blueprint snapshots round-trip without loss; the snapshots are unchanged. What only a running cluster carries (rebuild times, resolved air-gap artifacts, the blueprint binding, a disabled bastion, the unused machine fields of a hosted control plane) is ignored; the rollout settings of a single pool and a running upgrade are named as gaps (tests). Read-only against the development app on kind: the base specs of the eight saved blueprints (OpenStack and AWS, RKE2 and k0s, standard and all-in-one) have no gaps. The Playwright test answers blueprints, credentials and cloud lookups from fixtures: an admin edits the base spec of a saved blueprint in the wizard and saves it, and the saved request keeps every field of the base spec and the parameters; an admin builds a new cluster in the wizard, saves it as blueprint, and no cluster is created; a wizard opened for a blueprint after a reload says that the editor is gone. The route matrix test pins that the selection lists and the cluster preview accept `blueprints.manage` while creating a cluster still needs `clusters.create`.

Part 2, tests (2026-12-01): `clusters.order` is scopable and part of operator and admin; the endpoint matrix test pins unchanged access of the built-in roles, and a route test shows that a role with only `view` and `clusters.order` reaches no mutating endpoint but `POST …/blueprints/{name}/clusters`. Over HTTP, a custom role with `clusters.order` in `osb` orders there and gets `403` in another namespace and for managing blueprints; a custom role with only `clusters.create` still orders. The order endpoint returns `fieldErrors`; the order form checks with the same schema (`orderIssues`) and shows them at their fields. `blueprintChangeVerdict` allows admins the worker count and machine size of offered pools within the limits (`400` outside, `409` for everything else, for operators and for a deleted blueprint), tested in shared and over HTTP with preview, template rotation and an audit event naming the blueprint. On Proxmox VE more workers take the next free addresses of the pool and keep their own, scaling down keeps them, and an exhausted pool answers `409` (shared and HTTP tests); orders and such changes of a connection run in one queue. The Playwright test answers blueprints and orders from fixtures: an admin chooses between blueprint and wizard; a session with only `clusters.order` goes straight to the blueprints of its namespace, sees no "Custom", gets the limits and the API's field messages, and orders without a preview. Live acceptance (2026-12-01) on the development app with a custom role of only `view` and `clusters.order`, assigned for one namespace, and two test blueprints there:
- **OpenStack (Infomaniak).** The person ordered in the UI. The blueprint page showed only the blueprints of that namespace and no "Custom". Four workers above the limit of three were marked at the field. The cluster got a node network of the blueprint's pool, carried the blueprint annotation and became ready.
- **Refusals with `curl` in the same session.** `POST …/clusters`, the cluster preview, the cloud lookups and a blueprint in another namespace answered `403`; an order above the limits answered `400` with `fieldErrors`.
- **Proxmox VE.** The order with `curl` took the API address and three node addresses of a pool of seven, and the cluster became ready.
- **Admin changes.** As admin, scaling to two workers on OpenStack and to three on Proxmox VE was previewed and applied. Proxmox VE took the next two free addresses, which CAPMOX accepted, and the third worker got one of them. Five workers answered `409` because only one address was left. Four workers on OpenStack, another machine size, the size of the control plane and labels answered `400` or `409`; the person who only orders got `403` for changes.
- **Machine size.** The size change rotated the OpenStackMachineTemplate, and the first worker came up with the new flavor; the second stopped at the project's core quota (cloud limit, not a defect). Both clusters were deleted afterwards.

## 7. Non-functional requirements

These requirements apply to all feature packs and are checked in every pack.

### Security

- **NF-01** MUST store all credentials (passwords, kubeconfigs, service account tokens, cloud credentials, Helm repository credentials) only in Kubernetes Secrets and never output them in logs or API responses.
- **NF-02** MUST execute every Kubernetes operation with the permissions of the stored connection; the app never escalates privileges.
- **NF-03** SHOULD ship an example of a minimal ClusterRole the app needs on the management cluster.
- **NF-04** MUST provide CSRF protection, a content security policy and rate limiting on login endpoints.
- **NF-05** MUST keep dependencies updated via Dependabot or Renovate.
- **NF-21** SHOULD scan the container image for known vulnerabilities in CI, before every release and on demand for the published image (a weekly schedule MAY be switched on); high or critical vulnerabilities with a fix are reported as a warning in the run, without failing the build or the release (ADR-0049).

### Usability

- **NF-06** MUST translate Kubernetes API errors into understandable messages with a hint for resolution; the original error stays expandable.
- **NF-07** MUST be able to show every mutating action as a YAML preview beforehand (“What will be applied?”).
- **NF-08** MUST explain every form field with short help (tooltip or hint text), including its default value.
- **NF-09** MUST route all UI texts through vue-i18n. The MVP ships English only; further languages (e.g. German) MAY be added later without code changes.
- **NF-10** SHOULD support light and dark mode.

### Performance and robustness

- **NF-11** MUST update lists and status via Kubernetes watches rather than polling, with automatic re-establishment of dropped watches.
- **NF-12** MUST remain responsive with 50 workload clusters per management cluster (page load under 2 seconds).
- **NF-13** MUST be idempotent: applying the same spec again changes nothing (server-side apply with a fixed field manager `capi-navigator`).

### Quality and testing

- **NF-14** MUST cover transformations with snapshot tests (one file per topology and provider).
- **NF-15** MUST cover backend services with unit tests; target at least 70 % line coverage in the backend.
- **NF-16** SHOULD run integration tests against a kind cluster with the CAPI Operator in CI.
- **NF-17** SHOULD test the main flows (login, install provider, cluster wizard up to the preview, replica and flavor change, Helm assignment) with Playwright.

### Operations and observability

- **NF-18** MUST write structured JSON logs.
- **NF-19** SHOULD expose Prometheus metrics at `/metrics`.
- **NF-20** MUST provide liveness and readiness endpoints for Kubernetes.

## 8. Outlook, open questions and notes for Claude Code

### Outlook after FP-10

- **FP-11: Further infrastructure providers** (e.g. Azure, Hetzner), purely as new plugins as described in section 5. AWS is part of FP-4 and FP-5; Google Cloud is specified as FP-25 in section 6.
- **FP-12: ClusterClass support**, so teams can offer their own cluster templates in the UI. Cluster blueprints (FP-34) cover the ordering side without ClusterClass: they produce ordinary cluster specs.
- **FP-13: Fleet view** across multiple management clusters, including bulk upgrades, bulk rebuilds and bulk add-on rollouts.
- **FP-14: External identity provider**: specified above as an optional pack (OpenID Connect sign-in with group mapping).
- **FP-15: Immutable OS images** such as openSUSE MicroOS. To check first: MicroOS is usually configured with Ignition or Combustion rather than cloud-init, so it may need its own bootstrap path.
- **FP-16: Operation behind an HTTP(S) proxy** (optional, after FP-10), for OpenStack in an own data center. The management side (stages b and c: the app through Helm values, the provider controllers through a proxy per connection, a custom CA) is delivered as part A of FP-29; workload clusters behind a proxy (stage a) remain open. Agreed scope:
  - The proxy is configured and enabled **per cluster**: per management cluster connection (CAPI Operator, providers, CAAPH, backend access) and per workload cluster (defaults from the management cluster connection, overridable or disabled per cluster). Hybrid setups are supported, e.g. management cluster in the intranet behind a proxy and workload clusters on a public cloud without one, or the other way round.
  - Workload clusters: `httpProxy`, `httpsProxy` and `noProxy` in the cluster spec. Each `BootstrapFlavorPlugin` writes its own proxy configuration (RKE2: `/etc/default/rke2-server|rke2-agent` plus exports for the install script; k0s and kubeadm analogous, including apt/dnf), each `InfraProviderPlugin` contributes its `NO_PROXY` entries. `NO_PROXY` is derived automatically (pod, service and node CIDRs, `.svc`, `.cluster.local`, `localhost`, API server endpoint, `169.254.169.254`, cloud API endpoints) and can be extended. CCM and CSI get the proxy through their Helm values.
  - The proxy intercepts TLS: a custom CA certificate (stored as a Secret) is distributed to the nodes (system trust store and container runtime), the backend (`NODE_EXTRA_CA_CERTS`), the CAPI Operator, the providers, CAAPH, CCM and CSI.
  - No proxy authentication (server-to-server in the data center); proxy URLs end up in the node user data and must not contain credentials.
  - Stages: (a) workload clusters, (b) management side, (c) custom CA for TLS interception. Fully air-gapped operation (registry mirror, `airGapped` installs, FP10-F-09) is a separate topic.
  - Tests: snapshot tests per flavor with and without proxy; integration test with a TLS-intercepting proxy (Squid with SSL bump) and a network without direct internet access.
- **FP-19: Role management**: specified in section 6 (custom roles and assignments limited to connections and namespaces). Possible later: filtering what users can read by their scope.
- **FP-20: Version maintenance**: specified in section 6 (`versions.yaml` and an update report on demand). Possible later: Renovate pull requests from a scheduled workflow, and in-app hints for newer preset charts and provider releases.
- **FP-21: CNI selection** (optional, low priority). Calico with VXLAN is the default for all distributions (RKE2 and k0s built in, kubeadm via a preset, FP-10). Later the wizard could offer a choice (e.g. Cilium or Flannel) per cluster, where each distribution supports it; the flavor plugins would then declare the CNIs they support and the node traffic each one needs (ADR-0012).
- **FP-22: API tokens**: specified in section 6 for technical users; tokens for human users, scoped tokens and Kubernetes ServiceAccount tokens (TokenReview) may follow.
- **FP-23: OpenAPI description and Swagger UI**: specified in section 6.
- **FP-24: Hosted control planes** (now specified as an optional, experimental pack in section 6, ADR-0034; the notes below are the original outlook). The control plane of a workload cluster runs as pods in the management cluster, only the workers run in the cloud: no control plane machines, faster and cheaper clusters, upgrades as a pod rollout (and no machine replacement as in ADR-0013). Findings so far (2026-10-20):
  - Provider: k0smotron's `K0smotronControlPlane` (the k0smotron providers are already installed; CAPO documents this as its hosted control plane approach), with k0s workers through the existing k0s plugin. Kamaji publishes only edge builds marked for testing; stable releases are by subscription, which conflicts with pinned stable versions, so it is not the first choice.
  - The management cluster needs a LoadBalancer reachable from the workers' network for every hosted control plane, storage for etcd (default StorageClass) and capacity; a local kind cluster is not enough for live tests (workers in the cloud cannot reach it).
  - App changes: a topology mode "hosted" (k0s first), the transformation without control plane machine templates and without the infrastructure cluster's API load balancer, wizard fields for replicas and etcd storage, overview, tree and dashboard showing the control plane as pods and service in the management cluster, day 2 (version upgrade, scaling), deletion including the etcd PVCs, pre-checks of the management cluster (StorageClass, LoadBalancer), separation and resource limits of tenant control planes.
  - Start with OpenStack, one replica; AWS and highly available control planes later. Effort about the size of FP-9, plus a management cluster in the cloud for live tests.
- **FP-27: k3s as distribution** (optional, lowest priority; not started). Bootstrap and control plane provider [k3s-io/cluster-api-k3s](https://github.com/k3s-io/cluster-api-k3s) (`KThreesControlPlane`, `KThreesConfigTemplate`). **The provider is immature** (checked 2026-10-21, v0.4.0 of May 2026): it implements only the CAPI v1beta1 contract and is built against CAPI v1.11/v1.12 (the app runs v1.14 with v1beta2); it is not in the clusterctl provider registry, so the CAPI Operator needs a fetch URL; upgrade support is listed as unfinished upstream (#35, #179, #83) and the control plane has no rollout strategy (#187). What would fit: servers join through the API port 6443 (one port, as Google Cloud's load balancer needs), embedded etcd, `files`, `preK3sCommands`/`postK3sCommands`, kubelet arguments, node name and external cloud provider. To decide with it: Flannel (built in) or Calico, and switching off Traefik and ServiceLB. Start only after a spike that measures upgrade, control plane replacement and rebuild live, as for k0smotron (ADR-0013). Rechecked 2026-11-02: still v0.4.0 with the v1beta1 contract only (CAPI plans to drop v1beta1 providers in v1.16, which would block the app's CAPI upgrades); deferred until a release with the v1beta2 contract.
- **FP-39: Backup of the management clusters**: specified in section 6 (ADR-0047). Still open: the etcd of hosted control planes (FP-24), which k0smotron v2.3.1 does not back up; hosted clusters are left out of the backup until then (FP39-F-06).
- **FP-35: Open Service Broker for Cloud Foundry** (outlook; a separate project, not part of this app). A stateless broker that uses only the REST API of the app with a token of a technical user (FP-22): the catalog lists the cluster blueprints (FP-34, one plan per blueprint, plan schemas from FP34-F-03); provisioning creates a cluster from a blueprint asynchronously (`last_operation` reads the cluster status), the instance ID becomes a cluster label (FP34-F-10); deprovisioning deletes the cluster with cleanup; a binding returns the cluster's admin kubeconfig (FP6-F-04; every developer of the space sees it, unbinding revokes nothing, the credential ends with the cluster). One instance is one cluster; the first version offers no updates (`plan_updateable: false`, no `maintenance_info`). The broker gets its own CLAUDE.md and requirements as a handover: [docs/handover/osb-broker/](handover/osb-broker/README.md).
- **k3k as CAPI provider** (outlook, related to FP-24): a Cluster API provider for k3k, Rancher's virtual clusters (k3s control planes as pods in a host cluster), is expected (as of 2026-10-21; no public release yet); when it is published, evaluate it for hosted or virtual control planes (FP-24) and for k3s workers (FP-27).
- **FP-28: Floating IP per node for outbound traffic** (experimental outlook; not decided; an optional extension of the OpenStack infrastructure plugin, not in the core; **less suitable fallback** where FP-29 is not possible). Some OpenStack setups give instances no shared SNAT: each instance needs its own floating IP to reach anything outside, including an HTTP proxy (FP-16), and outbound traffic is attributed by that address. Findings of 2026-10-21, checked against the source of CAPO v0.15.1 on 2026-11-11:
  - **CAPO supports it upstream** with an `OpenStackFloatingIPPool` (`infrastructure.cluster.x-k8s.io/v1alpha1`, namespaced; `preAllocatedFloatingIPs`, `floatingIPNetwork`, `maxIPs`, `reclaimPolicy` `Delete`/`Retain`, `identityRef`), referenced by `floatingIPPoolRef` (a `TypedLocalObjectReference`) in the machine templates. Each machine claims an address through CAPI IPAM (`IPAddressClaim`, `ipam.cluster.x-k8s.io/v1beta2`, shipped with CAPI core).
  - **On demand only:** the pool uses only its `preAllocatedFloatingIPs` and floating IPs tagged `cluster-api-provider-openstack-fip-pool-<pool name>`; when none is free it creates a new one in `floatingIPNetwork` and tags it. With an empty `preAllocatedFloatingIPs` it never takes floating IPs that already exist in the project. The claim is fulfilled before the server is created; CAPO associates the address with the server's port once the server exists.
  - **Release:** with `Delete` a released address is deleted; with `Retain` it goes back to the pool and the next machine of the same cluster gets it, so a cluster keeps a stable set of addresses across rollouts. Deleting the pool deletes all addresses it created (not the pre-allocated ones). `Retain` would be the default.
  - **Proposed approach:** a switch "floating IP per node" in the OpenStack part of the wizard, with the floating IP network (default: the external network of the cluster). No pool parameter for the user: the OpenStack plugin generates one pool per cluster (as extra object, `maxIPs` = nodes plus the largest surge) and `floatingIPPoolRef` in the templates of control plane and workers; snapshot tests for both. In blueprints the switch is part of the base spec, so every order gets its own pool. Hosted control planes: only the tenant's workers get addresses.
  - **Security:** a floating IP is 1:1 NAT, whatever the security groups allow becomes reachable through it. CAPO's own NodePort rules allow only the cluster's security groups and SSH only from the bastion; the app's NodePort rule for all-in-one clusters (`0.0.0.0/0`) must be restricted to the node network when the switch is on. The extension adds no ingress rules.
  - **Boot order:** the address is attached only after the server exists, while cloud-init may already run; the node preparation must wait until the node reaches the outside before installing the distribution (a short wait loop for all distributions, added by the plugin).
  - **Deletion:** the pool belongs to no CAPI object (hard rule 7); the app deletes it in its deletion flow after the machines are gone, so CAPO releases and deletes the addresses. The resource tree shows the pool.
  - **Pitfalls:** the tag contains only the pool name, not the namespace, so the pool name needs a part unique per project (e.g. namespace and cluster); every node uses a floating IP, also during rollouts, so a tight floating IP quota can block a rollout (a quota check in the preview would help); the pool API is still `v1alpha1` and may change with CAPO releases (pinned in `versions.yaml`, marked experimental).
  - **Day 2:** switching it on or off for an existing cluster changes the machine templates, i.e. template rotation and new nodes (hard rule 5); first only for new clusters.
  - **Effort:** medium to low, about one to one and a half days including a live test on a cloud with floating IPs (new addresses per node, reuse or deletion in a rollout, nothing left after deletion, installation not racing the association).
  - Per-node public IPs for inbound traffic (CAPA `publicIP`/`elasticIpPool`, CAPG `publicIP`) were considered and rejected: per-node exposure is a security risk, the addresses change with every machine replacement, and `LoadBalancer` Services through the CCM serve ingress on all providers.
- **FP-29: Air-gapped workload clusters**: specified in section 6. The artifact bundles of the first outlook (one bundle per cluster version on an internal HTTP server or bucket, built by our CI) were dropped on 2026-10-26 in favour of an internal OCI registry for images and binaries.
- **BGP mode for the Proxmox API endpoint** (outlook): kube-vip in BGP mode with a peer router (ASN, peer address, password in the wizard) gives load distribution and the control plane health check of kube-vip ([PR 1498](https://github.com/kube-vip/kube-vip/pull/1498)); it needs a BGP-capable router, so ARP stays the default.
- Possible later: kubeadm with prebuilt images, GitOps export of manifests, free-form YAML editing.

### Decisions

| Topic | Decision |
| --- | --- |
| Identity provider | Local user accounts (FP-1); OpenID Connect sign-in as optional pack FP-14. |
| Backend access to clusters | Via kubeconfig or service account token (FP-2). |
| Test and target cloud | [Infomaniak Public Cloud](https://www.infomaniak.com/en/support/faq/2601/getting-started-public-cloud): largely vanilla OpenStack with [Octavia load balancers](https://www.infomaniak.com/public-cloud), access via `clouds.yaml`. |
| AWS | Second target cloud from FP-4/FP-5 (CAPA). Credentials as `AWSClusterStaticIdentity` of a dedicated IAM user; the app checks the CAPA IAM prerequisites and shows the `clusterawsadm` command, but never creates IAM resources itself. Real AWS resources in tests only after explicit confirmation. |
| Kubernetes distributions | RKE2 (FP-5), k0s (FP-9) and kubeadm (FP-10, packages installed via preKubeadmCommands or a Cluster API image, ADR-0032/0033), all via cloud-init on official cloud images. |
| OS patching | None in place. Nodes are rebuilt from new cloud images via rolling update (FP-7). |
| ORC | Required; detected and installed in FP-3 before CAPO. |
| CCM and CSI | Rolled out with each cluster by default and deselectable in the wizard (FP-5). |
| CCM and CSI charts | OpenStack: current release of [kubernetes/cloud-provider-openstack](https://github.com/kubernetes/cloud-provider-openstack) (OpenStack Cloud Controller Manager and Cinder CSI); works on Infomaniak. AWS: current releases of [kubernetes/cloud-provider-aws](https://github.com/kubernetes/cloud-provider-aws) and [kubernetes-sigs/aws-ebs-csi-driver](https://github.com/kubernetes-sigs/aws-ebs-csi-driver). |
| CAAPH version | Current release. It supports the reconcile strategy and credentials for private OCI registries, so FP-8 uses both. |
| Manual YAML edits | Not supported. YAML is read-only; day-2 changes go through forms (FP-7). Changes made outside the app are shown as drift. |
| Datastore | None; all state in Kubernetes CRDs, Secrets and ConfigMaps, like Rancher (section 4). |
| API group of own CRDs | `navigator.capi-navigator.io` |
| Product name | CAPI Navigator. |

### Open questions

None at the moment. New questions are added here as a checklist.

### Notes for Claude Code and other coding agents

1. Work on exactly one feature pack at a time. Start with FP-0 and begin the next only when all MUST acceptance criteria are met.
2. Read sections 4 and 5 before every pack; they apply to all packs.
3. Always create new types and schemas in `packages/shared`, never duplicated in frontend or backend.
4. Keep transformations pure (no I/O) and write the snapshot test first.
5. Verify CRD fields and API versions of CAPI, CAPI Operator, CAPO, the RKE2 provider, k0smotron and CAAPH against the current official documentation instead of relying on memory.
6. At the end of each pack, run `pnpm lint`, `pnpm typecheck` and `pnpm test`, and tick off the acceptance criteria in this document.
7. Record decisions that deviate from this document as a short ADR under `docs/adr/`.
