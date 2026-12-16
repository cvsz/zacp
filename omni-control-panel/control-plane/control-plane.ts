/**
 * Control Plane - Central orchestration service for Omni Agents Control Panel
 * Manages agent lifecycle, task routing, load balancing, and resource allocation
 */

import {
  AgentAdapter,
  AgentIdentity,
  AgentType,
  AgentCapability,
  Task,
  TaskResult,
  TaskStatus,
  ExecutionContext,
  StreamChunk,
  PolicyConfig,
  RoutingRule,
  HealthStatus,
  MetricsSnapshot,
  AppConfig,
} from "../shared/types";

import { EventEmitter } from "events";

interface RegisteredAgent {
  identity: AgentIdentity;
  adapter: AgentAdapter;
  status: "healthy" | "degraded" | "unhealthy" | "starting" | "stopping";
  lastHeartbeat: number;
  currentLoad: number;
  maxConcurrency: number;
  tasksAssigned: Set<string>;
  registeredAt: number;
}

interface QueuedTask {
  task: Task;
  context: ExecutionContext;
  resolve: (result: TaskResult) => void;
  reject: (error: Error) => void;
  enqueuedAt: number;
  attempts: number;
  assignedAgentId?: string;
}

interface TaskRoute {
  taskId: string;
  agentId: string;
  ruleId?: string;
  routedAt: number;
  startedAt?: number;
  completedAt?: number;
}

export class ControlPlane extends EventEmitter {
  private agents = new Map<string, RegisteredAgent>();
  private taskQueue: QueuedTask[] = [];
  private activeTasks = new Map<string, TaskRoute>();
  private completedTasks = new Map<string, TaskResult>();
  private config: AppConfig;
  private policyConfig: PolicyConfig;
  private routingRules: RoutingRule[] = [];
  private healthCheckInterval?: NodeJS.Timeout;
  private queueProcessorInterval?: NodeJS.Timeout;
  private metricsInterval?: NodeJS.Timeout;
  private startTime = Date.now();

  constructor(config: AppConfig, policyConfig: PolicyConfig) {
    super();
    this.config = config;
    this.policyConfig = policyConfig;
    this.routingRules = policyConfig.routingRules;
  }

  async start(): Promise<void> {
    // Start health checks
    this.healthCheckInterval = setInterval(() => this.runHealthChecks(), 30000);

    // Start queue processor
    this.queueProcessorInterval = setInterval(() => this.processQueue(), 1000);

    // Start metrics collection
    this.metricsInterval = setInterval(() => this.collectMetrics(), 60000);

    this.emit("started");
  }

  async stop(): Promise<void> {
    // Clear intervals
    if (this.healthCheckInterval) clearInterval(this.healthCheckInterval);
    if (this.queueProcessorInterval) clearInterval(this.queueProcessorInterval);
    if (this.metricsInterval) clearInterval(this.metricsInterval);

    // Shutdown all agents
    for (const agent of this.agents.values()) {
      await agent.adapter.shutdown();
    }

    this.emit("stopped");
  }

  // ========================================================================
  // Agent Registration
  // ========================================================================

  async registerAgent(adapter: AgentAdapter): Promise<string> {
    const identity = adapter.getIdentity();
    const agentId = identity.id;

    if (this.agents.has(agentId)) {
      throw new Error(`Agent already registered: ${agentId}`);
    }

    const registeredAgent: RegisteredAgent = {
      identity,
      adapter,
      status: "starting",
      lastHeartbeat: Date.now(),
      currentLoad: 0,
      maxConcurrency: this.getMaxConcurrency(identity),
      tasksAssigned: new Set(),
      registeredAt: Date.now(),
    };

    this.agents.set(agentId, registeredAgent);

    // Initialize adapter
    await adapter.initialize({
      agentId,
      agentType: identity.type,
      apiKey: "", // Would come from config
      maxConcurrency: registeredAgent.maxConcurrency,
      timeoutMs: this.config.controlPlane.requestTimeoutMs,
      a2aBusUrl: this.config.a2aBus.wsPort.toString(),
      controlPlaneUrl: `http://localhost:${this.config.controlPlane.port}`,
    });

    registeredAgent.status = "healthy";
    this.emit("agentRegistered", { agentId, identity });

    // Start heartbeat monitoring for this agent
    this.monitorAgentHeartbeat(agentId);

    return agentId;
  }

