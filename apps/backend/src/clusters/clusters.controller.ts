import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Injectable,
  Param,
  Post,
  Query,
  Req,
  Res,
  Sse,
  type MessageEvent,
  type OnApplicationShutdown,
} from '@nestjs/common';
import {
  ClusterChangePreviewSchema,
  ClusterPreviewSchema,
  ClusterSpecSchema,
  ClusterStatusSchema,
  RegistryContentsSchema,
  type RegistryContentsView,
  ClusterSummarySchema,
  DeletePreviewSchema,
  HostViewSchema,
  TenantViewSchema,
  type HostView,
  type TenantView,
  DeletionStatusSchema,
  applySpecChange,
  ChangeRequestSchema,
  BastionRequestSchema,
  setBastion,
  ClusterCreateRequestSchema,
  ClusterListQuerySchema,
  DeleteRequestSchema,
  type DeletePreview,
  type DeletionStatus,
  LabelsRequestSchema,
  ScaleRequestSchema,
  scalePool,
  setLabels,
  type ClusterChangePreview,
  type ClusterSpec,
  type ClusterPreview,
  type ClusterStatus,
  type ClusterSummary,
  allows,
} from '@capi-navigator/shared';
import type { Response } from 'express';
import { interval, map, merge, type Observable } from 'rxjs';
import { Audit, CurrentUser, Requires } from '../auth/decorators.js';
import type { AuthenticatedRequest, Principal } from '../auth/principal.js';
import { ZodValidationPipe } from '../common/zod-validation.pipe.js';
import { ManagementClusterClients } from '../connections/management-cluster-clients.js';
import { LiveChannels } from '../kube/live-channels.js';
import { ClusterDeletionService } from './cluster-deletion.service.js';
import {
  ClustersService,
  listWatchPaths,
  namespaceWatchPaths,
  type ChangeOptions,
} from './clusters.service.js';
import { StoreService } from '../store/store.service.js';
import { Api, liveEvents } from '../openapi/api.decorator.js';
import { z } from 'zod';

type CreateBody = z.output<typeof ClusterCreateRequestSchema>;
type ScaleBody = z.output<typeof ScaleRequestSchema>;
type LabelsBody = z.output<typeof LabelsRequestSchema>;
type DeleteBody = z.output<typeof DeleteRequestSchema>;
type BastionBody = z.output<typeof BastionRequestSchema>;
type ChangeBody = z.output<typeof ChangeRequestSchema>;
const HEARTBEAT_MS = 25_000;

/** Live status of one cluster via watches (US-07, NF-11). Key: connection/namespace/name. */
@Injectable()
export class ClusterEventsService implements OnApplicationShutdown {
  readonly live: LiveChannels<ClusterStatus>;

  constructor(clusters: ClustersService, clients: ManagementClusterClients) {
    const parse = (key: string) => key.split('/') as [string, string, string];
    this.live = new LiveChannels('cluster', {
      kubeConfig: (key) => clients.forConnection(parse(key)[0]),
      paths: (key) => namespaceWatchPaths(parse(key)[1]),
      compute: (key) => {
        const [connection, ns, name] = parse(key);
        return clusters.status(connection, ns, name);
      },
    });
  }

  onApplicationShutdown(): void {
    this.live.stopAll();
  }
}

/** Live cluster list of one management cluster (FP6-F-01, NF-11). Key: connection. */
@Injectable()
export class ClusterListEventsService implements OnApplicationShutdown {
  readonly live: LiveChannels<ClusterSummary[]>;

  constructor(clusters: ClustersService, clients: ManagementClusterClients) {
    this.live = new LiveChannels('cluster-list', {
      kubeConfig: (connection) => clients.forConnection(connection),
      paths: () => listWatchPaths(),
      compute: (connection) => clusters.list(connection),
    });
  }

  onApplicationShutdown(): void {
    this.live.stopAll();
  }
}

