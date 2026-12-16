/**
 * Session Manager - Manages multi-agent conversation state and context sharing
 * Provides session lifecycle, context synchronization, and checkpoint/restore
 */

import {
  Session,
  SessionState,
  SessionContext,
  ContextEntry,
  Checkpoint,
  AgentIdentity,
  Task,
  TaskResult,
} from "../shared/types";

import { EventEmitter } from "events";

interface SessionData {
  session: Session;
  checkpoints: Checkpoint[];
  subscribers: Set<string>; // Agent IDs subscribed to this session
  lastActivity: number;
}

export class SessionManager extends EventEmitter {
  private sessions = new Map<string, SessionData>();
  private config: {
    defaultMaxTokens: number;
    checkpointInterval: number;
    maxSessionsPerUser: number;
    sessionTtl: number;
  };
  private checkpointTimer?: NodeJS.Timeout;
  private cleanupTimer?: NodeJS.Timeout;

  constructor(config: {
    defaultMaxTokens: number;
    checkpointInterval: number;
    maxSessionsPerUser: number;
    sessionTtl: number;
  }) {
    super();
    this.config = config;
  }

  async start(): Promise<void> {
    this.checkpointTimer = setInterval(() => this.autoCheckpoint(), this.config.checkpointInterval);
    this.cleanupTimer = setInterval(() => this.cleanupExpiredSessions(), 60000);
  }

  async stop(): Promise<void> {
    if (this.checkpointTimer) clearInterval(this.checkpointTimer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);

    // Save all sessions
    for (const [sessionId, data] of this.sessions) {
      await this.saveSession(sessionId);
    }
  }

  // ========================================================================
  // Session Lifecycle
  // ========================================================================

  async createSession(
    name: string,
    owner: string,
    participants: AgentIdentity[] = [],
    metadata: Record<string, unknown> = {}
  ): Promise<Session> {
    // Check user session limit
    const userSessions = this.getUserSessions(owner);
    if (userSessions.length >= this.config.maxSessionsPerUser) {
      throw new Error(`User session limit reached: ${this.config.maxSessionsPerUser}`);
    }

    const session: Session = {
      id: this.generateId(),
      name,
      owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      state: SessionState.ACTIVE,
      context: {
        variables: {},
        history: [],
        checkpoints: [],
        maxTokens: this.config.defaultMaxTokens,
        currentTokens: 0,
      },
      participants,
      metadata,
    };

    this.sessions.set(session.id, {
      session,
      checkpoints: [],
      subscribers: new Set(participants.map(p => p.id)),
      lastActivity: Date.now(),
    });

    this.emit("sessionCreated", { session });
    return session;
  }

  async getSession(sessionId: string): Promise<Session | null> {
    const data = this.sessions.get(sessionId);
    if (!data) return null;

    data.lastActivity = Date.now();
    return data.session;
  }

  async updateSession(sessionId: string, updates: Partial<Session>): Promise<Session | null> {
    const data = this.sessions.get(sessionId);
    if (!data) return null;

    data.session = { ...data.session, ...updates, updatedAt: Date.now() };
    data.lastActivity = Date.now();

    this.emit("sessionUpdated", { sessionId, session: data.session });
    return data.session;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    const data = this.sessions.get(sessionId);
    if (!data) return false;

    data.session.state = SessionState.ENDED;
    data.session.updatedAt = Date.now();

    this.emit("sessionEnded", { sessionId, session: data.session });
    this.sessions.delete(sessionId);

    return true;
  }

  async pauseSession(sessionId: string): Promise<Session | null> {
    return this.updateSession(sessionId, { state: SessionState.PAUSED });
  }

  async resumeSession(sessionId: string): Promise<Session | null> {
    return this.updateSession(sessionId, { state: SessionState.ACTIVE });
  }

  listSessions(filters?: { owner?: string; state?: SessionState }): Session[] {
    let sessions = Array.from(this.sessions.values()).map(d => d.session);

    if (filters?.owner) {
      sessions = sessions.filter(s => s.owner === filters.owner);
    }
    if (filters?.state) {
      sessions = sessions.filter(s => s.state === filters.state);
    }

    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // ========================================================================
  // Context Management
  // ========================================================================

  async setContextVariable(sessionId: string, key: string, value: unknown, sourceAgentId: string): Promise<void> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    const session = data.session;
    const oldValue = session.context.variables[key];
    session.context.variables[key] = value;
    session.updatedAt = Date.now();
    data.lastActivity = Date.now();

    // Add to history
    this.addHistoryEntry(session, {
      type: "context",
      source: { id: sourceAgentId } as AgentIdentity,
      content: { key, value, oldValue },
      tokens: this.estimateTokens(value),
    });

    // Notify subscribers
    this.notifySubscribers(sessionId, "context.update", { key, value, oldValue }, sourceAgentId);

    this.emit("contextUpdated", { sessionId, key, value, oldValue });
  }