  async unregisterAgent(agentId: string): Promise<void> {
    const agent = this.agents.get(agentId);
    if (!agent) return;

    agent.status = "stopping";

    // Wait for assigned tasks to complete (with timeout)
    const timeout = 30000;
    const startWait = Date.now();
    while (agent.tasksAssigned.size > 0 && Date.now() - startWait < timeout) {
      await new Promise(r => setTimeout(r, 100));
    }

    await agent.adapter.shutdown();
    this.agents.delete(agentId);
    this.emit("agentUnregistered", { agentId });
  }

  getAgent(agentId: string): RegisteredAgent | undefined {
    return this.agents.get(agentId);
  }

  listAgents(): RegisteredAgent[] {
    return Array.from(this.agents.values());
  }

  getHealthyAgents(): RegisteredAgent[] {
    return Array.from(this.agents.values()).filter(a => a.status === "healthy");
  }

  // ========================================================================
  // Task Submission & Execution
  // ========================================================================

  async submitTask(task: Task, context: ExecutionContext): Promise<TaskResult> {
    // Check cost budget
    await this.checkCostBudget(task, context);

    // Determine routing
    const targetAgentId = await this.routeTask(task);
    if (!targetAgentId) {
      // Queue for later processing
      return new Promise((resolve, reject) => {
        this.taskQueue.push({
          task,
          context,
          resolve,
          reject,
          enqueuedAt: Date.now(),
          attempts: 0,
        });
        this.sortQueue();
      });
    }

    return this.executeOnAgent(targetAgentId, task, context);
  }

  async submitTaskStream(task: Task, context: ExecutionContext): Promise<AsyncIterator<StreamChunk>> {
    const targetAgentId = await this.routeTask(task);
    if (!targetAgentId) {
      throw new Error("No available agent for streaming task");
    }

    const agent = this.agents.get(targetAgentId)!;
    return agent.adapter.stream(task, context);
  }

  async cancelTask(taskId: string): Promise<void> {
    const route = this.activeTasks.get(taskId);
    if (route) {
      const agent = this.agents.get(route.agentId);
      if (agent) {
        await agent.adapter.cancel(taskId);
      }
      this.activeTasks.delete(taskId);
      this.emit("taskCancelled", { taskId });
    }

    // Remove from queue if pending
    const queueIndex = this.taskQueue.findIndex(q => q.task.id === taskId);
    if (queueIndex >= 0) {
      const queued = this.taskQueue.splice(queueIndex, 1)[0];
      queued.reject(new Error("Task cancelled"));
    }
  }

  getTaskStatus(taskId: string): TaskStatus | undefined {
    if (this.activeTasks.has(taskId)) return TaskStatus.RUNNING;
    if (this.completedTasks.has(taskId)) return this.completedTasks.get(taskId)!.status;
    if (this.taskQueue.some(q => q.task.id === taskId)) return TaskStatus.QUEUED;
    return undefined;
  }

  getTaskResult(taskId: string): TaskResult | undefined {
    return this.completedTasks.get(taskId);
  }

  // ========================================================================
  // Routing Logic
  // ========================================================================

  private async routeTask(task: Task): Promise<string | null> {
    // Check explicit agent preference
    if (task.constraints?.preferredAgents?.length) {
      for (const preferredType of task.constraints.preferredAgents) {
        const agent = this.findBestAgentByType(preferredType, task);
        if (agent) return agent.identity.id;
      }
    }

    // Check excluded agents
    const excludedTypes = new Set(task.constraints?.excludedAgents || []);

    // Apply routing rules
    for (const rule of this.routingRules) {
      if (!rule.enabled) continue;
      if (this.evaluateRule(rule, task)) {
        const agent = this.findBestAgentByType(rule.target, task, excludedTypes);
        if (agent) return agent.identity.id;

        // Try fallback
        if (rule.fallback) {
          const fallbackAgent = this.findBestAgentByType(rule.fallback, task, excludedTypes);
          if (fallbackAgent) return fallbackAgent.identity.id;
        }
      }
    }

    // Default: find any capable agent with lowest load
    return this.findBestAgent(task, excludedTypes)?.identity.id || null;
  }

