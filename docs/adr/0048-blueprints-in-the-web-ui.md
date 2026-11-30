# ADR-0048: Blueprints in the web UI: saving from the wizard, ordering with `clusters.order`

- Status: accepted
- Date: 2026-11-30
- Pack: FP-40
- Refines: ADR-0035 (clusters from blueprints without preview), ADR-0015 (permissions), FP34-F-07

## Context

FP-34 made blueprints for API clients, first of all a separate Open Service Broker. To keep the
first version small, it left out three things:

- A blueprint can only be built from the spec of an existing cluster. Whoever wants a blueprint
  first creates a real cluster, in the cloud and paid for, only to take its spec.
- Clusters are ordered from blueprints only through the API. In the UI, the wizard is the only
  way to create a cluster.
- A blueprint cluster cannot be changed, not even by an admin: only a Kubernetes upgrade and a
  reapply are possible (FP34-F-07).

Since then, scoped role assignments (FP-19), managed namespaces (FP-36) and self-service for
namespace users (FP-37) have made it common for people to act only in their own namespaces. For
them, ordering from a reviewed blueprint is safer than composing a cluster in the wizard. Today
`clusters.create` allows both, so a blueprint cannot limit what a role creates.

## Decision

- **Save from the wizard.** The wizard's last step offers "Save as blueprint…" for users with
  `blueprints.manage`. It applies nothing; it opens the blueprint editor with the wizard's spec
  as base spec, where parameters, limits and pools are set and the existing check runs
  (FP34-F-04).
- **Edit the base spec in the wizard.** The blueprint editor opens the wizard filled from the
  base spec and takes the result back. This needs the wizard to be filled from a spec without loss;
  a round-trip test over the snapshot specs guards it, and a spec with fields the wizard cannot
  show is refused instead of silently changed.
- **Order in the UI without a preview.** "Create cluster" first asks "From blueprint" or
  "Custom". The order form offers only the blueprint's parameters and creates the cluster directly,
  as the API does. ADR-0035 now applies to the UI as well: the blueprint is the reviewed preview.
  A preview per order would show the same YAML for every order and adds a step for people who do
  not read CAPI YAML; a name that is taken or a value outside the limits is still refused before
  anything is created.
- **New permission `clusters.order`.** It allows creating clusters from blueprints only, is
  scopable to connections and namespaces, and is part of operator and admin through `clusters.*`.
  The blueprint endpoint accepts `clusters.order` or `clusters.create`, so existing roles and the
  broker's token keep working. No new built-in role: a role that only orders is assembled from
  `view`, `clusters.order` and, as needed, `clusters.kubeconfig` and `clusters.delete`, and the
  documentation shows it. The built-in roles stay as pinned by the endpoint matrix test.
- **Admins change parameters within limits.** Users with `blueprints.manage` change worker counts
  and machine sizes of a blueprint cluster within the limits and choices of its blueprint, with
  preview and template rotation. The cluster stays what its blueprint describes; everything else
  stays refused. The Kubernetes upgrade stays as it is and is not limited to the blueprint's list
  of versions, so a cluster can get patch releases while its blueprint lags behind. In
  self-service the cluster stays fixed; the order form says so.
- **Address pools grow with the cluster.** On providers with an address pool (Proxmox VE), an order
  takes addresses for its nodes plus the largest surge (FP34-F-14). Scaling up takes further free
  addresses from the blueprint's pool, serialized like orders; an exhausted pool refuses the change.

## Consequences

- A blueprint can be made without any cluster, so no cloud cost before the first order.
- The wizard gains a second entry: filling it from a spec. This is the larger part of the work,
  and the same function can later serve a "clone cluster" action.
- Roles can be built that order only from blueprints. Who saves a blueprint decides what such a
  role can create; the audit log names the blueprint of every order.
- The order form has no YAML step, unlike every other mutating action in the UI. This is the one
  deliberate exception, documented in `docs/blueprints.md`.
- Blueprint clusters are no longer fully frozen: an admin can scale them and change machine sizes
  within the limits. A change of the blueprint's limits applies to such changes from then on,
  while existing clusters keep their current values until they are changed.
- The service broker needs no change. It can move its technical user from `clusters.create` to
  `clusters.order` to hold fewer rights.
