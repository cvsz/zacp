/**
 * Omni Agents Control Panel - Main Entry Point
 * Initializes and wires together all components
 */

import { AppConfig, PolicyConfig, AgentType, AgentAdapter } from "./shared/types";
import { ControlPlane } from "./control-plane/control-plane";
import { A2ABus } from "./a2a-bus/a2a-bus";
import { PolicyEngine } from "./policy-engine/policy-engine";
import { SessionManager } from "./session-manager/session-manager";
import { createOpenCodeAdapter } from "./adapters/opencode/opencode-adapter";
import { createNVIDIAAdapter } from "./adapters/nvidia/nvidia-adapter";
import { createClaudeAdapter } from "./adapters/claude/claude-adapter";
import { createAGYAdapter } from "./adapters/agy/agy-adapter";
import { createGeminiAdapter } from "./adapters/gemini/gemini-adapter";
import { createCodexAdapter } from "./adapters/codex/codex-adapter";

export class OmniControlPanel {
  private controlPlane: ControlPlane;
  private a2aBus: A2ABus;
  private policyEngine: PolicyEngine;
  private sessionManager: SessionManager;
  private adapters = new Map<AgentType, AgentAdapter>();
  private config: AppConfig;
  private policyConfig: PolicyConfig;
  private started = false;

  constructor(config: AppConfig, policyConfig: PolicyConfig) {
    this.config = config;
    this.policyConfig = policyConfig;

    // Initialize core components
    this.a2aBus = new A2ABus({
      port: config.a2aBus.wsPort,
      maxMessageSize: config.a2aBus.maxMessageSize,
      heartbeatInterval: config.a2aBus.heartbeatIntervalMs,
      messageTtl: config.a2aBus.messageTtlMs,
    });

    this.policyEngine = new PolicyEngine(policyConfig);

    this.controlPlane = new ControlPlane(config, policyConfig);

    this.sessionManager = new SessionManager({
      defaultMaxTokens: config.sessionManager.defaultMaxTokens,
      checkpointInterval: config.sessionManager.checkpointIntervalMs,
      maxSessionsPerUser: config.sessionManager.maxSessionsPerUser,
      sessionTtl: config.sessionManager.sessionTtlMs,
    });

    // Wire up event handlers
    this.setupEventHandlers();
  }

  private setupEventHandlers(): void {
    // Forward A2A bus events to control plane
    this.a2aBus.on("agentConnected", ({ agentId }) => {
      this.controlPlane.emit("agentConnected", { agentId });
    });

    this.a2aBus.on("agentDisconnected", ({ agentId }) => {
      this.controlPlane.emit("agentDisconnected", { agentId });
    });

    // Control plane task events
    this.controlPlane.on("taskStarted", ({ taskId, agentId }) => {
      this.sessionManager.emit("taskStarted", { taskId, agentId });
    });

    this.controlPlane.on("taskCompleted", ({ taskId, agentId, result }) => {
      this.sessionManager.emit("taskCompleted", { taskId, agentId, result });
    });

    this.controlPlane.on("taskFailed", ({ taskId, agentId, error }) => {
      this.sessionManager.emit("taskFailed", { taskId, agentId, error });
    });

    // Session notifications
    this.sessionManager.on("notify", ({ subscriberId, sessionId, eventType, payload }) => {
      this.a2aBus.emit("notify", { subscriberId, sessionId, eventType, payload });
    });

    // Metrics
    this.controlPlane.on("metrics", (metrics) => {
      this.emit("metrics", metrics);
    });
  }

  async start(): Promise<void> {
    if (this.started) return;

    console.log("Starting Omni Agents Control Panel...");

    // Start A2A Bus first
    await this.a2aBus.start();
    console.log(`A2A Bus started on port ${this.config.a2aBus.wsPort}`);

    // Start core services
    await this.controlPlane.start();
    console.log("Control Plane started");

    await this.sessionManager.start();
    console.log("Session Manager started");

    // Initialize and register adapters
    await this.initializeAdapters();
    console.log(`Registered ${this.adapters.size} agent adapters`);

    this.started = true;
    this.emit("started");
    console.log("Omni Agents Control Panel started successfully");
  }