  async getContextVariable(sessionId: string, key: string): Promise<unknown> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    data.lastActivity = Date.now();
    return data.session.context.variables[key];
  }

  async getContextVariables(sessionId: string, keys?: string[]): Promise<Record<string, unknown>> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    data.lastActivity = Date.now();

    if (!keys) return { ...data.session.context.variables };

    const result: Record<string, unknown> = {};
    for (const key of keys) {
      if (key in data.session.context.variables) {
        result[key] = data.session.context.variables[key];
      }
    }
    return result;
  }

  async deleteContextVariable(sessionId: string, key: string, sourceAgentId: string): Promise<void> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    const oldValue = data.session.context.variables[key];
    delete data.session.context.variables[key];
    data.session.updatedAt = Date.now();
    data.lastActivity = Date.now();

    this.addHistoryEntry(data.session, {
      type: "context",
      source: { id: sourceAgentId } as AgentIdentity,
      content: { key, deleted: true, oldValue },
      tokens: 0,
    });

    this.notifySubscribers(sessionId, "context.delete", { key, oldValue }, sourceAgentId);
  }

  // ========================================================================
  // History Management
  // ========================================================================

  private addHistoryEntry(session: Session, entry: Omit<ContextEntry, "id" | "timestamp">): void {
    const historyEntry: ContextEntry = {
      id: this.generateId(),
      timestamp: Date.now(),
      ...entry,
    };

    session.context.history.push(historyEntry);
    session.context.currentTokens += entry.tokens;

    // Trim history if over token limit
    this.trimHistory(session);
  }

  private trimHistory(session: Session): void {
    while (session.context.currentTokens > session.context.maxTokens && session.context.history.length > 0) {
      const removed = session.context.history.shift()!;
      session.context.currentTokens -= removed.tokens;
    }
  }

  async getHistory(sessionId: string, limit = 100): Promise<ContextEntry[]> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    data.lastActivity = Date.now();
    return data.session.context.history.slice(-limit);
  }

  async addUserMessage(sessionId: string, content: string, sourceAgentId: string): Promise<void> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    this.addHistoryEntry(data.session, {
      type: "user",
      source: { id: sourceAgentId } as AgentIdentity,
      content,
      tokens: this.estimateTokens(content),
    });

    this.notifySubscribers(sessionId, "message", { role: "user", content }, sourceAgentId);
  }

  async addAssistantMessage(sessionId: string, content: string, sourceAgentId: string, tokens: number): Promise<void> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    this.addHistoryEntry(data.session, {
      type: "assistant",
      source: { id: sourceAgentId } as AgentIdentity,
      content,
      tokens,
    });

    this.notifySubscribers(sessionId, "message", { role: "assistant", content }, sourceAgentId);
  }

  // ========================================================================
  // Checkpoint/Restore
  // ========================================================================

  async createCheckpoint(sessionId: string, name: string, taskIds: string[] = []): Promise<Checkpoint> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    const checkpoint: Checkpoint = {
      id: this.generateId(),
      timestamp: Date.now(),
      name,
      contextSnapshot: this.deepClone(data.session.context),
      taskIds,
    };

    data.checkpoints.push(checkpoint);
    data.session.context.checkpoints.push(checkpoint);
    data.session.updatedAt = Date.now();
    data.session.state = SessionState.CHECKPOINTED;
    data.lastActivity = Date.now();

    // Limit checkpoints
    if (data.checkpoints.length > 50) {
      data.checkpoints.shift();
    }

    this.emit("checkpointCreated", { sessionId, checkpoint });
    return checkpoint;
  }

  async restoreCheckpoint(sessionId: string, checkpointId: string): Promise<Session> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    const checkpoint = data.checkpoints.find(c => c.id === checkpointId);
    if (!checkpoint) throw new Error(`Checkpoint not found: ${checkpointId}`);

    // Restore context
    data.session.context = this.deepClone(checkpoint.contextSnapshot);
    data.session.updatedAt = Date.now();
    data.session.state = SessionState.ACTIVE;
    data.lastActivity = Date.now();

    this.emit("checkpointRestored", { sessionId, checkpoint });
    return data.session;
  }

  async listCheckpoints(sessionId: string): Promise<Checkpoint[]> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    return [...data.checkpoints].sort((a, b) => b.timestamp - a.timestamp);
  }

  async deleteCheckpoint(sessionId: string, checkpointId: string): Promise<boolean> {
    const data = this.sessions.get(sessionId);
    if (!data) return false;

    const index = data.checkpoints.findIndex(c => c.id === checkpointId);
    if (index === -1) return false;

    data.checkpoints.splice(index, 1);
    data.session.context.checkpoints = data.session.context.checkpoints.filter(c => c.id !== checkpointId);

    return true;
  }

  // ========================================================================
  // Subscription & Notifications
  // ========================================================================

  subscribe(sessionId: string, agentId: string): void {
    const data = this.sessions.get(sessionId);
    if (data) {
      data.subscribers.add(agentId);
    }
  }

  unsubscribe(sessionId: string, agentId: string): void {
    const data = this.sessions.get(sessionId);
    if (data) {
      data.subscribers.delete(agentId);
    }
  }

  private notifySubscribers(sessionId: string, eventType: string, payload: unknown, sourceAgentId: string): void {
    const data = this.sessions.get(sessionId);
    if (!data) return;

    for (const subscriberId of data.subscribers) {
      if (subscriberId !== sourceAgentId) {
        this.emit("notify", { subscriberId, sessionId, eventType, payload });
      }
    }
  }

  // ========================================================================
  // Task Integration
  // ========================================================================

  async recordTaskResult(sessionId: string, task: Task, result: TaskResult, sourceAgentId: string): Promise<void> {
    const data = this.sessions.get(sessionId);
    if (!data) throw new Error(`Session not found: ${sessionId}`);

    const key = `task:${task.id}:result`;
    await this.setContextVariable(sessionId, key, result, sourceAgentId);

    // Add to history
    this.addHistoryEntry(data.session, {
      type: "assistant",
      source: { id: sourceAgentId } as AgentIdentity,
      content: { taskId: task.id, taskName: task.name, result: result.output },
      tokens: result.metrics.tokensUsed.total,
    });
  }

  // ========================================================================
  // Maintenance
  // ========================================================================

  private autoCheckpoint(): void {
    for (const [sessionId, data] of this.sessions) {
      if (data.session.state === SessionState.ACTIVE &&
          data.session.context.history.length > 0 &&
          Date.now() - data.lastActivity < this.config.checkpointInterval * 2) {
        this.createCheckpoint(sessionId, `auto-${Date.now()}`).catch(console.error);
      }
    }
  }

  private cleanupExpiredSessions(): void {
    const now = Date.now();
    for (const [sessionId, data] of this.sessions) {
      if (now - data.lastActivity > this.config.sessionTtl) {
        if (data.session.state === SessionState.ACTIVE) {
          data.session.state = SessionState.EXPIRED;
          this.emit("sessionExpired", { sessionId, session: data.session });
        }
      }
    }
  }

  async saveSession(sessionId: string): Promise<void> {
    const data = this.sessions.get(sessionId);
    if (!data) return;

    // In production, persist to Redis/database
    // await redis.set(`session:${sessionId}`, JSON.stringify(data.session));
  }

  async loadSession(sessionId: string): Promise<Session | null> {
    // In production, load from Redis/database
    // const data = await redis.get(`session:${sessionId}`);
    // if (data) return JSON.parse(data);
    return null;
  }

  // ========================================================================
  // Helpers
  // ========================================================================

  private getUserSessions(owner: string): Session[] {
    return Array.from(this.sessions.values())
      .map(d => d.session)
      .filter(s => s.owner === owner);
  }

  private estimateTokens(value: unknown): number {
    return Math.ceil(JSON.stringify(value).length / 4);
  }

  private deepClone<T>(obj: T): T {
    return JSON.parse(JSON.stringify(obj));
  }

  private generateId(): string {
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }
}

export function createSessionManager(config: {
  defaultMaxTokens: number;
  checkpointInterval: number;
  maxSessionsPerUser: number;
  sessionTtl: number;
}): SessionManager {
  return new SessionManager(config);
}