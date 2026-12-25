const {
  AUTHORITY_SOURCES,
  AuthorityAdapter,
  buildVerificationResult,
} = require('./authority.interface');

class SimulatedClientAuthorisationAdapter extends AuthorityAdapter {
  constructor({ findAuthorityStatement }) {
    super(AUTHORITY_SOURCES.CLIENT_AUTHORISATION_LIST);
    this.findAuthorityStatement = findAuthorityStatement;
  }

  async verify({ userId, clientId }) {
    if (!clientId) {
      return buildVerificationResult({
        source: this.source,
        subjectId: userId,
        status: 'UNKNOWN',
        authorized: false,
        reason: 'clientId is required for client authorisation verification',
      });
    }

    const statement = await this.findAuthorityStatement({
      userId,
      source: this.source,
      clientId,
    });
    if (!statement) {
      return buildVerificationResult({
        source: this.source,
        subjectId: userId,
        clientId,
        status: 'NOT_FOUND',
        authorized: false,
        reason: `User is not on authorisation list for client ${clientId}`,
      });
    }

    const isExpired = statement.expiresAt
      ? new Date(statement.expiresAt).getTime() <= Date.now()
      : false;
    const status = isExpired && statement.status === 'ACTIVE' ? 'EXPIRED' : statement.status;
    const authorized = status === 'ACTIVE';

    return buildVerificationResult({
      source: this.source,
      subjectId: userId,
      clientId,
      status,
      authorized,
      canView: authorized && Boolean(statement.canView),
      canReuse: authorized && Boolean(statement.canReuse),
      reason: authorized
        ? `Active authorisation for client ${clientId}`
        : `Client authorisation for ${clientId} is ${status}`,
      metadata: {
        ...(statement.statementData || { simulated: true }),
        expiresAt: statement.expiresAt || null,
      },
    });
  }
}

module.exports = { SimulatedClientAuthorisationAdapter };
