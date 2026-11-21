function parsePath(path) {
  if (typeof path !== 'string' || !path.trim() || path.split('.').some(x => x === ''))
    throw new Error(`Invalid field path: ${JSON.stringify(path)}`);
  return path.split('.');
}
function expand(data, tokens, prefix = []) {
  if (!tokens.length) return [prefix];
  const [head, ...rest] = tokens;
  if (head === '*') {
    if (Array.isArray(data)) return data.flatMap((v, i) => expand(v, rest, [...prefix, i]));
    if (data && typeof data === 'object') return Object.entries(data).flatMap(([k, v]) => expand(v, rest, [...prefix, k]));
    return [];
  }
  if (Array.isArray(data) && /^\d+$/.test(head)) {
    const i = Number(head); return i < data.length ? expand(data[i], rest, [...prefix, i]) : [];
  }
  if (data && typeof data === 'object' && Object.prototype.hasOwnProperty.call(data, head))
    return expand(data[head], rest, [...prefix, head]);
  return [];
}
function getAt(data, path) { return path.reduce((v, k) => v[k], data); }
function setAt(data, path, value) { const parent = getAt(data, path.slice(0, -1)); parent[path[path.length - 1]] = value; }
function formatPath(path) { return path.reduce((s, k) => typeof k === 'number' ? `${s}[${k}]` : s ? `${s}.${k}` : k, ''); }
module.exports = { parsePath, expand, getAt, setAt, formatPath };
