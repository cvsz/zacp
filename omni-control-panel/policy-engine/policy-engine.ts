/**
 * Policy Engine - Enforces security, cost, and operational policies
 * Evaluates rules for task routing, resource allocation, and access control
 */

import {
  PolicyConfig,
  Task,
  AgentType,
  AgentIdentity,
  RoutingRule,
  AgentPolicy,
  CostControlPolicy,
  SecurityPolicy,
  ExecutionContext,
} from "../shared/types";

interface PolicyEvaluationResult {
  allowed: boolean;
  reason?: string;
  modifications?: Partial<Task>;
  metadata?: Record<string, unknown>;
}

interface RateLimitBucket {
  tokens: number;
  lastRefill: number;
}

export class PolicyEngine {
  private config: PolicyConfig;
  private rateLimitBuckets = new Map<string, RateLimitBucket>();
  private compiledRules: Map<string, (ctx: any) => boolean> = new Map();
  private costTracker = new Map<string, { daily: number; session: Map<string, number> }>();

  constructor(config: PolicyConfig) {
    this.config = config;
    this.compileRules();
  }

  // ========================================================================
  // Policy Evaluation
  // ========================================================================

  async evaluateTaskSubmission(task: Task, context: ExecutionContext): Promise<PolicyEvaluationResult> {
    // Check global policies
    const globalCheck = this.checkGlobalPolicies(task, context);
    if (!globalCheck.allowed) return globalCheck;

    // Check agent-specific policies
    if (task.constraints?.preferredAgents) {
      for (const agentType of task.constraints.preferredAgents) {
        const agentCheck = this.checkAgentPolicy(agentType, task);
        if (!agentCheck.allowed) return agentCheck;
      }
    }

    // Check cost controls
    const costCheck = await this.checkCostControls(task, context);
    if (!costCheck.allowed) return costCheck;

    // Check security policies
    const securityCheck = this.checkSecurityPolicies(task, context);
    if (!securityCheck.allowed) return securityCheck;

    // Check rate limits
    const rateLimitCheck = this.checkRateLimits(task, context);
    if (!rateLimitCheck.allowed) return rateLimitCheck;

    return { allowed: true };
  }

  async evaluateTaskRouting(task: Task): Promise<RoutingRule | null> {
    for (const rule of this.config.routingRules) {
      if (!rule.enabled) continue;
      if (this.evaluateRule(rule, task)) {
        return rule;
      }
    }
    return null;
  }

  async evaluateAgentAction(
    agent: AgentIdentity,
    action: string,
    resource: string,
    context: ExecutionContext
  ): Promise<PolicyEvaluationResult> {
    // Check RBAC
    if (this.config.security.rbacEnabled) {
      const rbacCheck = this.checkRBAC(agent, action, resource);
      if (!rbacCheck.allowed) return rbacCheck;
    }

    // Check data classification
    if (this.config.security.dataClassificationEnabled) {
      const classificationCheck = this.checkDataClassification(agent, resource);
      if (!classificationCheck.allowed) return classificationCheck;
    }

    // Check egress
    if (action === "egress") {
      const egressCheck = this.checkEgress(resource);
      if (!egressCheck.allowed) return egressCheck;
    }

    return { allowed: true };
  }

  // ========================================================================
  // Cost Tracking
  // ========================================================================

  async recordCost(agentType: AgentType, sessionId: string, costUsd: number): Promise<void> {
    const today = new Date().toISOString().split("T")[0];

    if (!this.costTracker.has(agentType)) {
      this.costTracker.set(agentType, { daily: 0, session: new Map() });
    }

    const tracker = this.costTracker.get(agentType)!;
    tracker.daily += costUsd;
    tracker.session.set(sessionId, (tracker.session.get(sessionId) || 0) + costUsd);
  }

  async getCostSummary(): Promise<{
    totalDaily: number;
    byAgent: Record<AgentType, number>;
    bySession: Record<string, number>;
    projectedDaily: number;
  }> {
    let totalDaily = 0;
    const byAgent: Record<string, number> = {};
    const bySession: Record<string, number> = {};

    for (const [agentType, tracker] of this.costTracker) {
      totalDaily += tracker.daily;
      byAgent[agentType] = tracker.daily;
      for (const [sessionId, cost] of tracker.session) {
        bySession[sessionId] = (bySession[sessionId] || 0) + cost;
      }
    }

    // Project daily based on current rate
    const hoursElapsed = (Date.now() - new Date().setHours(0, 0, 0, 0)) / 3600000;
    const projectedDaily = hoursElapsed > 0 ? (totalDaily / hoursElapsed) * 24 : totalDaily;

    return { totalDaily, byAgent: byAgent as Record<AgentType, number>, bySession, projectedDaily };
  }

