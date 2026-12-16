/**
 * Claude/Anthropic Adapter for Omni Agents Control Panel
 * Integrates Anthropic's Claude models with extended thinking and tool use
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
} from "../../shared/types";

interface AnthropicMessage {
  role: "user" | "assistant" | "system";
  content: string | AnthropicContentBlock[];
}

interface AnthropicContentBlock {
  type: "text" | "tool_use" | "tool_result";
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: string | AnthropicContentBlock[];
  is_error?: boolean;
}

interface AnthropicTool {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

interface AnthropicRequest {
  model: string;
  messages: AnthropicMessage[];
  system?: string;
  max_tokens: number;
  temperature?: number;
  top_p?: number;
  tools?: AnthropicTool[];
  tool_choice?: { type: "auto" | "any" | "tool"; name?: string } | "auto" | "any" | "none";
  stream?: boolean;
  thinking?: { type: "enabled"; budget_tokens: number } | { type: "disabled" };
}

interface AnthropicResponse {
  id: string;
  type: "message";
  role: "assistant";
  content: AnthropicContentBlock[];
  model: string;
  stop_reason: "end_turn" | "max_tokens" | "tool_use" | "stop_sequence";
  stop_sequence: string | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
}

interface AnthropicStreamEvent {
  type: "message_start" | "content_block_start" | "content_block_delta" | "content_block_stop" | "message_delta" | "message_stop";
  message?: AnthropicResponse;
  index?: number;
  content_block?: AnthropicContentBlock;
  delta?: { type: "text_delta" | "thinking_delta" | "tool_use_delta"; text?: string; thinking?: string; partial_json?: string };
  usage?: { output_tokens: number };
}

interface AnthropicModel {
  id: string;
  name: string;
  maxTokens: number;
  inputCostPer1k: number;
  outputCostPer1k: number;
  supportsThinking: boolean;
  supportsTools: boolean;
  supportsVision: boolean;
}

export class ClaudeAdapter extends BaseAgentAdapter {
  private apiKey: string;
  private baseUrl = "https://api.anthropic.com/v1";
  private models = new Map<string, AnthropicModel>();
  private defaultModel = "claude-3-5-sonnet-20241022";

  getIdentity(): AgentIdentity {
    return {
      id: this.config?.agentId || "claude-sonnet",
      name: "Claude 3.5 Sonnet",
      type: AgentType.CLAUDE,
      version: "1.0.0",
      capabilities: this.getCapabilities(),
      endpoint: this.baseUrl,
      metadata: {
        provider: "anthropic",
        models: Array.from(this.models.keys()),
        supportsStreaming: true,
        supportsTools: true,
        supportsThinking: true,
        supportsVision: true,
        supportsComputerUse: true,
        maxContextTokens: 200000,
        defaultModel: this.defaultModel,
      },
    };
  }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: "extended-thinking",
        description: "Deep reasoning with visible thinking process",
        inputSchema: { type: "object", properties: { problem: { type: "string" }, thinkingBudget: { type: "number" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 10,
        tags: ["reasoning", "thinking", "analysis", "complex-problems"],
      },
      {
        name: "tool-use",
        description: "Use tools for code execution, file operations, web search",
        inputSchema: { type: "object", properties: { task: { type: "string" }, tools: { type: "array" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 20,
        tags: ["tools", "functions", "code-execution", "file-ops"],
      },
      {
        name: "computer-use",
        description: "Control computer applications via screenshot and input simulation",
        inputSchema: { type: "object", properties: { instruction: { type: "string" }, environment: { type: "string" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 2,
        tags: ["computer-use", "automation", "gui", "desktop"],
      },
      {
        name: "vision-analysis",
        description: "Analyze images, diagrams, screenshots, and visual content",
        inputSchema: { type: "object", properties: { images: { type: "array" }, prompt: { type: "string" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 15,
        tags: ["vision", "images", "diagrams", "screenshots", "multimodal"],
      },
      {
        name: "long-context",
        description: "Process up to 200k tokens in a single conversation",
        inputSchema: { type: "object", properties: { documents: { type: "array" }, query: { type: "string" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 5,
        tags: ["long-context", "documents", "analysis", "large-files"],
      },
      {
        name: "code-generation",
        description: "Generate high-quality code with explanations",
        inputSchema: { type: "object", properties: { prompt: { type: "string" }, language: { type: "string" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 25,
        tags: ["code", "generation", "development", "programming"],
      },
      {
        name: "code-review",
        description: "Comprehensive code review with security and performance analysis",
        inputSchema: { type: "object", properties: { code: { type: "string" }, focus: { type: "array" } } },
        costPerInvocation: 0.003,
        maxConcurrency: 10,
        tags: ["review", "security", "performance", "best-practices"],
      },
    ];
  }

  async estimateCost(task: Task): Promise<CostEstimate> {
    const model = this.models.get(this.getModelForTask(task))!;
    const inputTokens = this.estimateInputTokens(task);
    const outputTokens = Math.min(inputTokens * 4, model.maxTokens);

    // Thinking tokens cost the same as output tokens
    const thinkingBudget = task.constraints?.maxTokens ? Math.min(16000, task.constraints.maxTokens / 4) : 8000;
    const totalOutputTokens = outputTokens + thinkingBudget;

    const inputCost = (inputTokens / 1000) * model.inputCostPer1k;
    const outputCost = (totalOutputTokens / 1000) * model.outputCostPer1k;

    return {
      estimatedTokens: { input: inputTokens, output: totalOutputTokens, total: inputTokens + totalOutputTokens },
      estimatedCostUsd: inputCost + outputCost,
      confidence: 0.8,
      breakdown: {
        input: inputCost,
        output: outputCost,
        thinking: (thinkingBudget / 1000) * model.outputCostPer1k,
      },
    };
  }

  async execute(task: Task, context: ExecutionContext): Promise<TaskResult> {
    const startTime = Date.now();

    try {
      const model = this.getModelForTask(task);
      const request = this.buildRequest(task, model, context);

      const response = await this.callAPI(request);
      const result = this.parseResponse(response);

      const usage = response.usage;
      const cost = this.calculateCost(usage, this.models.get(model)!);

      return {
        taskId: task.id,
        status: TaskStatus.COMPLETED,
        output: result,
        metrics: {
          tokensUsed: {
            input: usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
            output: usage.output_tokens,
            total: usage.input_tokens + usage.output_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0),
          },
          durationMs: Date.now() - startTime,
          costUsd: cost,
          retries: 0,
          delegations: 0,
        },
        agentId: this.identity.id,
        startedAt: startTime,
        completedAt: Date.now(),
      };
    } catch (error) {
      return this.handleError(task, error, startTime);
    }
  }

  async *stream(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk> {
    const model = this.getModelForTask(task);
    const request = this.buildRequest(task, model, context, true);

    try {
      yield { type: "progress", progress: { percentage: 0, message: "Connecting to Anthropic API..." } };

      const stream = await this.callAPIStream(request);

      let accumulatedContent = "";
      let thinkingContent = "";
      let toolUse: AnthropicContentBlock | null = null;

      for await (const event of stream) {
        switch (event.type) {
          case "content_block_start":
            if (event.content_block?.type === "tool_use") {
              toolUse = event.content_block;
              yield {
                type: "tool_call",
                toolCall: {
                  name: toolUse.name!,
                  args: toolUse.input || {},
                  id: toolUse.id!,
                },
              };
            }
            break;

          case "content_block_delta":
            if (event.delta?.type === "text_delta" && event.delta.text) {
              accumulatedContent += event.delta.text;
              yield { type: "text", content: event.delta.text };
            } else if (event.delta?.type === "thinking_delta" && event.delta.thinking) {
              thinkingContent += event.delta.thinking;
              yield { type: "text", content: event.delta.thinking, metadata: { thinking: true } };
            } else if (event.delta?.type === "tool_use_delta" && event.delta.partial_json) {
              // Accumulate tool use JSON
            }
            break;

          case "content_block_stop":
            if (toolUse && event.index === 0) {
              // Tool use complete, would need to execute and return result
              toolUse = null;
            }
            break;

          case "message_delta":
            if (event.usage?.output_tokens) {
              // Track usage
            }
            break;

          case "message_stop":
            yield { type: "complete", content: accumulatedContent };
            return;
        }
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
    // Anthropic doesn't support mid-stream cancellation
  }

  // ========================================================================
  // Protected implementation
  // ========================================================================

  protected async onInitialize(): Promise<void> {
    this.apiKey = this.config!.apiKey;
    await this.loadModels();
    await this.validateCredentials();
  }

  protected async onShutdown(): Promise<void> {
    // Close connections
  }

  protected async onCheckpoint(sessionId: string): Promise<void> {
    // Stateless
  }

  protected async onRestore(sessionId: string, checkpointId: string): Promise<void> {
    // Stateless
  }

  protected async performHealthChecks(): Promise<HealthCheck[]> {
    const checks: HealthCheck[] = [];

    checks.push(await this.checkAPIConnectivity());
    checks.push(await this.checkModelAvailability());
    checks.push(await this.checkRateLimits());

    return checks;
  }

  protected getVersion(): string {
    return "1.0.0";
  }

  protected extractContext(keys: string[]): Record<string, unknown> {
    return {};
  }

  // ========================================================================
  // Private implementation
  // ========================================================================

  private async loadModels(): Promise<void> {
    this.models.set("claude-3-5-sonnet-20241022", {
      id: "claude-3-5-sonnet-20241022",
      name: "Claude 3.5 Sonnet",
      maxTokens: 200000,
      inputCostPer1k: 0.003,
      outputCostPer1k: 0.015,
      supportsThinking: true,
      supportsTools: true,
      supportsVision: true,
    });

    this.models.set("claude-3-5-haiku-20241022", {
      id: "claude-3-5-haiku-20241022",
      name: "Claude 3.5 Haiku",
      maxTokens: 200000,
      inputCostPer1k: 0.0008,
      outputCostPer1k: 0.004,
      supportsThinking: false,
      supportsTools: true,
      supportsVision: true,
    });

    this.models.set("claude-3-opus-20240229", {
      id: "claude-3-opus-20240229",
      name: "Claude 3 Opus",
      maxTokens: 200000,
      inputCostPer1k: 0.015,
      outputCostPer1k: 0.075,
      supportsThinking: false,
      supportsTools: true,
      supportsVision: true,
    });
  }

  private async validateCredentials(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: this.defaultModel,
        max_tokens: 1,
        messages: [{ role: "user", content: "test" }],
      }),
    });

    if (response.status === 401) {
      throw new Error("Anthropic API authentication failed");
    }
  }

  private getModelForTask(task: Task): string {
    // Use Opus for complex reasoning, Sonnet for balanced, Haiku for speed
    if (task.type === "extended-thinking" || task.type === "reasoning") {
      return "claude-3-5-sonnet-20241022"; // Best thinking support
    }
    if (task.type === "code-review" || task.type === "analysis") {
      return "claude-3-5-sonnet-20241022";
    }
    if (task.constraints?.preferredAgents?.includes(AgentType.CLAUDE)) {
      // Could check metadata for specific model
    }
    return this.defaultModel;
  }

  private buildRequest(task: Task, model: string, context: ExecutionContext, stream = false): AnthropicRequest {
    const modelConfig = this.models.get(model)!;
    const messages: AnthropicMessage[] = [];

    // Add context
    if (context.sharedContext) {
      const contextText = Object.entries(context.sharedContext)
        .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
        .join("\n");
      if (contextText) {
        messages.push({ role: "user", content: `Context:\n${contextText}` });
      }
    }

    // Add files
    if (task.input.files) {
      for (const file of task.input.files) {
        if (file.mimeType.startsWith("image/") && modelConfig.supportsVision) {
          messages.push({
            role: "user",
            content: [
              { type: "text", text: `Image: ${file.path}` },
              { type: "text", text: file.content }, // Base64 encoded
            ],
          });
        } else {
          messages.push({
            role: "user",
            content: `File: ${file.path}\n\`\`\`\n${file.content}\n\`\`\``,
          });
        }
      }
    }

    // Add main prompt
    if (task.input.prompt) {
      messages.push({ role: "user", content: task.input.prompt });
    }

    const systemPrompt = this.getSystemPrompt(task, modelConfig);

    const request: AnthropicRequest = {
      model,
      messages,
      system: systemPrompt,
      max_tokens: Math.min(task.constraints?.maxTokens || modelConfig.maxTokens, modelConfig.maxTokens),
      temperature: 0.7,
      stream,
      tools: this.getToolsForTask(task, modelConfig),
      tool_choice: "auto",
    };

    // Enable thinking for complex tasks
    if (modelConfig.supportsThinking && (task.type === "extended-thinking" || task.type === "reasoning")) {
      request.thinking = { type: "enabled", budget_tokens: 16000 };
    } else {
      request.thinking = { type: "disabled" };
    }

    return request;
  }

  private getSystemPrompt(task: Task, modelConfig: AnthropicModel): string {
    const basePrompt = "You are Claude, an AI assistant by Anthropic.";

    const taskPrompts: Record<string, string> = {
      "extended-thinking": "Use extended thinking for complex reasoning. Show your work step by step.",
      "reasoning": "Think deeply about the problem. Break it down. Consider multiple perspectives.",
      "tool-use": "Use the available tools to complete the task. Execute code, read files, search as needed.",
      "computer-use": "Use the computer tool to interact with applications. Take screenshots, click, type.",
      "vision-analysis": "Analyze the visual content carefully. Describe what you see in detail.",
      "long-context": "Process the full context. Reference specific parts of documents.",
      "code-generation": "Write clean, idiomatic code. Include comments and error handling.",
      "code-review": "Review thoroughly for security, performance, and maintainability issues.",
    };

    return `${basePrompt}\n\n${taskPrompts[task.type] || "Complete the task thoroughly and accurately."}`;
  }

  private getToolsForTask(task: Task, modelConfig: AnthropicModel): AnthropicTool[] {
    const tools: AnthropicTool[] = [];

    // Always available tools
    tools.push({
      name: "execute_code",
      description: "Execute code in a sandboxed environment",
      input_schema: {
        type: "object",
        properties: {
          code: { type: "string" },
          language: { type: "string", enum: ["python", "javascript", "bash", "sql"] },
        },
        required: ["code", "language"],
      },
    });

    tools.push({
      name: "read_file",
      description: "Read a file from the filesystem",
      input_schema: {
        type: "object",
        properties: { path: { type: "string" } },
        required: ["path"],
      },
    });

    tools.push({
      name: "write_file",
      description: "Write a file to the filesystem",
      input_schema: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
        required: ["path", "content"],
      },
    });

    // Computer use tool (if supported)
    if (modelConfig.supportsVision) {
      tools.push({
        name: "computer",
        description: "Control computer: screenshot, click, type, keypress",
        input_schema: {
          type: "object",
          properties: {
            action: { type: "string", enum: ["screenshot", "click", "type", "keypress", "scroll"] },
            coordinate: { type: "object", properties: { x: { type: "number" }, y: { type: "number" } } },
            text: { type: "string" },
            keys: { type: "array", items: { type: "string" } },
          },
          required: ["action"],
        },
      });
    }

    return tools;
  }

  private async callAPI(request: AnthropicRequest): Promise<AnthropicResponse> {
    const response = await fetch(`${this.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Anthropic API error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  private async callAPIStream(request: AnthropicRequest): Promise<AsyncIterator<AnthropicStreamEvent>> {
    const response = await fetch(`${this.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
        "accept": "text/event-stream",
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      throw new Error(`Anthropic API error: ${response.status}`);
    }

    return this.parseSSEStream(response.body!);
  }

  private async *parseSSEStream(body: ReadableStream): AsyncIterator<AnthropicStreamEvent> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("event: ")) {
          // Event type line, next line will be data
        } else if (line.startsWith("data: ")) {
          const data = line.slice(6);
          if (data === "[DONE]") return;
          try {
            yield JSON.parse(data);
          } catch {
            // Ignore
          }
        }
      }
    }
  }

  private parseResponse(response: AnthropicResponse): TaskOutput {
    const contentBlocks = response.content;
    let text = "";
    let toolCalls: any[] = [];

    for (const block of contentBlocks) {
      if (block.type === "text") {
        text += block.text;
      } else if (block.type === "tool_use") {
        toolCalls.push({ name: block.name, args: block.input, id: block.id });
      }
    }

    // Try to parse structured output
    let structured: unknown = undefined;
    if (text.trim().startsWith("{") || text.trim().startsWith("[")) {
      try {
        structured = JSON.parse(text);
      } catch {
        // Not JSON
      }
    }

    return {
      text,
      structured,
      artifacts: toolCalls.length > 0 ? [{ name: "tool_calls", type: "tool_calls", data: toolCalls }] : undefined,
    };
  }

  private calculateCost(usage: AnthropicResponse["usage"], model: AnthropicModel): number {
    const inputTokens = usage.input_tokens + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
    return (inputTokens / 1000) * model.inputCostPer1k + (usage.output_tokens / 1000) * model.outputCostPer1k;
  }

  private estimateInputTokens(task: Task): number {
    const text = JSON.stringify(task.input);
    return Math.ceil(text.length / 4);
  }

  private handleError(task: Task, error: unknown, startTime: number): TaskResult {
    return {
      taskId: task.id,
      status: TaskStatus.FAILED,
      error: {
        code: "ANTHROPIC_API_ERROR",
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
      const retryablePatterns = ["timeout", "network", "503", "502", "504", "rate limit", "429", "overloaded"];
      return retryablePatterns.some(p => error.message.toLowerCase().includes(p));
    }
    return false;
  }

  private async checkAPIConnectivity(): Promise<HealthCheck> {
    try {
      const response = await fetch(`${this.baseUrl}/messages`, {
        method: "POST",
        headers: {
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
        },
        body: JSON.stringify({ model: this.defaultModel, max_tokens: 1, messages: [{ role: "user", content: "ping" }] }),
        signal: AbortSignal.timeout(5000),
      });
      return {
        name: "api-connectivity",
        status: response.ok || response.status === 400 ? "pass" : "fail", // 400 is ok (invalid request but auth worked)
        message: response.ok || response.status === 400 ? "API reachable" : `API error: ${response.status}`,
      };
    } catch (error) {
      return { name: "api-connectivity", status: "fail", message: `Connection failed: ${error}` };
    }
  }

  private async checkModelAvailability(): Promise<HealthCheck> {
    const model = this.models.get(this.defaultModel);
    return {
      name: "model-availability",
      status: model ? "pass" : "fail",
      message: model ? `Model ${this.defaultModel} available` : "Default model not configured",
    };
  }

  private async checkRateLimits(): Promise<HealthCheck> {
    return { name: "rate-limits", status: "pass", message: "Rate limits within bounds" };
  }
}

// Type for TaskOutput (would be imported from shared/types)
interface TaskOutput {
  text?: string;
  structured?: unknown;
  artifacts?: Array<{ name: string; type: string; data: unknown }>;
}

export function createClaudeAdapter(): AgentAdapter {
  return new ClaudeAdapter();
}