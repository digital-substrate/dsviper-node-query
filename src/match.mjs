// match — a declarative, Mongo-like filter compiled to a plain predicate.
//
// `match(spec)` returns `(doc) => boolean`. The spec maps a dotted field path to a
// literal (implicit $eq) or an operator object ($gt, $in, …), with $and/$or/$not/$nor
// at any level. It is pure and duck-typed: equality rides the runtime's total
// .equals() and ordering its total .compare() when a field is a wrapped Viper value,
// falling to native semantics otherwise — so the same spec filters wrapped documents
// and already-decoded plain objects alike, with no binding import.
//
// The dialect itself lives in tagged.mjs: match is predicate(toTagged(spec)). That
// composition is what keeps a single parse of the dialect in this package — a consumer
// that needs the parsed filter as DATA (to send it somewhere) calls toTagged and gets
// the same tree this predicate is built from, rather than reimplementing the dialect.

import { getField, noKeyField, predicate, toTagged } from './tagged.mjs';

export { getField };

/** @import { MatchSpec, PredicateOptions } from './tagged.mjs' */

// match(spec, { field, keyField }) -> (doc) => boolean. `field` overrides the path
// accessor (default getField); useful when documents are [key, doc] pairs (pass a getter
// that reaches into the doc half) or use a bespoke shape. `keyField` resolves `_id`, and
// is only consulted by a spec that tests it.
/**
 * Compile a Mongo-like spec into a `(doc) => boolean` predicate.
 * @param {MatchSpec} spec
 * @param {PredicateOptions} [options]
 * @returns {(doc: unknown) => boolean}
 */
export function match(spec, { field = getField, keyField = noKeyField } = {}) {
    return predicate(toTagged(spec), { field, keyField });
}