  async checkBudgetAlert(): Promise<{ alert: boolean; percentage: number; action?: string }> {
    const summary = await this.getCostSummary();
    const percentage = (summary.totalDaily / this.config.costControls.dailyBudgetUsd) * 100;

    if (percentage >= this.config.costControls.alertThresholdPct) {
      return {
        alert: true,
        percentage,
        action: percentage >= 100 ? this.config.costControls.hardLimitAction : "alert",
      };
    }

    return { alert: false, percentage };
  }

  // ========================================================================
  // Rule Compilation & Evaluation
  // ========================================================================

  private compileRules(): void {
    for (const rule of this.config.routingRules) {
      try {
        // Compile CEL-like expression to JavaScript function
        const fn = new Function("task", `"use strict"; return (${rule.condition});`);
        this.compiledRules.set(rule.id, fn);
      } catch (error) {
        console.error(`Failed to compile rule ${rule.id}:`, error);
      }
    }
  }

  private evaluateRule(rule: RoutingRule, task: Task): boolean {
    const fn = this.compiledRules.get(rule.id);
    if (!fn) return false;

    try {
      const context = {
        task: {
          type: task.type,
          priority: task.priority,
          complexity: task.input.parameters?.complexity || 0.5,
          context_length: JSON.stringify(task.input).length,
          has_files: (task.input.files?.length || 0) > 0,
          required_capabilities: task.constraints?.requiredCapabilities || [],
        },
      };
      return fn(context.task);
    } catch {
      return false;
    }
  }

  // ========================================================================
  // Policy Checks
  // ========================================================================

  private checkGlobalPolicies(task: Task, context: ExecutionContext): PolicyEvaluationResult {
    const global = this.config.global;

    // Check token budget
    if (task.constraints?.maxTokens && task.constraints.maxTokens > global.defaultTokenBudget) {
      return {
        allowed: false,
        reason: `Task max tokens (${task.constraints.maxTokens}) exceeds global budget (${global.defaultTokenBudget})`,
      };
    }

    // Check concurrent tasks (would need global counter)
    // This is a placeholder - actual implementation would track active tasks

    return { allowed: true };
  }

  private checkAgentPolicy(agentType: AgentType, task: Task): PolicyEvaluationResult {
    const policy = this.config.agents[agentType];
    if (!policy) {
      return { allowed: false, reason: `No policy configured for agent type: ${agentType}` };
    }

    if (!policy.enabled) {
      return { allowed: false, reason: `Agent type disabled: ${agentType}` };
    }

    if (task.constraints?.maxTokens && task.constraints.maxTokens > policy.maxTokensPerRequest) {
      return {
        allowed: false,
        reason: `Task max tokens exceeds agent limit: ${policy.maxTokensPerRequest}`,
        modifications: { constraints: { ...task.constraints, maxTokens: policy.maxTokensPerRequest } },
      };
    }

    return { allowed: true };
  }

  private async checkCostControls(task: Task, context: ExecutionContext): Promise<PolicyEvaluationResult> {
    const costControls = this.config.costControls;
    const summary = await this.getCostSummary();

    // Check daily budget
    if (summary.totalDaily >= costControls.dailyBudgetUsd) {
      if (costControls.hardLimitAction === "reject_new_tasks") {
        return { allowed: false, reason: "Daily budget exceeded" };
      } else if (costControls.hardLimitAction === "pause_all") {
        return { allowed: false, reason: "Daily budget exceeded - all tasks paused" };
      }
      // throttle would allow but with reduced priority
    }

    // Check session budget
    const sessionCost = summary.bySession[context.sessionId] || 0;
    if (sessionCost >= costControls.perSessionBudgetUsd) {
      return { allowed: false, reason: "Session budget exceeded" };
    }

    // Check task budget
    if (task.constraints?.costBudgetUsd) {
      // Would need to estimate cost first
    }

    return { allowed: true };
  }

  private checkSecurityPolicies(task: Task, context: ExecutionContext): PolicyEvaluationResult {
    const security = this.config.security;

    // Check for sensitive data in task input
    if (security.dataClassificationEnabled) {
      const sensitivePatterns = [
        /password/i,
        /secret/i,
        /token/i,
        /api[_-]?key/i,
        /private[_-]?key/i,
        /credential/i,
      ];

      const inputText = JSON.stringify(task.input);
      for (const pattern of sensitivePatterns) {
        if (pattern.test(inputText)) {
          return {
            allowed: false,
            reason: `Potential sensitive data detected in task input: ${pattern.source}`,
          };
        }
      }
    }

    return { allowed: true };
  }

