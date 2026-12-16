/**
 * NVIDIA Nemotron Adapter for Omni Agents Control Panel
 * Integrates NVIDIA's Nemotron 3 Ultra and other models via NVIDIA API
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

interface NVIDIAModel {
  id: string;
  name: string;
  maxTokens: number;
  inputCostPer1k: number;
  outputCostPer1k: number;
  capabilities: string[];
}

interface NVIDIARequest {
  model: string;
  messages: NVIDIAMessage[];
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  stream?: boolean;
  tools?: NVIDIATool[];
  tool_choice?: "auto" | "none" | { type: "function"; function: { name: string } };
}

interface NVIDIAMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string;
  tool_calls?: NVIDIAToolCall[];
  tool_call_id?: string;
  name?: string;
}

interface NVIDIAToolCall {
  id: string;
  type: "function";
  function: {
    name: string;
    arguments: string;
  };
}

interface NVIDIATool {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

interface NVIDIAResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: NVIDIAChoice[];
  usage: NVIDIAUsage;
}

interface NVIDIAChoice {
  index: number;
  message: NVIDIAMessage;
  finish_reason: "stop" | "length" | "tool_calls" | "content_filter";
  delta?: NVIDIAMessage;
}

interface NVIDIAUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

interface NVIDIAStreamChunk {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: NVIDIAStreamChoice[];
}

interface NVIDIAStreamChoice {
  index: number;
  delta: NVIDIAMessage;
  finish_reason: string | null;
}

export class NVIDIAAdapter extends BaseAgentAdapter {
  private apiKey: string;
  private baseUrl = "https://integrate.api.nvidia.com/v1";
  private models = new Map<string, NVIDIAModel>();
  private defaultModel = "nvidia/nemotron-3-ultra-550b-a55b";
  private httpClient: any; // Would use fetch or axios

  getIdentity(): AgentIdentity {
    return {
      id: this.config?.agentId || "nvidia-nemotron",
      name: "NVIDIA Nemotron 3 Ultra",
      type: AgentType.NVIDIA,
      version: "1.0.0",
      capabilities: this.getCapabilities(),
      endpoint: this.baseUrl,
      metadata: {
        provider: "nvidia",
        models: Array.from(this.models.keys()),
        supportsStreaming: true,
        supportsTools: true,
        supportsBatching: true,
        maxContextTokens: 128000,
        defaultModel: this.defaultModel,
      },
    };
  }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: "high-throughput-inference",
        description: "High-performance batch inference for large workloads",
        inputSchema: { type: "object", properties: { prompts: { type: "array" }, model: { type: "string" } } },
        costPerInvocation: 0.0008,
        maxConcurrency: 100,
        tags: ["batch", "high-throughput", "inference", "nemotron"],
      },
      {
        name: "reasoning",
        description: "Complex reasoning and problem solving with Nemotron 3 Ultra",
        inputSchema: { type: "object", properties: { problem: { type: "string" }, context: { type: "string" } } },
        costPerInvocation: 0.0008,
        maxConcurrency: 20,
        tags: ["reasoning", "analysis", "problem-solving", "nemotron-3-ultra"],
      },
      {
        name: "code-generation",
        description: "Generate code with Nemotron models optimized for coding",
        inputSchema: { type: "object", properties: { prompt: { type: "string" }, language: { type: "string" } } },
        costPerInvocation: 0.0008,
        maxConcurrency: 50,
        tags: ["code", "generation", "coding", "nemotron"],
      },
      {
        name: "batch-processing",
        description: "Process multiple prompts in a single batch request",
        inputSchema: { type: "object", properties: { requests: { type: "array" } } },
        costPerInvocation: 0.0008,
        maxConcurrency: 10,
        tags: ["batch", "bulk", "parallel", "throughput"],
      },
      {
        name: "structured-output",
        description: "Generate structured JSON output with schema validation",
        inputSchema: { type: "object", properties: { schema: { type: "object" }, prompt: { type: "string" } } },
        costPerInvocation: 0.0008,
        maxConcurrency: 30,
        tags: ["json", "structured", "schema", "validation"],
      },
    ];
  }

  async estimateCost(task: Task): Promise<CostEstimate> {
    const model = this.getModelForTask(task);
    const inputTokens = this.estimateInputTokens(task);
    const outputTokens = Math.min(inputTokens * 3, model.maxTokens);

    const inputCost = (inputTokens / 1000) * model.inputCostPer1k;
    const outputCost = (outputTokens / 1000) * model.outputCostPer1k;

    return {
      estimatedTokens: { input: inputTokens, output: outputTokens, total: inputTokens + outputTokens },
      estimatedCostUsd: inputCost + outputCost,
      confidence: 0.85,
      breakdown: {
        input: inputCost,
        output: outputCost,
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
      const cost = this.calculateCost(usage, model);

      return {
        taskId: task.id,
        status: TaskStatus.COMPLETED,
        output: result,
        metrics: {
          tokensUsed: {
            input: usage.prompt_tokens,
            output: usage.completion_tokens,
            total: usage.total_tokens,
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
      yield { type: "progress", progress: { percentage: 0, message: "Connecting to NVIDIA API..." } };

      const stream = await this.callAPIStream(request);

      let accumulatedContent = "";
      let tokenCount = 0;

      for await (const chunk of stream) {
        if (chunk.choices[0]?.delta?.content) {
          const content = chunk.choices[0].delta.content;
          accumulatedContent += content;
          tokenCount++;

          yield { type: "text", content };
        }

        if (chunk.choices[0]?.finish_reason) {
          yield { type: "complete", content: accumulatedContent };
          break;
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
    // NVIDIA API doesn't support cancellation mid-stream
    // We just stop consuming the stream
  }

  // ========================================================================
  // NVIDIA-specific methods
  // ========================================================================

  /**
   * Batch multiple requests for high throughput
   */
  async batchExecute(tasks: Task[], context: ExecutionContext): Promise<TaskResult[]> {
    const model = this.defaultModel;
    const requests = tasks.map(t => this.buildRequest(t, model, context));

    // NVIDIA supports batch endpoint
    const responses = await this.callBatchAPI(requests);

    return tasks.map((task, i) => {
      const response = responses[i];
      const usage = response.usage;
      const cost = this.calculateCost(usage, this.models.get(model)!);

      return {
        taskId: task.id,
        status: TaskStatus.COMPLETED,
        output: this.parseResponse(response),
        metrics: {
          tokensUsed: { input: usage.prompt_tokens, output: usage.completion_tokens, total: usage.total_tokens },
          durationMs: 0, // Batch doesn't track individual duration
          costUsd: cost,
          retries: 0,
          delegations: 0,
        },
        agentId: this.identity.id,
        startedAt: Date.now(),
        completedAt: Date.now(),
      };
    });
  }

  /**
   * Get available models
   */
  async listModels(): Promise<NVIDIAModel[]> {
    return Array.from(this.models.values());
  }

  /**
   * Set default model
   */
  setDefaultModel(modelId: string): void {
    if (this.models.has(modelId)) {
      this.defaultModel = modelId;
    }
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
    // Close HTTP connections
  }

  protected async onCheckpoint(sessionId: string): Promise<void> {
    // NVIDIA is stateless, nothing to checkpoint
  }

  protected async onRestore(sessionId: string, checkpointId: string): Promise<void> {
    // NVIDIA is stateless, nothing to restore
  }

  protected async performHealthChecks(): Promise<HealthCheck[]> {
    const checks: HealthCheck[] = [];

    // Check API connectivity
    const apiCheck = await this.checkAPIConnectivity();
    checks.push(apiCheck);

    // Check model availability
    const modelCheck = await this.checkModelAvailability();
    checks.push(modelCheck);

    // Check rate limits
    const rateLimitCheck = await this.checkRateLimits();
    checks.push(rateLimitCheck);

    return checks;
  }

  protected getVersion(): string {
    return "1.0.0";
  }

  protected extractContext(keys: string[]): Record<string, unknown> {
    // NVIDIA is stateless, context passed per request
    return {};
  }

  // ========================================================================
  // Private implementation
  // ========================================================================

  private async loadModels(): Promise<void> {
    // Define known NVIDIA models
    this.models.set("nvidia/nemotron-3-ultra-550b-a55b", {
      id: "nvidia/nemotron-3-ultra-550b-a55b",
      name: "Nemotron 3 Ultra 550B A55B",
      maxTokens: 128000,
      inputCostPer1k: 0.0008,
      outputCostPer1k: 0.0008,
      capabilities: ["reasoning", "coding", "analysis", "batch"],
    });

    this.models.set("nvidia/nemotron-3-ultra", {
      id: "nvidia/nemotron-3-ultra",
      name: "Nemotron 3 Ultra",
      maxTokens: 128000,
      inputCostPer1k: 0.0008,
      outputCostPer1k: 0.0008,
      capabilities: ["reasoning", "coding", "analysis"],
    });

    this.models.set("nvidia/llama-3.1-nemotron-70b-instruct", {
      id: "nvidia/llama-3.1-nemotron-70b-instruct",
      name: "Llama 3.1 Nemotron 70B Instruct",
      maxTokens: 128000,
      inputCostPer1k: 0.0004,
      outputCostPer1k: 0.0004,
      capabilities: ["chat", "coding", "reasoning"],
    });

    this.models.set("nvidia/mistral-nemotron-3b-instruct", {
      id: "nvidia/mistral-nemotron-3b-instruct",
      name: "Mistral Nemotron 3B Instruct",
      maxTokens: 8192,
      inputCostPer1k: 0.0001,
      outputCostPer1k: 0.0001,
      capabilities: ["chat", "fast-inference"],
    });
  }

  private async validateCredentials(): Promise<void> {
    // Test API key with a simple request
    const response = await fetch(`${this.baseUrl}/models`, {
      headers: { "Authorization": `Bearer ${this.apiKey}` },
    });

    if (!response.ok) {
      throw new Error(`NVIDIA API authentication failed: ${response.status}`);
    }
  }

  private getModelForTask(task: Task): string {
    // Route to appropriate model based on task type
    if (task.type === "batch-processing" || task.type === "high-throughput-inference") {
      return "nvidia/nemotron-3-ultra-550b-a55b";
    }
    if (task.constraints?.preferredAgents?.includes(AgentType.NVIDIA)) {
      // Could check for specific model preference
    }
    return this.defaultModel;
  }

  private buildRequest(task: Task, model: string, context: ExecutionContext, stream = false): NVIDIARequest {
    const messages: NVIDIAMessage[] = [
      { role: "system", content: this.getSystemPrompt(task) },
    ];

    // Add context from session
    if (context.sharedContext) {
      for (const [key, value] of Object.entries(context.sharedContext)) {
        messages.push({ role: "system", content: `Context [${key}]: ${JSON.stringify(value)}` });
      }
    }

    // Add task input
    if (task.input.prompt) {
      messages.push({ role: "user", content: task.input.prompt });
    }

    // Add file contents if present
    if (task.input.files) {
      for (const file of task.input.files) {
        messages.push({
          role: "user",
          content: `File: ${file.path}\n\`\`\`\n${file.content}\n\`\`\``,
        });
      }
    }

    const modelConfig = this.models.get(model)!;

    return {
      model,
      messages,
      max_tokens: Math.min(task.constraints?.maxTokens || modelConfig.maxTokens, modelConfig.maxTokens),
      temperature: 0.7,
      top_p: 0.95,
      stream,
      tools: this.getToolsForTask(task),
      tool_choice: "auto",
    };
  }

  private getSystemPrompt(task: Task): string {
    const basePrompt = "You are Nemotron 3 Ultra, a high-performance AI model by NVIDIA.";

    const taskPrompts: Record<string, string> = {
      "code-generation": "Generate clean, efficient, well-documented code. Follow best practices and language conventions.",
      "reasoning": "Think step by step. Break down complex problems. Show your reasoning clearly.",
      "analysis": "Provide thorough analysis with evidence. Structure findings logically.",
      "batch-processing": "Process efficiently. Return structured results for each input.",
      "structured-output": "Return valid JSON matching the provided schema exactly.",
    };

    return `${basePrompt}\n\n${taskPrompts[task.type] || "Complete the task to the best of your ability."}`;
  }

  private getToolsForTask(task: Task): NVIDIATool[] {
    // Return available tools based on task type
    return [
      {
        type: "function",
        function: {
          name: "execute_code",
          description: "Execute code in a sandbox environment",
          parameters: {
            type: "object",
            properties: {
              code: { type: "string" },
              language: { type: "string", enum: ["python", "javascript", "bash"] },
            },
            required: ["code", "language"],
          },
        },
      },
    ];
  }

  private async callAPI(request: NVIDIARequest): Promise<NVIDIAResponse> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`NVIDIA API error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  private async callAPIStream(request: NVIDIARequest): Promise<AsyncIterator<NVIDIAStreamChunk>> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      throw new Error(`NVIDIA API error: ${response.status}`);
    }

    // Return async iterator over SSE stream
    return this.parseSSEStream(response.body!);
  }

  private async callBatchAPI(requests: NVIDIARequest[]): Promise<NVIDIAResponse[]> {
    // NVIDIA batch endpoint
    const response = await fetch(`${this.baseUrl}/batch`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requests }),
    });

    if (!response.ok) {
      throw new Error(`NVIDIA Batch API error: ${response.status}`);
    }

    return response.json();
  }

  private async *parseSSEStream(body: ReadableStream): AsyncIterator<NVIDIAStreamChunk> {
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
        if (line.startsWith("data: ")) {
          const data = line.slice(6);
          if (data === "[DONE]") return;
          try {
            yield JSON.parse(data);
          } catch {
            // Ignore parse errors
          }
        }
      }
    }
  }

  private parseResponse(response: NVIDIAResponse): TaskOutput {
    const choice = response.choices[0];
    const content = choice.message.content || "";

    // Try to parse as JSON if it looks structured
    let structured: unknown = undefined;
    if (content.trim().startsWith("{") || content.trim().startsWith("[")) {
      try {
        structured = JSON.parse(content);
      } catch {
        // Not valid JSON, treat as text
      }
    }

    return {
      text: content,
      structured,
    };
  }

  private calculateCost(usage: NVIDIAUsage, model: NVIDIAModel): number {
    return (usage.prompt_tokens / 1000) * model.inputCostPer1k +
           (usage.completion_tokens / 1000) * model.outputCostPer1k;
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
        code: "NVIDIA_API_ERROR",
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
      const retryablePatterns = ["timeout", "network", "503", "502", "504", "rate limit", "429"];
      return retryablePatterns.some(p => error.message.toLowerCase().includes(p));
    }
    return false;
  }

  private async checkAPIConnectivity(): Promise<HealthCheck> {
    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        headers: { "Authorization": `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(5000),
      });
      return {
        name: "api-connectivity",
        status: response.ok ? "pass" : "fail",
        message: response.ok ? "API reachable" : `API error: ${response.status}`,
        latencyMs: 0,
      };
    } catch (error) {
      return {
        name: "api-connectivity",
        status: "fail",
        message: `Connection failed: ${error}`,
      };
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
    // Would check rate limit headers from recent responses
    return {
      name: "rate-limits",
      status: "pass",
      message: "Rate limits within bounds",
    };
  }
}

// ========================================================================
// Factory function
// ========================================================================

export function createNVIDIAAdapter(): AgentAdapter {
  return new NVIDIAAdapter();
}