  private findBestAgentByType(
    type: AgentType,
    task: Task,
    excludedTypes: Set<AgentType> = new Set()
  ): RegisteredAgent | null {
    if (excludedTypes.has(type)) return null;

    const candidates = this.getHealthyAgents()
      .filter(a => a.identity.type === type)
      .filter(a => this.hasRequiredCapabilities(a, task))
      .filter(a => a.currentLoad < a.maxConcurrency)
      .sort((a, b) => a.currentLoad - b.currentLoad);

    return candidates[0] || null;
  }

  private findBestAgent(task: Task, excludedTypes: Set<AgentType> = new Set()): RegisteredAgent | null {
    const candidates = this.getHealthyAgents()
      .filter(a => !excludedTypes.has(a.identity.type))
      .filter(a => this.hasRequiredCapabilities(a, task))
      .filter(a => a.currentLoad < a.maxConcurrency)
      .sort((a, b) => {
        // Prefer agents with matching capabilities
        const aScore = this.capabilityMatchScore(a, task);
        const bScore = this.capabilityMatchScore(b, task);
        if (aScore !== bScore) return bScore - aScore;
        // Then by load
        return a.currentLoad - b.currentLoad;
      });

    return candidates[0] || null;
  }

  private hasRequiredCapabilities(agent: RegisteredAgent, task: Task): boolean {
    if (!task.constraints?.requiredCapabilities?.length) return true;

    const agentCapabilities = new Set(agent.identity.capabilities.map(c => c.name));
    return task.constraints.requiredCapabilities.every(c => agentCapabilities.has(c));
  }

  private capabilityMatchScore(agent: RegisteredAgent, task: Task): number {
    const taskCaps = new Set(task.constraints?.requiredCapabilities || []);
    if (taskCaps.size === 0) return 1;

    const agentCaps = new Set(agent.identity.capabilities.map(c => c.name));
    let matches = 0;
    for (const cap of taskCaps) {
      if (agentCaps.has(cap)) matches++;
    }
    return matches / taskCaps.size;
  }

  private evaluateRule(rule: RoutingRule, task: Task): boolean {
    // Simple rule evaluation - in production use CEL
    try {
      const context = {
        task: {
          type: task.type,
          complexity: task.input.parameters?.complexity || 0.5,
          context_length: JSON.stringify(task.input).length,
        },
      };
      return Function('"use strict"; return (' + rule.condition + ')').call(context);
    } catch {
      return false;
    }
  }

  // ========================================================================
  // Task Execution
  // ========================================================================

  private async executeOnAgent(agentId: string, task: Task, context: ExecutionContext): Promise<TaskResult> {
    const agent = this.agents.get(agentId);
    if (!agent) {
      throw new Error(`Agent not found: ${agentId}`);
    }

    // Track assignment
    agent.tasksAssigned.add(task.id);
    agent.currentLoad++;

    const route: TaskRoute = {
      taskId: task.id,
      agentId,
      routedAt: Date.now(),
      startedAt: Date.now(),
    };
    this.activeTasks.set(task.id, route);

    this.emit("taskStarted", { taskId: task.id, agentId });

    try {
      const result = await agent.adapter.execute(task, context);

      // Update tracking
      route.completedAt = Date.now();
      this.activeTasks.delete(task.id);
      agent.tasksAssigned.delete(task.id);
      agent.currentLoad = Math.max(0, agent.currentLoad - 1);

      this.completedTasks.set(task.id, result);
      this.emit("taskCompleted", { taskId: task.id, agentId, result });

      // Check if we can process queued tasks
      this.processQueue();

      return result;
    } catch (error) {
      route.completedAt = Date.now();
      this.activeTasks.delete(task.id);
      agent.tasksAssigned.delete(task.id);
      agent.currentLoad = Math.max(0, agent.currentLoad - 1);

      const errorResult: TaskResult = {
        taskId: task.id,
        status: TaskStatus.FAILED,
        error: {
          code: "EXECUTION_ERROR",
          message: error instanceof Error ? error.message : String(error),
          retryable: true,
          agentId,
        },
        metrics: {
          tokensUsed: { input: 0, output: 0, total: 0 },
          durationMs: Date.now() - route.startedAt!,
          costUsd: 0,
          retries: 0,
          delegations: 0,
        },
        agentId,
        startedAt: route.startedAt!,
        completedAt: Date.now(),
      };

      this.completedTasks.set(task.id, errorResult);
      this.emit("taskFailed", { taskId: task.id, agentId, error });

      throw error;
    }
  }

