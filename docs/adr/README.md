# Architecture decision records

One short ADR per decision that deviates from or refines `docs/requirements.md`.

| ADR                                                                | Title                                                                            | Status   |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------- | -------- |
| [0001](0001-typescript-6.md)                                       | TypeScript 7 compiler, TypeScript 6 API for the tools                            | accepted |
| [0002](0002-cluster-scoped-provider-identities.md)                 | Cluster-scoped provider identities                                               | accepted |
| [0003](0003-aws-stock-images-without-secrets-manager.md)           | AWS user data without Secrets Manager on stock images                            | accepted |
| [0004](0004-node-provider-id-and-openstack-cloud-config.md)        | providerID from instance metadata; OpenStack cloud config via ClusterResourceSet | accepted |
| [0005](0005-workload-kubeconfig-view-and-download.md)              | Showing and downloading workload cluster kubeconfigs                             | accepted |
| [0006](0006-cluster-deletion-with-cleanup.md)                      | Cluster deletion with cleanup inside the workload cluster                        | accepted |
| [0007](0007-bastion-host.md)                                       | Bastion host via the providers' built-in bastion                                 | accepted |
| [0008](0008-node-shell-via-privileged-pod.md)                      | Node shell via a privileged pod                                                  | accepted |
| [0009](0009-dashboard-polling.md)                                  | Polling for the read-only cluster dashboard                                      | accepted |
| [0010](0010-rollout-controller.md)                                 | Background rollout controller in the backend                                     | accepted |
| [0011](0011-helm-addons.md)                                        | Helm add-ons with the HelmChartProxy as source of truth                          | accepted |
| [0012](0012-flavor-network-requirements.md)                        | Kubernetes distributions declare their network needs                             | accepted |
| [0013](0013-k0s-control-plane-replacement.md)                      | k0s control plane replacement                                                    | accepted |
| [0014](0014-kubeadm-on-stock-images.md)                            | kubeadm on stock images with release binaries for the container runtime          | accepted |
| [0015](0015-permissions-and-scoped-role-assignments.md)            | Permissions and scoped role assignments                                          | accepted |
| [0016](0016-openapi-from-zod-and-route-metadata.md)                | OpenAPI generated from Zod schemas and route metadata                            | accepted |
| [0017](0017-api-tokens-for-technical-users.md)                     | API tokens for technical users                                                   | accepted |
| [0018](0018-versions-yaml-and-update-report.md)                    | versions.yaml and an update report instead of update bots                        | accepted |
| [0019](0019-oidc-sign-in-with-group-mapping.md)                    | OpenID Connect sign-in with group mapping                                        | accepted |
| [0020](0020-oidc-settings-in-the-web-ui.md)                        | OpenID Connect settings in the web UI                                            | accepted |
| [0021](0021-plugin-described-provider-forms.md)                    | Provider forms described by the infrastructure plugins                           | accepted |
| [0022](0022-gcp-api-load-balancer.md)                              | Distributions behind the Google Cloud API load balancer                          | accepted |
| [0023](0023-gcp-ccm-and-csi-as-manifests.md)                       | Google Cloud CCM and CSI driver as manifests with node credentials               | accepted |
| [0024](0024-manifest-addons-through-caaph.md)                      | Manifest add-ons through CAAPH with a generic chart of the project               | proposed |
| [0025](0025-changes-apply-only-what-they-touch.md)                 | Cluster changes apply only the objects they touch                                | accepted |
| [0026](0026-openstack-volumes-across-zones.md)                     | OpenStack volumes not bound to an availability zone (optional)                   | accepted |
| [0027](0027-proxmox-ve-with-capmox.md)                             | Proxmox VE with CAPMOX, kube-vip and per-cluster address ranges                  | proposed |
| [0028](0028-proxmox-loadbalancer-services-as-presets.md)           | LoadBalancer Services on Proxmox VE through kube-vip presets                     | accepted |
| [0029](0029-outbound-proxy-for-app-and-providers.md)               | Outbound proxy for the app and the provider controllers                          | accepted |
| [0030](0030-air-gapped-nodes-from-an-internal-registry.md)         | Air-gapped nodes from an internal OCI registry                                   | accepted |
| [0031](0031-vuetify-4.md)                                          | Vuetify 4                                                                        | accepted |
| [0032](0032-kubeadm-on-capi-images.md)                             | kubeadm on Cluster API images, online and air-gapped                             | accepted |
| [0033](0033-kubeadm-no-longer-experimental.md)                     | kubeadm is no longer experimental                                                | accepted |
| [0034](0034-hosted-control-planes-with-k0smotron.md)               | Hosted control planes with k0smotron on an app-created host cluster              | accepted |
| [0035](0035-clusters-from-blueprints-without-preview.md)           | Clusters from blueprints without a preview per request                           | accepted |
| [0036](0036-workload-logs-in-the-dashboard.md)                     | Workload logs in the dashboard                                                   | accepted |
| [0037](0037-air-gapped-hosted-control-planes.md)                   | Air-gapped hosted control planes                                                 | accepted |
| [0038](0038-node-network-pool-for-openstack-blueprints.md)         | Node network pool for OpenStack blueprints                                       | accepted |
| [0039](0039-namespaces-as-add-ons.md)                              | Managed namespaces as add-ons, isolated with a Calico tier                       | accepted |
| [0040](0040-tokens-for-namespaces.md)                              | Time-limited tokens for managed namespaces                                       | accepted |
| [0041](0041-namespace-users-without-view.md)                       | Namespace users, a role without reading                                          | accepted |
| [0042](0042-all-traffic-between-aws-nodes.md)                      | All traffic between the nodes of an AWS cluster                                  | accepted |
| [0043](0043-ebs-snapshot-permissions-on-aws.md)                    | EBS snapshot permissions on AWS                                                  | accepted |
| [0044](0044-encrypted-backup-download.md)                          | Encrypted backup of the home cluster                                             | accepted |
| [0045](0045-openpgp-license-exception.md)                          | openpgp.js as named license exception                                            | accepted |
| [0046](0046-scheduled-backups-to-s3.md)                            | Scheduled backups to S3                                                          | accepted |
| [0047](0047-management-cluster-backup-restored-with-clusterctl.md) | Backup of the management clusters, restored with `clusterctl move`               | accepted |
| [0048](0048-blueprints-in-the-web-ui.md)                           | Blueprints in the web UI: saving from the wizard, ordering with `clusters.order` | accepted |
| [0049](0049-container-image-scan.md)                               | Container image scan with Grype                                                  | accepted |
