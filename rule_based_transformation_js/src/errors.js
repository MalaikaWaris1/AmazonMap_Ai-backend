class RuleSetError extends Error {
  constructor(message) { super(message); this.name = 'RuleSetError'; }
}
module.exports = { RuleSetError };
