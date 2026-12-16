/**
 * Agent Adapter Interface
 * All agent adapters must implement this interface for OACP integration
 */

import {
  AgentIdentity,
  AgentCapability,
  AgentType,
  Task,
  TaskResult,
  TaskInput,
  TaskConstraints,
  ExecutionContext,
  StreamChunk,
  CostEstimate,
  HealthStatus,
  AgentConfig,
  A2AMessage,
  A2AEvent,
  MessageHandler,
} from "./index";

/**
 * Core interface that all agent adapters must implement
 */
export interface AgentAdapter {
  // ========================================================================
  // Lifecycle Management
  // ========================================================================

  /**
   * Initialize the adapter with configuration
   * Called once at startup
   */
  initialize(config: AgentConfig): Promise<void>;

  /**
   * Health check for the adapter and underlying agent service
   * Should be fast (< 100ms) and non-disruptive
   */
  healthCheck(): Promise<HealthStatus>;

  /**
   * Graceful shutdown
   * Complete in-flight operations, close connections
   */
  shutdown(): Promise<void>;

  // ========================================================================
  // Capability Discovery
  // ========================================================================

  /**
   * Get the agent's identity and capabilities
   * Used for registration and routing decisions
   */
  getIdentity(): AgentIdentity;

  /**
   * Get detailed capabilities for routing and cost estimation
   */
  getCapabilities(): AgentCapability[];

  /**
   * Estimate cost for a task before execution
   * Used for budget enforcement and routing
   */
  estimateCost(task: Task): Promise<CostEstimate>;

  // ========================================================================
  // Task Execution
  // ========================================================================

  /**
   * Execute a task synchronously
   * Returns complete result when done
   */
  execute(task: Task, context: ExecutionContext): Promise<TaskResult>;

  /**
   * Execute a task with streaming response
   * Yields chunks as they become available
   */
  stream(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk>;

  /**
   * Cancel a running task
   * Best effort - may not stop immediately
   */
  cancel(taskId: string): Promise<void>;

  // ========================================================================
  // A2A Communication
  // ========================================================================

  /**
   * Send a direct message to another agent
   * Routed through A2A bus
   */
  sendMessage(targetAgentId: string, message: A2AMessage): Promise<void>;

  /**
   * Register handler for incoming A2A messages
   * Called when messages are received from other agents
   */
  onMessage(handler: MessageHandler): void;

  /**
   * Broadcast an event to all interested agents
   * Fire-and-forget, no response expected
   */
  broadcastEvent(event: A2AEvent): Promise<void>;

  /**
   * Subscribe to events from other agents
   */
  onEvent(eventType: string, handler: (event: A2AEvent) => void): void;

  // ========================================================================
  // Context & Session Management
  // ========================================================================

  /**
   * Share context with another agent
   * Used for collaborative tasks
   */
  shareContext(targetAgentId: string, contextKeys: string[]): Promise<void>;

  /**
   * Request context from another agent
   */
  requestContext(sourceAgentId: string, contextKeys: string[]): Promise<Record<string, unknown>>;

  /**
   * Notify adapter of session checkpoint
   * Persist any agent-specific state
   */
  checkpoint(sessionId: string): Promise<void>;

  /**
   * Restore adapter state from checkpoint
   */
  restore(sessionId: string, checkpointId: string): Promise<void>;
}

/**
 * Configuration passed to adapter at initialization
 */
export interface AgentConfig {
  agentId: string;
  agentType: AgentType;
  apiKey: string;
  endpoint?: string;
  maxConcurrency: number;
  timeoutMs: number;
  customConfig?: Record<string, unknown>;
  a2aBusUrl: string;
  controlPlaneUrl: string;
}

/**
 * Execution context passed with each task
 */
export interface ExecutionContext {
  sessionId: string;
  traceId: string;
  correlationId?: string;
  userId?: string;
  permissions: string[];
  sharedContext: Record<string, unknown>;
  policy: {
    maxTokens: number;
    maxDurationMs: number;
    costBudgetUsd: number;
  };
}

/**
 * Streaming response chunk
 */
export interface StreamChunk {
  type: "text" | "tool_call" | "tool_result" | "error" | "complete" | "progress";
  content?: string;
  toolCall?: {
    name: string;
    args: Record<string, unknown>;
    id: string;
  };
  toolResult?: {
    toolCallId: string;
    result: unknown;
    error?: string;
  };
  progress?: {
    percentage: number;
    message: string;
  };
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
  metadata?: Record<string, unknown>;
}

/**
 * Cost estimation for a task
 */
export interface CostEstimate {
  estimatedTokens: {
    input: number;
    output: number;
    total: number;
  };
  estimatedCostUsd: number;
  confidence: number; // 0-1
  breakdown?: Record<string, number>;
}

/**
 * Message handler type for A2A communication
 */
export type MessageHandler = (message: A2AMessage) => Promise<void>;

/**
 * Base class for agent adapters with common functionality
 */
export abstract class BaseAgentAdapter implements AgentAdapter {
  protected config!: AgentConfig;
  protected identity!: AgentIdentity;
  protected messageHandlers: MessageHandler[] = [];
  protected eventHandlers: Map<string, Set<(event: A2AEvent) => void>> = new Map();
  protected a2aClient!: A2AClient;

