export function parsePath(fieldPath) {
    if (typeof fieldPath !== "string" || !fieldPath.trim() || fieldPath.split(".").some((x) => x === "")) {
        throw new Error(`Invalid field path: ${JSON.stringify(fieldPath)}`);
    }
    return fieldPath.split(".");
}

export function expand(data, tokens, prefix = []) {
    if (!tokens.length) return [prefix];
    const [head, ...rest] = tokens;
    if (head === "*") {
        if (Array.isArray(data)) return data.flatMap((v, i) => expand(v, rest, [...prefix, i]));
        if (data && typeof data === "object") {
            return Object.entries(data).flatMap(([k, v]) => expand(v, rest, [...prefix, k]));
        }
        return [];
    }
    if (Array.isArray(data) && /^\d+$/.test(head)) {
        const i = Number(head);
        return i < data.length ? expand(data[i], rest, [...prefix, i]) : [];
    }
    if (data && typeof data === "object" && Object.prototype.hasOwnProperty.call(data, head)) {
        return expand(data[head], rest, [...prefix, head]);
    }
    return [];
}

export function getAt(data, pathArr) {
    return pathArr.reduce((v, k) => v[k], data);
}

export function setAt(data, pathArr, value) {
    const parent = getAt(data, pathArr.slice(0, -1));
    parent[pathArr[pathArr.length - 1]] = value;
}

export function formatPath(pathArr) {
    return pathArr.reduce((s, k) => (typeof k === "number" ? `${s}[${k}]` : s ? `${s}.${k}` : k), "");
}