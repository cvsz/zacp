/**
 * A2A Bus - Agent-to-Agent Communication Bus
 * Provides message routing, event streaming, and state synchronization
 */

import {
  A2AMessage,
  A2AEvent,
  AgentIdentity,
  MessageType,
} from "../shared/types";

import { EventEmitter } from "events";
import { WebSocketServer, WebSocket } from "ws";
import { createServer, Server } from "http";

interface ConnectedAgent {
  identity: AgentIdentity;
  ws: WebSocket;
  subscriptions: Set<string>;
  connectedAt: number;
  lastPing: number;
  messageQueue: A2AMessage[];
}

interface PendingRequest {
  resolve: (message: A2AMessage) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

export class A2ABus extends EventEmitter {
  private httpServer: Server;
  private wsServer: WebSocketServer;
  private connectedAgents = new Map<string, ConnectedAgent>();
  private pendingRequests = new Map<string, PendingRequest>();
  private messageHistory: A2AMessage[] = [];
  private maxHistorySize = 10000;
  private eventSubscriptions = new Map<string, Set<string>>(); // eventType -> agentIds
  private config: {
    port: number;
    maxMessageSize: number;
    heartbeatInterval: number;
    messageTtl: number;
  };

  constructor(config: {
    port: number;
    maxMessageSize: number;
    heartbeatInterval: number;
    messageTtl: number;
  }) {
    super();
    this.config = config;
    this.httpServer = createServer();
    this.wsServer = new WebSocketServer({ server: this.httpServer, maxPayload: config.maxMessageSize });
    this.setupWebSocketServer();
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.httpServer.listen(this.config.port, (err) => {
        if (err) reject(err);
        else {
          this.startHeartbeat();
          this.startCleanup();
          resolve();
        }
      });
    });
  }

  async stop(): Promise<void> {
    // Close all connections
    for (const agent of this.connectedAgents.values()) {
      agent.ws.close();
    }
    this.connectedAgents.clear();

    // Reject pending requests
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("Bus shutting down"));
    }
    this.pendingRequests.clear();

    // Close servers
    await new Promise<void>((resolve) => {
      this.wsServer.close(() => resolve());
    });
    await new Promise<void>((resolve) => {
      this.httpServer.close(() => resolve());
    });
  }

  // ========================================================================
  // WebSocket Server Setup
  // ========================================================================

  private setupWebSocketServer(): void {
    this.wsServer.on("connection", (ws, req) => {
      const url = new URL(req.url || "", `http://localhost:${this.config.port}`);
      const agentId = url.searchParams.get("agent_id");
      const token = url.searchParams.get("token");

      if (!agentId) {
        ws.close(4001, "agent_id required");
        return;
      }

      // Validate token (simplified)
      if (!this.validateToken(agentId, token || "")) {
        ws.close(4003, "Invalid token");
        return;
      }

      this.handleNewConnection(agentId, ws);
    });

    this.wsServer.on("error", (error) => {
      this.emit("error", error);
    });
  }

  private validateToken(agentId: string, token: string): boolean {
    // In production, validate JWT token
    return true; // Simplified
  }

  private handleNewConnection(agentId: string, ws: WebSocket): void {
    // Check if agent already connected
    const existing = this.connectedAgents.get(agentId);
    if (existing) {
      existing.ws.close(4002, "New connection replaced existing");
    }

    const agent: ConnectedAgent = {
      identity: { id: agentId, name: "", type: "custom", version: "", capabilities: [], metadata: {} },
      ws,
      subscriptions: new Set(),
      connectedAt: Date.now(),
      lastPing: Date.now(),
      messageQueue: [],
    };

    this.connectedAgents.set(agentId, agent);

    ws.on("message", (data) => this.handleMessage(agentId, data));
    ws.on("close", () => this.handleDisconnect(agentId));
    ws.on("error", (error) => this.emit("agentError", { agentId, error }));

    // Send queued messages
    this.flushQueue(agentId);

    this.emit("agentConnected", { agentId });
  }

  private handleMessage(agentId: string, data: Buffer | string): void {
    try {
      const message: A2AMessage = JSON.parse(data.toString());
      this.routeMessage(agentId, message);
    } catch (error) {
      this.emit("parseError", { agentId, error });
    }
  }

  private handleDisconnect(agentId: string): void {
    const agent = this.connectedAgents.get(agentId);
    if (agent) {
      // Clean up subscriptions
      for (const eventType of agent.subscriptions) {
        const subs = this.eventSubscriptions.get(eventType);
        if (subs) subs.delete(agentId);
      }
      this.connectedAgents.delete(agentId);
      this.emit("agentDisconnected", { agentId });
    }
  }

  // ========================================================================
  // Message Routing
  // ========================================================================

  private routeMessage(sourceAgentId: string, message: A2AMessage): void {
    // Add to history
    this.addToHistory(message);

    // Handle response to pending request
    if (message.correlationId && this.pendingRequests.has(message.correlationId)) {
      const pending = this.pendingRequests.get(message.correlationId)!;
      clearTimeout(pending.timeout);
      this.pendingRequests.delete(message.correlationId);
      pending.resolve(message);
      return;
    }

    // Route based on target
    if (message.target === "broadcast") {
      this.broadcastMessage(message, sourceAgentId);
    } else if (typeof message.target === "object" && message.target.id) {
      this.deliverMessage(message.target.id, message);
    }

    // Handle special message types
    this.handleSpecialMessage(sourceAgentId, message);
  }

  private deliverMessage(targetAgentId: string, message: A2AMessage): void {
    const target = this.connectedAgents.get(targetAgentId);
    if (target && target.ws.readyState === WebSocket.OPEN) {
      target.ws.send(JSON.stringify(message));
    } else {
      // Queue for later delivery
      if (target) {
        target.messageQueue.push(message);
        // Limit queue size
        if (target.messageQueue.length > 1000) {
          target.messageQueue.shift();
        }
      }
      // Could persist to Redis for durability
    }
  }

  private broadcastMessage(message: A2AMessage, excludeAgentId?: string): void {
    for (const [agentId, agent] of this.connectedAgents) {
      if (agentId !== excludeAgentId && agent.ws.readyState === WebSocket.OPEN) {
        agent.ws.send(JSON.stringify(message));
      } else if (agentId !== excludeAgentId) {
        agent.messageQueue.push(message);
      }
    }
  }

  private flushQueue(agentId: string): void {
    const agent = this.connectedAgents.get(agentId);
    if (!agent || agent.ws.readyState !== WebSocket.OPEN) return;

    while (agent.messageQueue.length > 0) {
      const message = agent.messageQueue.shift()!;
      agent.ws.send(JSON.stringify(message));
    }
  }

  private handleSpecialMessage(sourceAgentId: string, message: A2AMessage): void {
    switch (message.type) {
      case "agent.register":
        this.handleAgentRegister(sourceAgentId, message);
        break;
      case "agent.unregister":
        this.handleAgentUnregister(sourceAgentId, message);
        break;
      case "heartbeat":
        this.handleHeartbeat(sourceAgentId);
        break;
      case "event.emit":
        this.handleEventEmit(sourceAgentId, message);
        break;
      case "context.sync":
        this.handleContextSync(sourceAgentId, message);
        break;
    }
  }

  private handleAgentRegister(agentId: string, message: A2AMessage): void {
    const agent = this.connectedAgents.get(agentId);
    if (agent && message.payload) {
      agent.identity = { ...agent.identity, ...message.payload };
      this.emit("agentRegistered", { agentId, identity: agent.identity });
    }
  }

  private handleAgentUnregister(agentId: string, message: A2AMessage): void {
    this.handleDisconnect(agentId);
  }

  private handleHeartbeat(agentId: string): void {
    const agent = this.connectedAgents.get(agentId);
    if (agent) {
      agent.lastPing = Date.now();
    }
  }

  private handleEventEmit(sourceAgentId: string, message: A2AMessage): void {
    const event = message.payload as A2AEvent;
    if (!event) return;

    // Deliver to subscribers
    const subscribers = this.eventSubscriptions.get(event.eventType) || this.eventSubscriptions.get("*");
    if (subscribers) {
      for (const subscriberId of subscribers) {
        if (subscriberId !== sourceAgentId) {
          this.deliverMessage(subscriberId, message);
        }
      }
    }

    this.emit("event", { sourceAgentId, event });
  }

  private handleContextSync(sourceAgentId: string, message: A2AMessage): void {
    // Context synchronization between agents
    this.emit("contextSync", { sourceAgentId, payload: message.payload });
  }

  // ========================================================================
  // Public API
  // ========================================================================

  async sendMessage(sourceAgentId: string, targetAgentId: string, message: A2AMessage): Promise<void> {
    message.source = this.connectedAgents.get(sourceAgentId)?.identity || { id: sourceAgentId } as AgentIdentity;
    message.target = { id: targetAgentId } as AgentIdentity;
    this.routeMessage(sourceAgentId, message);
  }

  async sendMessageWithResponse(sourceAgentId: string, targetAgentId: string, message: A2AMessage, timeoutMs = 30000): Promise<A2AMessage> {
    message.correlationId = message.correlationId || this.generateId();
    message.source = this.connectedAgents.get(sourceAgentId)?.identity || { id: sourceAgentId } as AgentIdentity;
    message.target = { id: targetAgentId } as AgentIdentity;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(message.correlationId!);
        reject(new Error("Request timeout"));
      }, timeoutMs);

      this.pendingRequests.set(message.correlationId!, { resolve, reject, timeout });
      this.routeMessage(sourceAgentId, message);
    });
  }

  async broadcastEvent(sourceAgentId: string, event: A2AEvent): Promise<void> {
    const message: A2AMessage = {
      id: this.generateId(),
      timestamp: Date.now(),
      source: this.connectedAgents.get(sourceAgentId)?.identity || { id: sourceAgentId } as AgentIdentity,
      target: "broadcast",
      type: "event.emit",
      payload: event,
    };
    this.routeMessage(sourceAgentId, message);
  }

  subscribe(agentId: string, eventType: string): void {
    const agent = this.connectedAgents.get(agentId);
    if (agent) {
      agent.subscriptions.add(eventType);

      if (!this.eventSubscriptions.has(eventType)) {
        this.eventSubscriptions.set(eventType, new Set());
      }
      this.eventSubscriptions.get(eventType)!.add(agentId);
    }
  }

  unsubscribe(agentId: string, eventType: string): void {
    const agent = this.connectedAgents.get(agentId);
    if (agent) {
      agent.subscriptions.delete(eventType);

      const subs = this.eventSubscriptions.get(eventType);
      if (subs) subs.delete(agentId);
    }
  }

  getConnectedAgents(): AgentIdentity[] {
    return Array.from(this.connectedAgents.values()).map(a => a.identity);
  }

  isConnected(agentId: string): boolean {
    const agent = this.connectedAgents.get(agentId);
    return agent !== undefined && agent.ws.readyState === WebSocket.OPEN;
  }

  getMessageHistory(limit = 100): A2AMessage[] {
    return this.messageHistory.slice(-limit);
  }

  // ========================================================================
  // Maintenance
  // ========================================================================

  private startHeartbeat(): void {
    setInterval(() => {
      const now = Date.now();
      for (const [agentId, agent] of this.connectedAgents) {
        if (now - agent.lastPing > this.config.heartbeatInterval * 3) {
          // Agent missed heartbeats
          agent.ws.close(4000, "Heartbeat timeout");
        } else if (agent.ws.readyState === WebSocket.OPEN) {
          // Send ping
          agent.ws.ping();
        }
      }
    }, this.config.heartbeatInterval);
  }

  private startCleanup(): void {
    setInterval(() => {
      // Clean up old history
      if (this.messageHistory.length > this.maxHistorySize) {
        this.messageHistory = this.messageHistory.slice(-this.maxHistorySize);
      }

      // Clean up expired pending requests
      const now = Date.now();
      for (const [id, pending] of this.pendingRequests) {
        if (now - (pending.timeout as any)._idleStart > this.config.messageTtl) {
          clearTimeout(pending.timeout);
          pending.reject(new Error("Request expired"));
          this.pendingRequests.delete(id);
        }
      }
    }, 60000);
  }

  private addToHistory(message: A2AMessage): void {
    this.messageHistory.push(message);
    if (this.messageHistory.length > this.maxHistorySize) {
      this.messageHistory.shift();
    }
  }

  private generateId(): string {
    return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}`;
  }
}

export function createA2ABus(config: {
  port: number;
  maxMessageSize: number;
  heartbeatInterval: number;
  messageTtl: number;
}): A2ABus {
  return new A2ABus(config);
}