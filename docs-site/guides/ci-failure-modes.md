# CI Failure Modes

## Common Failure Categories

### 1. Flaky Tests
- Non-deterministic test ordering
- External dependency timing
- Shared state between tests
- Timezone/locale sensitivity

**Mitigation:** Quarantine, fix root cause, add retries only for truly external dependencies

### 2. Dependency Issues
- Unpinned transitive dependencies
- Registry outages
- Version conflicts
- Supply chain compromise

**Mitigation:** Lockfiles, private registry mirror, dependency review, SBOM

### 3. Environment Drift
- Runner image updates
- Tool version mismatches
- Cache corruption
- Resource exhaustion

**Mitigation:** Pin runner images, explicit tool versions, cache validation, resource limits

### 4. Configuration Errors
- Missing secrets/variables
- Incorrect branch protection
- Workflow syntax errors
- Permission misconfiguration

**Mitigation:** Validation workflows, dry-run modes, infrastructure-as-code

### 5. Resource Limits
- Memory/CPU limits exceeded
- Disk space exhaustion
- Network timeouts
- API rate limits

**Mitigation:** Resource profiling, larger runners, pagination, backoff strategies

## Investigation Process

1. **Reproduce locally** if possible
2. **Check recent changes** to workflow, dependencies, code
3. **Examine logs** for error patterns
4. **Isolate** by running subset of jobs
5. **Bisect** if regression introduced recently
6. **Document** findings and resolution

## Prevention

- Pre-merge validation (required checks)
- Periodic full CI runs on default branch
- Dependency update automation with testing
- Runner image pinning and update schedule
- CI observability (duration, success rate trends)