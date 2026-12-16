/**
 * Shared TypeScript types for Omni Agents Control Panel
 * Used across all components for type safety and consistency
 */

// ============================================================================
// Core Identity Types
// ============================================================================

export interface AgentIdentity {
  id: string;                    // UUID v7
  name: string;                  // Human-readable name
  type: AgentType;               // Platform type
  version: string;               // Adapter version
  capabilities: AgentCapability[]; // Supported capabilities
  endpoint?: string;             // Direct endpoint (if applicable)
  metadata: Record<string, unknown>; // Extensible metadata
}

export enum AgentType {
  OPENCODE = "opencode",
  NVIDIA = "nvidia",
  CLAUDE = "claude",
  AGY = "agy",
  GEMINI = "gemini",
  CODEX = "codex",
  CUSTOM = "custom",
}

export interface AgentCapability {
  name: string;                  // Capability identifier
  description: string;           // Human-readable description
  inputSchema?: JSONSchema;      // Expected input format
  outputSchema?: JSONSchema;     // Expected output format
  costPerInvocation?: number;    // Estimated cost in USD
  maxConcurrency?: number;       // Max parallel invocations
  tags: string[];                // Searchable tags
}

export interface JSONSchema {
  type: string;
  properties?: Record<string, JSONSchema>;
  required?: string[];
  items?: JSONSchema;
  enum?: unknown[];
  format?: string;
}

// ============================================================================
// Task & Execution Types
// ============================================================================

export interface Task {
  id: string;                    // UUID v7
  type: TaskType;                // Task category
  name: string;                  // Human-readable name
  description: string;           // Detailed description
  priority: TaskPriority;        // Execution priority
  input: TaskInput;              // Task input data
  constraints?: TaskConstraints; // Execution constraints
  metadata: Record<string, unknown>; // Extensible metadata
  createdAt: number;             // Unix timestamp ms
  updatedAt: number;             // Unix timestamp ms
  traceId?: string;              // Distributed trace ID
  correlationId?: string;        // For request/response correlation
}

export enum TaskType {
  CODE_GENERATION = "code-generation",
  CODE_REVIEW = "code-review",
  DEBUGGING = "debugging",
  TESTING = "testing",
  REASONING = "reasoning",
  ANALYSIS = "analysis",
  ORCHESTRATION = "orchestration",
  CODE_EXECUTION = "code-execution",
  MULTIMODAL = "multimodal",
  LONG_CONTEXT = "long-context",
  BATCH_PROCESSING = "batch-processing",
  CUSTOM = "custom",
}

export enum TaskPriority {
  LOW = 0,
  NORMAL = 50,
  HIGH = 100,
  CRITICAL = 200,
}

export interface TaskInput {
  prompt?: string;               // Text prompt
  files?: FileInput[];           // File inputs
  context?: ContextReference[];  // Context references
  parameters?: Record<string, unknown>; // Additional parameters
}

export interface FileInput {
  path: string;                  // Relative path
  content: string;               // File content (base64 for binary)
  mimeType: string;              // MIME type
  size: number;                  // Size in bytes
}

export interface ContextReference {
  sessionId: string;             // Session ID
  keys?: string[];               // Specific keys to include (all if omitted)
  maxTokens?: number;            // Token limit for context
}

export interface TaskConstraints {
  maxTokens?: number;            // Max tokens for response
  maxDurationMs?: number;        // Max execution time
  preferredAgents?: AgentType[]; // Preferred agent types
  excludedAgents?: AgentType[];  // Excluded agent types
  requiredCapabilities?: string[]; // Required capabilities
  costBudgetUsd?: number;        // Max cost for this task
  qualityThreshold?: number;     // Min quality score (0-1)
  allowDelegation?: boolean;     // Allow task delegation
  requireConsensus?: boolean;    // Require multi-agent consensus
}

export interface TaskResult {
  taskId: string;
  status: TaskStatus;
  output?: TaskOutput;
  error?: TaskError;
  metrics: TaskMetrics;
  agentId: string;
  startedAt: number;
  completedAt: number;
}

export enum TaskStatus {
  PENDING = "pending",
  QUEUED = "queued",
  ASSIGNED = "assigned",
  RUNNING = "running",
  STREAMING = "streaming",
  COMPLETED = "completed",
  FAILED = "failed",
  CANCELLED = "cancelled",
  TIMEOUT = "timeout",
}

export interface TaskOutput {
  text?: string;                 // Text response
  files?: FileOutput[];          // Generated files
  structured?: unknown;          // Structured output (JSON)
  artifacts?: Artifact[];        // Additional artifacts
}