const AUDIT = { managementClusterParam: 'connection', targetKind: 'Cluster' };

/** Workload clusters of one management cluster (FP-5). */
@Controller('api/connections/:connection/clusters')
export class ClustersController {
  constructor(
    private readonly clusters: ClustersService,
    private readonly events: ClusterEventsService,
    private readonly listEvents: ClusterListEventsService,
    private readonly deletion: ClusterDeletionService,
    private readonly store: StoreService,
  ) {}

  @Requires('view')
  @Api({
    summary: 'List workload clusters with status',
    description:
      'Optionally only the clusters matching a Kubernetes label selector, e.g. "example.com/instance-id=abc" (FP34-F-10).',
    response: z.array(ClusterSummarySchema),
  })
  @Get()
  list(
    @Param('connection') connection: string,
    @Query(new ZodValidationPipe(ClusterListQuerySchema)) query: { labelSelector?: string },
  ): Promise<ClusterSummary[]> {
    return this.clusters.list(connection, query.labelSelector);
  }

  /** Live list (FP6-F-01); registered before ':namespace/:name' so "events" is not a namespace. */
  @Requires('view')
  @Api({
    summary: 'Live updates of the cluster list',
    response: { events: liveEvents(z.array(ClusterSummarySchema)) },
  })
  @Sse('events')
  listStream(@Param('connection') connection: string): Observable<MessageEvent> {
    return merge(
      this.listEvents.live.stream(connection).pipe(map((e) => ({ type: e.type, data: e }))),
      interval(HEARTBEAT_MS).pipe(map(() => ({ type: 'ping', data: {} }))),
    );
  }

  /**
   * Preview: generated YAML, dry run and blockers (hard rule 6, FP5-F-08); also for the base spec
   * of a blueprint built in the wizard (FP40-F-04).
   */
  @Requires(['clusters.create', 'blueprints.manage'], { namespaceFromBody: 'spec.namespace' })
  @Api({
    summary: 'Preview creating a cluster from a cluster spec',
    description:
      'Dry run on the management cluster; nothing is changed. Shows the generated objects or diff first (hard rule 6).',
    response: ClusterPreviewSchema,
  })
  @Post('preview')
  @HttpCode(200)
  @Audit({ action: 'cluster.preview', skip: true })
  preview(
    @Param('connection') connection: string,
    @Body(new ZodValidationPipe(ClusterCreateRequestSchema)) body: CreateBody,
  ): Promise<ClusterPreview> {
    return this.clusters.preview(connection, body.spec, body.grantCredentialNamespace);
  }

  /** FP-5 step 8; node customization is recorded with the request (FP5-F-14). */
  @Requires('clusters.create', { namespaceFromBody: 'spec.namespace' })
  @Api({
    summary: 'Create a workload cluster from a cluster spec',
    description: 'Server-side apply with field manager capi-navigator; recorded as AuditEvent.',
    response: ClusterSummarySchema,
  })
  @Post()
  @Audit({ action: 'cluster.create', ...AUDIT })
  create(
    @Param('connection') connection: string,
    @Body(new ZodValidationPipe(ClusterCreateRequestSchema)) body: CreateBody,
  ): Promise<ClusterSummary> {
    return this.clusters.create(connection, body.spec, body.grantCredentialNamespace);
  }

