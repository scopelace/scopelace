import { RuleDefinition } from './watch.ts';
import type { PackRule, RulePack } from './packs.ts';

/*
 * Cloud platforms (AWS, Azure, Google Cloud) and containers (Docker,
 * Kubernetes) as they show up in web traffic: metadata services reached
 * through the app, credentials and keys sent to the client (already masked
 * before storage, so the rules look for the marker), cluster and registry
 * APIs that answer. Each match is a lead to look at by hand, never a finding;
 * rules only read stored traffic and never send anything.
 */

type Sev = 'info' | 'low' | 'medium' | 'high';
const r = (ref: string, name: string, severity: Sev, description: string, def: unknown): PackRule => ({ ref, name, description, severity, definition: RuleDefinition.parse(def) });
const ok = { target: 'response.status', op: 'lt', value: 300 };
const json = { target: 'response.headers', header: 'content-type', op: 'contains', value: 'json' };
const METADATA = '169\\.254\\.169\\.254|169\\.254\\.170\\.2|fd00:ec2::254|metadata\\.google\\.internal|metadata\\.azure\\.com|100\\.100\\.100\\.200';

export const CLOUD_RULE_PACKS: RulePack[] = [
  {
    id: 'cloud-platforms',
    name: 'Cloud platforms (AWS, Azure, Google Cloud)',
    source: 'Instance metadata, cloud credentials and keys, serverless and storage endpoints',
    rules: [
      r('Cloud', 'A cloud metadata address sent by the client', 'high', 'A request carries the instance metadata address (169.254.169.254, metadata.google.internal…): a server-side request forgery attempt or a feature that fetches URLs. Check what the server answers.', { any: [{ target: 'request.url', op: 'regex', value: METADATA }, { target: 'request.body', op: 'regex', value: METADATA }] }),
      r('Cloud', 'Instance metadata in an answer', 'high', 'The answer looks like the cloud metadata service (instance id, IAM role credentials, computeMetadata): the server fetched it for the client.', { any: [{ target: 'response.body', op: 'regex', value: '\\b(ami-id|instance-id|iam/security-credentials|computeMetadata/v1|"compute"\\s*:\\s*\\{\\s*"azEnvironment")' }, { target: 'response.body', op: 'regex', value: '"AccessKeyId"\\s*:.{0,200}"SecretAccessKey"' }] }),
      r('Cloud', 'Temporary AWS credentials in an answer', 'high', 'An AccessKeyId with a session token went to the client (the key itself is masked before storage): whoever has it can call AWS as that role until it expires.', { all: [{ target: 'response.body', op: 'contains', value: 'AccessKeyId' }], any: [{ target: 'response.body', op: 'contains', value: 'SessionToken' }, { target: 'response.body', op: 'regex', value: '"Token"\\s*:' }] }),
      r('Cloud', 'AWS access key in an answer', 'high', 'An AKIA/ASIA access key id reached the client (masked before storage; the fingerprint shows where else it appears).', { any: [{ target: 'response.body', op: 'contains', value: '[REDACTED:aws-key' }] }),
      r('Cloud', 'Azure storage account key or connection string', 'high', 'AccountKey= gives full control of an Azure storage account (masked before storage).', { any: [{ target: 'response.body', op: 'contains', value: '[REDACTED:azure-storage-key' }, { target: 'response.body', op: 'regex', value: 'DefaultEndpointsProtocol=https?;AccountName=' }] }),
      r('Cloud', 'Azure shared access signature that allows writing', 'medium', 'A SAS link with write, delete or create permission (sp=…w…): anyone with the link can change what it points at until it expires.', { any: [{ target: 'response.body', op: 'regex', value: '[?&]sp=[racwdlxtmeop]*[wdc][racwdlxtmeop]*&[^"\\s]*sig=' }] }),
      r('Cloud', 'Google service account key in an answer', 'high', 'A service account JSON ("type": "service_account") reached the client: it signs in to Google Cloud as that account.', { any: [{ target: 'response.body', op: 'regex', value: '"type"\\s*:\\s*"service_account"' }] }),
      r('Cloud', 'Cognito identity pool id in a page', 'low', 'An Amazon Cognito identity pool id (region:uuid): check whether it hands out unauthenticated AWS credentials and what they allow.', { any: [{ target: 'response.body', op: 'regex', value: '\\b(us|eu|ap|ca|sa|me|af)-[a-z]+-\\d:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\b' }] }),
      r('Cloud', 'Serverless or cloud app address in an answer', 'info', 'A Lambda URL, API Gateway, Cloud Run, Cloud Functions or App Service address: another entry point. Test it only if it is in scope.', { any: [{ target: 'response.body', op: 'regex', value: '[a-z0-9-]+\\.(lambda-url\\.[a-z0-9-]+\\.on\\.aws|execute-api\\.[a-z0-9-]+\\.amazonaws\\.com|run\\.app|cloudfunctions\\.net|azurewebsites\\.net)' }] }),
      r('Cloud', 'Cloud error that names the account or resource', 'low', 'An AWS, Azure or Google error message reached the client (AccessDenied, AuthorizationFailure, a bucket or ARN): it tells an attacker what exists.', { any: [{ target: 'response.body', op: 'regex', value: 'arn:aws:[a-z0-9-]+:[a-z0-9-]*:\\d{12}:|<Code>(AccessDenied|NoSuchBucket|AllAccessDisabled)</Code>|AuthorizationPermissionMismatch|"reason"\\s*:\\s*"(forbidden|accessNotConfigured)"' }] }),
    ],
  },
  {
    id: 'containers-kubernetes',
    name: 'Containers and Kubernetes',
    source: 'Kubernetes and kubelet APIs, Docker and its registry, etcd, Consul and Vault, cluster dashboards',
    rules: [
      r('Containers', 'Kubernetes API objects in an answer', 'high', 'Pods, secrets or namespaces from the Kubernetes API reached the client: the cluster API (or a proxy to it) answers this caller.', { all: [json, ok, { target: 'response.body', op: 'regex', value: '"kind"\\s*:\\s*"(PodList|SecretList|NamespaceList|ServiceAccountList|Secret|ConfigMapList)"' }] }),
      r('Containers', 'Kubelet API answered', 'high', 'The kubelet (port 10250) lists pods or runs commands in containers; it should never answer from outside the cluster.', { all: [ok, { target: 'request.path', op: 'regex', value: '^/(runningpods|pods|exec|run|containerLogs|configz|debug/pprof)(/|$)' }, { target: 'response.body', op: 'regex', value: '"(kind|apiVersion|containers|podIP)"' }] }),
      r('Containers', 'Kubernetes service account token or path in an answer', 'high', 'The service account token path or a token issued by the cluster reached the client: with it, the cluster API accepts calls as that pod.', { any: [{ target: 'response.body', op: 'contains', value: '/var/run/secrets/kubernetes.io/serviceaccount' }, { target: 'response.body', op: 'contains', value: 'kubernetes.io/serviceaccount/' }] }),
      r('Containers', 'Container environment leaked', 'medium', 'KUBERNETES_SERVICE_HOST, a pod name or Docker variables in an answer: an environment dump or debug page, often with secrets nearby.', { any: [{ target: 'response.body', op: 'regex', value: 'KUBERNETES_SERVICE_HOST|KUBERNETES_PORT_443_TCP|DOCKER_HOST=|ECS_CONTAINER_METADATA_URI' }] }),
      r('Containers', 'Docker API answered', 'high', 'The Docker Engine API answers (containers, images, info): whoever reaches it controls the host.', { all: [json, ok, { target: 'request.path', op: 'regex', value: '^/(containers/json|images/json|info|version|v1\\.[0-9]+/containers/json|v1\\.[0-9]+/images/json|v1\\.[0-9]+/info|v1\\.[0-9]+/version)$' }, { target: 'response.body', op: 'regex', value: '"(DockerRootDir|ApiVersion|Containers|RepoTags)"' }] }),
      r('Containers', 'Container registry lists its images', 'medium', 'A Docker registry answered /v2/_catalog: image names, and maybe pulls without a login.', { all: [ok, { target: 'request.path', op: 'regex', value: '^/v2/(_catalog|[^/]+/tags/list)$' }] }),
      r('Containers', 'Docker registry credentials in an answer', 'high', 'A Docker config ("auths") reached the client: base64 registry logins.', { any: [{ target: 'response.body', op: 'regex', value: '"auths"\\s*:\\s*\\{\\s*"[^"]+"\\s*:\\s*\\{\\s*"auth"' }] }),
      r('Containers', 'etcd, Consul or Vault API answered', 'high', 'Cluster configuration stores answer this caller: etcd keys, Consul catalog or key-value, Vault system endpoints.', { all: [ok, { target: 'request.path', op: 'regex', value: '^/(v2/keys|v3/kv/range|v1/(kv|catalog|agent/self|sys/(health|seal-status|mounts)))(/|$)' }] }),
      r('Containers', 'Cluster dashboard reachable', 'medium', 'Kubernetes Dashboard, Argo CD, Rancher, Portainer or Traefik answers: an admin interface for the cluster.', { any: [{ target: 'response.body', op: 'regex', value: '<title>[^<]*(Kubernetes Dashboard|Argo CD|Rancher|Portainer|Traefik|Lens)' }] }),
    ],
  },
];

/** Traffic that points at these packs, for "suggested" on Watch rules. */
export const CLOUD_SIGNALS: { pack: string; why: string; header?: [string, RegExp]; cookie?: RegExp; path?: RegExp; body?: RegExp }[] = [
  { pack: 'cloud-platforms', why: 'AWS, Azure or Google headers', header: ['server', /(AmazonS3|awselb|cloudfront|Windows-Azure|Google Frontend|gws)/i] },
  { pack: 'cloud-platforms', why: 'AWS request id headers', header: ['x-amz-request-id', /./] },
  { pack: 'cloud-platforms', why: 'Azure request id headers', header: ['x-ms-request-id', /./] },
  { pack: 'cloud-platforms', why: 'cloud hostnames in answers', body: /(amazonaws\.com|azurewebsites\.net|cloudfunctions\.net|\.run\.app|lambda-url)/ },
  { pack: 'containers-kubernetes', why: 'Kubernetes or Docker in answers', body: /(kubernetes|"apiVersion"\s*:\s*"v1"|DockerRootDir)/i },
  { pack: 'containers-kubernetes', why: 'a container registry answers', header: ['docker-distribution-api-version', /./] },
];