  async stop(): Promise<void> {
    if (!this.started) return;

    console.log("Stopping Omni Agents Control Panel...");

    // Stop control plane (will shutdown agents)
    await this.controlPlane.stop();
    console.log("Control Plane stopped");

    await this.sessionManager.stop();
    console.log("Session Manager stopped");

    await this.a2aBus.stop();
    console.log("A2A Bus stopped");

    this.started = false;
    this.emit("stopped");
    console.log("Omni Agents Control Panel stopped");
  }

  private async initializeAdapters(): Promise<void> {
    const adapterFactories: Array<{ type: AgentType; factory: () => AgentAdapter; enabled: boolean }> = [
      { type: AgentType.OPENCODE, factory: createOpenCodeAdapter, enabled: this.config.adapters[AgentType.OPENCODE]?.enabled ?? true },
      { type: AgentType.NVIDIA, factory: createNVIDIAAdapter, enabled: this.config.adapters[AgentType.NVIDIA]?.enabled ?? true },
      { type: AgentType.CLAUDE, factory: createClaudeAdapter, enabled: this.config.adapters[AgentType.CLAUDE]?.enabled ?? true },
      { type: AgentType.AGY, factory: createAGYAdapter, enabled: this.config.adapters[AgentType.AGY]?.enabled ?? true },
      { type: AgentType.GEMINI, factory: createGeminiAdapter, enabled: this.config.adapters[AgentType.GEMINI]?.enabled ?? true },
      { type: AgentType.CODEX, factory: createCodexAdapter, enabled: this.config.adapters[AgentType.CODEX]?.enabled ?? true },
    ];

    for (const { type, factory, enabled } of adapterFactories) {
      if (!enabled) {
        console.log(`Skipping disabled adapter: ${type}`);
        continue;
      }

      try {
        const adapter = factory();
        await this.controlPlane.registerAgent(adapter);
        this.adapters.set(type, adapter);
        console.log(`Registered adapter: ${type}`);
      } catch (error) {
        console.error(`Failed to initialize adapter ${type}:`, error);
      }
    }
  }

  // ========================================================================
  // Public API
  // ========================================================================

  getControlPlane(): ControlPlane {
    return this.controlPlane;
  }

  getA2ABus(): A2ABus {
    return this.a2aBus;
  }

  getPolicyEngine(): PolicyEngine {
    return this.policyEngine;
  }

  getSessionManager(): SessionManager {
    return this.sessionManager;
  }

  getAdapter(type: AgentType): AgentAdapter | undefined {
    return this.adapters.get(type);
  }

  isStarted(): boolean {
    return this.started;
  }

  // Event emitter methods
  on(event: string, listener: (...args: any[]) => void): this {
    // Delegate to control plane for now
    this.controlPlane.on(event, listener);
    return this;
  }

  emit(event: string, ...args: any[]): boolean {
    return this.controlPlane.emit(event, ...args);
  }

  off(event: string, listener: (...args: any[]) => void): this {
    this.controlPlane.off(event, listener);
    return this;
  }
}

// ========================================================================
// Configuration Loading
// ========================================================================

