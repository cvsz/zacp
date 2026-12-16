# Cost & Token Budget

## Principles

- Use minimum tool/compute/token footprint for objectives
- Bound search and retry loops
- Avoid repeated unchanged scans
- Reuse verified evidence when current
- Prefer targeted tests before broad suites
- Report material expected cost before paid usage
- Stop when acceptance criteria satisfied

## Token Budget Guidelines

| Task Type | Max Tokens | Strategy |
|---|---|---|
| Code review | 50k | Targeted diff analysis |
| Debugging | 100k | Hypothesis-driven, evidence-first |
| Architecture design | 200k | Incremental, decision-recorded |
| Documentation | 50k | Section-by-section |
| Refactoring | 150k | One change at a time |

## Cost Controls

### CI/CD
- Pin runner types and sizes
- Cache aggressively (dependencies, build artifacts)
- Parallelize independent jobs
- Cancel superseded runs
- Use self-hosted for heavy workloads

### AI/ML
- Set max_tokens per request
- Use smaller models for simple tasks
- Cache embeddings and completions
- Batch requests where possible
- Monitor usage per project/team

### Infrastructure
- Right-size compute (CPU/memory)
- Use spot/preemptible for fault-tolerant workloads
- Enable auto-scaling with limits
- Clean up ephemeral resources
- Review monthly spend vs budget

## Monitoring

- Track token usage per workflow/task
- Alert at 80% of budget
- Report weekly/monthly trends
- Attribute costs to projects/features

## Governance

- Require cost estimate for new paid services
- Quarterly budget review
- Approve budget increases through maintainers
- Document cost optimization decisions