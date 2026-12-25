const {
  AUTHORITY_SOURCES,
  AuthorityAdapter,
  buildVerificationResult,
  assertAdapterContract,
} = require('./authority.interface');
const { SimulatedHrAdapter } = require('./hr.adapter');
const { SimulatedProjectSystemAdapter } = require('./project.adapter');
const { SimulatedClientAuthorisationAdapter } = require('./client.adapter');

function createAuthorityRegistry(adapters) {
  const registry = new Map();
  for (const adapter of adapters) {
    assertAdapterContract(adapter);
    registry.set(adapter.source, adapter);
  }

  return {
    listSources() {
      return Array.from(registry.keys());
    },

    async verify(source, input) {
      const adapter = registry.get(source);
      if (!adapter) {
        return buildVerificationResult({
          source,
          subjectId: input.userId,
          projectId: input.projectId || null,
          clientId: input.clientId || null,
          status: 'UNKNOWN',
          authorized: false,
          reason: `No authority adapter registered for source ${source}`,
        });
      }

      try {
        return await adapter.verify(input);
      } catch (err) {
        return buildVerificationResult({
          source,
          subjectId: input.userId,
          projectId: input.projectId || null,
          clientId: input.clientId || null,
          status: 'UNKNOWN',
          authorized: false,
          reason: `Authority adapter ${source} unavailable: ${err.message}`,
        });
      }
    },
  };
}

function createDefaultAuthorityRegistry(identityRepository) {
  const findAuthorityStatement = (params) => identityRepository.findAuthorityStatement(params);
  return createAuthorityRegistry([
    new SimulatedHrAdapter({ findAuthorityStatement }),
    new SimulatedProjectSystemAdapter({ findAuthorityStatement }),
    new SimulatedClientAuthorisationAdapter({ findAuthorityStatement }),
  ]);
}

module.exports = {
  AUTHORITY_SOURCES,
  AuthorityAdapter,
  buildVerificationResult,
  createAuthorityRegistry,
  createDefaultAuthorityRegistry,
};
