// canonicalKey — a primitive token for value-keyed native collections.
//
// JS Map/Set key by identity (SameValueZero) and call no custom hash/equals, so
// grouping, deduplicating or joining wrapped values BY VALUE needs a primitive token.
// For a wrapped Viper value, value.hashKey() (a type-aware bigint). For an already-
// decoded native scalar, a type-tagged string so 1, 1n and "1" do not collide.
//
// Duck-typed on hashKey, so this module carries no binding import and runs under a
// fake in unit tests. hashKey is a hash: collisions are possible (negligible at
// realistic cardinalities), unlike a lossless serialization.

/**
 * A value-identity token: value.hashKey() for a wrapped Viper value, a type-tagged
 * string for a native scalar (so 1, 1n and "1" never collide).
 * @param {unknown} value
 * @returns {bigint | string}
 */
export function canonicalKey(value) {
    // Duck-typed: whatever carries a hashKey() is a wrapped value.
    const hashable = /** @type {{ hashKey?: () => bigint }} */ (value);
    if (value != null && typeof hashable.hashKey === 'function') return hashable.hashKey();
    return nativeToken(value);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function nativeToken(value) {
    if (value === null || value === undefined) return 'nil';
    switch (typeof value) {
        case 'bigint': return 'big:' + value;
        case 'number': return 'num:' + value;
        case 'string': return 'str:' + value;
        case 'boolean': return 'bool:' + value;
        default: return 'obj:' + String(value);
    }
}
