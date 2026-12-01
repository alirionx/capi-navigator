# Cluster blueprints

A cluster blueprint is a cluster spec that an admin has reviewed, plus a few parameters that may
vary within limits. People in the UI and clients through the API create clusters from a blueprint
without composing a spec and without a preview per order: the blueprint is what was reviewed when
it was saved ([ADR-0035](adr/0035-clusters-from-blueprints-without-preview.md), FP-34;
[ADR-0048](adr/0048-blueprints-in-the-web-ui.md), FP-40). The first API client is meant to be an
Open Service Broker for Cloud Foundry, built as a separate project (outlook FP-35).

## What a blueprint fixes

A blueprint takes the spec of a cluster the app created, or one built in the wizard. Everything in
it is fixed:

- the management cluster connection and the namespace,
- the credential, the infrastructure provider and its settings (network, image, …),
- the distribution, the topology (standard, all-in-one or hosted), add-ons and labels,
- node customization, SSH keys and rollout settings.

The cluster name in the base spec is only the example used for the check when saving.

On OpenStack all clusters of a blueprint share its node network unless the blueprint has a node
network pool (see below). Each cluster has its own network and router, so a shared network works on
most clouds.

## Parameters

Only these parameters exist. Each one has a default (the value of the base spec) and limits:

| Parameter               | Limits                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| Workers per worker pool | Minimum and maximum                                                                          |
| Machine size per pool   | A list of sizes: flavors, instance or machine types, or the sizes of a Proxmox VE credential |
| Kubernetes version      | Versions from the version catalog; not offered for air-gapped clusters                       |

`GET /api/blueprints/{name}` returns the parameters as JSON Schema draft-04 in
`parametersSchema`, ready to be used as the plan schema of a service broker:

```json
{
  "workerPools": { "default": { "replicas": 3, "machineSize": "t3.xlarge" } },
  "kubernetesVersion": "v1.36.5+rke2r1"
}
```

Unknown parameters and values outside the limits are refused with `400`.

The **default Kubernetes version** is the version of the base spec; the blueprints page lets you
change it. A version update (FP-20) removes old patch versions from the catalog. When you open a
blueprint whose default or offered versions are no longer in the catalog, the form replaces each
of them with the current patch of the same minor version and says so; check and save to keep the
change. Air-gapped blueprints keep their version, because their artifacts are pinned per version.

## Address pool (Proxmox VE)

On Proxmox VE the API address, the node addresses and the LoadBalancer addresses belong to one
cluster. A blueprint there carries an **address pool** instead: for every order the app takes free
addresses of the pool (addresses no other Proxmox cluster of the management cluster uses, without
the gateway):

- one API address,
- the nodes of the cluster plus the largest surge of a rollout (by default one),
- as many LoadBalancer addresses as the base spec has.

Orders of a connection run one after another, so two orders never get the same addresses. When the
pool is used up, an order is refused with `409`. Blueprints of hosted control planes are not
supported on Proxmox VE.

## Node network pool (OpenStack)

On OpenStack, a blueprint should carry a **node network pool**, e.g. `10.7.0.0/16`
([ADR-0038](adr/0038-node-network-pool-for-openstack-blueprints.md)). For every order the app
takes the first network of the size of the base spec's node network (e.g. `/24`) that neither the
node network of another OpenStack cluster of the management cluster nor a subnet of the project
uses. Separate networks per cluster are good practice:

- networks of a project can only be routed to each other (or to a VPN) when they do not overlap,
  e.g. to reach a database VM in another network of the project;
- some clouds refuse overlapping subnets in a project, e.g. clouds with a routed VRF per project:
  the second cluster of a blueprint with a shared network then never comes up, and CAPO reports
  `SubnetOverlapInRoutedVRF`.

The blueprints page suggests the /16 of the node network as pool for a new blueprint.

- The pool is optional. Without it, all clusters of the blueprint share its node network, which
  most clouds accept.
- The pool must not overlap the pod and service networks of the base spec.
- When the pool is used up, an order is refused with `409`. A deleted cluster frees its network
  only when CAPO has removed the subnet, so shortly after a deletion a nearly full pool may still
  answer `409`.
- If the app cannot read the subnets of the project, the order is refused with `502` rather than
  given a network that might be taken.
- The pool works for blueprints of hosted control planes too.

## Saving a blueprint

The Blueprints page (users with `blueprints.manage`, admins) creates a blueprint from a base spec.
The base spec comes from one of two places:

- **An existing cluster** created by the app: choose the connection and the cluster.
- **The cluster wizard** (FP-40), without creating a cluster:
  - In the wizard's last step, **Save as blueprint…** opens the blueprint editor with the wizard's
    spec. Nothing is created in the management cluster, and no cloud resources cost money.
  - In the editor, **Build base spec in wizard** (new blueprint) or **Edit base spec in wizard**
    (saved blueprint) opens the wizard filled with the base spec. **Save as blueprint…** in its
    last step takes the spec back to the same editor; **Back without changes** returns unchanged.
  - Parameters, limits and the pool stay in the editor. If the new base spec no longer has a worker
    pool, its parameters are removed; if the distribution changed, the offered versions are
    removed. The editor says so.
  - The wizard edits a base spec only if it can show every setting of it. A spec with settings the
    wizard has no field for, such as the rollout settings of a single worker pool or a running
    upgrade, blocks **Edit base spec in wizard** with a message.
  - The editor's state is kept in the browser tab while the wizard is open. After a page reload the
    wizard starts as a normal wizard and says so.
  - Without `clusters.create`, the wizard offers only **Save as blueprint…**; its selection lists
    and preview accept `blueprints.manage` (FP40-F-04).