  private async processQueue(): Promise<void> {
    if (this.taskQueue.length === 0) return;

    const now = Date.now();
    const maxQueueAge = 300000; // 5 minutes

    // Remove expired tasks
    this.taskQueue = this.taskQueue.filter(q => {
      if (now - q.enqueuedAt > maxQueueAge) {
        q.reject(new Error("Task queue timeout"));
        return false;
      }
      return true;
    });

    // Try to assign queued tasks
    for (let i = 0; i < this.taskQueue.length; i++) {
      const queued = this.taskQueue[i];
      const agentId = await this.routeTask(queued.task);

      if (agentId) {
        this.taskQueue.splice(i, 1);
        i--;

        this.executeOnAgent(agentId, queued.task, queued.context)
          .then(queued.resolve)
          .catch(queued.reject);
      }
    }
  }

  private sortQueue(): void {
    this.taskQueue.sort((a, b) => {
      // Higher priority first
      if (a.task.priority !== b.task.priority) {
        return b.task.priority - a.task.priority;
      }
      // Earlier enqueued first
      return a.enqueuedAt - b.enqueuedAt;
    });
  }

  // ========================================================================
  // Health Monitoring
  // ========================================================================

  private async runHealthChecks(): Promise<void> {
    for (const [agentId, agent] of this.agents) {
      if (agent.status === "stopping") continue;

      try {
        const health = await agent.adapter.healthCheck();
        agent.lastHeartbeat = Date.now();

        const previousStatus = agent.status;
        agent.status = health.status;

        if (previousStatus !== health.status) {
          this.emit("agentStatusChanged", { agentId, previousStatus, newStatus: health.status });
        }

        if (health.status === "unhealthy") {
          this.handleUnhealthyAgent(agentId);
        }
      } catch (error) {
        agent.status = "unhealthy";
        this.handleUnhealthyAgent(agentId);
      }
    }
  }

  private monitorAgentHeartbeat(agentId: string): void {
    const checkInterval = setInterval(() => {
      const agent = this.agents.get(agentId);
      if (!agent) {
        clearInterval(checkInterval);
        return;
      }

      const timeSinceHeartbeat = Date.now() - agent.lastHeartbeat;
      if (timeSinceHeartbeat > 120000) { // 2 minutes
        agent.status = "unhealthy";
        this.handleUnhealthyAgent(agentId);
      }
    }, 30000);
  }

  private handleUnhealthyAgent(agentId: string): void {
    const agent = this.agents.get(agentId);
    if (!agent) return;

    // Reassign active tasks
    for (const taskId of agent.tasksAssigned) {
      const route = this.activeTasks.get(taskId);
      if (route) {
        this.activeTasks.delete(taskId);
        agent.tasksAssigned.delete(taskId);
        agent.currentLoad = Math.max(0, agent.currentLoad - 1);

        // Re-queue task
        const queued = this.taskQueue.find(q => q.task.id === taskId);
        if (!queued) {
          // Task was submitted directly, need to re-submit
          // This is a simplification - in practice would need more context
        }
      }
    }

    this.emit("agentUnhealthy", { agentId });
  }

  // ========================================================================
  // Cost Management
  // ========================================================================

