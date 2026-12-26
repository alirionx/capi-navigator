// Generated from versions.yaml by `pnpm versions:generate` (FP-20). Do not edit.
import type { VersionsFile } from './versions/schema.js';

export const VERSIONS: VersionsFile = {
  "schemaVersion": 1,
  "providers": {
    "cluster-api": {
      "version": "v1.15.1",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api"
      },
      "verified": "2026-12-23",
      "note": "CAPI contract v1beta2; v1.15 still serves the v1beta1 contract (CAPA v2.13, CAPG v1.13) and announces its removal for v1.16. Management clusters need Kubernetes v1.34 to v1.38, workload clusters v1.32 to v1.38. Breaking changes of v1.15 (removed MachineDeployment revision-history annotation, removed volume-detach feature gate, CAPD) do not touch the app. clusterctl of v1.15.1 still pins cert-manager v1.21.3. Taken for 0.24.2 without Kubernetes v1.38."
    },
    "rke2": {
      "version": "v0.27.4",
      "source": {
        "datasource": "github-releases",
        "package": "rancher/cluster-api-provider-rke2"
      },
      "verified": "2026-12-23",
      "note": "v0.27.4 (2026-12-04) adds in-place updates in air-gapped clusters, which the app does not use. v0.27.3 lets joining nodes take the control plane addresses in turn (registrationMethod internal-first, which the app uses) and updates dependencies (security); CRDs and objects unchanged from v0.27.2. Taken one day after its release at the user's request; verified live on 2026-11-25 (Proxmox VE, one control plane node and one worker; not with several control plane nodes). `airGappedChecksum` is still broken (issue #1128), the app does not set it (ADR-0030)."
    },
    "k0smotron": {
      "version": "v2.3.5",
      "source": {
        "datasource": "github-releases",
        "package": "k0sproject/k0smotron"
      },
      "verified": "2026-12-26",
      "note": "v2.3.5 (2026-12-21): etcd extraArgs of the control plane are kept, and changes of k0s settings that are not reconciled dynamically now replace the control plane machines. v2.3.2 to v2.3.4 (2026-12-02 to 2026-12-16): bootstrap tokens are revoked once a machine has joined, control plane health is reported, two scaling stalls and the CRD conversion of the templates are fixed, etcd 3.7.4, worker in-place upgrades wait for the control plane. v2.3.1 contains #1705: the scale down waits until deleted control plane machines are gone, so three and five nodes are replaced one at a time (ADR-0013, update 2026-10-31). The control plane's `version` is now required (the app always sets it); the webhook now always copies the deprecated `infrastructureRef` into the nested one (the app writes both, equal). Taken one day before the minimum release age for 0.14.0. The deprecated `version` of the worker config is still honoured."
    },
    "openstack": {
      "version": "v0.15.2",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api-provider-openstack"
      },
      "verified": "2026-11-25",
      "note": "Needs the ORC version of its minor (prerequisites.orc). v0.15.2 updates Go and dependencies (CVEs); CRDs unchanged from v0.15.1. Verified live on 2026-11-25 (Infomaniak)."
    },
    "aws": {
      "version": "v2.13.1",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api-provider-aws"
      },
      "verified": "2026-11-26",
      "note": "clusterawsadm AWSIAMConfiguration (bootstrap.aws.infrastructure.cluster.x-k8s.io/v1beta1) checked on 2026-11-26 for ADR-0043: spec.controlPlane.extraPolicyAttachments exists, and create-cloudformation-stack creates or updates the stack."
    },
    "gcp": {
      "version": "v1.13.1",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api-provider-gcp"
      },
      "verified": "2026-10-20",
      "note": "Still implements the v1beta1 contract (built against CAPI v1.13.2). CAPI v1.14 supports it; CAPI plans to drop v1beta1 contract support with v1.16 (tentatively April 2027), so CAPG must move to v1beta2 before core can go there."
    },
    "proxmox": {
      "version": "v0.9.2",
      "source": {
        "datasource": "github-releases",
        "package": "ionos-cloud/cluster-api-provider-proxmox"
      },
      "verified": "2026-11-08",
      "note": "API v1alpha2, contract v1beta2. v0.9.2: security and bug fixes (among them waiting for the boot disk resize and for running VM tasks); CRDs and manifests unchanged from v0.9.1 apart from the image. Verified live on 2026-11-08 (kubeadm v1.36.6: CCM, CSI and LoadBalancer). Upstream lists CAPI v1.11/v1.12; verified live with CAPI v1.14.3 (RKE2 and k0s, FP-31 spike). Skips TLS verification unless PROXMOX_INSECURE=false. Known issue (2026-12-01): on Proxmox VE 9.2.31+ VMs are not deleted (CAPMOX #972, go-proxmox v0.8.2 misreads \"guest ID N is already in use\"); update to the first release with go-proxmox v0.12.0 (PR #978), see docs/proxmox.md, Troubleshooting."
    },
    "ipam-in-cluster": {
      "version": "v1.1.1",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api-ipam-provider-in-cluster"
      },
      "verified": "2026-10-23",
      "note": "Contract v1beta2 from v1.1. Holds released addresses for a grace period before reuse."
    },
    "helm": {
      "version": "v0.6.6",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api-addon-provider-helm"
      },
      "verified": "2026-11-25",
      "note": "v0.6.6 restricts: repository URLs only https:// and oci://; Secrets (registry credentials, CA) only from the namespace of the HelmChartProxy (the app always put its copies there); template functions env, expandenv and getHostByName removed (index, dig and default stay). CRDs differ from v0.6.4 only in descriptions. Built against CAPI v1.14.3."
    }
  },
  "prerequisites": {
    "cert-manager": {
      "version": "v1.21.4",
      "source": {
        "datasource": "github-releases",
        "package": "cert-manager/cert-manager"
      },
      "verified": "2026-12-23",
      "note": "Install command uses the Helm chart oci://quay.io/jetstack/charts/cert-manager with this version. v1.21.4: Go and dependency security updates, safe rollback from v1.22; v1.22 (ECDSA P-384 default, stricter checks) is left out while clusterctl still pins v1.21."
    },
    "capi-operator": {
      "version": "v0.30.1",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/cluster-api-operator"
      },
      "verified": "2026-11-25",
      "note": "The Helm chart version is this version without the leading \"v\". v0.30.1 fixes provider versions with build metadata; CRDs unchanged from v0.30.0."
    },
    "orc": {
      "source": {
        "datasource": "github-releases",
        "package": "k-orc/openstack-resource-controller"
      },
      "verified": "2026-10-17",
      "byCapoMinor": {
        "v0.15": "v2.6.0",
        "v0.14": "v2.4.0",
        "v0.13": "v2.3.0"
      }
    }
  },
  "kubernetes": {
    "rke2": {
      "source": {
        "datasource": "github-releases",
        "package": "rancher/rke2"
      },
      "verified": "2026-12-23",
      "note": "Latest patch per minor from the rancher/rke2 releases. The RKE2 provider runs its e2e tests with Kubernetes v1.35; v1.36 was verified live in FP-29 (upgrade from v1.35, 2026-10-28). Patches v1.34.13, v1.35.10, v1.36.6 and v1.37.2 (containerd 2.2.9 or 2.3.6, chart updates) taken on 2026-11-08, three days after their release, at the user's request. v1.36.6+rke2r2 (2026-11-20, public) brings Traefik v3.7.19, etcd and ingress-nginx image updates. On 2026-12-23 (0.24.2) v1.35.12, v1.36.8 and v1.37.4 (2026-12-17) were taken; they fix CVE-2026-126533 and CVE-2026-124275; v1.33 and v1.34 are out of upstream support without these fixes and were removed from the catalog.",
      "versions": [
        {
          "version": "v1.37.4+rke2r1",
          "verifiedWithProvider": "v0.27.4",
          "untested": true
        },
        {
          "version": "v1.36.8+rke2r1",
          "verifiedWithProvider": "v0.27.4",
          "default": true
        },
        {
          "version": "v1.35.12+rke2r1",
          "verifiedWithProvider": "v0.27.4"
        }
      ]
    },
    "k0s": {
      "source": {
        "datasource": "github-releases",
        "package": "k0sproject/k0s"
      },
      "verified": "2026-11-08",
      "note": "Latest patch per minor from the k0sproject/k0s releases. k0smotron runs its e2e tests with v1.31 only; v1.34 and v1.35 were verified live in FP-9, v1.36 in FP-29 (v1.36.4, upgrade from v1.35.8, 2026-10-28). The patches of 2026-10-27 (v1.34.12, v1.35.9, v1.36.5) were taken one day after their release, before the minimum release age, at the user's request for 0.12.0. v1.37.1: a one-node cluster on Proxmox VE upgraded live from v1.36.5 (2026-10-28). k0smotron v2.3.1 (2026-10-31): three control plane nodes upgraded live from v1.35.9 to v1.36.5 on OpenStack (ADR-0013); the patch release changes nothing for the other versions. 2026-11-08: patches v1.34.13, v1.35.10, v1.36.6 and v1.37.2 (Kubernetes patches, containerd 2.3.6 for v1.36 and v1.37), five days after their release; the hosted k0s images exist. v1.37.2+k0s.1 (2026-11-06, Helm extension, kine and Traefik fixes) two days after its release, at the user's request. 2026-12-23 for 0.24.2: v1.35.12, v1.36.8 and v1.37.4 (2026-12-11) fix CVE-2026-126533 and CVE-2026-124275; the hosted k0s images exist. v1.33 and v1.34 are out of upstream support without these fixes and were removed from the catalog.",
      "versions": [
        {
          "version": "v1.37.4+k0s.0",
          "verifiedWithProvider": "v2.3.5"
        },
        {
          "version": "v1.36.8+k0s.0",
          "verifiedWithProvider": "v2.3.5",
          "default": true
        },
        {
          "version": "v1.35.12+k0s.0",
          "verifiedWithProvider": "v2.3.5"
        }
      ]
    },
    "kubeadm": {
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes/kubernetes"
      },
      "verified": "2026-12-23",
      "note": "Checked against dl.k8s.io/release/stable-1.XX.txt and the pkgs.k8s.io deb and rpm repositories (FP10-F-02); Cluster API v1.15 supports v1.32 to v1.38 for workload clusters (v1.38 is not offered yet). The Cluster API images of capi-navigator-images and osism carry the same patch versions (ADR-0032); for v1.37.4, v1.36.8 and v1.35.12 (2026-12-09, taken 2026-12-23, fixes of CVE-2026-126533 and CVE-2026-124275) they are built after the release, so air-gapped clusters on Cluster API images need the new image first. v1.33 and v1.34 are out of upstream support without these fixes and were removed.",
      "versions": [
        {
          "version": "v1.37.4",
          "verifiedWithProvider": "v1.15.1"
        },
        {
          "version": "v1.36.8",
          "verifiedWithProvider": "v1.15.1",
          "default": true
        },
        {
          "version": "v1.35.12",
          "verifiedWithProvider": "v1.15.1"
        }
      ]
    }
  },
  "addonPresets": {
    "openstack-ccm": {
      "version": "2.37.1",
      "source": {
        "datasource": "helm",
        "package": "openstack-cloud-controller-manager",
        "registry": "https://kubernetes.github.io/cloud-provider-openstack"
      },
      "verified": "2026-10-17",
      "note": "Released together with openstack-csi; keep both on the same version."
    },
    "openstack-csi": {
      "version": "2.37.1",
      "source": {
        "datasource": "helm",
        "package": "openstack-cinder-csi",
        "registry": "https://kubernetes.github.io/cloud-provider-openstack"
      },
      "verified": "2026-10-17"
    },
    "aws-ccm": {
      "version": "0.0.12",
      "source": {
        "datasource": "helm",
        "package": "aws-cloud-controller-manager",
        "registry": "https://kubernetes.github.io/cloud-provider-aws"
      },
      "verified": "2026-10-17"
    },
    "aws-csi": {
      "version": "2.70.0",
      "source": {
        "datasource": "helm",
        "package": "aws-ebs-csi-driver",
        "registry": "https://kubernetes-sigs.github.io/aws-ebs-csi-driver"
      },
      "verified": "2026-12-23",
      "note": "2.68 adds a ValidatingAdmissionPolicy that limits the service account of the node pods; otherwise only image updates. Verified live on 2026-11-25 (RKE2 v1.36.6+rke2r2, volume bound). 2.70.0: driver v1.70.0 and sidecar images, capabilities dropped in the node plugin, Windows settings; with the snapshot sidecar enabled (as the preset does) the RBAC is unchanged."
    },
    "proxmox-ccm": {
      "version": "0.2.32",
      "source": {
        "datasource": "docker",
        "package": "sergelogvinov/charts/proxmox-cloud-controller-manager",
        "registry": "ghcr.io"
      },
      "verified": "2026-10-23",
      "note": "App v0.16.1 (2026-09-28). features.provider=capmox for CAPMOX's provider ID; one maintainer."
    },
    "proxmox-csi": {
      "version": "0.5.12",
      "source": {
        "datasource": "docker",
        "package": "sergelogvinov/charts/proxmox-csi-plugin",
        "registry": "ghcr.io"
      },
      "verified": "2026-10-23",
      "note": "App v0.20.0 (2026-08-05); chart 0.5.13 (v0.21.0, 2026-10-17) was less than two weeks old. Needs the region and zone labels the CCM sets; volumes on local storage stay on their node."
    },
    "proxmox-kube-vip": {
      "version": "0.11.2",
      "source": {
        "datasource": "helm",
        "package": "kube-vip",
        "registry": "https://kube-vip.github.io/helm-charts"
      },
      "verified": "2026-10-28",
      "note": "A DaemonSet driven by env; 0.11.2 only raises the default image tag over 0.11.1, which the preset overrides. Rendered with the preset values it matches the FP-32 spike."
    },
    "proxmox-kube-vip-cloud-provider": {
      "version": "0.2.11",
      "source": {
        "datasource": "helm",
        "package": "kube-vip-cloud-provider",
        "registry": "https://kube-vip.github.io/helm-charts"
      },
      "verified": "2026-11-08",
      "note": "0.2.11 only raises appVersion to v0.0.13 (templates and values unchanged). Chart default image is on Docker Hub; the preset uses images.kube-vip-cloud-provider. RBAC identical to the upstream manifest of v0.0.13."
    },
    "kured": {
      "version": "6.1.0",
      "source": {
        "datasource": "helm",
        "package": "kured",
        "registry": "https://kubereboot.github.io/charts"
      },
      "verified": "2026-10-18"
    }
  },
  "kubeadmRuntime": {
    "containerd": {
      "version": "2.4.4",
      "source": {
        "datasource": "github-releases",
        "package": "containerd/containerd"
      },
      "verified": "2026-12-26",
      "note": "2.4.4 fixes CVE-2026-53490, CVE-2026-156993 and CVE-2026-156994. containerd's compatibility table lists 2.4 for Kubernetes 1.37 and 2.3 for 1.36+; the older catalog minors run on it through CRI v1 as well. Its own runc pin is 1.5.2; ours is newer (CVE fixes)."
    },
    "runc": {
      "version": "1.6.1",
      "source": {
        "datasource": "github-releases",
        "package": "opencontainers/runc"
      },
      "verified": "2026-12-23",
      "note": "1.6.1 fixes CVE-2026-151720 (high, tmpcopyup mounts) and updates libseccomp and libpathrs in the static binaries; 1.6.0 fixed CVE-2026-135844. Release notes list no breaking changes."
    }
  },
  "cni": {
    "calico": {
      "version": "v3.33.1",
      "source": {
        "datasource": "github-releases",
        "package": "projectcalico/calico"
      },
      "verified": "2026-11-25",
      "manifest": "calico-vxlan-v3.33.1.yaml",
      "sha256": "7ef10527bef51afbaa0f1e2fbc8bd572200de51cd86484172bb2202a678d4e1c"
    }
  },
  "addonManifests": {
    "gcp-ccm": {
      "version": "v37.2.5",
      "source": {
        "datasource": "docker",
        "package": "cloud-provider-gcp/cloud-controller-manager",
        "registry": "https://registry.k8s.io"
      },
      "verified": "2026-11-08",
      "note": "The repository has tags but no GitHub releases; the image follows the Kubernetes minor (v36 = 1.36) and supports the minors around it. The manifest is meant for tooling (empty args, cloud config from the host); the app fills both (gcp-addons.ts). v37 for all catalog minors at the user's decision (2026-11-08), as v36 was before: newer than the API server of v1.33 to v1.36, outside the version skew policy. The manifest differs from v36.4.9 only in its image line. Verified live on 2026-11-08 with RKE2 v1.36.6: provider IDs, zones, a LoadBalancer Service.",
      "manifest": "gcp-ccm-v37.2.5.yaml",
      "sha256": "5e20f64573d7e83b9a03eca5e2266f013b930b3970e3d2819fd272f62a740d65"
    },
    "gcp-csi": {
      "version": "v1.29.1",
      "source": {
        "datasource": "github-releases",
        "package": "kubernetes-sigs/gcp-compute-persistent-disk-csi-driver"
      },
      "verified": "2026-11-25",
      "note": "The overlay renders identically from v1.27.5 to v1.29.1: upstream's stable-master still pins the driver image v1.26.0 and the sidecars. The app pins the driver image to this version (gcp-addons.ts). v1.29.1 verified live on 2026-11-25 (RKE2 v1.36.6+rke2r2, volume bound). v1.30.0 (2026-12-17) is left out: on 2026-12-23 registry.k8s.io had no driver image v1.30.0.",
      "manifest": "gcp-pd-csi-noauth-v1.29.1.yaml",
      "sha256": "72d2f057d3d69bad407cea926e2de62d9ca4e19aef9a0c383e3d6c48500e9b22"
    }
  },
  "images": {
    "node-shell": {
      "version": "3.25",
      "source": {
        "datasource": "docker",
        "package": "alpine",
        "registry": "docker.io"
      },
      "verified": "2026-12-23"
    },
    "kube-vip": {
      "version": "v1.3.1",
      "source": {
        "datasource": "docker",
        "package": "kube-vip/kube-vip",
        "registry": "ghcr.io"
      },
      "verified": "2026-10-23",
      "note": "Detects the interface itself when vip_interface is unset. Verified live with RKE2 and k0s, always with the node's admin kubeconfig (localhost), never in-cluster credentials: a workaround for the missing API server health check in ARP mode (ADR-0027). On updates, check whether kube-vip issue 1787 (control plane health check for ARP) has been released. Also the image of the Services preset (FP-32), so both instances move together."
    },
    "kube-vip-cloud-provider": {
      "version": "v0.0.13",
      "source": {
        "datasource": "docker",
        "package": "kube-vip/kube-vip-cloud-provider",
        "registry": "ghcr.io"
      },
      "verified": "2026-10-24",
      "note": "Reads its ConfigMap on every Service sync, so a changed range applies without a restart; ranges are always start-end. Verified live in the FP-32 spike."
    },
    "k0smotron-etcd": {
      "version": "v3.7.1",
      "source": {
        "datasource": "docker",
        "package": "k0sproject/etcd",
        "registry": "quay.io"
      },
      "verified": "2026-11-04",
      "note": "The default of k0smotron v2.3.1 (CRD default of storage.etcd.image). Pinned so that the YAML and the image list of air-gapped hosts do not depend on the installed k0smotron (ADR-0037). Follow k0smotron's default on updates; its webhook refuses to skip an etcd minor version."
    }
  },
  "testTools": {
    "dex": {
      "version": "0.26.0",
      "source": {
        "datasource": "helm",
        "package": "dex",
        "registry": "https://charts.dexidp.io"
      },
      "verified": "2026-10-20"
    },
    "socat": {
      "version": "1.8.1.3",
      "source": {
        "datasource": "docker",
        "package": "alpine/socat",
        "registry": "docker.io"
      },
      "verified": "2026-11-08"
    },
    "gitleaks": {
      "version": "v8.30.1",
      "source": {
        "datasource": "docker",
        "package": "gitleaks/gitleaks",
        "registry": "https://ghcr.io"
      },
      "verified": "2026-10-22"
    }
  }
};
