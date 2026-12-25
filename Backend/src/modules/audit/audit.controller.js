function createAuditController(auditService) {
  return {
    async listLogs(req, res) {
      const result = await auditService.getLogs(req.validated.query);
      return res.status(200).json(result);
    },
  };
}

module.exports = { createAuditController };
