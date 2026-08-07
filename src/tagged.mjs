// tagged — the canonical filter form, and the two directions around it.
//
// `toTagged(spec)` turns the Mongo-like dialect into a tagged tree; `predicate(tree)`
// turns a tagged tree into a `(doc) => boolean`. `match(spec)` is their composition, so
// the dialect is parsed in ONE place and the very same tree is what a client can send to
// a server — no second dialect implementation on the transport side.
//
// The tree is plain data:
//
//     {op: 'and' | 'or', args: [ … ]}
//     {op: 'not', arg: { … }}
//     {op: 'eq'|'ne'|'gt'|'gte'|'lt'|'lte'|'in'|'nin'|'exists'|'regex',
//      path: 'a.b',            // or key: 'instance' for a key field
//      value: …}
//
// One node is deliberately NOT data — {op: 'where', fn: <function>}. That is why $where
// cannot cross a transport: it does not serialise, so a wire rejects it by construction
// instead of by a rule someone has to remember.

import { canonicalKey } from './canonical.mjs';
import { ordered } from './order.mjs';

const LEAF_OPS = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'nin', 'exists', 'regex']);

// MARK: - value semantics (wrapped-aware, native-faithful)

// Equal by the runtime's total .equals() for a wrapped value (exact, type-aware); for
// two native containers, STRUCTURALLY, which is what Python's `==` does on the twin;
// otherwise by canonical token so 1, 1n and "1" stay distinct among native scalars.
//
// The token cannot serve for containers: it folds every non-scalar to
// 'obj:' + String(value), which makes {x: 1} and {y: 2} the same token. That is correct
// for its own job — keying a Map/Set on scalars and wrapped values — and wrong for
// comparing decoded documents, which is what a filter does.
function valuesEqual(a, b) {
    if (a != null && typeof a.equals === 'function') return a.equals(b);
    if (b != null && typeof b.equals === 'function') return b.equals(a);
    if (isNativeContainer(a) && isNativeContainer(b)) return structurallyEqual(a, b);
    return canonicalKey(a) === canonicalKey(b);
}

const isNativeContainer = (x) => Array.isArray(x) || isPlainObject(x);

function structurallyEqual(a, b) {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a))
        return a.length === b.length && a.every((x, i) => valuesEqual(x, b[i]));
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in b && valuesEqual(a[k], b[k]));
}

// MARK: - field access (getIn for wrapped, nested for native)

// Resolve a dotted (or array) path against a document. A wrapped Viper value is read
// through getIn at its default projection (encoded=true) — so a scalar leaf comes back
// native. getIn is strict (it throws on a missing or wrong-type step), so the throw is
// caught and mapped to undefined. A plain object is walked property by property.
// Returns undefined on any miss.
export function getField(doc, path) {
    const parts = Array.isArray(path) ? path : String(path).split('.');
    if (doc != null && typeof doc.getIn === 'function') {
        try { return doc.getIn(parts); } catch { return undefined; }
    }
    let current = doc;
    for (const part of parts) {
        if (current == null) return undefined;
        current = current[part];
    }
    return current;
}

// The default key accessor: a plain document has no key fields. A caller that filters
// [key, document] pairs — a server resolving `_id` — passes its own.
export function noKeyField(_doc, name) {
    throw new TypeError(
        `predicate: this tree tests the key field ${JSON.stringify(name)}, but no key `
        + 'accessor was given (pass keyField)');
}

// MARK: - dialect -> tagged tree

const isPlainObject = (x) =>
    x !== null && typeof x === 'object' && !Array.isArray(x) &&
    (Object.getPrototypeOf(x) === Object.prototype || Object.getPrototypeOf(x) === null);

const isIterable = (x) => x != null && typeof x[Symbol.iterator] === 'function';

// Validate a combinator / operator operand up front, with a clear message — so a
// malformed spec fails loudly at compile time instead of silently matching nothing.
function arrayOperand(op, operand) {
    if (!Array.isArray(operand)) throw new TypeError(`match: ${op} expects an array of sub-specs`);
    return operand;
}
function iterableOperand(op, operand) {
    if (!isIterable(operand)) throw new TypeError(`match: ${op} expects an iterable of values`);
    return operand;
}

// `_id` designates the document's key, every other name a document path.
const slotOf = (fieldName) => (fieldName === '_id' ? { key: 'instance' } : { path: fieldName });

const conjoin = (nodes) => (nodes.length === 1 ? nodes[0] : { op: 'and', args: nodes });

// One field's condition. A plain object whose keys are ALL operators ($…) -> AND of
// them; a plain object with NO operator key (or a scalar, array, or wrapped Viper value)
// -> implicit $eq. A plain object that MIXES operator and plain keys is malformed
// (usually a typo'd operator) and throws — it never silently degrades to an equality
// that matches nothing.
function conditionToTagged(cond, slot) {
    if (isPlainObject(cond)) {
        const keys = Object.keys(cond);
        const operators = keys.filter((key) => key.startsWith('$'));
        if (operators.length && operators.length !== keys.length)
            throw new TypeError(
                `match: a condition cannot mix operators and plain keys (${keys.join(', ')})`);
        if (operators.length) {
            return conjoin(keys.map((op) => {
                if (op === '$not') return { op: 'not', arg: conditionToTagged(cond[op], slot) };
                if (op === '$where') {
                    if (typeof cond[op] !== 'function')
                        throw new TypeError('match: $where expects a function');
                    return { ...slot, op: 'where', fn: cond[op] };
                }
                if (LEAF_OPS.has(op.slice(1))) return { ...slot, op: op.slice(1), value: cond[op] };
                throw new TypeError(`match: unknown operator ${op}`);
            }));
        }
    }
    return { ...slot, op: 'eq', value: cond };
}

