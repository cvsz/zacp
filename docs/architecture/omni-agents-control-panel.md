# Omni Agents Control Panel Architecture

## Overview

The Omni Agents Control Panel (OACP) is a unified orchestration layer that enables seamless communication, coordination, and control across multiple AI agent platforms:
- **OpenCode** (Primary orchestration framework)
- **NVIDIA Nemotron** (High-performance inference)
- **Claude/Anthropic** (Reasoning and analysis)
- **AGY** (Agent orchestration)
- **Gemini/Google** (Multimodal capabilities)
- **Codex/OpenAI** (Code generation and execution)

## Architecture Layers

```
┌─────────────────────────────────────────────────────────────────┐
│                    OMNI AGENTS CONTROL PANEL                     │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐              │
│  │   Control   │  │   Session   │  │   Policy    │              │
│  │   Plane     │  │   Manager   │  │   Engine    │              │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘              │
│         │                │                │                      │
│  ┌──────▼────────────────▼────────────────▼──────┐              │
│  │           A2A COMMUNICATION BUS                │              │
│  │  ┌─────────┐ ┌─────────┐ ┌─────────┐          │              │
│  │  │ Message │ │  Event  │ │  State  │          │              │
│  │  │ Router  │ │  Bus    │ │  Sync   │          │              │
│  │  └────┬────┘ └────┬────┘ └────┬────┘          │              │
│  └───────│───────────│───────────│────────────────┘              │
│          │           │           │                                │
│  ┌───────▼───┐ ┌─────▼───┐ ┌─────▼───┐ ┌─────────┐ ┌─────────┐  │
│  │ OpenCode  │ │ NVIDIA  │ │ Claude  │ │  AGY    │ │ Gemini  │  │
│  │ Adapter   │ │ Adapter │ │ Adapter │ │ Adapter │ │ Adapter │  │
│  └───────────┘ └─────────┘ └─────────┘ └─────────┘ └─────────┘  │
│  ┌─────────────────────────────────────────────────────────┐     │
│  │                      Codex Adapter                       │     │
│  └─────────────────────────────────────────────────────────┘     │
└─────────────────────────────────────────────────────────────────┘
```

## Core Components

### 1. Control Plane
Central orchestration service managing agent lifecycle, task routing, and resource allocation.

**Responsibilities:**
- Agent registration and discovery
- Task decomposition and distribution
- Load balancing across agents
- Health monitoring and failover
- Audit logging and observability

### 2. Session Manager
Manages multi-agent conversation state and context sharing.

**Features:**
- Shared context across agents
- Conversation branching and merging
- Checkpoint/restore for long-running tasks
- Cross-agent memory synchronization

### 3. Policy Engine
Enforces security, cost, and operational policies.

**Policies:**
- Token budget per agent/session
- Rate limiting and quotas
- Data classification and handling
- Agent capability permissions
- Cost optimization rules

### 4. A2A Communication Bus
Standardized protocol for agent-to-agent communication.

**Protocol Specifications:**
- Message format: JSON-RPC 2.0 over WebSocket/gRPC
- Event streaming: Server-Sent Events (SSE) + WebSocket
- State synchronization: CRDT-based eventual consistency
- Authentication: mTLS + JWT tokens
- Serialization: Protocol Buffers for performance

## Agent Adapters

Each agent platform has a dedicated adapter implementing the `AgentAdapter` interface:

```typescript
interface AgentAdapter {
  // Lifecycle
  initialize(config: AgentConfig): Promise<void>;
  healthCheck(): Promise<HealthStatus>;
  shutdown(): Promise<void>;
  
  // Capabilities
  getCapabilities(): AgentCapabilities;
  estimateCost(task: Task): Promise<CostEstimate>;
  
  // Execution
  execute(task: Task, context: ExecutionContext): Promise<ExecutionResult>;
  stream(task: Task, context: ExecutionContext): AsyncIterator<StreamChunk>;
  
  // A2A Communication
  sendMessage(targetAgent: string, message: A2AMessage): Promise<void>;
  onMessage(handler: MessageHandler): void;
  broadcastEvent(event: A2AEvent): Promise<void>;
}
```

### Adapter Implementations

| Agent | Transport | Auth | Special Features |
|-------|-----------|------|------------------|
| OpenCode | Native SDK | API Key | Session management, skill system |
| NVIDIA | REST/gRPC | API Key | Nemotron 3 Ultra, batched inference |
| Claude | Anthropic SDK | API Key | Extended thinking, tool use |
| AGY | REST | OAuth2 | Workflow orchestration |
| Gemini | Google AI SDK | API Key | Multimodal, long context |
| Codex | OpenAI SDK | API Key | Code execution, sandbox |