**Check** builds the cluster with the default parameters, shows the generated
YAML and runs a dry run on the management cluster, with the same blockers as the wizard: providers
installed, credential tested and allowed in the namespace, versions in the catalog. **Save** is
possible only after a check without blockers.

Changing a blueprint applies only to clusters created afterwards. A blueprint cannot be deleted
while clusters created from it exist.

## Creating a cluster from a blueprint

### In the UI

**Create cluster** in the cluster list asks **From blueprint** or **Custom** (the wizard). Someone
who may only order (`clusters.order`, see below) goes straight to the blueprints. The page lists
the blueprints of the namespaces the person may order in; without any, it says which role an admin
can assign.

The order form of a blueprint asks for:

- the cluster name;
- per worker pool the number of workers within the limits and the machine size from the choices,
  where the blueprint offers them;
- the Kubernetes version, if the blueprint offers a list;
- optional additional labels (`key=value`), with the same rules as through the API.

Everything else is shown read-only: management cluster, namespace, infrastructure and credential,
network, distribution, topology, control plane, add-ons and the blueprint's labels. The form checks
the values with the same schema as the API and shows the API's messages at their fields. **Create
cluster** applies right away, without a YAML preview: this is the one mutating action of the UI
without one, on purpose, since the YAML would be the same for every order (ADR-0048). The detail
view of the new cluster opens afterwards.

### Through the API

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  https://navigator.example.com/api/blueprints/small/clusters \
  -d '{"name": "orders-dev",
       "parameters": {"workerPools": {"default": {"replicas": 3}}},
       "labels": {"example.com/instance-id": "b5a3f0c2"}}'
```

The request needs `clusters.order` or `clusters.create` in the blueprint's namespace. Additional labels follow the rules
of cluster labels (nothing under `capi-navigator.io/` or `cluster.x-k8s.io/`) and cannot change the
blueprint's labels. The answer is the cluster summary; creation continues asynchronously, like in
the wizard. Find the cluster again by its label:

```bash
curl -H "Authorization: Bearer $TOKEN" \
  'https://navigator.example.com/api/connections/home/clusters?labelSelector=example.com/instance-id=b5a3f0c2'
```

The cluster stores its spec like every other cluster, with `blueprint: small`, and carries the
annotation `capi-navigator.io/blueprint`. It stays a regular Cluster API cluster that works without
the app.

### A role that only orders

`clusters.order` allows creating clusters from blueprints and nothing else: not the wizard, not
`POST …/clusters`, not the cloud lookups. Operator and admin hold it; for people or technical users
who should only order, create a custom role (Roles page) and assign it limited to the connection
and namespace of the blueprints:

| Permission            | For                                                      |
| --------------------- | -------------------------------------------------------- |
| `view`                | Read blueprints, the cluster list and the cluster status |
| `clusters.order`      | Create clusters from blueprints                          |
| `clusters.delete`     | Delete them again (with cleanup in the workload cluster) |
| `clusters.kubeconfig` | Hand out the admin kubeconfig (audited)                  |

`view` cannot be limited (FP-19): such a user can read every cluster and blueprint of the app, but
change none outside its scope. Who saves a blueprint decides what this role can create.

### Technical user for a client

A client such as a service broker uses a technical user with an API token (FP-22) and the role
above. Use `clusters.order`, not `clusters.create`: the broker then cannot create clusters
outside its blueprints. Tokens of roles with `clusters.create` keep working, so moving a broker to
`clusters.order` needs no change in the broker.

## Bound clusters

A cluster created from a blueprint stays bound to it. In self-service it cannot be changed: the
backend refuses scaling, labels, pools, machine changes, infrastructure settings, the bastion and
add-on assignment by label with `409`. Users with `blueprints.manage` (and `clusters.change`) can,
with the usual preview:

- upgrade its Kubernetes version or reapply its spec (for example after an app update); the
  workers follow an upgrade automatically. The upgrade is not limited to the blueprint's list of
  versions, so a cluster can get patch releases while its blueprint lags behind;
- change the number of workers and the machine size of the pools the blueprint offers as
  parameters, within the limits and choices of the blueprint **as it is now** (FP40-F-10). Values
  outside answer `400` with the limits; a new size creates new templates and replaces the nodes
  one after another. The detail view offers these in the **Configuration** tab. If the blueprint
  was deleted, its limits are unknown and only upgrade and reapply remain.

On Proxmox VE more workers take further free addresses from the blueprint's address pool; the
cluster keeps its addresses when scaled down. Such changes run one after another with the orders
of the management cluster; an exhausted pool refuses the change with `409`.

Deleting, the kubeconfig, the dashboard and the node shell work as for every cluster.

## Not included

- No blueprint versions: changes do not reach existing clusters, and there is no update of a
  cluster to a newer state of its blueprint.
- No changes of parameters by the client after creation (no broker updates); only admins change
  workers and sizes within the limits.
- No limit on the number of clusters per blueprint; capacity stays with the admins.