  private async checkCostBudget(task: Task, context: ExecutionContext): Promise<void> {
    const dailyBudget = this.policyConfig.costControls.dailyBudgetUsd;
    const sessionBudget = this.policyConfig.costControls.perSessionBudgetUsd;

    // Get current costs (would come from metrics)
    const dailyCost = await this.getDailyCost();
    const sessionCost = await this.getSessionCost(context.sessionId);

    if (dailyCost >= dailyBudget) {
      const action = this.policyConfig.costControls.hardLimitAction;
      if (action === "reject_new_tasks") {
        throw new Error("Daily cost budget exceeded");
      }
    }

    if (sessionCost >= sessionBudget) {
      throw new Error("Session cost budget exceeded");
    }

    // Check task-specific budget
    if (task.constraints?.costBudgetUsd) {
      const estimatedCost = await this.estimateTaskCost(task);
      if (estimatedCost > task.constraints.costBudgetUsd) {
        throw new Error(`Task estimated cost ${estimatedCost} exceeds budget ${task.constraints.costBudgetUsd}`);
      }
    }
  }

  private async getDailyCost(): Promise<number> {
    // Would query metrics store
    return 0;
  }

  private async getSessionCost(sessionId: string): Promise<number> {
    // Would query metrics store
    return 0;
  }

  private async estimateTaskCost(task: Task): Promise<number> {
    // Find an agent to estimate
    for (const agent of this.getHealthyAgents()) {
      if (this.hasRequiredCapabilities(agent, task)) {
        const estimate = await agent.adapter.estimateCost(task);
        return estimate.estimatedCostUsd;
      }
    }
    return 0;
  }

  // ========================================================================
  // Metrics
  // ========================================================================

  private collectMetrics(): void {
    const metrics = this.getMetrics();
    this.emit("metrics", metrics);
  }

  getMetrics(): MetricsSnapshot {
    const agents: MetricsSnapshot["agents"] = [];
    let totalTasks = 0;
    let completedTasks = 0;
    let failedTasks = 0;
    let totalDuration = 0;
    let totalCost = 0;
    const byAgent: Record<string, number> = {};
    const byTaskType: Record<string, number> = {};

    for (const agent of this.agents.values()) {
      const agentMetrics = {
        agentId: agent.identity.id,
        agentType: agent.identity.type,
        status: agent.status,
        tasksCompleted: 0, // Would track per agent
        tasksFailed: 0,
        avgLatencyMs: 0,
        tokensPerSecond: 0,
        errorRate: 0,
        costUsd: 0,
      };
      agents.push(agentMetrics);
    }

    // Aggregate from completed tasks
    for (const result of this.completedTasks.values()) {
      totalTasks++;
      if (result.status === TaskStatus.COMPLETED) completedTasks++;
      else if (result.status === TaskStatus.FAILED) failedTasks++;
      totalDuration += result.metrics.durationMs;
      totalCost += result.metrics.costUsd;
      byAgent[result.agentId] = (byAgent[result.agentId] || 0) + result.metrics.costUsd;
    }

    return {
      timestamp: Date.now(),
      agents,
      tasks: {
        total: totalTasks,
        pending: this.taskQueue.length,
        running: this.activeTasks.size,
        completed: completedTasks,
        failed: failedTasks,
        avgDurationMs: completedTasks > 0 ? totalDuration / completedTasks : 0,
        throughputPerMin: 0, // Would calculate from time window
      },
      system: {
        cpuUsagePct: 0,
        memoryUsagePct: 0,
        networkIOBytesPerSec: 0,
        diskIOBytesPerSec: 0,
        activeConnections: this.agents.size,
      },
      costs: {
        totalUsd: totalCost,
        byAgent,
        byTaskType,
        projectedDailyUsd: totalCost * (86400000 / Math.max(1, Date.now() - this.startTime)),
        budgetUtilizationPct: (totalCost / this.policyConfig.costControls.dailyBudgetUsd) * 100,
      },
    };
  }

  // ========================================================================
  // Helpers
  // ========================================================================

  private getMaxConcurrency(identity: AgentIdentity): number {
    // Get from agent policy or capability
    const agentPolicy = this.policyConfig.agents[identity.type];
    if (agentPolicy) return 10; // Default

    // Use max from capabilities
    return Math.max(...identity.capabilities.map(c => c.maxConcurrency || 1), 1);
  }
}

export function createControlPlane(config: AppConfig, policyConfig: PolicyConfig): ControlPlane {
  return new ControlPlane(config, policyConfig);
}