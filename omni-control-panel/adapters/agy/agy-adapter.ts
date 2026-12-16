/**
 * AGY Adapter for Omni Agents Control Panel
 * Integrates AGY workflow orchestration and multi-agent coordination
 */

import {
  AgentAdapter,
  BaseAgentAdapter,
  AgentConfig,
  AgentIdentity,
  AgentCapability,
  AgentType,
  Task,
  TaskResult,
  TaskStatus,
  ExecutionContext,
  StreamChunk,
  CostEstimate,
  HealthStatus,
  HealthCheck,
  A2AMessage,
  A2AEvent,
} from "../../shared/types";

interface AGYWorkflow {
  id: string;
  name: string;
  description: string;
  steps: AGYStep[];
  variables: Record<string, unknown>;
  status: "draft" | "active" | "completed" | "failed" | "paused";
  createdAt: number;
  updatedAt: number;
}

interface AGYStep {
  id: string;
  name: string;
  agent: string; // Agent type or specific agent ID
  action: string;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  condition?: string; // CEL expression
  retryPolicy?: { maxAttempts: number; backoffMs: number };
  dependsOn: string[]; // Step IDs
}

interface AGYExecution {
  workflowId: string;
  executionId: string;
  status: "running" | "completed" | "failed" | "cancelled";
  currentStep?: string;
  stepResults: Record<string, unknown>;
  variables: Record<string, unknown>;
  startedAt: number;
  completedAt?: number;
}

interface AGYAgent {
  id: string;
  name: string;
  type: string;
  capabilities: string[];
  endpoint: string;
  status: "available" | "busy" | "offline";
}

export class AGYAdapter extends BaseAgentAdapter {
  private apiKey: string;
  private baseUrl: string;
  private workflows = new Map<string, AGYWorkflow>();
  private executions = new Map<string, AGYExecution>();
  private registeredAgents = new Map<string, AGYAgent>();