// Compile a Mongo-like spec into the canonical tagged tree. A function spec becomes a
// `where` node (the escape hatch), which is the one node that cannot be serialised.
export function toTagged(spec) {
    if (typeof spec === 'function') return { op: 'where', fn: spec };
    if (!isPlainObject(spec))
        throw new TypeError('match(spec): spec must be a plain object or a function');
    const nodes = [];
    for (const [key, operand] of Object.entries(spec)) {
        switch (key) {
            case '$and':
                nodes.push({ op: 'and', args: arrayOperand('$and', operand).map(toTagged) });
                break;
            case '$or':
                nodes.push({ op: 'or', args: arrayOperand('$or', operand).map(toTagged) });
                break;
            case '$nor':
                nodes.push({ op: 'not', arg: { op: 'or', args: arrayOperand('$nor', operand).map(toTagged) } });
                break;
            case '$not':
                nodes.push({ op: 'not', arg: toTagged(operand) });
                break;
            default:
                if (key.startsWith('$')) throw new TypeError(`match: unknown top-level operator ${key}`);
                nodes.push(conditionToTagged(operand, slotOf(key)));
        }
    }
    return nodes.length === 1 ? nodes[0] : { op: 'and', args: nodes };
}

// MARK: - tagged tree -> predicate

// Order comparisons require the field to be PRESENT and non-nil: a missing (or null)
// field never matches `> / >= / < / <=` — decoupled from compareValues' total order
// (where nils sort last) so `{score: {$gt: 5}}` excludes a score-less document rather
// than treating undefined as a large value.
// An order operator: the field must be present, and the two values must actually be
// ordered. Unrelated kinds exclude the document — they never take a position.
function orderTest(accept) {
    return (operand) => (value) => {
        if (value == null) return false;
        const c = ordered(value, operand);
        return c !== null && accept(c);
    };
}

const TESTS = {
    eq: (operand) => (value) => valuesEqual(value, operand),
    ne: (operand) => (value) => !valuesEqual(value, operand),
    gt: orderTest((c) => c > 0),
    gte: orderTest((c) => c >= 0),
    lt: orderTest((c) => c < 0),
    lte: orderTest((c) => c <= 0),
    in: (operand) => {
        const tokens = new Set(Array.from(iterableOperand('$in', operand), canonicalKey));
        return (value) => tokens.has(canonicalKey(value));
    },
    nin: (operand) => {
        const tokens = new Set(Array.from(iterableOperand('$nin', operand), canonicalKey));
        return (value) => !tokens.has(canonicalKey(value));
    },
    exists: (operand) => (value) => (value !== undefined) === Boolean(operand),
    regex: (operand) => {
        const re = operand instanceof RegExp ? operand : new RegExp(operand);
        return (value) => value != null && re.test(String(value));
    },
};

// Compile a tagged tree into a predicate (doc) => boolean. `field` overrides the path
// accessor (default getField); `keyField` resolves a node's key field, and is only
// consulted by a tree that tests one.
export function predicate(tree, { field = getField, keyField = noKeyField } = {}) {
    if (!isPlainObject(tree) || !('op' in tree))
        throw new TypeError(`predicate(tree): expected a tagged node, got ${JSON.stringify(tree)}`);

    const { op } = tree;
    if (op === 'and') {
        const subs = tree.args.map((a) => predicate(a, { field, keyField }));
        return (doc) => subs.every((s) => s(doc));
    }
    if (op === 'or') {
        const subs = tree.args.map((a) => predicate(a, { field, keyField }));
        return (doc) => subs.some((s) => s(doc));
    }
    if (op === 'not') {
        const sub = predicate(tree.arg, { field, keyField });
        return (doc) => !sub(doc);
    }

    // A leaf reads its slot, then applies its test to that one value. A `where` node with
    // no slot takes the whole document (the top-level escape hatch); with a slot it takes
    // the field's value, matching the dialect's per-field $where.
    const read = 'key' in tree ? (doc) => keyField(doc, tree.key)
        : 'path' in tree ? (doc) => field(doc, tree.path)
            : null;

    if (op === 'where') {
        if (typeof tree.fn !== 'function')
            throw new TypeError('predicate: a where node needs a callable fn');
        return read === null ? tree.fn : (doc) => Boolean(tree.fn(read(doc)));
    }

    if (!(op in TESTS)) throw new TypeError(`predicate: unknown op ${JSON.stringify(op)}`);
    if (read === null) throw new TypeError(`predicate: node ${JSON.stringify(op)} needs a path or a key`);
    const test = TESTS[op](tree.value);
    return (doc) => test(read(doc));
}