  @Requires('view')
  @Api({
    summary: 'Status of a cluster: phase, control plane, machines, conditions',
    response: ClusterStatusSchema,
  })
  @Get(':namespace/:name')
  status(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<ClusterStatus> {
    return this.clusters.status(connection, namespace, name);
  }

  /** FP29-F-17: images and binaries the internal registry must hold, with copy commands. */
  @Requires('view')
  @Api({
    summary: 'Contents of the internal registry an air-gapped cluster needs',
    response: RegistryContentsSchema,
  })
  @Get(':namespace/:name/registry-contents')
  registryContents(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<RegistryContentsView> {
    return this.clusters.registryContents(connection, namespace, name);
  }

  /** FP24-F-11, FP24-F-12: tenants of a host and its capacity; free addresses on Proxmox VE. */
  @Requires('view')
  @Api({
    summary: 'Tenants of a host for hosted control planes, their requests and the host capacity',
    response: HostViewSchema,
  })
  @Get(':namespace/:name/hosted-tenants')
  hostedTenants(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<HostView> {
    return this.clusters.hostView(connection, namespace, name);
  }

  /** FP24-F-11: pods, Service and volumes of a hosted control plane in its host. */
  @Requires('view')
  @Api({
    summary: 'Where a hosted control plane runs: pods, Service and volumes in the host',
    response: TenantViewSchema,
  })
  @Get(':namespace/:name/hosted-control-plane')
  hostedControlPlane(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<TenantView> {
    return this.clusters.tenantView(connection, namespace, name);
  }

  // ---- spec changes: preview first, then apply (hard rule 6) ----

  /** The stored cluster spec for day-2 forms (FP-7); operators only (node customization). */
  @Requires('clusters.change')
  @Api({ summary: 'The stored cluster spec', response: ClusterSpecSchema })
  @Get(':namespace/:name/spec')
  spec(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<ClusterSpec> {
    return this.clusters.storedSpec(connection, namespace, name);
  }

  /** FP-7: every day-2 change of the stored spec (scale, pools, machines, upgrade, rebuild, …). */
  @Requires('clusters.change')
  @Api({
    summary: 'Preview a day-2 change (diff, rollouts, drift)',
    description:
      'Dry run on the management cluster; nothing is changed. Shows the generated objects or diff first (hard rule 6).',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/changes/preview')
  @HttpCode(200)
  @Audit({ action: 'cluster.change.preview', skip: true })
  changesPreview(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(ChangeRequestSchema)) body: ChangeBody,
    @CurrentUser() principal: Principal,
  ): Promise<ClusterChangePreview> {
    const now = new Date();
    return this.clusters.changePreview(
      connection,
      namespace,
      name,
      (s) => applySpecChange(s, body.change, now),
      this.changeOptions(body.change, principal),
    );
  }

  @Requires('clusters.change')
  @Api({
    summary: 'Apply a day-2 change',
    description:
      'Template rotation for machine changes (hard rule 5); drift must be taken over explicitly. Server-side apply with field manager capi-navigator; recorded as AuditEvent.',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/changes')
  @HttpCode(200)
  @Audit({
    action: 'cluster.change',
    actionSuffixFromBody: 'change.type',
    ...AUDIT,
    targetParam: 'name',
  })
  async changes(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(ChangeRequestSchema)) body: ChangeBody,
    @CurrentUser() principal: Principal,
    @Req() req: AuthenticatedRequest,
  ): Promise<ClusterChangePreview> {
    const now = new Date();
    const opts = this.changeOptions(body.change, principal);
    const preview = await this.clusters.applyChange(
      connection,
      namespace,
      name,
      (s) => applySpecChange(s, body.change, now),
      body.takeOver,
      opts,
    );
    // FP40-F-11: the change of a blueprint cluster names its blueprint.
    if (opts.boundTo) req.auditMessage = `Blueprint ${opts.boundTo}`;
    return preview;
  }

  /**
   * FP34-F-07: admins with blueprints.manage may upgrade or reapply blueprint clusters; FP40-F-10:
   * and change worker counts and machine sizes within the blueprint's limits.
   */
  private changeOptions(change: ChangeBody['change'], principal: Principal): ChangeOptions {
    const { type } = change;
    const manages = allows(principal.bindings, this.store.rolePermissions, 'blueprints.manage');
    return {
      upgrade: type === 'upgrade',
      all: type === 'reapply',
      blueprintMaintenance: (type === 'upgrade' || type === 'reapply') && manages,
      ...(manages && (type === 'scale' || type === 'machine') ? { blueprintChange: change } : {}),
    };
  }

  @Requires('clusters.change')
  @Api({
    summary: 'Preview scaling a node group',
    description:
      'Dry run on the management cluster; nothing is changed. Shows the generated objects or diff first (hard rule 6).',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/scale/preview')
  @HttpCode(200)
  @Audit({ action: 'cluster.scale.preview', skip: true })
  scalePreview(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(ScaleRequestSchema)) body: ScaleBody,
    @CurrentUser() principal: Principal,
  ): Promise<ClusterChangePreview> {
    return this.clusters.changePreview(
      connection,
      namespace,
      name,
      (s) => scalePool(s, body.pool, body.replicas),
      this.changeOptions({ type: 'scale', pool: body.pool, replicas: body.replicas }, principal),
    );
  }

  /** FP6-F-05. */
  @Requires('clusters.change')
  @Api({
    summary: 'Scale a node group',
    description: 'Server-side apply with field manager capi-navigator; recorded as AuditEvent.',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/scale')
  @HttpCode(200)
  @Audit({ action: 'cluster.scale', ...AUDIT, targetParam: 'name' })
  async scale(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(ScaleRequestSchema)) body: ScaleBody,
    @CurrentUser() principal: Principal,
    @Req() req: AuthenticatedRequest,
  ): Promise<ClusterChangePreview> {
    const opts = this.changeOptions(
      { type: 'scale', pool: body.pool, replicas: body.replicas },
      principal,
    );
    const preview = await this.clusters.applyChange(
      connection,
      namespace,
      name,
      (s) => scalePool(s, body.pool, body.replicas),
      body.takeOver,
      opts,
    );
    if (opts.boundTo) req.auditMessage = `Blueprint ${opts.boundTo}`;
    return preview;
  }

  @Requires('clusters.change')
  @Api({
    summary: 'Preview changing the cluster labels',
    description:
      'Dry run on the management cluster; nothing is changed. Shows the generated objects or diff first (hard rule 6).',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/labels/preview')
  @HttpCode(200)
  @Audit({ action: 'cluster.labels.preview', skip: true })
  labelsPreview(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(LabelsRequestSchema)) body: LabelsBody,
  ): Promise<ClusterChangePreview> {
    return this.clusters.changePreview(connection, namespace, name, (s) =>
      setLabels(s, body.labels),
    );
  }

  /** FP6-F-07. */
  @Requires('clusters.change')
  @Api({
    summary: 'Change the cluster labels (also assigns add-ons)',
    description: 'Server-side apply with field manager capi-navigator; recorded as AuditEvent.',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/labels')
  @HttpCode(200)
  @Audit({ action: 'cluster.labels', ...AUDIT, targetParam: 'name' })
  labels(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(LabelsRequestSchema)) body: LabelsBody,
  ): Promise<ClusterChangePreview> {
    return this.clusters.applyChange(
      connection,
      namespace,
      name,
      (s) => setLabels(s, body.labels),
      body.takeOver,
    );
  }

  // ---- deletion (FP6-F-06) ----

  /** What a deletion removes, shown before confirming (hard rule 6). */
  @Requires('clusters.delete')
  @Api({
    summary: 'What deleting a cluster removes (cloud resources, objects)',
    response: DeletePreviewSchema,
  })
  @Get(':namespace/:name/delete-preview')
  deletePreview(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<DeletePreview> {
    return this.deletion.preview(connection, namespace, name);
  }

  /** Confirmed by typing the cluster name; cleanup inside the cluster first (default). */
  @Requires('clusters.delete')
  @Api({
    summary: 'Delete a cluster, with cleanup inside it first',
    description: 'Confirmed by the cluster name. Progress is reported in the cluster status.',
    response: DeletionStatusSchema,
  })
  @Post(':namespace/:name/delete')
  @HttpCode(202)
  @Audit({ action: 'cluster.delete', ...AUDIT, targetParam: 'name' })
  delete(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(DeleteRequestSchema)) body: DeleteBody,
  ): Promise<DeletionStatus> {
    return this.deletion.delete(connection, namespace, name, body);
  }

  @Requires('clusters.change')
  @Api({
    summary: 'Preview switching the bastion host',
    description:
      'Dry run on the management cluster; nothing is changed. Shows the generated objects or diff first (hard rule 6).',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/bastion/preview')
  @HttpCode(200)
  @Audit({ action: 'cluster.bastion.preview', skip: true })
  bastionPreview(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(BastionRequestSchema)) body: BastionBody,
  ): Promise<ClusterChangePreview> {
    return this.clusters.changePreview(connection, namespace, name, (s) =>
      setBastion(s, body.bastion),
    );
  }

  /** FP5-F-20: enable, disable or reconfigure the bastion host. */
  @Requires('clusters.change')
  @Api({
    summary: 'Switch the bastion host on or off',
    description: 'Server-side apply with field manager capi-navigator; recorded as AuditEvent.',
    response: ClusterChangePreviewSchema,
  })
  @Post(':namespace/:name/bastion')
  @HttpCode(200)
  @Audit({ action: 'cluster.bastion', ...AUDIT, targetParam: 'name' })
  bastion(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Body(new ZodValidationPipe(BastionRequestSchema)) body: BastionBody,
  ): Promise<ClusterChangePreview> {
    return this.clusters.applyChange(
      connection,
      namespace,
      name,
      (s) => setBastion(s, body.bastion),
      body.takeOver,
    );
  }

  /** FP6-F-04 / ADR-0005: shown in a dialog; operator and admin only, audited, not cached. */
  @Requires('clusters.kubeconfig')
  @Api({
    summary: 'Admin kubeconfig of a workload cluster',
    description: 'Every access is audited (ADR-0005); not cached.',
    response: { contentType: 'text/plain', description: 'kubeconfig' },
  })
  @Get(':namespace/:name/kubeconfig')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Audit({ action: 'cluster.kubeconfig.view', sensitiveRead: true, ...AUDIT, targetParam: 'name' })
  kubeconfig(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Promise<string> {
    return this.clusters.kubeconfig(connection, namespace, name);
  }

  /** FP6-F-04 / ADR-0005: download as `<cluster>.kubeconfig`. */
  @Requires('clusters.kubeconfig')
  @Api({
    summary: 'Admin kubeconfig of a workload cluster as file',
    description: 'Every access is audited (ADR-0005); not cached.',
    response: { contentType: 'application/octet-stream', description: 'kubeconfig file' },
  })
  @Get(':namespace/:name/kubeconfig/download')
  @Header('Content-Type', 'application/octet-stream')
  @Header('Cache-Control', 'no-store')
  @Audit({
    action: 'cluster.kubeconfig.download',
    sensitiveRead: true,
    ...AUDIT,
    targetParam: 'name',
  })
  async downloadKubeconfig(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const value = await this.clusters.kubeconfig(connection, namespace, name);
    res.setHeader('Content-Disposition', `attachment; filename="${name}.kubeconfig"`);
    return value;
  }

  @Requires('view')
  @Api({
    summary: 'Live updates of a cluster status',
    response: { events: liveEvents(ClusterStatusSchema) },
  })
  @Sse(':namespace/:name/events')
  stream(
    @Param('connection') connection: string,
    @Param('namespace') namespace: string,
    @Param('name') name: string,
  ): Observable<MessageEvent> {
    return merge(
      this.events.live
        .stream(`${connection}/${namespace}/${name}`)
        .pipe(map((e) => ({ type: e.type, data: e }))),
      interval(HEARTBEAT_MS).pipe(map(() => ({ type: 'ping', data: {} }))),
    );
  }
}
