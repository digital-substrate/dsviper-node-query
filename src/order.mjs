// compareValues — the total ordering primitive, shared by orderBy and the match DSL.
//
// Total by construction: null/undefined sort LAST (deterministically), so a collection
// with missing/optional keys still orders coherently (no broken transitivity). Among
// present values, a wrapped Viper value rides the runtime's total instance .compare()
// (trans-type total order since 1.2.18 — a heterogeneous collection sorts, no static,
// no decode); otherwise it falls to native < >. Returns -1 / 0 / 1.
//
// Native < > coerce across kinds, which is a property of JavaScript and not of the typed
// value model this layer serves: `true >= 0` is true here and an error in Python.
// compareValues keeps the coercion — a sort must terminate and stay deterministic — while
// `ordered` refuses it, which is what the $gt/$lt family needs: a filter must exclude a
// document of an unrelated kind, not invent a position for it.

/**
 * What the duck-typed relations look for: a wrapped value carries compare/equals.
 * @typedef {{ compare?: (other: unknown) => number, equals?: (other: unknown) => boolean }} Relating
 */
/** @typedef {-1 | 0 | 1} Order */

/**
 * The total ordering primitive: the runtime's .compare() for a wrapped Viper value,
 * native < > otherwise; null/undefined sort last.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {Order}
 */
export function compareValues(a, b) {
    const aNil = a === null || a === undefined;
    const bNil = b === null || b === undefined;
    if (aNil || bNil) return aNil && bNil ? 0 : aNil ? 1 : -1;
    const ra = /** @type {Relating} */ (a), rb = /** @type {Relating} */ (b);
    if (typeof ra.compare === 'function') return /** @type {Order} */ (Math.sign(ra.compare(b)));
    if (typeof rb.compare === 'function') return /** @type {Order} */ (-Math.sign(rb.compare(a)));
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
}

// The comparison kind of a value. Anything carrying the runtime's own relations is
// 'viper' — those are authoritative and trans-type. `bool` is kept apart from the
// numbers on purpose, the same split the Python twin makes.
/**
 * @param {unknown} value
 * @returns {'nil' | 'viper' | 'bool' | 'number' | 'string' | 'sequence' | 'mapping'}
 */
export function kindOf(value) {
    if (value === null || value === undefined) return 'nil';
    const relating = /** @type {Relating} */ (value);
    if (typeof value === 'object'
        && (typeof relating.compare === 'function' || typeof relating.equals === 'function'))
        return 'viper';
    switch (typeof value) {
        case 'boolean': return 'bool';
        case 'number': case 'bigint': return 'number';
        case 'string': return 'string';
        default: return Array.isArray(value) ? 'sequence' : 'mapping';
    }
}

// -1 / 0 / 1, or null when the two values are not meaningfully ordered (unrelated
// kinds). null means 'excludes', never a position.
/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {Order | null}
 */
export function ordered(a, b) {
    if (a === null || a === undefined || b === null || b === undefined) return null;
    const ka = kindOf(a), kb = kindOf(b);
    if (ka !== kb && ka !== 'viper' && kb !== 'viper') return null;
    return compareValues(a, b);
}
