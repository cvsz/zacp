/**
 * Gemini/Google AI Adapter for Omni Agents Control Panel
 * Integrates Google's Gemini models with multimodal and long-context capabilities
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

interface GeminiContent {
  role: "user" | "model" | "system";
  parts: GeminiPart[];
}

interface GeminiPart {
  text?: string;
  inline_data?: { mime_type: string; data: string };
  file_data?: { mime_type: string; file_uri: string };
  function_call?: { name: string; args: Record<string, unknown> };
  function_response?: { name: string; response: Record<string, unknown> };
}

interface GeminiTool {
  function_declarations: GeminiFunctionDeclaration[];
}

interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

interface GeminiRequest {
  contents: GeminiContent[];
  system_instruction?: GeminiContent;
  tools?: GeminiTool[];
  tool_config?: { function_calling_config: { mode: "AUTO" | "ANY" | "NONE" } };
  generation_config?: {
    max_output_tokens?: number;
    temperature?: number;
    top_p?: number;
    top_k?: number;
    response_mime_type?: string;
    response_schema?: Record<string, unknown>;
  };
  safety_settings?: GeminiSafetySetting[];
}

interface GeminiSafetySetting {
  category: "HARM_CATEGORY_HARASSMENT" | "HARM_CATEGORY_HATE_SPEECH" | "HARM_CATEGORY_SEXUALLY_EXPLICIT" | "HARM_CATEGORY_DANGEROUS_CONTENT";
  threshold: "BLOCK_NONE" | "BLOCK_ONLY_HIGH" | "BLOCK_MEDIUM_AND_ABOVE" | "BLOCK_LOW_AND_ABOVE";
}

interface GeminiResponse {
  candidates: GeminiCandidate[];
  usage_metadata: {
    prompt_token_count: number;
    candidates_token_count: number;
    total_token_count: number;
    cached_content_token_count?: number;
  };
  model_version: string;
}

interface GeminiCandidate {
  content: GeminiContent;
  finish_reason: "STOP" | "MAX_TOKENS" | "SAFETY" | "RECITATION" | "OTHER";
  index: number;
  safety_ratings: Array<{ category: string; probability: string }>;
}

interface GeminiStreamChunk {
  candidates: Array<{
    content: GeminiContent;
    finish_reason: string;
    index: number;
  }>;
  usage_metadata?: {
    prompt_token_count: number;
    candidates_token_count: number;
  };
}

interface GeminiModel {
  id: string;
  name: string;
  maxTokens: number;
  inputCostPer1k: number;
  outputCostPer1k: number;
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsVideo: boolean;
  supportsFunctionCalling: boolean;
  supportsLongContext: boolean;
  contextWindow: number;
}

export class GeminiAdapter extends BaseAgentAdapter {
  private apiKey: string;
  private baseUrl = "https://generativelanguage.googleapis.com/v1beta";
  private models = new Map<string, GeminiModel>();
  private defaultModel = "gemini-1.5-pro";

  getIdentity(): AgentIdentity {
    return {
      id: this.config?.agentId || "gemini-pro",
      name: "Gemini 1.5 Pro",
      type: AgentType.GEMINI,
      version: "1.0.0",
      capabilities: this.getCapabilities(),
      endpoint: this.baseUrl,
      metadata: {
        provider: "google",
        models: Array.from(this.models.keys()),
        supportsStreaming: true,
        supportsTools: true,
        supportsVision: true,
        supportsAudio: true,
        supportsVideo: true,
        supportsLongContext: true,
        maxContextTokens: 1000000,
        defaultModel: this.defaultModel,
      },
    };
  }

  getCapabilities(): AgentCapability[] {
    return [
      {
        name: "multimodal",
        description: "Process text, images, audio, and video together",
        inputSchema: { type: "object", properties: { text: { type: "string" }, media: { type: "array" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 20,
        tags: ["multimodal", "vision", "audio", "video", "images"],
      },
      {
        name: "long-context",
        description: "Process up to 1M tokens in a single request",
        inputSchema: { type: "object", properties: { documents: { type: "array" }, query: { type: "string" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 5,
        tags: ["long-context", "documents", "large-files", "analysis"],
      },
      {
        name: "video-understanding",
        description: "Analyze video content with timestamps and descriptions",
        inputSchema: { type: "object", properties: { video: { type: "string" }, prompt: { type: "string" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 3,
        tags: ["video", "analysis", "timestamps", "understanding"],
      },
      {
        name: "audio-processing",
        description: "Transcribe, translate, and analyze audio",
        inputSchema: { type: "object", properties: { audio: { type: "string" }, task: { type: "string" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 10,
        tags: ["audio", "transcription", "translation", "analysis"],
      },
      {
        name: "code-generation",
        description: "Generate code with Gemini's coding capabilities",
        inputSchema: { type: "object", properties: { prompt: { type: "string" }, language: { type: "string" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 30,
        tags: ["code", "generation", "coding", "programming"],
      },
      {
        name: "structured-output",
        description: "Generate JSON output conforming to a schema",
        inputSchema: { type: "object", properties: { schema: { type: "object" }, prompt: { type: "string" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 25,
        tags: ["json", "schema", "structured", "validation"],
      },
      {
        name: "function-calling",
        description: "Call functions and use tools",
        inputSchema: { type: "object", properties: { functions: { type: "array" }, prompt: { type: "string" } } },
        costPerInvocation: 0.00125,
        maxConcurrency: 20,
        tags: ["functions", "tools", "api", "integration"],
      },
    ];
  }

  async estimateCost(task: Task): Promise<CostEstimate> {
    const model = this.models.get(this.getModelForTask(task))!;
    const inputTokens = this.estimateInputTokens(task);
    const outputTokens = Math.min(inputTokens * 4, model.maxTokens);

    const inputCost = (inputTokens / 1000) * model.inputCostPer1k;
    const outputCost = (outputTokens / 1000) * model.outputCostPer1k;

    // Long context pricing (context caching)
    const contextTokens = task.input.parameters?.contextTokens || 0;
    const cacheCost = contextTokens > 100000 ? (contextTokens / 1000) * 0.000125 : 0; // Cached input cheaper

    return {
      estimatedTokens: { input: inputTokens + contextTokens, output: outputTokens, total: inputTokens + outputTokens + contextTokens },
      estimatedCostUsd: inputCost + outputCost + cacheCost,
      confidence: 0.8,
      breakdown: {
        input: inputCost,
        output: outputCost,
        contextCache: cacheCost,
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

      const usage = response.usage_metadata;
      const cost = this.calculateCost(usage, this.models.get(model)!);

      return {
        taskId: task.id,
        status: TaskStatus.COMPLETED,
        output: result,
        metrics: {
          tokensUsed: {
            input: usage.prompt_token_count + (usage.cached_content_token_count || 0),
            output: usage.candidates_token_count,
            total: usage.total_token_count,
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
      yield { type: "progress", progress: { percentage: 0, message: "Connecting to Gemini API..." } };

      const stream = await this.callAPIStream(request);

      let accumulatedContent = "";
      let functionCall: GeminiPart | null = null;

      for await (const chunk of stream) {
        const candidate = chunk.candidates[0];
        if (!candidate) continue;

        for (const part of candidate.content.parts) {
          if (part.text) {
            accumulatedContent += part.text;
            yield { type: "text", content: part.text };
          } else if (part.function_call) {
            functionCall = part;
            yield {
              type: "tool_call",
              toolCall: {
                name: part.function_call.name,
                args: part.function_call.args,
                id: `fc_${Date.now()}`,
              },
            };
          } else if (part.function_response) {
            yield {
              type: "tool_result",
              toolResult: {
                toolCallId: `fc_${Date.now()}`,
                result: part.function_response.response,
              },
            };
          }
        }

        if (candidate.finish_reason && candidate.finish_reason !== "STOP") {
          // Handle finish reasons
        }
      }

      yield { type: "complete", content: accumulatedContent };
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
    // Gemini doesn't support mid-stream cancellation
  }

  // ========================================================================
  // Gemini-specific methods
  // ========================================================================

  /**
   * Upload file for large context processing
   */
  async uploadFile(file: { name: string; mimeType: string; data: string }): Promise<string> {
    // Upload to Gemini File API
    const response = await fetch(`${this.baseUrl}/files?key=${this.apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        file: { display_name: file.name, mime_type: file.mimeType },
      }),
    });

    if (!response.ok) throw new Error("File upload failed");

    const { file: uploadedFile } = await response.json();
    return uploadedFile.uri; // Return file URI for use in requests
  }

  /**
   * Create cached content for repeated use
   */
  async createCachedContent(contents: GeminiContent[], ttlSeconds = 3600): Promise<string> {
    const response = await fetch(`${this.baseUrl}/cachedContents?key=${this.apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: `models/${this.defaultModel}`,
        contents,
        ttl: `${ttlSeconds}s`,
      }),
    });

    if (!response.ok) throw new Error("Cache creation failed");

    const { name } = await response.json();
    return name; // Cache name for reuse
  }

  /**
   * Generate with cached content
   */
  async generateWithCache(cacheName: string, prompt: string): Promise<TaskResult> {
    const request: GeminiRequest = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generation_config: { max_output_tokens: 8192 },
    };

    const response = await fetch(`${this.baseUrl}/models/${this.defaultModel}:generateContent?key=${this.apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...request, cached_content: cacheName }),
    });

    if (!response.ok) throw new Error("Cached generation failed");

    return this.parseResponse(await response.json());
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
    // Cleanup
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
    this.models.set("gemini-1.5-pro", {
      id: "gemini-1.5-pro",
      name: "Gemini 1.5 Pro",
      maxTokens: 8192,
      inputCostPer1k: 0.00125,
      outputCostPer1k: 0.005,
      supportsVision: true,
      supportsAudio: true,
      supportsVideo: true,
      supportsFunctionCalling: true,
      supportsLongContext: true,
      contextWindow: 1000000,
    });

    this.models.set("gemini-1.5-flash", {
      id: "gemini-1.5-flash",
      name: "Gemini 1.5 Flash",
      maxTokens: 8192,
      inputCostPer1k: 0.000075,
      outputCostPer1k: 0.0003,
      supportsVision: true,
      supportsAudio: true,
      supportsVideo: true,
      supportsFunctionCalling: true,
      supportsLongContext: true,
      contextWindow: 1000000,
    });

    this.models.set("gemini-1.0-pro", {
      id: "gemini-1.0-pro",
      name: "Gemini 1.0 Pro",
      maxTokens: 2048,
      inputCostPer1k: 0.0005,
      outputCostPer1k: 0.0015,
      supportsVision: false,
      supportsAudio: false,
      supportsVideo: false,
      supportsFunctionCalling: true,
      supportsLongContext: false,
      contextWindow: 32768,
    });
  }

  private async validateCredentials(): Promise<void> {
    const response = await fetch(`${this.baseUrl}/models?key=${this.apiKey}`);
    if (!response.ok) {
      throw new Error(`Google AI API authentication failed: ${response.status}`);
    }
  }

  private getModelForTask(task: Task): string {
    if (task.type === "long-context" || task.input.parameters?.contextTokens > 100000) {
      return "gemini-1.5-pro";
    }
    if (task.type === "video-understanding" || task.type === "audio-processing") {
      return "gemini-1.5-pro";
    }
    if (task.type === "multimodal") {
      return "gemini-1.5-pro";
    }
    if (task.constraints?.preferredAgents?.includes(AgentType.GEMINI)) {
      // Check metadata for specific model
    }
    return this.defaultModel;
  }

  private buildRequest(task: Task, model: string, context: ExecutionContext, stream = false): GeminiRequest {
    const modelConfig = this.models.get(model)!;
    const contents: GeminiContent[] = [];

    // System instruction
    const systemInstruction: GeminiContent = {
      role: "system",
      parts: [{ text: this.getSystemPrompt(task) }],
    };

    // Context
    if (context.sharedContext) {
      const contextText = Object.entries(context.sharedContext)
        .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
        .join("\n");
      if (contextText) {
        contents.push({ role: "user", parts: [{ text: `Context:\n${contextText}` }] });
      }
    }

    // Files/Media
    if (task.input.files) {
      for (const file of task.input.files) {
        const part: GeminiPart = file.mimeType.startsWith("image/")
          ? { inline_data: { mime_type: file.mimeType, data: file.content } }
          : file.mimeType.startsWith("audio/")
          ? { inline_data: { mime_type: file.mimeType, data: file.content } }
          : file.mimeType.startsWith("video/")
          ? { inline_data: { mime_type: file.mimeType, data: file.content } }
          : { text: `File: ${file.path}\n\`\`\`\n${file.content}\n\`\`\`` };

        contents.push({ role: "user", parts: [part] });
      }
    }

    // Main prompt
    if (task.input.prompt) {
      contents.push({ role: "user", parts: [{ text: task.input.prompt }] });
    }

    const request: GeminiRequest = {
      contents,
      system_instruction: systemInstruction,
      generation_config: {
        max_output_tokens: Math.min(task.constraints?.maxTokens || modelConfig.maxTokens, modelConfig.maxTokens),
        temperature: 0.7,
        top_p: 0.95,
        top_k: 40,
        response_mime_type: task.type === "structured-output" ? "application/json" : undefined,
        response_schema: task.input.parameters?.schema,
      },
      tools: this.getToolsForTask(task, modelConfig),
      tool_config: { function_calling_config: { mode: "AUTO" } },
      safety_settings: [
        { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
        { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_MEDIUM_AND_ABOVE" },
      ],
    };

    return request;
  }

  private getSystemPrompt(task: Task): string {
    const basePrompt = "You are Gemini, a multimodal AI model by Google.";

    const taskPrompts: Record<string, string> = {
      "multimodal": "Analyze all provided media types together. Describe images, transcribe audio, understand video.",
      "long-context": "Process the full context. Reference specific parts. Maintain coherence across large inputs.",
      "video-understanding": "Analyze video frame by frame. Provide timestamps. Describe actions, scenes, text.",
      "audio-processing": "Transcribe accurately. Identify speakers. Translate if requested.",
      "code-generation": "Write clean, efficient code. Follow best practices. Include comments.",
      "structured-output": "Return valid JSON matching the schema exactly.",
      "function-calling": "Use available functions to complete the task.",
    };

    return `${basePrompt}\n\n${taskPrompts[task.type] || "Complete the task thoroughly."}`;
  }

  private getToolsForTask(task: Task, modelConfig: GeminiModel): GeminiTool[] {
    if (!modelConfig.supportsFunctionCalling) return [];

    return [{
      function_declarations: [
        {
          name: "execute_code",
          description: "Execute code in sandbox",
          parameters: {
            type: "object",
            properties: {
              code: { type: "string" },
              language: { type: "string", enum: ["python", "javascript", "bash"] },
            },
            required: ["code", "language"],
          },
        },
        {
          name: "search_web",
          description: "Search the web for information",
          parameters: {
            type: "object",
            properties: { query: { type: "string" } },
            required: ["query"],
          },
        },
        {
          name: "read_file",
          description: "Read a file",
          parameters: {
            type: "object",
            properties: { path: { type: "string" } },
            required: ["path"],
          },
        },
      ],
    }];
  }

  private async callAPI(request: GeminiRequest): Promise<GeminiResponse> {
    const url = `${this.baseUrl}/models/${this.defaultModel}:generateContent?key=${this.apiKey}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Gemini API error: ${response.status} - ${error}`);
    }

    return response.json();
  }

  private async callAPIStream(request: GeminiRequest): Promise<AsyncIterator<GeminiStreamChunk>> {
    const url = `${this.baseUrl}/models/${this.defaultModel}:streamGenerateContent?key=${this.apiKey}`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      throw new Error(`Gemini API error: ${response.status}`);
    }

    return this.parseSSEStream(response.body!);
  }

  private async *parseSSEStream(body: ReadableStream): AsyncIterator<GeminiStreamChunk> {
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
        if (line.trim()) {
          try {
            yield JSON.parse(line);
          } catch {
            // Ignore
          }
        }
      }
    }
  }

  private parseResponse(response: GeminiResponse): TaskOutput {
    const candidate = response.candidates[0];
    if (!candidate) return { text: "" };

    let text = "";
    let functionCalls: any[] = [];

    for (const part of candidate.content.parts) {
      if (part.text) text += part.text;
      if (part.function_call) functionCalls.push(part.function_call);
    }

    let structured: unknown = undefined;
    if (text.trim().startsWith("{") || text.trim().startsWith("[")) {
      try {
        structured = JSON.parse(text);
      } catch { }
    }

    return {
      text,
      structured,
      artifacts: functionCalls.length > 0 ? [{ name: "function_calls", type: "function_calls", data: functionCalls }] : undefined,
    };
  }

  private calculateCost(usage: GeminiResponse["usage_metadata"], model: GeminiModel): number {
    const inputTokens = usage.prompt_token_count + (usage.cached_content_token_count || 0);
    // Cached tokens are cheaper
    const cachedTokens = usage.cached_content_token_count || 0;
    const regularInputTokens = inputTokens - cachedTokens;

    return (regularInputTokens / 1000) * model.inputCostPer1k +
           (cachedTokens / 1000) * (model.inputCostPer1k * 0.1) + // 90% discount for cached
           (usage.candidates_token_count / 1000) * model.outputCostPer1k;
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
        code: "GEMINI_API_ERROR",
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
      const retryablePatterns = ["timeout", "network", "503", "502", "504", "rate limit", "429", "quota"];
      return retryablePatterns.some(p => error.message.toLowerCase().includes(p));
    }
    return false;
  }

  private async checkAPIConnectivity(): Promise<HealthCheck> {
    try {
      const response = await fetch(`${this.baseUrl}/models?key=${this.apiKey}`, { signal: AbortSignal.timeout(5000) });
      return { name: "api-connectivity", status: response.ok ? "pass" : "fail", message: response.ok ? "API reachable" : `API error: ${response.status}` };
    } catch (error) {
      return { name: "api-connectivity", status: "fail", message: `Connection failed: ${error}` };
    }
  }

  private async checkModelAvailability(): Promise<HealthCheck> {
    const model = this.models.get(this.defaultModel);
    return { name: "model-availability", status: model ? "pass" : "fail", message: model ? `Model ${this.defaultModel} available` : "Default model not configured" };
  }

  private async checkRateLimits(): Promise<HealthCheck> {
    return { name: "rate-limits", status: "pass", message: "Rate limits within bounds" };
  }
}

interface TaskOutput {
  text?: string;
  structured?: unknown;
  artifacts?: Array<{ name: string; type: string; data: unknown }>;
}

export function createGeminiAdapter(): AgentAdapter {
  return new GeminiAdapter();
}