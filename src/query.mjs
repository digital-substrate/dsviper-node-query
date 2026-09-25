// Query — a fluent, lazy wrapper that chains the verbs and native iterator helpers.
//
// `from(iterable)` wraps any iterable (typically the [key, doc] stream from
// `query(state, att)`) into a chainable Query. The stateless spine (where/map/take/…)
// stays lazy on stock iterator helpers; the stateful verbs (distinct/orderBy/…) reuse
// the free functions and return a Query so chaining continues; terminals
// (toArray/groupBy/first/…) consume it. A Query wraps ONE iterator and is single-use,
// like the underlying helpers — re-derive from the source to iterate again.

import { canonicalKey } from './canonical.mjs';
import { distinct, orderBy, groupBy, join, union, intersect, except, toMap } from './verbs.mjs';
import { match } from './match.mjs';

/** @import { MatchSpec } from './tagged.mjs' */
/** @import { CanonicalToken } from './verbs.mjs' */

/**
 * Wrap any iterable into a fluent, lazy, single-use Query.
 * @template T
 * @param {Iterable<T>} iterable
 * @returns {Query<T>}
 */
export function from(iterable) {
    return new Query(iterable);
}

/**
 * A lazy, chainable wrapper over the verbs and native iterator helpers. Single-use.
 * @template T
 * @implements {Iterable<T>}
 */
export class Query {
    /** @type {IteratorObject<T, undefined, unknown>} */
    #iterator;
    #consumed = false;

    /** @param {Iterable<T>} iterable */
    constructor(iterable) {
        this.#iterator = Iterator.from(iterable);
    }

    // Hand out the underlying iterator exactly once. A Query wraps a single lazy
    // iterator, so any second operation on the same Query would silently see an
    // exhausted (or, worse, half-consumed shared) stream. Deriving two chains from one
    // Query — const a = q.map(f); const b = q.filter(g) — is the classic trap: fail
    // loudly instead. Re-derive a fresh Query from the source to iterate again.
    /** @returns {IteratorObject<T, undefined, unknown>} */
    #take() {
        if (this.#consumed)
            throw new Error(
                'Query already consumed — a Query is single-use. Derive a fresh one from ' +
                'the source (e.g. from(query(state, att))) for each chain.');
        this.#consumed = true;
        return this.#iterator;
    }

    /** @returns {Iterator<T>} */
    [Symbol.iterator]() {
        return this.#take();
    }

    // MARK: - lazy spine

