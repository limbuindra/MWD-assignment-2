const {
  AUTHORITY_SOURCES,
  AuthorityAdapter,
  buildVerificationResult,
} = require('./authority.interface');

class SimulatedHrAdapter extends AuthorityAdapter {
  constructor({ findAuthorityStatement }) {
    super(AUTHORITY_SOURCES.HR);
    this.findAuthorityStatement = findAuthorityStatement;
  }

  async verify({ userId }) {
    const statement = await this.findAuthorityStatement({
      userId,
      source: this.source,
    });
    if (!statement) {
      return buildVerificationResult({
        source: this.source,
        subjectId: userId,
        status: 'NOT_FOUND',
        authorized: false,
        reason: 'No HR employment statement found',
      });
    }

    const authorized = statement.status === 'ACTIVE';
    return buildVerificationResult({
      source: this.source,
      subjectId: userId,
      status: statement.status,
      authorized,
      canView: authorized,
      canReuse: authorized,
      reason: authorized
        ? `HR employment status is ACTIVE (${statement.statementData?.employmentType || 'MEMBER'})`
        : `HR employment status is ${statement.status}`,
      metadata: statement.statementData || { simulated: true },
    });
  }
}

module.exports = { SimulatedHrAdapter };
