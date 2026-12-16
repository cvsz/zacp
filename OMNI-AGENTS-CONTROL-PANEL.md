# Omni Agents Control Panel (OACP)

A unified orchestration platform for managing and coordinating multiple AI agent platforms with Agent-to-Agent (A2A) communication.

## 🎯 Overview

The Omni Agents Control Panel provides a centralized control plane for orchestrating tasks across multiple AI agent platforms:

- **OpenCode** - Local code generation, review, debugging, testing
- **NVIDIA Nemotron** - High-throughput inference, batch processing, reasoning
- **Claude/Anthropic** - Extended thinking, tool use, computer use, vision
- **AGY** - Workflow orchestration, multi-agent coordination
- **Gemini/Google** - Multimodal, long context (1M tokens), video/audio
- **Codex/OpenAI** - Code execution sandbox, file operations, structured output

## 🏗️ Architecture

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

## 📁 Project Structure

```
omni-control-panel/
├── main.ts                          # Main entry point
├── shared/types/                    # Shared TypeScript types
│   ├── index.ts                     # Core types (Task, Agent, A2A, etc.)
│   └── agent-adapter.ts             # Agent adapter interface
├── control-plane/                   # Central orchestration
│   └── control-plane.ts
├── a2a-bus/                         # Agent-to-Agent communication
│   └── a2a-bus.ts
├── policy-engine/                   # Policy enforcement
│   └── policy-engine.ts
├── session-manager/                 # Session & context management
│   └── session-manager.ts
├── adapters/                        # Agent platform adapters
│   ├── opencode/opencode-adapter.ts
│   ├── nvidia/nvidia-adapter.ts
│   ├── claude/claude-adapter.ts
│   ├── agy/agy-adapter.ts
│   ├── gemini/gemini-adapter.ts
│   └── codex/codex-adapter.ts
├── deploy/
│   ├── docker-compose/
│   │   └── docker-compose.yml       # Local development stack
│   └── k8s/                         # Kubernetes deployment
│       ├── namespace.yaml
│       ├── control-plane.yaml
│       ├── a2a-bus.yaml
│       ├── policy-engine.yaml
│       ├── session-manager.yaml
│       ├── adapters.yaml
│       ├── infrastructure.yaml
│       ├── monitoring.yaml
│       ├── ingress-hpa.yaml
│       ├── kustomization.yaml
│       └── config/policies.yaml
└── docs/architecture/
    └── omni-agents-control-panel.md # Detailed architecture docs
```

## 🚀 Quick Start

### Docker Compose (Development)

```bash
cd omni-control-panel/deploy/docker-compose

# Copy and configure environment
cp .env.example .env
# Edit .env with your API keys

# Start all services
docker-compose up -d

# View logs
docker-compose logs -f control-plane
```

### Kubernetes (Production)

```bash
cd omni-control-panel/deploy/k8s

# Create secrets with actual values
kubectl create secret generic oap-secrets -n omni-agents \
  --from-literal=mtls-cert=... \
  --from-literal=mtls-key=... \
  --from-literal=ca-cert=... \
  --from-literal=jwt-secret=...

kubectl create secret generic oap-agent-secrets -n omni-agents \
  --from-literal=opencode-api-key=... \
  --from-literal=nvidia-api-key=... \
  --from-literal=anthropic-api-key=... \
  --from-literal=agy-api-key=... \
  --from-literal=google-api-key=... \
  --from-literal=openai-api-key=...

# Deploy with Kustomize
kubectl apply -k .

# Or deploy individual components
kubectl apply -f namespace.yaml
kubectl apply -f infrastructure.yaml
kubectl apply -f control-plane.yaml
kubectl apply -f a2a-bus.yaml
kubectl apply -f policy-engine.yaml
kubectl apply -f session-manager.yaml
kubectl apply -f adapters.yaml
kubectl apply -f monitoring.yaml
kubectl apply -f ingress-hpa.yaml
```

## ⚙️ Configuration

### Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `OAP_CONTROL_PLANE_PORT` | Control plane HTTP port | 8080 |
| `OAP_A2A_WS_PORT` | A2A Bus WebSocket port | 8081 |
| `OAP_A2A_GRPC_PORT` | A2A Bus gRPC port | 50051 |
| `OAP_POLICY_PORT` | Policy engine port | 8082 |
| `OAP_SESSION_PORT` | Session manager port | 8083 |
| `REDIS_URL` | Redis connection URL | redis://localhost:6379 |
| `OPENCODE_API_KEY` | OpenCode API key | - |
| `NVIDIA_API_KEY` | NVIDIA API key | - |
| `ANTHROPIC_API_KEY` | Anthropic API key | - |
| `AGY_API_KEY` | AGY API key | - |
| `GOOGLE_API_KEY` | Google AI API key | - |
| `OPENAI_API_KEY` | OpenAI API key | - |

### Policy Configuration

Policies are defined in `deploy/k8s/config/policies.yaml` and mounted as a ConfigMap. Key sections:

- **Global Policies**: Token budgets, rate limits, retry policies
- **Agent Policies**: Per-agent capabilities, models, costs
- **Routing Rules**: CEL expressions for intelligent task routing
- **Cost Controls**: Daily/session budgets, alerts, hard limits
- **Security**: mTLS, RBAC, data classification, egress controls

## 🔌 API Reference

### Control Plane REST API

```
POST   /api/v1/agents/register          # Register agent
DELETE /api/v1/agents/{agentId}         # Unregister agent
GET    /api/v1/agents                   # List agents
GET    /api/v1/agents/{agentId}/health  # Agent health

POST   /api/v1/tasks                    # Submit task
GET    /api/v1/tasks/{taskId}           # Task status
GET    /api/v1/tasks/{taskId}/result    # Task result
DELETE /api/v1/tasks/{taskId}           # Cancel task

POST   /api/v1/sessions                 # Create session
GET    /api/v1/sessions/{sessionId}     # Get session
DELETE /api/v1/sessions/{sessionId}     # End session
POST   /api/v1/sessions/{sessionId}/checkpoint

GET    /api/v1/policies                 # Get policies
PUT    /api/v1/policies                 # Update policies
GET    /api/v1/metrics                  # System metrics
GET    /api/v1/audit                    # Audit log
```

### A2A WebSocket

```
WS /api/v1/a2a/connect?agent_id={id}&token={jwt}
```

Message format follows JSON-RPC 2.0 over WebSocket.

## 🔐 Security

- **mTLS**: All inter-service communication encrypted
- **JWT Authentication**: Token-based auth for A2A bus
- **RBAC**: Role-based access control for agents
- **Audit Logging**: All A2A messages logged
- **Data Classification**: Automatic PII/secret detection
- **Egress Control**: Explicit allowlist for external calls
- **Secrets Management**: HashiCorp Vault / K8s secrets

## 📊 Observability

- **Prometheus Metrics**: `/metrics` endpoint on all services
- **Grafana Dashboards**: Pre-built dashboards for agents, tasks, costs
- **Distributed Tracing**: OpenTelemetry → Jaeger
- **Structured Logging**: JSON logs with correlation IDs
- **Health Checks**: Liveness/readiness probes on all pods

### Key Metrics

- Task throughput (tasks/sec by type/agent)
- Latency (p50/p95/p99)
- Error rates by agent/type
- Cost tracking (USD/hr, tokens/hr)
- Queue depths
- Agent health status

## 🧪 Testing

```bash
# Unit tests
npm test -- --testPathPattern=unit

# Integration tests
npm test -- --testPathPattern=integration

# E2E tests
npm test -- --testPathPattern=e2e

# Chaos tests (requires running cluster)
npm run test:chaos
```

## 📈 Roadmap

- [ ] Agent Marketplace (plugin system)
- [ ] Visual Workflow Builder
- [ ] Auto-scaling with KEDA
- [ ] Multi-region active-active
- [ ] Intelligent LLM Router
- [ ] RLHF Feedback Loop
- [ ] Compliance Modes (SOC2, GDPR, HIPAA)

## 📄 License

See [LICENSE](LICENSE) for details.

## 🤝 Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

---

**Status**: Project scaffold initialized. Application code, runtime CI, deployment, observability, and recovery must be implemented and validated before production release.