## A2A Message Protocol

### Message Types

```typescript
// Base message envelope
interface A2AMessage {
  id: string;                    // UUID v7
  timestamp: number;             // Unix ms
  source: AgentIdentity;
  target: AgentIdentity | "broadcast";
  type: MessageType;
  payload: unknown;
  correlationId?: string;        // For request/response
  traceId?: string;              // Distributed tracing
}

// Message types
enum MessageType {
  // Control
  AGENT_REGISTER = "agent.register",
  AGENT_UNREGISTER = "agent.unregister",
  HEARTBEAT = "heartbeat",
  
  // Task execution
  TASK_REQUEST = "task.request",
  TASK_RESPONSE = "task.response",
  TASK_PROGRESS = "task.progress",
  TASK_CANCEL = "task.cancel",
  
  // Context sharing
  CONTEXT_SHARE = "context.share",
  CONTEXT_REQUEST = "context.request",
  CONTEXT_UPDATE = "context.update",
  
  // Coordination
  DELEGATE = "delegate",
  COLLABORATE = "collaborate",
  CONSENSUS_REQUEST = "consensus.request",
  CONSENSUS_VOTE = "consensus.vote",
  
  // Events
  EVENT_EMIT = "event.emit",
  STATE_SYNC = "state.sync",
}
```

### Example: Task Delegation Flow

```
OpenCode Adapter          A2A Bus          NVIDIA Adapter
     │                      │                   │
     ├─ TASK_REQUEST ──────►│                   │
     │                      ├─ TASK_REQUEST ───►│
     │                      │                   │
     │                      │◄── TASK_PROGRESS ─┤
     │◄── TASK_PROGRESS ────┤                   │
     │                      │                   │
     │                      │◄── TASK_RESPONSE ─┤
     │◄── TASK_RESPONSE ────┤                   │
```

## Security Model

### Authentication & Authorization
- **Agent Identity**: X.509 certificates + SPIFFE IDs
- **Service Mesh**: mTLS between all components
- **RBAC**: Role-based access per agent capability
- **Audit**: All A2A messages logged with tamper-proof audit trail

### Data Protection
- **Encryption at rest**: AES-256 for stored context/state
- **Encryption in transit**: TLS 1.3 for all communication
- **Secrets management**: HashiCorp Vault / AWS Secrets Manager integration
- **Data classification**: Automatic PII/secret detection in messages

### Network Security
- **Zero Trust**: No implicit trust between agents
- **Egress control**: Explicit allowlist for external API calls
- **Rate limiting**: Per-agent adaptive rate limits
- **Circuit breakers**: Automatic isolation of misbehaving agents

## Deployment Architecture

### Kubernetes Deployment (Recommended)

```yaml
# omni-control-panel namespace
apiVersion: v1
kind: Namespace
metadata:
  name: omni-agents
---
# Control Plane Deployment
apiVersion: apps/v1
kind: Deployment
metadata:
  name: oap-control-plane
  namespace: omni-agents
spec:
  replicas: 3
  selector:
    matchLabels:
      app: oap-control-plane
  template:
    spec:
      containers:
      - name: control-plane
        image: cvsz/oap-control-plane:latest
        env:
        - name: A2A_BUS_ENDPOINT
          value: "grpc://a2a-bus:50051"
        - name: POLICY_ENGINE_ENDPOINT
          value: "http://policy-engine:8080"
        ports:
        - containerPort: 8080
---
# A2A Bus (gRPC + WebSocket)
apiVersion: apps/v1
kind: Deployment
metadata:
  name: a2a-bus
  namespace: omni-agents
spec:
  replicas: 2
  selector:
    matchLabels:
      app: a2a-bus
  template:
    spec:
      containers:
      - name: a2a-bus
        image: cvsz/a2a-bus:latest
        ports:
        - containerPort: 50051  # gRPC
        - containerPort: 8080   # WebSocket/SSE
---
# Agent Adapters (DaemonSets for node-local)
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: opencode-adapter
  namespace: omni-agents
spec:
  selector:
    matchLabels:
      app: opencode-adapter
  template:
    spec:
      containers:
      - name: adapter
        image: cvsz/opencode-adapter:latest
        env:
        - name: OPENCODE_API_KEY
          valueFrom:
            secretKeyRef:
              name: agent-secrets
              key: opencode-api-key
```

### Docker Compose (Development)