  // Abstract methods that must be implemented by subclasses
  abstract getIdentity(): AgentIdentity;
  abstract getCapabilities(): AgentCapability[];
  abstract estimateCost(task: Task): Promise<CostEstimate>;
  abstract execute(task: Task, context: ExecutionContext): Promise<TaskResult>;
  abstract stream(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk>;
  abstract cancel(taskId: string): Promise<void>;

  // Lifecycle
  async initialize(config: AgentConfig): Promise<void> {
    this.config = config;
    this.identity = this.getIdentity();
    this.identity.id = config.agentId;
    this.identity.type = config.agentType;

    // Initialize A2A client
    this.a2aClient = new A2AClient(config.a2aBusUrl, this.identity);
    await this.a2aClient.connect();

    // Register with control plane
    await this.registerWithControlPlane();

    // Start heartbeat
    this.startHeartbeat();

    // Subscribe to relevant events
    this.setupEventSubscriptions();

    await this.onInitialize();
  }

  async healthCheck(): Promise<HealthStatus> {
    const checks = await this.performHealthChecks();
    const overallStatus = checks.every(c => c.status === "pass") ? "healthy" :
                         checks.some(c => c.status === "fail") ? "unhealthy" : "degraded";

    return {
      status: overallStatus,
      timestamp: Date.now(),
      checks,
      version: this.getVersion(),
      uptimeMs: Date.now() - this.startTime,
    };
  }

  async shutdown(): Promise<void> {
    this.stopHeartbeat();
    await this.a2aClient.disconnect();
    await this.unregisterFromControlPlane();
    await this.onShutdown();
  }

  // A2A Communication
  async sendMessage(targetAgentId: string, message: A2AMessage): Promise<void> {
    await this.a2aClient.sendMessage(targetAgentId, message);
  }

  onMessage(handler: MessageHandler): void {
    this.messageHandlers.push(handler);
    this.a2aClient.onMessage(this.handleIncomingMessage.bind(this));
  }

  async broadcastEvent(event: A2AEvent): Promise<void> {
    await this.a2aClient.broadcastEvent(event);
  }

  onEvent(eventType: string, handler: (event: A2AEvent) => void): void {
    if (!this.eventHandlers.has(eventType)) {
      this.eventHandlers.set(eventType, new Set());
    }
    this.eventHandlers.get(eventType)!.add(handler);
  }

  // Context & Session
  async shareContext(targetAgentId: string, contextKeys: string[]): Promise<void> {
    const context = this.extractContext(contextKeys);
    await this.sendMessage(targetAgentId, {
      id: this.generateId(),
      timestamp: Date.now(),
      source: this.identity,
      target: { id: targetAgentId } as AgentIdentity,
      type: "context.share",
      payload: { context, keys: contextKeys },
    });
  }

  async requestContext(sourceAgentId: string, contextKeys: string[]): Promise<Record<string, unknown>> {
    const response = await this.sendMessageWithResponse(sourceAgentId, {
      id: this.generateId(),
      timestamp: Date.now(),
      source: this.identity,
      target: { id: sourceAgentId } as AgentIdentity,
      type: "context.request",
      payload: { keys: contextKeys },
    });
    return response.payload as Record<string, unknown>;
  }

  async checkpoint(sessionId: string): Promise<void> {
    await this.onCheckpoint(sessionId);
  }

  async restore(sessionId: string, checkpointId: string): Promise<void> {
    await this.onRestore(sessionId, checkpointId);
  }

  // Protected methods for subclasses
  protected abstract onInitialize(): Promise<void>;
  protected abstract onShutdown(): Promise<void>;
  protected abstract onCheckpoint(sessionId: string): Promise<void>;
  protected abstract onRestore(sessionId: string, checkpointId: string): Promise<void>;
  protected abstract performHealthChecks(): Promise<HealthCheck[]>;
  protected abstract getVersion(): string;
  protected abstract extractContext(keys: string[]): Record<string, unknown>;

  // Private implementation
  private startTime = Date.now();
  private heartbeatInterval?: NodeJS.Timeout;

  private async registerWithControlPlane(): Promise<void> {
    // Implementation depends on control plane API
  }

  private async unregisterFromControlPlane(): Promise<void> {
    // Implementation depends on control plane API
  }

  private startHeartbeat(): void {
    this.heartbeatInterval = setInterval(async () => {
      await this.a2aClient.sendHeartbeat();
    }, 30000);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
  }

  private setupEventSubscriptions(): void {
    // Subscribe to system events
    this.a2aClient.onEvent("system.*", this.handleSystemEvent.bind(this));
  }

  private async handleIncomingMessage(message: A2AMessage): Promise<void> {
    for (const handler of this.messageHandlers) {
      try {
        await handler(message);
      } catch (error) {
        console.error(`Message handler error:`, error);
      }
    }
  }

  private handleSystemEvent(event: A2AEvent): void {
    const handlers = this.eventHandlers.get(event.eventType) || this.eventHandlers.get("*");
    if (handlers) {
      for (const handler of handlers) {
        try {
          handler(event);
        } catch (error) {
          console.error(`Event handler error:`, error);
        }
      }
    }
  }

  private async sendMessageWithResponse(targetAgentId: string, message: A2AMessage): Promise<A2AMessage> {
    return this.a2aClient.sendMessageWithResponse(targetAgentId, message);
  }

  private generateId(): string {
    // UUID v7 implementation
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }
}

/**
 * A2A Client for communication with the message bus
 */
export class A2AClient {
  private ws?: WebSocket;
  private pendingRequests = new Map<string, { resolve: (msg: A2AMessage) => void; reject: (err: Error) => void; timeout: NodeJS.Timeout }>();

