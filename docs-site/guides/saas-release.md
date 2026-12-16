# SaaS Release Playbook

## Pre-Release

- [ ] All P0/P1 issues resolved or accepted with documented risk
- [ ] Release candidate deployed to staging/production-equivalent
- [ ] Smoke tests pass in staging
- [ ] Performance benchmarks within thresholds
- [ ] Security scan results reviewed
- [ ] Database migrations tested and rollback verified
- [ ] Feature flags configured for gradual rollout
- [ ] Rollback plan documented and tested
- [ ] On-call team briefed

## Release

- [ ] Create release tag from exact commit
- [ ] Generate release notes from CHANGELOG
- [ ] Publish artifacts with provenance
- [ ] Deploy to production (canary/blue-green/rolling)
- [ ] Monitor key metrics (error rate, latency, throughput)
- [ ] Verify health/readiness endpoints
- [ ] Confirm feature flag state

## Post-Release

- [ ] Monitor for 30-60 minutes minimum
- [ ] Validate critical user journeys
- [ ] Check error budgets
- [ ] Update deployment status
- [ ] Communicate release to stakeholders
- [ ] Schedule post-release retrospective if issues occurred

## Rollback Triggers

- Error rate > 1% for 5 minutes
- P99 latency > 2x baseline
- Critical user journey broken
- Data integrity concern
- Security incident

## Rollback Procedure

1. Execute documented rollback (tag, infrastructure, database)
2. Verify service health
3. Communicate rollback status
4. Investigate root cause
5. Plan re-release with fix