```yaml
# docker-compose.yml
version: '3.8'

services:
  control-plane:
    build: ./control-plane
    ports:
      - "8080:8080"
    environment:
      - A2A_BUS_URL=ws://a2a-bus:8080
      - POLICY_ENGINE_URL=http://policy-engine:8080
    depends_on:
      - a2a-bus
      - policy-engine

  a2a-bus:
    build: ./a2a-bus
    ports:
      - "50051:50051"
      - "8081:8080"
    environment:
      - REDIS_URL=redis://redis:6379

  policy-engine:
    build: ./policy-engine
    ports:
      - "8082:8080"
    environment:
      - CONFIG_PATH=/config/policies.yaml

  opencode-adapter:
    build: ./adapters/opencode
    environment:
      - OPENCODE_API_KEY=${OPENCODE_API_KEY}
      - A2A_BUS_URL=ws://a2a-bus:8080

  nvidia-adapter:
    build: ./adapters/nvidia
    environment:
      - NVIDIA_API_KEY=${NVIDIA_API_KEY}
      - A2A_BUS_URL=ws://a2a-bus:8080

  claude-adapter:
    build: ./adapters/claude
    environment:
      - ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}
      - A2A_BUS_URL=ws://a2a-bus:8080

  agy-adapter:
    build: ./adapters/agy
    environment:
      - AGY_API_KEY=${AGY_API_KEY}
      - A2A_BUS_URL=ws://a2a-bus:8080

  gemini-adapter:
    build: ./adapters/gemini
    environment:
      - GOOGLE_API_KEY=${GOOGLE_API_KEY}
      - A2A_BUS_URL=ws://a2a-bus:8080

  codex-adapter:
    build: ./adapters/codex
    environment:
      - OPENAI_API_KEY=${OPENAI_API_KEY}
      - A2A_BUS_URL=ws://a2a-bus:8080

  redis:
    image: redis:7-alpine
    volumes:
      - redis-data:/data

volumes:
  redis-data:
```

## Configuration

### Environment Variables

```bash
# Core
OAP_CONTROL_PLANE_PORT=8080
OAP_A2A_BUS_GRPC_PORT=50051
OAP_A2A_BUS_WS_PORT=8081
OAP_POLICY_ENGINE_PORT=8082

# Redis (State/Event bus)
REDIS_URL=redis://localhost:6379
REDIS_PASSWORD_FILE=/run/secrets/redis_password

# Agent API Keys (from secret manager)
OPENCODE_API_KEY=${OPENCODE_API_KEY}
NVIDIA_API_KEY=${NVIDIA_API_KEY}
ANTHROPIC_API_KEY=${ANTHROPIC_API_KEY}
AGY_API_KEY=${AGY_API_KEY}
GOOGLE_API_KEY=${GOOGLE_API_KEY}
OPENAI_API_KEY=${OPENAI_API_KEY}

# Security
OAP_MTLS_CERT_FILE=/run/secrets/mtls_cert
OAP_MTLS_KEY_FILE=/run/secrets/mtls_key
OAP_CA_CERT_FILE=/run/secrets/ca_cert
OAP_JWT_SECRET_FILE=/run/secrets/jwt_secret

# Observability
OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4317
PROMETHEUS_PORT=9090
```

### Policy Configuration (policies.yaml)

```yaml
# policies.yaml
global:
  default_token_budget: 100000
  max_concurrent_tasks: 50
  request_timeout_ms: 300000
  retry_policy:
    max_attempts: 3
    backoff_ms: 1000
    max_backoff_ms: 30000

agents:
  opencode:
    enabled: true
    max_tokens_per_request: 32000
    skills:
      - code-generation
      - code-review
      - debugging
      - testing
    cost_per_1k_tokens: 0.00  # Local

  nvidia:
    enabled: true
    model: nemotron-3-ultra-550b-a55b
    max_tokens_per_request: 128000
    capabilities:
      - high-throughput-inference
      - batch-processing
    cost_per_1k_tokens: 0.0008

  claude:
    enabled: true
    model: claude-3-5-sonnet-20241022
    max_tokens_per_request: 200000
    capabilities:
      - extended-thinking
      - tool-use
      - computer-use
    cost_per_1k_tokens: 0.003

  agy:
    enabled: true
    capabilities:
      - workflow-orchestration
      - multi-agent-coordination
    cost_per_1k_tokens: 0.001

  gemini:
    enabled: true
    model: gemini-1.5-pro
    max_tokens_per_request: 1000000
    capabilities:
      - multimodal
      - long-context
      - video-understanding
    cost_per_1k_tokens: 0.00125

  codex:
    enabled: true
    model: gpt-4o
    max_tokens_per_request: 128000
    capabilities:
      - code-execution
      - sandbox
      - file-operations
    cost_per_1k_tokens: 0.005

routing_rules:
  - condition: "task.type == 'code-generation' && task.complexity > 0.7"
    target: nvidia
    fallback: claude
  - condition: "task.type == 'reasoning' && task.context_length > 50000"
    target: gemini
    fallback: claude
  - condition: "task.type == 'code-execution'"
    target: codex
    fallback: opencode
  - condition: "task.type == 'orchestration'"
    target: agy
    fallback: opencode

cost_controls:
  daily_budget_usd: 100.00
  per_session_budget_usd: 10.00
  alert_threshold_pct: 80
  hard_limit_action: "reject_new_tasks"
```