  constructor(
    private busUrl: string,
    private identity: AgentIdentity
  ) {}

  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`${this.busUrl}/api/v1/a2a/connect?agent_id=${this.identity.id}`);

      this.ws.onopen = () => resolve();
      this.ws.onerror = (err) => reject(new Error(`WebSocket connection failed: ${err}`));
      this.ws.onmessage = (event) => this.handleMessage(event.data);
      this.ws.onclose = () => this.handleClose();
    });
  }

  async disconnect(): Promise<void> {
    this.ws?.close();
    this.ws = undefined;
  }

  async sendMessage(targetAgentId: string, message: A2AMessage): Promise<void> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("A2A client not connected");
    }
    message.target = { id: targetAgentId } as any;
    this.ws.send(JSON.stringify(message));
  }

  async sendMessageWithResponse(targetAgentId: string, message: A2AMessage): Promise<A2AMessage> {
    message.correlationId = message.correlationId || this.generateId();
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(message.correlationId!);
        reject(new Error("Request timeout"));
      }, 30000);

      this.pendingRequests.set(message.correlationId!, { resolve, reject, timeout });
      this.sendMessage(targetAgentId, message);
    });
  }

  async broadcastEvent(event: A2AEvent): Promise<void> {
    const message: A2AMessage = {
      id: this.generateId(),
      timestamp: Date.now(),
      source: this.identity,
      target: "broadcast",
      type: "event.emit",
      payload: event,
    };
    await this.sendMessage("broadcast", message);
  }

  async sendHeartbeat(): Promise<void> {
    const message: A2AMessage = {
      id: this.generateId(),
      timestamp: Date.now(),
      source: this.identity,
      target: "broadcast",
      type: "heartbeat",
      payload: { status: "alive" },
    };
    await this.sendMessage("broadcast", message);
  }

  onMessage(handler: (message: A2AMessage) => void): void {
    this.messageHandler = handler;
  }

  onEvent(eventType: string, handler: (event: A2AEvent) => void): void {
    this.eventHandlers.set(eventType, handler);
  }

  private messageHandler?: (message: A2AMessage) => void;
  private eventHandlers = new Map<string, (event: A2AEvent) => void>();

  private handleMessage(data: string): void {
    try {
      const message: A2AMessage = JSON.parse(data);

      // Handle response to our request
      if (message.correlationId && this.pendingRequests.has(message.correlationId)) {
        const pending = this.pendingRequests.get(message.correlationId)!;
        clearTimeout(pending.timeout);
        this.pendingRequests.delete(message.correlationId);
        pending.resolve(message);
        return;
      }

      // Handle event
      if (message.type === "event.emit" && message.payload) {
        const event = message.payload as A2AEvent;
        const handler = this.eventHandlers.get(event.eventType) || this.eventHandlers.get("*");
        if (handler) {
          handler(event);
        }
        return;
      }

      // Regular message
      this.messageHandler?.(message);
    } catch (error) {
      console.error("Failed to handle A2A message:", error);
    }
  }

  private handleClose(): void {
    // Reject all pending requests
    for (const [, pending] of this.pendingRequests) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Connection closed"));
    }
    this.pendingRequests.clear();
  }

  private generateId(): string {
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }
}

/**
 * Health check structure
 */
export interface HealthCheck {
  name: string;
  status: "pass" | "warn" | "fail";
  message?: string;
  latencyMs?: number;
  details?: Record<string, unknown>;
}