    // where(specOrPred) — filter by a predicate function or a Mongo-like spec object
    // (compiled via match). filter is the plain-function alias.
    /**
     * @param {Exclude<MatchSpec, Function> | ((item: T) => boolean)} specOrPred a spec, or a
     *     predicate over the item (a function spec is one, so it is typed as such)
     * @returns {Query<T>}
     */
    where(specOrPred) {
        const predicate = typeof specOrPred === 'function' ? specOrPred : match(specOrPred);
        return new Query(this.#take().filter(predicate));
    }

    /**
     * @param {(item: T) => boolean} predicate
     * @returns {Query<T>}
     */
    filter(predicate) {
        return new Query(this.#take().filter(predicate));
    }

    /**
     * @template U
     * @param {(item: T) => U} fn
     * @returns {Query<U>}
     */
    map(fn) {
        return new Query(this.#take().map(fn));
    }

    /**
     * @template U
     * @param {(item: T) => Iterable<U>} fn
     * @returns {Query<U>}
     */
    flatMap(fn) {
        return new Query(this.#take().flatMap(fn));
    }

    /**
     * @param {number} limit
     * @returns {Query<T>}
     */
    take(limit) {
        return new Query(this.#take().take(limit));
    }

    /**
     * @param {number} count
     * @returns {Query<T>}
     */
    drop(count) {
        return new Query(this.#take().drop(count));
    }

    // Peek at each item without altering the stream (debug / side effects).
    /**
     * @param {(item: T) => void} fn
     * @returns {Query<T>}
     */
    tap(fn) {
        return new Query(this.#take().map((item) => (fn(item), item)));
    }

    // MARK: - [key, doc] pair helpers

    /**
     * @template K, V
     * @this {Query<[K, V]>}
     * @returns {Query<K>}
     */
    keys() {
        return new Query(this.#take().map(([key]) => key));
    }

    /**
     * @template K, V
     * @this {Query<[K, V]>}
     * @returns {Query<V>}
     */
    values() {
        return new Query(this.#take().map(([, value]) => value));
    }

    // MARK: - stateful verbs (return a Query for further chaining)

    /**
     * @param {(item: T) => unknown} [keyOf]
     * @returns {Query<T>}
     */
    distinct(keyOf = canonicalKey) {
        return new Query(distinct(this.#take(), keyOf));
    }

    /**
     * @param {...(item: T) => unknown} selectors
     * @returns {Query<T>}
     */
    orderBy(...selectors) {
        return new Query(orderBy(this.#take(), ...selectors));
    }

    /**
     * @template R, Result
     * @param {Iterable<R>} right
     * @param {(item: T) => unknown} leftKey
     * @param {(item: R) => unknown} rightKey
     * @param {(left: T, right: R) => Result} result
     * @returns {Query<Result>}
     */
    join(right, leftKey, rightKey, result) {
        return new Query(join(this.#take(), right, leftKey, rightKey, result));
    }

    /**
     * @param {Iterable<T>} other
     * @returns {Query<T>}
     */
    union(other) {
        return new Query(union(this.#take(), other));
    }

    /**
     * @param {Iterable<T>} other
     * @returns {Query<T>}
     */
    intersect(other) {
        return new Query(intersect(this.#take(), other));
    }

    /**
     * @param {Iterable<T>} other
     * @returns {Query<T>}
     */
    except(other) {
        return new Query(except(this.#take(), other));
    }

    // MARK: - terminals (consume the iterator)

    /**
     * @param {(item: T) => unknown} keyOf
     * @returns {Map<CanonicalToken, T[]>}
     */
    groupBy(keyOf) {
        return groupBy(this.#take(), keyOf);
    }

    /**
     * @template V
     * @param {(item: T) => unknown} keyOf
     * @param {(item: T) => V} [valueOf]
     * @returns {Map<CanonicalToken, V>}
     */
    toMap(keyOf, valueOf) {
        return toMap(this.#take(), keyOf, valueOf);
    }

    /** @returns {T[]} */
    toArray() {
        return this.#take().toArray();
    }

    /**
     * @overload
     * @param {(acc: T, item: T) => T} reducer
     * @returns {T}
     */
    /**
     * @template A
     * @overload
     * @param {(acc: A, item: T) => A} reducer
     * @param {A} initialValue
     * @returns {A}
     */
    /**
     * @template A
     * @param {(acc: A | T, item: T) => A | T} reducer
     * @param {A} [initialValue]
     * @returns {A | T}
     */
    reduce(reducer, initialValue) {
        const iterator = this.#take();
        // With an initial value the accumulator is an A; without, the first item seeds it.
        return arguments.length > 1
            ? iterator.reduce(reducer, /** @type {A} */ (initialValue))
            : iterator.reduce(/** @type {(acc: T, item: T) => T} */ (reducer));
    }

    /** @param {(item: T) => void} fn */
    forEach(fn) {
        for (const item of this.#take()) fn(item);
    }

    /** @returns {T | undefined} */
    first() {
        const { value, done } = this.#take().next();
        return done ? undefined : value;
    }

    /**
     * @param {(item: T) => boolean} predicate
     * @returns {T | undefined}
     */
    find(predicate) {
        return this.#take().find(predicate);
    }

    /**
     * @param {(item: T) => boolean} predicate
     * @returns {boolean}
     */
    some(predicate) {
        return this.#take().some(predicate);
    }

    /**
     * @param {(item: T) => boolean} predicate
     * @returns {boolean}
     */
    every(predicate) {
        return this.#take().every(predicate);
    }

    /** @returns {number} */
    count() {
        let n = 0;
        for (const _ of this.#take()) n += 1;
        return n;
    }
}