export interface FileOutput {
  path: string;
  content: string;               // Base64 for binary
  mimeType: string;
  size: number;
}

export interface Artifact {
  name: string;
  type: string;
  data: unknown;
  metadata?: Record<string, unknown>;
}

export interface TaskError {
  code: string;
  message: string;
  details?: unknown;
  retryable: boolean;
  agentId?: string;
}

export interface TaskMetrics {
  tokensUsed: TokenUsage;
  durationMs: number;
  costUsd: number;
  retries: number;
  delegations: number;
}

export interface TokenUsage {
  input: number;
  output: number;
  cached?: number;
  total: number;
}

// ============================================================================
// A2A Communication Types
// ============================================================================

export interface A2AMessage {
  id: string;                    // UUID v7
  timestamp: number;             // Unix ms
  source: AgentIdentity;
  target: AgentIdentity | "broadcast";
  type: MessageType;
  payload: unknown;
  correlationId?: string;        // For request/response
  traceId?: string;              // Distributed tracing
  ttl?: number;                  // Time to live in ms
}

export enum MessageType {
  // Control
  AGENT_REGISTER = "agent.register",
  AGENT_UNREGISTER = "agent.unregister",
  HEARTBEAT = "heartbeat",
  AGENT_STATUS = "agent.status",

  // Task execution
  TASK_REQUEST = "task.request",
  TASK_RESPONSE = "task.response",
  TASK_PROGRESS = "task.progress",
  TASK_CANCEL = "task.cancel",
  TASK_DELEGATE = "task.delegate",

  // Context sharing
  CONTEXT_SHARE = "context.share",
  CONTEXT_REQUEST = "context.request",
  CONTEXT_UPDATE = "context.update",
  CONTEXT_SYNC = "context.sync",

  // Coordination
  DELEGATE = "delegate",
  COLLABORATE = "collaborate",
  CONSENSUS_REQUEST = "consensus.request",
  CONSENSUS_VOTE = "consensus.vote",
  CONSENSUS_RESULT = "consensus.result",

  // Events
  EVENT_EMIT = "event.emit",
  STATE_SYNC = "state.sync",
  CHECKPOINT = "checkpoint",
  RESTORE = "restore",

  // System
  ERROR = "error",
  ACK = "ack",
  NACK = "nack",
}

export interface A2AEvent {
  id: string;
  timestamp: number;
  source: AgentIdentity;
  eventType: string;
  payload: unknown;
  traceId?: string;
}

// ============================================================================
// Session & Context Types
// ============================================================================

export interface Session {
  id: string;                    // UUID v7
  name: string;                  // Human-readable name
  owner: string;                 // User/agent who created
  createdAt: number;
  updatedAt: number;
  expiresAt?: number;            // Optional expiration
  state: SessionState;
  context: SessionContext;
  participants: AgentIdentity[]; // Agents in this session
  metadata: Record<string, unknown>;
}

export enum SessionState {
  ACTIVE = "active",
  PAUSED = "paused",
  CHECKPOINTED = "checkpointed",
  ENDED = "ended",
  EXPIRED = "expired",
}

export interface SessionContext {
  variables: Record<string, unknown>; // Key-value context
  history: ContextEntry[];            // Conversation history
  checkpoints: Checkpoint[];          // Saved checkpoints
  maxTokens: number;                  // Context window limit
  currentTokens: number;              // Current usage
}

export interface ContextEntry {
  id: string;
  timestamp: number;
  source: AgentIdentity;
  type: "user" | "assistant" | "system" | "tool" | "context";
  content: unknown;
  tokens: number;
  metadata?: Record<string, unknown>;
}

export interface Checkpoint {
  id: string;
  timestamp: number;
  name: string;
  contextSnapshot: SessionContext;
  taskIds: string[];           // Tasks included in checkpoint
}

// ============================================================================
// Policy & Configuration Types
// ============================================================================

export interface PolicyConfig {
  global: GlobalPolicy;
  agents: Record<AgentType, AgentPolicy>;
  routingRules: RoutingRule[];
  costControls: CostControlPolicy;
  security: SecurityPolicy;
}

export interface GlobalPolicy {
  defaultTokenBudget: number;
  maxConcurrentTasks: number;
  requestTimeoutMs: number;
  retryPolicy: RetryPolicy;
  rateLimits: RateLimitPolicy;
}

export interface RetryPolicy {
  maxAttempts: number;
  backoffMs: number;
  maxBackoffMs: number;
  retryableErrors: string[];
}