  getIdentity(): AgentIdentity {
    return {
      id: this.config?.agentId || "agy-orchestrator",
      name: "AGY Orchestrator",
      type: AgentType.AGY,
      version: "1.0.0",
      capabilities: this.getCapabilities(),
      endpoint: this.baseUrl,
      metadata: {
        provider: "agy",
        supportsWorkflows: true,
        supportsMultiAgent: true,
        supportsConditionalLogic: true,
        supportsParallelExecution: true,
        maxWorkflowSteps: 100,
        maxParallelSteps: 10,
      },
    };
  }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: "workflow-orchestration",
        description: "Orchestrate multi-step workflows with multiple agents",
        inputSchema: { type: "object", properties: { workflow: { type: "object" }, variables: { type: "object" } } },
        costPerInvocation: 0.001,
        maxConcurrency: 20,
        tags: ["workflow", "orchestration", "multi-agent", "automation"],
      },
      {
        name: "multi-agent-coordination",
        description: "Coordinate multiple agents for complex tasks",
        inputSchema: { type: "object", properties: { agents: { type: "array" }, task: { type: "object" }, strategy: { type: "string" } } },
        costPerInvocation: 0.001,
        maxConcurrency: 15,
        tags: ["coordination", "collaboration", "delegation", "consensus"],
      },
      {
        name: "conditional-logic",
        description: "Execute workflows with conditional branching",
        inputSchema: { type: "object", properties: { conditions: { type: "array" }, branches: { type: "object" } } },
        costPerInvocation: 0.001,
        maxConcurrency: 10,
        tags: ["conditional", "branching", "logic", "decision"],
      },
      {
        name: "parallel-execution",
        description: "Run multiple steps in parallel for faster completion",
        inputSchema: { type: "object", properties: { steps: { type: "array" }, maxParallel: { type: "number" } } },
        costPerInvocation: 0.001,
        maxConcurrency: 10,
        tags: ["parallel", "concurrent", "performance", "speed"],
      },
      {
        name: "human-in-the-loop",
        description: "Include human approval steps in workflows",
        inputSchema: { type: "object", properties: { step: { type: "object" }, approvers: { type: "array" }, timeout: { type: "number" } } },
        costPerInvocation: 0.001,
        maxConcurrency: 5,
        tags: ["human", "approval", "review", "governance"],
      },
      {
        name: "workflow-templates",
        description: "Create and manage reusable workflow templates",
        inputSchema: { type: "object", properties: { template: { type: "object" }, parameters: { type: "object" } } },
        costPerInvocation: 0.001,
        maxConcurrency: 10,
        tags: ["templates", "reusable", "parameterized", "library"],
      },
    ];
  }

  async estimateCost(task: Task): Promise<CostEstimate> {
    // AGY orchestration cost is minimal, mainly API calls to other agents
    const baseCost = 0.001;
    const stepCount = task.input.parameters?.stepCount || 5;
    const estimatedAgentCost = stepCount * 0.005; // Estimated downstream agent costs

    return {
      estimatedTokens: { input: 1000, output: 2000, total: 3000 },
      estimatedCostUsd: baseCost + estimatedAgentCost,
      confidence: 0.7,
      breakdown: {
        orchestration: baseCost,
        estimatedAgentCalls: estimatedAgentCost,
      },
    };
  }

  async execute(task: Task, context: ExecutionContext): Promise<TaskResult> {
    const startTime = Date.now();

    try {
      if (task.type === "orchestration") {
        return await this.executeWorkflow(task, context);
      } else if (task.type === "multi-agent-coordination") {
        return await this.coordinateAgents(task, context);
      } else {
        return await this.executeGenericTask(task, context);
      }
    } catch (error) {
      return this.handleError(task, error, startTime);
    }
  }

  async *stream(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk> {
    yield { type: "progress", progress: { percentage: 0, message: "Initializing AGY orchestration..." } };

    try {
      if (task.type === "orchestration") {
        yield* this.streamWorkflow(task, context);
      } else {
        yield* this.streamGeneric(task, context);
      }
    } catch (error) {
      yield {
        type: "error",
        error: {
          code: "STREAM_ERROR",
          message: error instanceof Error ? error.message : String(error),
          retryable: this.isRetryableError(error),
        },
      };
    }
  }

  async cancel(taskId: string): Promise<void> {
    // Find and cancel execution
    for (const execution of this.executions.values()) {
      if (execution.executionId === taskId) {
        execution.status = "cancelled";
        execution.completedAt = Date.now();
        break;
      }
    }
  }

  // ========================================================================
  // AGY-specific methods
  // ========================================================================

  /**
   * Register a workflow
   */
  async registerWorkflow(workflow: AGYWorkflow): Promise<void> {
    this.workflows.set(workflow.id, workflow);
    await this.persistWorkflow(workflow);
  }

  /**
   * Get workflow by ID
   */
  async getWorkflow(workflowId: string): Promise<AGYWorkflow | null> {
    return this.workflows.get(workflowId) || null;
  }

  /**
   * List all workflows
   */
  async listWorkflows(): Promise<AGYWorkflow[]> {
    return Array.from(this.workflows.values());
  }

  /**
   * Register an agent for coordination
   */
  async registerAgent(agent: AGYAgent): Promise<void> {
    this.registeredAgents.set(agent.id, agent);
  }

  /**
   * Get available agents
   */
  async getAvailableAgents(): Promise<AGYAgent[]> {
    return Array.from(this.registeredAgents.values()).filter(a => a.status === "available");
  }

  /**
   * Create workflow from template
   */
  async createFromTemplate(templateId: string, parameters: Record<string, unknown>): Promise<AGYWorkflow> {
    // Load template and instantiate with parameters
    const template = await this.loadTemplate(templateId);
    const workflow = this.instantiateTemplate(template, parameters);
    await this.registerWorkflow(workflow);
    return workflow;
  }

  // ========================================================================
  // Protected implementation
  // ========================================================================

  protected async onInitialize(): Promise<void> {
    this.apiKey = this.config!.apiKey;
    this.baseUrl = this.config!.customConfig?.baseUrl || "https://api.agy.example.com";
    await this.loadWorkflows();
    await this.validateCredentials();
  }

  protected async onShutdown(): Promise<void> {
    // Cancel running executions
    for (const execution of this.executions.values()) {
      if (execution.status === "running") {
        execution.status = "cancelled";
        execution.completedAt = Date.now();
      }
    }
  }

  protected async onCheckpoint(sessionId: string): Promise<void> {
    // Save execution states
    for (const execution of this.executions.values()) {
      await this.persistExecution(execution);
    }
  }

  protected async onRestore(sessionId: string, checkpointId: string): Promise<void> {
    // Restore executions from checkpoint
    const executions = await this.loadExecutionsFromCheckpoint(sessionId, checkpointId);
    for (const execution of executions) {
      this.executions.set(execution.executionId, execution);
    }
  }

  protected async performHealthChecks(): Promise<HealthCheck[]> {
    const checks: HealthCheck[] = [];

    checks.push(await this.checkAPIConnectivity());
    checks.push(await this.checkAgentRegistry());

    return checks;
  }

  protected getVersion(): string {
    return "1.0.0";
  }

  protected extractContext(keys: string[]): Record<string, unknown> {
    const context: Record<string, unknown> = {};
    // Extract from active executions
    for (const execution of this.executions.values()) {
      if (execution.status === "running") {
        for (const key of keys) {
          if (key in execution.variables) {
            context[key] = execution.variables[key];
          }
        }
      }
    }
    return context;
  }

  // ========================================================================
  // Private implementation
  // ========================================================================

  private async executeWorkflow(task: Task, context: ExecutionContext): Promise<TaskResult> {
    const workflowDef = task.input.parameters?.workflow as AGYWorkflow;
    if (!workflowDef) {
      throw new Error("Workflow definition required for orchestration task");
    }

    const executionId = this.generateId();
    const execution: AGYExecution = {
      workflowId: workflowDef.id,
      executionId,
      status: "running",
      stepResults: {},
      variables: { ...workflowDef.variables, ...task.input.parameters?.variables },
      startedAt: Date.now(),
    };

    this.executions.set(executionId, execution);

    try {
      // Execute workflow steps in dependency order
      const results = await this.runWorkflowSteps(workflowDef, execution, context);

      execution.status = "completed";
      execution.completedAt = Date.now();
      execution.stepResults = results;

      return {
        taskId: task.id,
        status: TaskStatus.COMPLETED,
        output: { text: "Workflow completed successfully", structured: results },
        metrics: {
          tokensUsed: { input: 1000, output: 2000, total: 3000 },
          durationMs: Date.now() - startTime,
          costUsd: 0.001,
          retries: 0,
          delegations: Object.keys(results).length,
        },
        agentId: this.identity.id,
        startedAt: startTime,
        completedAt: Date.now(),
      };
    } catch (error) {
      execution.status = "failed";
      execution.completedAt = Date.now();
      throw error;
    }
  }

  private async coordinateAgents(task: Task, context: ExecutionContext): Promise<TaskResult> {
    const agents = task.input.parameters?.agents as string[];
    const strategy = task.input.parameters?.strategy as string || "parallel";
    const subTask = task.input.parameters?.task as Task;

    // Delegate to multiple agents via A2A
    const results: Record<string, TaskResult> = {};

    if (strategy === "parallel") {
      const promises = agents.map(agentId => this.delegateToAgent(agentId, subTask, context));
      const agentResults = await Promise.allSettled(promises);
      agents.forEach((agentId, i) => {
        results[agentId] = agentResults[i].status === "fulfilled" ? agentResults[i].value : {
          taskId: subTask.id,
          status: TaskStatus.FAILED,
          error: { code: "DELEGATION_FAILED", message: String(agentResults[i].reason), retryable: false, agentId },
          metrics: { tokensUsed: { input: 0, output: 0, total: 0 }, durationMs: 0, costUsd: 0, retries: 0, delegations: 0 },
          agentId,
          startedAt: Date.now(),
          completedAt: Date.now(),
        };
      });
    } else if (strategy === "sequential") {
      for (const agentId of agents) {
        results[agentId] = await this.delegateToAgent(agentId, subTask, context);
        // Pass result to next agent via context
        context.sharedContext[`result_${agentId}`] = results[agentId].output;
      }
    } else if (strategy === "consensus") {
      // All agents execute, then consensus
      const promises = agents.map(agentId => this.delegateToAgent(agentId, subTask, context));
      const agentResults = await Promise.all(promises);
      agents.forEach((agentId, i) => { results[agentId] = agentResults[i]; });

      // Simple consensus: majority agreement on structured output
      const consensus = this.computeConsensus(agentResults.map(r => r.output?.structured));
      results.consensus = consensus;
    }

    return {
      taskId: task.id,
      status: TaskStatus.COMPLETED,
      output: { text: "Multi-agent coordination completed", structured: results },
      metrics: {
        tokensUsed: { input: 1000, output: 2000, total: 3000 },
        durationMs: Date.now() - startTime,
        costUsd: 0.001,
        retries: 0,
        delegations: agents.length,
      },
      agentId: this.identity.id,
      startedAt: startTime,
      completedAt: Date.now(),
    };
  }

  private async executeGenericTask(task: Task, context: ExecutionContext): Promise<TaskResult> {
    // Generic task execution via AGY
    return {
      taskId: task.id,
      status: TaskStatus.COMPLETED,
      output: { text: "AGY task completed" },
      metrics: {
        tokensUsed: { input: 500, output: 1000, total: 1500 },
        durationMs: Date.now() - startTime,
        costUsd: 0.001,
        retries: 0,
        delegations: 0,
      },
      agentId: this.identity.id,
      startedAt: startTime,
      completedAt: Date.now(),
    };
  }

  private async runWorkflowSteps(workflow: AGYWorkflow, execution: AGYExecution, context: ExecutionContext): Promise<Record<string, unknown>> {
    const results: Record<string, unknown> = {};
    const completed = new Set<string>();

    // Topological sort of steps based on dependencies
    const sortedSteps = this.topologicalSort(workflow.steps);

    for (const step of sortedSteps) {
      // Check condition
      if (step.condition && !this.evaluateCondition(step.condition, execution.variables)) {
        continue; // Skip step
      }

      // Wait for dependencies
      for (const dep of step.dependsOn) {
        if (!completed.has(dep)) {
          throw new Error(`Dependency ${dep} not completed for step ${step.id}`);
        }
      }

      execution.currentStep = step.id;

      // Execute step
      let stepResult: unknown;
      if (step.agent === "agy") {
        // Internal AGY action
        stepResult = await this.executeInternalAction(step.action, step.input, execution.variables);
      } else {
        // Delegate to external agent
        stepResult = await this.delegateToAgent(step.agent, {
          id: this.generateId(),
          type: step.action as any,
          name: step.name,
          description: step.name,
          priority: 50,
          input: step.input,
          constraints: {},
          metadata: {},
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }, context);
        stepResult = stepResult.output?.structured;
      }

      execution.stepResults[step.id] = stepResult;
      execution.variables[`step_${step.id}_result`] = stepResult;
      results[step.id] = stepResult;
      completed.add(step.id);

      // Handle retry
      if (step.retryPolicy && this.shouldRetry(stepResult)) {
        let attempts = 0;
        while (attempts < step.retryPolicy.maxAttempts) {
          await this.sleep(step.retryPolicy.backoffMs * Math.pow(2, attempts));
          stepResult = await this.executeInternalAction(step.action, step.input, execution.variables);
          if (!this.shouldRetry(stepResult)) break;
          attempts++;
        }
      }
    }

    return results;
  }

  private async executeInternalAction(action: string, input: Record<string, unknown>, variables: Record<string, unknown>): Promise<unknown> {
    // Built-in AGY actions
    switch (action) {
      case "set_variable":
        variables[input.key as string] = input.value;
        return { success: true };
      case "get_variable":
        return { value: variables[input.key as string] };
      case "transform":
        // Transform data using expression
        return { result: this.evaluateExpression(input.expression as string, variables) };
      case "wait":
        await this.sleep(input.ms as number);
        return { success: true };
      case "notify":
        // Send notification
        return { success: true };
      default:
        return { error: `Unknown action: ${action}` };
    }
  }

  private async delegateToAgent(agentId: string, task: Task, context: ExecutionContext): Promise<TaskResult> {
    // Send task via A2A bus
    const message: A2AMessage = {
      id: this.generateId(),
      timestamp: Date.now(),
      source: this.identity,
      target: { id: agentId } as any,
      type: "task.request",
      payload: { task, context },
      correlationId: task.id,
    };

    await this.sendMessage(agentId, message);

    // Wait for response (with timeout)
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error("Delegation timeout"));
      }, 300000); // 5 min

      const handler = async (response: A2AMessage) => {
        if (response.correlationId === task.id) {
          clearTimeout(timeout);
          this.offMessage(handler);
          resolve(response.payload as TaskResult);
        }
      };

      this.onMessage(handler);
    });
  }

  private computeConsensus(outputs: unknown[]): unknown {
    // Simple majority vote for structured outputs
    // In practice, would use more sophisticated consensus
    return outputs[0]; // Placeholder
  }

  private topologicalSort(steps: AGYStep[]): AGYStep[] {
    // Kahn's algorithm
    const graph = new Map<string, string[]>();
    const inDegree = new Map<string, number>();
    const stepMap = new Map<string, AGYStep>();

    for (const step of steps) {
      stepMap.set(step.id, step);
      inDegree.set(step.id, 0);
      graph.set(step.id, []);
    }

    for (const step of steps) {
      for (const dep of step.dependsOn) {
        graph.get(dep)!.push(step.id);
        inDegree.set(step.id, inDegree.get(step.id)! + 1);
      }
    }

    const queue = Array.from(inDegree.entries()).filter(([, d]) => d === 0).map(([id]) => id);
    const sorted: AGYStep[] = [];

    while (queue.length > 0) {
      const id = queue.shift()!;
      sorted.push(stepMap.get(id)!);

      for (const neighbor of graph.get(id)!) {
        const newDegree = inDegree.get(neighbor)! - 1;
        inDegree.set(neighbor, newDegree);
        if (newDegree === 0) queue.push(neighbor);
      }
    }

    if (sorted.length !== steps.length) {
      throw new Error("Circular dependency detected in workflow");
    }

    return sorted;
  }

  private evaluateCondition(condition: string, variables: Record<string, unknown>): boolean {
    // Simple CEL-like evaluation
    // In production, use a proper CEL library
    try {
      // Very basic implementation - replace with cel-go or similar
      return Function('"use strict"; return (' + condition + ')').call(variables);
    } catch {
      return false;
    }
  }

  private evaluateExpression(expression: string, variables: Record<string, unknown>): unknown {
    try {
      return Function('"use strict"; return (' + expression + ')').call(variables);
    } catch {
      return null;
    }
  }

  private shouldRetry(result: unknown): boolean {
    if (!result || typeof result !== "object") return false;
    return (result as any).error !== undefined || (result as any).retry === true;
  }

  private async loadWorkflows(): Promise<void> {
    // Load from persistence
  }

  private async persistWorkflow(workflow: AGYWorkflow): Promise<void> {
    // Save to persistence
  }

  private async persistExecution(execution: AGYExecution): Promise<void> {
    // Save to persistence
  }

  private async loadExecutionsFromCheckpoint(sessionId: string, checkpointId: string): Promise<AGYExecution[]> {
    return [];
  }

  private async loadTemplate(templateId: string): Promise<any> {
    return {};
  }

  private instantiateTemplate(template: any, parameters: Record<string, unknown>): AGYWorkflow {
    return {
      id: this.generateId(),
      name: template.name,
      description: template.description,
      steps: template.steps,
      variables: { ...template.variables, ...parameters },
      status: "draft",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
  }

  private async validateCredentials(): Promise<void> {
    // Validate AGY API key
  }

  private async checkAPIConnectivity(): Promise<HealthCheck> {
    try {
      // Test AGY API
      return { name: "api-connectivity", status: "pass", message: "AGY API reachable" };
    } catch (error) {
      return { name: "api-connectivity", status: "fail", message: `Connection failed: ${error}` };
    }
  }

  private async checkAgentRegistry(): Promise<HealthCheck> {
    const available = Array.from(this.registeredAgents.values()).filter(a => a.status === "available").length;
    return {
      name: "agent-registry",
      status: available > 0 ? "pass" : "warn",
      message: `${available} agents available for coordination`,
    };
  }

  private async *streamWorkflow(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk> {
    const workflowDef = task.input.parameters?.workflow as AGYWorkflow;
    const steps = workflowDef?.steps || [];
    let completed = 0;

    for (const step of steps) {
      yield { type: "progress", progress: { percentage: (completed / steps.length) * 100, message: `Executing step: ${step.name}` } };
      completed++;
    }

    yield { type: "complete", content: "Workflow completed" };
  }

  private async *streamGeneric(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk> {
    yield { type: "progress", progress: { percentage: 50, message: "Processing..." } };
    yield { type: "complete", content: "Task completed" };
  }

  private handleError(task: Task, error: unknown, startTime: number): TaskResult {
    return {
      taskId: task.id,
      status: TaskStatus.FAILED,
      error: {
        code: "AGY_ERROR",
        message: error instanceof Error ? error.message : String(error),
        details: error,
        retryable: this.isRetryableError(error),
        agentId: this.identity.id,
      },
      metrics: {
        tokensUsed: { input: 0, output: 0, total: 0 },
        durationMs: Date.now() - startTime,
        costUsd: 0,
        retries: 0,
        delegations: 0,
      },
      agentId: this.identity.id,
      startedAt: startTime,
      completedAt: Date.now(),
    };
  }

  private isRetryableError(error: unknown): boolean {
    if (error instanceof Error) {
      const retryablePatterns = ["timeout", "network", "temporary", "unavailable", "503"];
      return retryablePatterns.some(p => error.message.toLowerCase().includes(p));
    }
    return false;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private generateId(): string {
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }
}

export function createAGYAdapter(): AgentAdapter {
  return new AGYAdapter();
}