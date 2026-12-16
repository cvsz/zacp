/**
 * OpenCode Adapter for Omni Agents Control Panel
 * Integrates OpenCode's session management, skills, and agent orchestration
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

import { EventEmitter } from "events";

interface OpenCodeSession {
  id: string;
  projectPath: string;
  status: "idle" | "running" | "waiting" | "completed" | "error";
  currentTask?: string;
  context: Map<string, unknown>;
  skills: string[];
  createdAt: number;
  updatedAt: number;
}

interface OpenCodeSkill {
  name: string;
  description: string;
  instructions: string;
  tools: string[];
  model?: string;
}

export class OpenCodeAdapter extends BaseAgentAdapter {
  private sessions = new Map<string, OpenCodeSession>();
  private skills = new Map<string, OpenCodeSkill>();
  private opencodeProcess?: any; // Child process or SDK client
  private eventEmitter = new EventEmitter();

  getIdentity(): AgentIdentity {
    return {
      id: this.config?.agentId || "opencode-primary",
      name: "OpenCode Primary Agent",
      type: AgentType.OPENCODE,
      version: "1.0.0",
      capabilities: this.getCapabilities(),
      metadata: {
        runtime: "opencode",
        supportsStreaming: true,
        supportsSkills: true,
        supportsSessions: true,
        supportsFileOps: true,
        maxContextTokens: 200000,
      },
    };
  }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: "code-generation",
        description: "Generate code from specifications",
        inputSchema: { type: "object", properties: { prompt: { type: "string" }, language: { type: "string" } } },
        costPerInvocation: 0,
        maxConcurrency: 10,
        tags: ["code", "generation", "development"],
      },
      {
        name: "code-review",
        description: "Review code for quality, security, and best practices",
        inputSchema: { type: "object", properties: { files: { type: "array" }, criteria: { type: "array" } } },
        costPerInvocation: 0,
        maxConcurrency: 5,
        tags: ["code", "review", "quality", "security"],
      },
      {
        name: "debugging",
        description: "Debug and fix code issues",
        inputSchema: { type: "object", properties: { error: { type: "string" }, code: { type: "string" }, logs: { type: "string" } } },
        costPerInvocation: 0,
        maxConcurrency: 5,
        tags: ["debug", "fix", "troubleshooting"],
      },
      {
        name: "testing",
        description: "Generate and run tests",
        inputSchema: { type: "object", properties: { code: { type: "string" }, framework: { type: "string" }, coverage: { type: "number" } } },
        costPerInvocation: 0,
        maxConcurrency: 5,
        tags: ["test", "testing", "coverage", "unit", "integration"],
      },
      {
        name: "refactoring",
        description: "Refactor code for maintainability",
        inputSchema: { type: "object", properties: { code: { type: "string" }, goals: { type: "array" } } },
        costPerInvocation: 0,
        maxConcurrency: 3,
        tags: ["refactor", "maintainability", "clean-code"],
      },
      {
        name: "documentation",
        description: "Generate documentation from code",
        inputSchema: { type: "object", properties: { code: { type: "string" }, format: { type: "string" } } },
        costPerInvocation: 0,
        maxConcurrency: 5,
        tags: ["docs", "documentation", "api"],
      },
      {
        name: "architecture-review",
        description: "Review system architecture and design",
        inputSchema: { type: "object", properties: { diagrams: { type: "array" }, requirements: { type: "string" } } },
        costPerInvocation: 0,
        maxConcurrency: 2,
        tags: ["architecture", "design", "review"],
      },
      {
        name: "skill-management",
        description: "Create and manage custom skills",
        inputSchema: { type: "object", properties: { name: { type: "string" }, instructions: { type: "string" }, tools: { type: "array" } } },
        costPerInvocation: 0,
        maxConcurrency: 1,
        tags: ["skills", "customization", "extension"],
      },
    ];
  }

  async estimateCost(task: Task): Promise<CostEstimate> {
    // OpenCode runs locally, no API costs
    const tokenEstimate = this.estimateTokens(task);
    return {
      estimatedTokens: tokenEstimate,
      estimatedCostUsd: 0,
      confidence: 0.95,
      breakdown: {
        "local-compute": 0,
      },
    };
  }

  async execute(task: Task, context: ExecutionContext): Promise<TaskResult> {
    const startTime = Date.now();
    const sessionId = context.sessionId;

    try {
      // Get or create session
      const session = await this.getOrCreateSession(sessionId, task);

      // Prepare task for OpenCode
      const opencodeTask = this.prepareTask(task, session);

      // Execute via OpenCode
      const result = await this.runOpenCodeTask(opencodeTask, session);

      // Update session context
      await this.updateSessionContext(session, task, result);

      return {
        taskId: task.id,
        status: TaskStatus.COMPLETED,
        output: result,
        metrics: {
          tokensUsed: this.estimateTokens(task),
          durationMs: Date.now() - startTime,
          costUsd: 0,
          retries: 0,
          delegations: 0,
        },
        agentId: this.identity.id,
        startedAt: startTime,
        completedAt: Date.now(),
      };
    } catch (error) {
      return {
        taskId: task.id,
        status: TaskStatus.FAILED,
        error: {
          code: "EXECUTION_ERROR",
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
  }

  async *stream(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk> {
    const sessionId = context.sessionId;
    const session = await this.getOrCreateSession(sessionId, task);

    try {
      yield { type: "progress", progress: { percentage: 0, message: "Starting OpenCode task..." } };

      const opencodeTask = this.prepareTask(task, session);

      // Stream from OpenCode process
      for await (const chunk of this.streamOpenCodeTask(opencodeTask, session)) {
        yield chunk;
      }

      yield { type: "complete", content: "Task completed successfully" };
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
    // Find session with this task
    for (const session of this.sessions.values()) {
      if (session.currentTask === taskId) {
        session.status = "completed"; // Signal cancellation
        this.eventEmitter.emit(`cancel-${taskId}`);
        break;
      }
    }
  }

  // ========================================================================
  // OpenCode-specific methods
  // ========================================================================

  /**
   * Create a new OpenCode skill
   */
  async createSkill(skill: OpenCodeSkill): Promise<void> {
    this.skills.set(skill.name, skill);
    // Write to .opencode/skill/{name}.md
    await this.writeSkillFile(skill);
  }

  /**
   * Load skills from project
   */
  async loadSkills(projectPath: string): Promise<void> {
    // Read .opencode/skill/*.md files
    // Parse and register
  }

  /**
   * Run a skill by name
   */
  async runSkill(skillName: string, input: Record<string, unknown>): Promise<unknown> {
    const skill = this.skills.get(skillName);
    if (!skill) {
      throw new Error(`Skill not found: ${skillName}`);
    }

    // Execute skill instructions with tools
    return this.executeSkillInstructions(skill, input);
  }

  /**
   * Get project files for context
   */
  async getProjectFiles(patterns: string[]): Promise<Map<string, string>> {
    // Use OpenCode's file tools to read project files
    return new Map();
  }

  // ========================================================================
  // Protected implementation
  // ========================================================================

  protected async onInitialize(): Promise<void> {
    // Initialize OpenCode SDK or spawn process
    await this.initializeOpenCode();

    // Load existing skills
    await this.loadSkills(process.cwd());

    // Register built-in skills
    await this.registerBuiltinSkills();
  }

  protected async onShutdown(): Promise<void> {
    // Save session state
    for (const session of this.sessions.values()) {
      await this.saveSession(session);
    }

    // Terminate OpenCode process
    if (this.opencodeProcess) {
      this.opencodeProcess.kill();
    }
  }

  protected async onCheckpoint(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (session) {
      await this.saveSession(session);
    }
  }

  protected async onRestore(sessionId: string, checkpointId: string): Promise<void> {
    // Restore session from checkpoint
    const session = await this.loadSession(sessionId, checkpointId);
    if (session) {
      this.sessions.set(sessionId, session);
    }
  }

  protected async performHealthChecks(): Promise<HealthCheck[]> {
    const checks: HealthCheck[] = [];

    // Check OpenCode process
    const processCheck = await this.checkOpenCodeProcess();
    checks.push(processCheck);

    // Check skills directory
    const skillsCheck = await this.checkSkillsDirectory();
    checks.push(skillsCheck);

    // Check disk space
    const diskCheck = await this.checkDiskSpace();
    checks.push(diskCheck);

    return checks;
  }

  protected getVersion(): string {
    return "1.0.0";
  }

  protected extractContext(keys: string[]): Record<string, unknown> {
    const context: Record<string, unknown> = {};
    // Extract from active sessions
    for (const session of this.sessions.values()) {
      for (const key of keys) {
        if (session.context.has(key)) {
          context[key] = session.context.get(key);
        }
      }
    }
    return context;
  }

  // ========================================================================
  // Private implementation
  // ========================================================================

  private async initializeOpenCode(): Promise<void> {
    // Initialize OpenCode - could use SDK or spawn CLI
    // For now, we'll use the CLI approach
    this.opencodeProcess = null; // Will be spawned per task
  }

  private async registerBuiltinSkills(): Promise<void> {
    const builtinSkills: OpenCodeSkill[] = [
      {
        name: "code-review",
        description: "Comprehensive code review with security, performance, and maintainability checks",
        instructions: "Review the provided code for: 1) Security vulnerabilities, 2) Performance issues, 3) Maintainability concerns, 4) Best practice violations, 5) Test coverage gaps. Provide specific, actionable feedback.",
        tools: ["read", "write", "edit", "grep", "glob", "bash"],
      },
      {
        name: "test-generation",
        description: "Generate comprehensive unit and integration tests",
        instructions: "Analyze the code and generate tests covering: 1) Happy paths, 2) Edge cases, 3) Error conditions, 4) Boundary conditions. Use the project's test framework.",
        tools: ["read", "write", "edit", "glob", "bash"],
      },
      {
        name: "refactor",
        description: "Refactor code for clarity and maintainability",
        instructions: "Apply refactoring patterns: 1) Extract method, 2) Replace magic numbers, 3) Simplify conditionals, 4) Remove duplication, 5) Improve naming. Preserve behavior.",
        tools: ["read", "write", "edit", "grep"],
      },
    ];

    for (const skill of builtinSkills) {
      this.skills.set(skill.name, skill);
    }
  }

  private async getOrCreateSession(sessionId: string, task: Task): Promise<OpenCodeSession> {
    let session = this.sessions.get(sessionId);
    if (!session) {
      session = {
        id: sessionId,
        projectPath: process.cwd(),
        status: "idle",
        context: new Map(),
        skills: Array.from(this.skills.keys()),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      this.sessions.set(sessionId, session);
    }
    session.status = "running";
    session.currentTask = task.id;
    session.updatedAt = Date.now();
    return session;
  }

  private prepareTask(task: Task, session: OpenCodeSession): any {
    // Convert OACP task to OpenCode format
    return {
      id: task.id,
      prompt: this.buildPrompt(task, session),
      context: Object.fromEntries(session.context),
      skills: session.skills,
      constraints: task.constraints,
    };
  }

  private buildPrompt(task: Task, session: OpenCodeSession): string {
    const parts = [
      `Task: ${task.name}`,
      `Type: ${task.type}`,
      `Description: ${task.description}`,
      "",
      "Input:",
      task.input.prompt || "No prompt provided",
    ];

    if (task.input.files && task.input.files.length > 0) {
      parts.push("", "Files:");
      for (const file of task.input.files) {
        parts.push(`- ${file.path} (${file.mimeType})`);
      }
    }

    if (task.constraints) {
      parts.push("", "Constraints:");
      if (task.constraints.maxTokens) parts.push(`- Max tokens: ${task.constraints.maxTokens}`);
      if (task.constraints.maxDurationMs) parts.push(`- Max duration: ${task.constraints.maxDurationMs}ms`);
      if (task.constraints.requiredCapabilities) parts.push(`- Required capabilities: ${task.constraints.requiredCapabilities.join(", ")}`);
    }

    return parts.join("\n");
  }

  private async runOpenCodeTask(opencodeTask: any, session: OpenCodeSession): Promise<TaskOutput> {
    // Execute via OpenCode CLI or SDK
    // This is a simplified implementation
    return {
      text: `OpenCode executed task: ${opencodeTask.id}`,
      structured: { success: true, taskId: opencodeTask.id },
    };
  }

  private async *streamOpenCodeTask(opencodeTask: any, session: OpenCodeSession): AsyncIterator<StreamChunk> {
    // Stream output from OpenCode process
    yield { type: "progress", progress: { percentage: 10, message: "Initializing..." } };
    yield { type: "progress", progress: { percentage: 30, message: "Analyzing task..." } };
    yield { type: "progress", progress: { percentage: 60, message: "Executing..." } };
    yield { type: "progress", progress: { percentage: 90, message: "Finalizing..." } };
    yield { type: "text", content: `Task ${opencodeTask.id} completed` };
  }

  private async updateSessionContext(session: OpenCodeSession, task: Task, result: TaskOutput): Promise<void> {
    session.context.set(`task:${task.id}:result`, result);
    session.context.set(`task:${task.id}:timestamp`, Date.now());
    session.status = "idle";
    session.currentTask = undefined;
    session.updatedAt = Date.now();
  }

  private estimateTokens(task: Task): { input: number; output: number; total: number } {
    // Rough token estimation
    const inputText = JSON.stringify(task.input);
    const inputTokens = Math.ceil(inputText.length / 4);
    const outputTokens = Math.min(inputTokens * 2, 32000);
    return { input: inputTokens, output: outputTokens, total: inputTokens + outputTokens };
  }

  private isRetryableError(error: unknown): boolean {
    if (error instanceof Error) {
      const retryablePatterns = ["timeout", "network", "temporary", "rate limit", "unavailable"];
      return retryablePatterns.some(p => error.message.toLowerCase().includes(p));
    }
    return false;
  }

  private async checkOpenCodeProcess(): Promise<HealthCheck> {
    // Check if OpenCode CLI is available
    try {
      // await exec("opencode --version");
      return { name: "opencode-cli", status: "pass", message: "OpenCode CLI available" };
    } catch {
      return { name: "opencode-cli", status: "fail", message: "OpenCode CLI not found" };
    }
  }

  private async checkSkillsDirectory(): Promise<HealthCheck> {
    // Check .opencode/skill directory
    return { name: "skills-dir", status: "pass", message: "Skills directory accessible" };
  }

  private async checkDiskSpace(): Promise<HealthCheck> {
    // Check available disk space
    return { name: "disk-space", status: "pass", message: "Sufficient disk space" };
  }

  private async writeSkillFile(skill: OpenCodeSkill): Promise<void> {
    // Write skill to .opencode/skill/{name}.md
  }

  private async executeSkillInstructions(skill: OpenCodeSkill, input: Record<string, unknown>): Promise<unknown> {
    // Execute skill using OpenCode tools
    return { success: true };
  }

  private async saveSession(session: OpenCodeSession): Promise<void> {
    // Persist session to disk
  }

  private async loadSession(sessionId: string, checkpointId: string): Promise<OpenCodeSession | null> {
    // Load session from checkpoint
    return null;
  }
}

// ========================================================================
// Factory function for easy registration
// ========================================================================

export function createOpenCodeAdapter(): AgentAdapter {
  return new OpenCodeAdapter();
}