# Incident Response

## Preparation

- Define severity levels (SEV-1 to SEV-4)
- Establish on-call rotation and escalation paths
- Document runbooks for common failure modes
- Pre-approve containment actions per severity
- Configure alerting with appropriate routing

## Detection

- Automated alerts (metrics, logs, traces)
- User reports
- Security notifications
- Dependency vulnerability alerts

## Containment

- Use smallest safe containment action
- Preserve evidence (logs, memory dumps, network captures)
- Isolate affected components without destroying forensic data
- Rotate compromised credentials immediately
- Document all actions with timestamps

## Remediation

- Identify root cause (not just symptoms)
- Implement fix with minimal scope
- Validate fix in isolated environment
- Plan rollback before deploying fix

## Recovery

- Restore service incrementally
- Verify data integrity
- Monitor for regression
- Communicate status to stakeholders

## Post-Incident

- Conduct blameless post-mortem within 48 hours
- Document timeline, impact, root cause, action items
- Assign owners and due dates for action items
- Update runbooks and detection rules
- Review with affected teams