  private checkRBAC(agent: AgentIdentity, action: string, resource: string): PolicyEvaluationResult {
    // Simplified RBAC - in production would use proper policy engine
    const permissions = agent.metadata.permissions as string[] || [];

    const requiredPermission = `${action}:${resource}`;
    if (permissions.includes(requiredPermission) || permissions.includes("*")) {
      return { allowed: true };
    }

    // Check wildcard
    const resourceWildcard = `${action}:*`;
    if (permissions.includes(resourceWildcard)) {
      return { allowed: true };
    }

    return { allowed: false, reason: `Missing permission: ${requiredPermission}` };
  }

  private checkDataClassification(agent: AgentIdentity, resource: string): PolicyEvaluationResult {
    // Check if agent has clearance for resource classification
    const clearance = agent.metadata.clearance as string || "public";
    const resourceClassification = this.getResourceClassification(resource);

    const levels = ["public", "internal", "confidential", "restricted"];
    const agentLevel = levels.indexOf(clearance);
    const resourceLevel = levels.indexOf(resourceClassification);

    if (agentLevel >= resourceLevel) {
      return { allowed: true };
    }

    return { allowed: false, reason: `Insufficient clearance: ${clearance} < ${resourceClassification}` };
  }

  private checkEgress(domain: string): PolicyEvaluationResult {
    const allowedDomains = this.config.security.allowedEgressDomains;

    if (allowedDomains.includes("*")) return { allowed: true };
    if (allowedDomains.includes(domain)) return { allowed: true };

    // Check wildcard subdomains
    for (const allowed of allowedDomains) {
      if (allowed.startsWith("*.") && domain.endsWith(allowed.slice(1))) {
        return { allowed: true };
      }
    }

    return { allowed: false, reason: `Egress to ${domain} not allowed` };
  }

  private checkRateLimits(task: Task, context: ExecutionContext): PolicyEvaluationResult {
    const global = this.config.global;
    const key = `ratelimit:${context.userId || context.sessionId}`;

    const bucket = this.rateLimitBuckets.get(key) || {
      tokens: global.rateLimits.burstAllowance,
      lastRefill: Date.now(),
    };

    // Refill tokens
    const now = Date.now();
    const elapsed = (now - bucket.lastRefill) / 1000 / 60; // minutes
    const refill = elapsed * global.rateLimits.requestsPerMinute;
    bucket.tokens = Math.min(global.rateLimits.burstAllowance, bucket.tokens + refill);
    bucket.lastRefill = now;

    if (bucket.tokens < 1) {
      return { allowed: false, reason: "Rate limit exceeded" };
    }

    bucket.tokens -= 1;
    this.rateLimitBuckets.set(key, bucket);

    return { allowed: true };
  }

  // ========================================================================
  // Helpers
  // ========================================================================

  private getResourceClassification(resource: string): string {
    // In production, would query a classification service
    if (resource.includes("secret") || resource.includes("key") || resource.includes("password")) {
      return "restricted";
    }
    if (resource.includes("internal") || resource.includes("private")) {
      return "confidential";
    }
    return "public";
  }

  // ========================================================================
  // Configuration Management
  // ========================================================================

  updatePolicy(newConfig: Partial<PolicyConfig>): void {
    this.config = { ...this.config, ...newConfig };
    if (newConfig.routingRules) {
      this.config.routingRules = newConfig.routingRules;
      this.compileRules();
    }
  }

  getPolicy(): PolicyConfig {
    return { ...this.config };
  }

  addRoutingRule(rule: RoutingRule): void {
    this.config.routingRules.push(rule);
    this.compileRules();
  }

  removeRoutingRule(ruleId: string): void {
    this.config.routingRules = this.config.routingRules.filter(r => r.id !== ruleId);
    this.compiledRules.delete(ruleId);
  }

  setAgentPolicy(agentType: AgentType, policy: AgentPolicy): void {
    this.config.agents[agentType] = policy;
  }

  setCostControls(costControls: CostControlPolicy): void {
    this.config.costControls = costControls;
  }

  setSecurityPolicy(security: SecurityPolicy): void {
    this.config.security = security;
  }
}

export function createPolicyEngine(config: PolicyConfig): PolicyEngine {
  return new PolicyEngine(config);
}