## API Reference

### Control Plane REST API

```
POST   /api/v1/agents/register          # Register agent
DELETE /api/v1/agents/{agentId}         # Unregister agent
GET    /api/v1/agents                   # List agents
GET    /api/v1/agents/{agentId}         # Get agent info
GET    /api/v1/agents/{agentId}/health  # Health check

POST   /api/v1/tasks                    # Submit task
GET    /api/v1/tasks/{taskId}           # Get task status
GET    /api/v1/tasks/{taskId}/result    # Get task result
DELETE /api/v1/tasks/{taskId}           # Cancel task
GET    /api/v1/tasks                    # List tasks (with filters)

POST   /api/v1/sessions                 # Create session
GET    /api/v1/sessions/{sessionId}     # Get session
DELETE /api/v1/sessions/{sessionId}     # End session
POST   /api/v1/sessions/{sessionId}/checkpoint  # Checkpoint

GET    /api/v1/policies                 # Get policies
PUT    /api/v1/policies                 # Update policies
GET    /api/v1/metrics                  # Get metrics
GET    /api/v1/audit                    # Audit log
```

### WebSocket A2A Bus

```
WS /api/v1/a2a/connect?agent_id={id}&token={jwt}

Messages:
- Client -> Server: A2AMessage
- Server -> Client: A2AMessage | A2AEvent
```

## Implementation Roadmap

### Phase 1: Foundation (Week 1-2)
- [ ] Control Plane core (registration, health, basic routing)
- [ ] A2A Bus (gRPC + WebSocket, message routing)
- [ ] Policy Engine (basic policies, token budget)
- [ ] OpenCode Adapter (full integration)
- [ ] Docker Compose dev environment

### Phase 2: Agent Integration (Week 3-4)
- [ ] NVIDIA Nemotron Adapter
- [ ] Claude/Anthropic Adapter
- [ ] AGY Adapter
- [ ] Gemini Adapter
- [ ] Codex Adapter
- [ ] Adapter test suite

### Phase 3: Advanced Features (Week 5-6)
- [ ] Session Manager (context sharing, checkpoints)
- [ ] Distributed tracing (OpenTelemetry)
- [ ] Cost optimization (smart routing, caching)
- [ ] Security hardening (mTLS, RBAC, audit)
- [ ] Kubernetes deployment manifests

### Phase 4: Production Ready (Week 7-8)
- [ ] Load testing and benchmarks
- [ ] Disaster recovery procedures
- [ ] Operational runbooks
- [ ] Documentation and examples
- [ ] CI/CD pipeline

## Testing Strategy

### Unit Tests
- Each adapter tested in isolation with mock A2A bus
- Policy engine rule evaluation
- Message serialization/deserialization

### Integration Tests
- Multi-agent task execution scenarios
- Failover and recovery
- Context sharing consistency
- Cost tracking accuracy

### E2E Tests
- Full workflow: task submission → delegation → completion
- Multi-session concurrency
- Long-running task checkpoint/restore
- Security boundary enforcement

### Chaos Tests
- Agent adapter crashes mid-task
- Network partitions
- A2A bus failures
- Policy engine unavailability

## Monitoring & Observability

### Key Metrics
- **Task throughput**: tasks/sec by type/agent
- **Latency**: p50/p95/p99 by operation
- **Error rates**: by agent, error type
- **Cost**: USD/hr, tokens/hr by agent
- **Resource utilization**: CPU, memory, network
- **Queue depths**: pending tasks per agent

### Alerts
- Agent health check failures > 3
- Task queue depth > 100
- Cost burn rate > 150% of budget
- Error rate > 5%
- P99 latency > 30s

### Dashboards
- Real-time agent status
- Task flow visualization
- Cost tracking
- Performance trends
- Audit log explorer

## Future Enhancements

1. **Agent Marketplace**: Plugin system for custom agents
2. **Visual Workflow Builder**: Drag-and-drop task orchestration
3. **Auto-scaling**: KEDA-based scaling on queue depth
4. **Multi-region**: Active-active deployment
5. **LLM Router**: Intelligent model selection per task
6. **Feedback Loop**: RLHF for routing optimization
7. **Compliance**: SOC2, GDPR, HIPAA modes