export function loadConfig(): { config: AppConfig; policyConfig: PolicyConfig } {
  // In production, load from files/environment
  // This is a default configuration

  const config: AppConfig = {
    controlPlane: {
      port: parseInt(process.env.OAP_CONTROL_PLANE_PORT || "8080"),
      host: process.env.OAP_CONTROL_PLANE_HOST || "0.0.0.0",
      workers: parseInt(process.env.OAP_WORKERS || "4"),
      requestTimeoutMs: 300000,
      maxPayloadSize: 10 * 1024 * 1024,
    },
    a2aBus: {
      grpcPort: parseInt(process.env.OAP_A2A_GRPC_PORT || "50051"),
      wsPort: parseInt(process.env.OAP_A2A_WS_PORT || "8081"),
      maxMessageSize: 10 * 1024 * 1024,
      heartbeatIntervalMs: 30000,
      messageTtlMs: 300000,
      redis: {
        url: process.env.REDIS_URL || "redis://localhost:6379",
        maxRetries: 3,
        retryDelayMs: 1000,
        connectionTimeoutMs: 5000,
        poolSize: 10,
      },
    },
    policyEngine: {
      port: parseInt(process.env.OAP_POLICY_PORT || "8082"),
      configPath: process.env.OAP_POLICY_CONFIG || "./policies.yaml",
      cacheTtlMs: 60000,
      evaluationTimeoutMs: 5000,
    },
    sessionManager: {
      port: parseInt(process.env.OAP_SESSION_PORT || "8083"),
      defaultMaxTokens: 200000,
      checkpointIntervalMs: 300000,
      maxSessionsPerUser: 10,
      sessionTtlMs: 86400000,
      redis: {
        url: process.env.REDIS_URL || "redis://localhost:6379",
        maxRetries: 3,
        retryDelayMs: 1000,
        connectionTimeoutMs: 5000,
        poolSize: 10,
      },
    },
    adapters: {
      [AgentType.OPENCODE]: {
        enabled: true,
        apiKeyEnvVar: "OPENCODE_API_KEY",
        maxConcurrency: 10,
        timeoutMs: 300000,
        retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      },
      [AgentType.NVIDIA]: {
        enabled: true,
        apiKeyEnvVar: "NVIDIA_API_KEY",
        maxConcurrency: 20,
        timeoutMs: 300000,
        retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      },
      [AgentType.CLAUDE]: {
        enabled: true,
        apiKeyEnvVar: "ANTHROPIC_API_KEY",
        maxConcurrency: 15,
        timeoutMs: 300000,
        retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      },
      [AgentType.AGY]: {
        enabled: true,
        apiKeyEnvVar: "AGY_API_KEY",
        maxConcurrency: 10,
        timeoutMs: 300000,
        retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      },
      [AgentType.GEMINI]: {
        enabled: true,
        apiKeyEnvVar: "GOOGLE_API_KEY",
        maxConcurrency: 20,
        timeoutMs: 300000,
        retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      },
      [AgentType.CODEX]: {
        enabled: true,
        apiKeyEnvVar: "OPENAI_API_KEY",
        maxConcurrency: 15,
        timeoutMs: 300000,
        retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      },
    },
    redis: {
      url: process.env.REDIS_URL || "redis://localhost:6379",
      maxRetries: 3,
      retryDelayMs: 1000,
      connectionTimeoutMs: 5000,
      poolSize: 10,
    },
    security: {
      mtlsCertFile: process.env.OAP_MTLS_CERT || "/run/secrets/mtls_cert",
      mtlsKeyFile: process.env.OAP_MTLS_KEY || "/run/secrets/mtls_key",
      caCertFile: process.env.OAP_CA_CERT || "/run/secrets/ca_cert",
      jwtSecretFile: process.env.OAP_JWT_SECRET || "/run/secrets/jwt_secret",
      tokenExpiryMs: 3600000,
      allowedOrigins: ["http://localhost:3000"],
    },
    observability: {
      otelEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://localhost:4317",
      prometheusPort: 9090,
      logLevel: (process.env.LOG_LEVEL as any) || "info",
      tracingSampleRate: 0.1,
      metricsIntervalMs: 60000,
    },
  };

  // Default policy config
  const policyConfig: PolicyConfig = {
    global: {
      defaultTokenBudget: 100000,
      maxConcurrentTasks: 50,
      requestTimeoutMs: 300000,
      retryPolicy: { maxAttempts: 3, backoffMs: 1000, maxBackoffMs: 30000, retryableErrors: [] },
      rateLimits: { requestsPerMinute: 100, tokensPerMinute: 100000, burstAllowance: 200 },
    },
    agents: {
      [AgentType.OPENCODE]: { enabled: true, maxTokensPerRequest: 32000, capabilities: [], costPer1kTokens: 0 },
      [AgentType.NVIDIA]: { enabled: true, maxTokensPerRequest: 128000, model: "nemotron-3-ultra", capabilities: [], costPer1kTokens: 0.0008 },
      [AgentType.CLAUDE]: { enabled: true, maxTokensPerRequest: 200000, model: "claude-3-5-sonnet", capabilities: [], costPer1kTokens: 0.003 },
      [AgentType.AGY]: { enabled: true, maxTokensPerRequest: 32000, capabilities: [], costPer1kTokens: 0.001 },
      [AgentType.GEMINI]: { enabled: true, maxTokensPerRequest: 1000000, model: "gemini-1.5-pro", capabilities: [], costPer1kTokens: 0.00125 },
      [AgentType.CODEX]: { enabled: true, maxTokensPerRequest: 128000, model: "gpt-4o", capabilities: [], costPer1kTokens: 0.005 },
    },
    routingRules: [
      { id: "code-gen-complex", name: "Complex Code Generation", condition: "task.type === 'code-generation' && task.complexity > 0.7", target: AgentType.NVIDIA, fallback: AgentType.CLAUDE, priority: 10, enabled: true },
      { id: "reasoning-long-context", name: "Long Context Reasoning", condition: "task.type === 'reasoning' && task.context_length > 50000", target: AgentType.GEMINI, fallback: AgentType.CLAUDE, priority: 10, enabled: true },
      { id: "code-execution", name: "Code Execution", condition: "task.type === 'code-execution'", target: AgentType.CODEX, fallback: AgentType.OPENCODE, priority: 10, enabled: true },
      { id: "orchestration", name: "Workflow Orchestration", condition: "task.type === 'orchestration'", target: AgentType.AGY, fallback: AgentType.OPENCODE, priority: 10, enabled: true },
    ],
    costControls: {
      dailyBudgetUsd: 100,
      perSessionBudgetUsd: 10,
      alertThresholdPct: 80,
      hardLimitAction: "reject_new_tasks",
      currency: "USD",
    },
    security: {
      mtlsEnabled: true,
      rbacEnabled: true,
      auditEnabled: true,
      dataClassificationEnabled: true,
      allowedEgressDomains: ["api.nvidia.com", "api.anthropic.com", "generativelanguage.googleapis.com", "api.openai.com"],
    },
  };

  return { config, policyConfig };
}

// ========================================================================
// Main Function
// ========================================================================

async function main(): Promise<void> {
  const { config, policyConfig } = loadConfig();

  const oacp = new OmniControlPanel(config, policyConfig);

  // Handle shutdown signals
  process.on("SIGINT", async () => {
    console.log("\nReceived SIGINT, shutting down...");
    await oacp.stop();
    process.exit(0);
  });

  process.on("SIGTERM", async () => {
    console.log("\nReceived SIGTERM, shutting down...");
    await oacp.stop();
    process.exit(0);
  });

  try {
    await oacp.start();

    // Keep running
    console.log("\nOmni Agents Control Panel is running. Press Ctrl+C to stop.");
    console.log(`Control Plane: http://${config.controlPlane.host}:${config.controlPlane.port}`);
    console.log(`A2A Bus (WS): ws://${config.controlPlane.host}:${config.a2aBus.wsPort}`);
    console.log(`Policy Engine: http://${config.controlPlane.host}:${config.policyEngine.port}`);

    // Wait indefinitely
    await new Promise(() => {});
  } catch (error) {
    console.error("Failed to start:", error);
    process.exit(1);
  }
}

// Run if executed directly
if (require.main === module) {
  main().catch(console.error);
}

export { main, loadConfig };