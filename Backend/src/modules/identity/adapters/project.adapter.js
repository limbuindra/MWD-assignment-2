const {
  AUTHORITY_SOURCES,
  AuthorityAdapter,
  buildVerificationResult,
} = require('./authority.interface');

class SimulatedProjectSystemAdapter extends AuthorityAdapter {
  constructor({ findAuthorityStatement }) {
    super(AUTHORITY_SOURCES.PROJECT_SYSTEM);
    this.findAuthorityStatement = findAuthorityStatement;
  }

  async verify({ userId, projectId }) {
    if (!projectId) {
      return buildVerificationResult({
        source: this.source,
        subjectId: userId,
        status: 'UNKNOWN',
        authorized: false,
        reason: 'projectId is required for project membership verification',
      });
    }

    const statement = await this.findAuthorityStatement({
      userId,
      source: this.source,
      projectId,
    });
    if (!statement) {
      return buildVerificationResult({
        source: this.source,
        subjectId: userId,
        projectId,
        status: 'NOT_FOUND',
        authorized: false,
        reason: `User is not a member of project ${projectId}`,
      });
    }

    const authorized = statement.status === 'ACTIVE';
    return buildVerificationResult({
      source: this.source,
      subjectId: userId,
      projectId,
      status: statement.status,
      authorized,
      canView: authorized && statement.canView,
      canReuse: authorized && statement.canReuse,
      reason: authorized
        ? `Active membership on project ${projectId}`
        : `Project membership on ${projectId} is ${statement.status}`,
      metadata: statement.statementData || { simulated: true },
    });
  }
}

module.exports = { SimulatedProjectSystemAdapter };
