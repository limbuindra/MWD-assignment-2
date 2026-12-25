const AUTHORITY_SOURCES = Object.freeze({
  HR: 'HR',
  PROJECT_SYSTEM: 'PROJECT_SYSTEM',
  CLIENT_AUTHORISATION_LIST: 'CLIENT_AUTHORISATION_LIST',
});

/**
 * Shared interface for all simulated corporate authority adapters (A22, NFR08).
 * Swap mock adapters for live HTTP/LDAP/ERP integrations without changing
 * the Access Decision Engine or controllers.
 */
class AuthorityAdapter {
  constructor(source) {
    if (!source) {
      throw new Error('AuthorityAdapter requires a source identifier');
    }
    this.source = source;
  }

  async verify(_input) {
    throw new Error(`verify() not implemented for adapter ${this.source}`);
  }
}

function buildVerificationResult({
  source,
  subjectId,
  projectId = null,
  clientId = null,
  status,
  authorized,
  canView = false,
  canReuse = false,
  reason,
  metadata = {},
}) {
  return {
    source,
    subjectId,
    context: { projectId, clientId },
    status,
    authorized: Boolean(authorized),
    canView: Boolean(canView),
    canReuse: Boolean(canReuse),
    reason,
    checkedAt: new Date().toISOString(),
    metadata,
  };
}

function assertAdapterContract(adapter) {
  if (!adapter || typeof adapter.source !== 'string' || typeof adapter.verify !== 'function') {
    throw new Error('Authority adapter must expose a string `source` and async `verify()` method');
  }
}

module.exports = {
  AUTHORITY_SOURCES,
  AuthorityAdapter,
  buildVerificationResult,
  assertAdapterContract,
};
