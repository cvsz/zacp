# ADR Template

Use this template for Architecture Decision Records under `docs/adr/`.

```markdown
# ADR XXXX: Decision Title

- Status: Proposed | Accepted | Superseded | Deprecated
- Date: YYYY-MM-DD
- Owners: @owner

## Context

Describe the problem, constraints, relevant history, and forces affecting the decision.

## Decision

State the decision clearly.

## Alternatives Considered

Describe meaningful alternatives and why they were not selected.

## Consequences

List positive, negative, operational, security, cost, and compatibility consequences.

## Validation

Describe how the decision will be validated and what evidence would trigger reconsideration.
```

## Example

```markdown
# ADR 0001: Use PostgreSQL as Primary Database

- Status: Accepted
- Date: 2024-01-15
- Owners: @db-team

## Context

We need a relational database for transactional data. Requirements:
- ACID compliance
- JSON support for flexible schemas
- Read replicas for scaling
- Point-in-time recovery

## Decision

Use PostgreSQL 16+ as the primary database. Use managed service (Cloud SQL/RDS) in production.

## Alternatives Considered

- MySQL: Less mature JSON support, no native advisory locks
- MongoDB: Not ACID-compliant for multi-document transactions
- SQLite: Not suitable for concurrent write workloads

## Consequences

Positive:
- Strong ecosystem and tooling
- Excellent JSON support
- Mature replication and backup

Negative:
- Operational complexity (managed service mitigates)
- Connection pooling required for high concurrency

## Validation

- Load test with 10k concurrent connections
- Verify PITR recovery < 5min RPO
- Monitor query performance with pg_stat_statements
```