export interface RateLimitPolicy {
  requestsPerMinute: number;
  tokensPerMinute: number;
  burstAllowance: number;
}

export interface AgentPolicy {
  enabled: boolean;
  maxTokensPerRequest: number;
  model?: string;
  capabilities: string[];
  costPer1kTokens: number;
  customConfig?: Record<string, unknown>;
}

export interface RoutingRule {
  id: string;
  name: string;
  condition: string;           // CEL expression
  target: AgentType;
  fallback?: AgentType;
  priority: number;
  enabled: boolean;
}

export interface CostControlPolicy {
  dailyBudgetUsd: number;
  perSessionBudgetUsd: number;
  alertThresholdPct: number;
  hardLimitAction: "reject_new_tasks" | "pause_all" | "throttle";
  currency: "USD";
}

export interface SecurityPolicy {
  mtlsEnabled: boolean;
  rbacEnabled: boolean;
  auditEnabled: boolean;
  dataClassificationEnabled: boolean;
  allowedEgressDomains: string[];
}

// ============================================================================
// Health & Monitoring Types
// ============================================================================

export interface HealthStatus {
  status: "healthy" | "degraded" | "unhealthy";
  timestamp: number;
  checks: HealthCheck[];
  version: string;
  uptimeMs: number;
}

export interface HealthCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  message?: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}

export interface MetricsSnapshot {
  timestamp: number;
  agents: AgentMetrics[];
  tasks: TaskMetricsSummary;
  system: SystemMetrics;
  costs: CostMetrics;
}

export interface AgentMetrics {
  agentId: string;
  agentType: AgentType;
  status: string;
  tasksCompleted: number;
  tasksFailed: number;
  avgLatencyMs: number;
  tokensPerSecond: number;
  errorRate: number;
  costUsd: number;
}

export interface TaskMetricsSummary {
  total: number;
  pending: number;
  running: number;
  completed: number;
  failed: number;
  avgDurationMs: number;
  throughputPerMin: number;
}

export interface SystemMetrics {
  cpuUsagePct: number;
  memoryUsagePct: number;
  networkIOBytesPerSec: number;
  diskIOBytesPerSec: number;
  activeConnections: number;
}

export interface CostMetrics {
  totalUsd: number;
  byAgent: Record<AgentType, number>;
  byTaskType: Record<TaskType, number>;
  projectedDailyUsd: number;
  budgetUtilizationPct: number;
}

// ============================================================================
// Configuration Types
// ============================================================================

export interface AppConfig {
  controlPlane: ControlPlaneConfig;
  a2aBus: A2ABusConfig;
  policyEngine: PolicyEngineConfig;
  sessionManager: SessionManagerConfig;
  adapters: Record<AgentType, AdapterConfig>;
  redis: RedisConfig;
  security: SecurityConfig;
  observability: ObservabilityConfig;
}

export interface ControlPlaneConfig {
  port: number;
  host: string;
  workers: number;
  requestTimeoutMs: number;
  maxPayloadSize: number;
}

export interface A2ABusConfig {
  grpcPort: number;
  wsPort: number;
  maxMessageSize: number;
  heartbeatIntervalMs: number;
  messageTtlMs: number;
  redis: RedisConfig;
}

export interface PolicyEngineConfig {
  port: number;
  configPath: string;
  cacheTtlMs: number;
  evaluationTimeoutMs: number;
}

export interface SessionManagerConfig {
  port: number;
  defaultMaxTokens: number;
  checkpointIntervalMs: number;
  maxSessionsPerUser: number;
  sessionTtlMs: number;
  redis: RedisConfig;
}

export interface AdapterConfig {
  enabled: boolean;
  endpoint?: string;
  apiKeyEnvVar: string;
  maxConcurrency: number;
  timeoutMs: number;
  retryPolicy: RetryPolicy;
  customConfig?: Record<string, unknown>;
}

export interface RedisConfig {
  url: string;
  passwordFile?: string;
  maxRetries: number;
  retryDelayMs: number;
  connectionTimeoutMs: number;
  poolSize: number;
}

export interface SecurityConfig {
  mtlsCertFile: string;
  mtlsKeyFile: string;
  caCertFile: string;
  jwtSecretFile: string;
  tokenExpiryMs: number;
  allowedOrigins: string[];
}

export interface ObservabilityConfig {
  otelEndpoint: string;
  prometheusPort: number;
  logLevel: "debug" | "info" | "warn" | "error";
  tracingSampleRate: number;
  metricsIntervalMs: number;
}