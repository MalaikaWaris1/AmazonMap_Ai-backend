// Shared in-memory lock so Prepare Studio & AI Mapping never fight over the same workspace/GPU
const activeLocks = new Map(); // workspaceId -> jobName

export const tryAcquireWorkspaceLock = (workspaceId, jobName = "prepare") => {
  const key = String(workspaceId || "").trim();
  if (!key || activeLocks.has(key)) return false;
  activeLocks.set(key, jobName);
  return true;
};

export const releaseWorkspaceLock = (workspaceId) => {
  const key = String(workspaceId || "").trim();
  if (!key) return;
  activeLocks.delete(key);
};

export const isWorkspaceLocked = (workspaceId) =>
  activeLocks.has(String(workspaceId || "").trim());

export const getWorkspaceLockType = (workspaceId) =>
  activeLocks.get(String(workspaceId || "").trim()) || null;