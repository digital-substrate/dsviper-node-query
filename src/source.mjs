// query — the lazy [key, document] source over an IMMUTABLE CommitState.
//
// A CommitState is a database at a fixed commitId: frozen, content-addressed,
// referentially transparent. The query is therefore lazy AND consistent — keys() and
// get() see the same frozen snapshot, so a downstream take(n) pulls only what it needs
// and nothing can change underneath.
//
// Mutable sources (CommitMutableState, Database) are intentionally NOT accepted: their
// store can change between keys() and get() — a document deleted in between would be
// silently dropped — and there is no atomic snapshot at this layer. To query live
// state, take a CommitState first (CommitState.state(commitDatabase, commitId), the
// runtime's atomic snapshot) and query that.
import dsviper from '@digitalsubstrate/dsviper';

/** @import * as V from '@digitalsubstrate/dsviper' */

const { CommitState } = dsviper;

/**
 * The options of query().
 * @typedef {object} QueryOptions
 * @property {((key: V.ValueKey) => boolean) | null} [keyPred] rejects a key before its get()
 * @property {boolean} [encoded] decode scalar leaves to native JS (default true)
 */

/**
 * The read surface rows() pulls from: an AttachmentGetting, or any stand-in offering the
 * same keys()/get() (the attachment is only passed through to them).
 * @template A, K, D
 * @typedef {object} RowGetting
 * @property {(attachment: A) => Iterable<K>} keys
 * @property {(attachment: A, key: K) => { isNil(): boolean, unwrap(encoded?: boolean): D }} get
 */

/**
 * A lazy [key, document] iterator over an immutable CommitState.
 * @param {V.CommitState} state
 * @param {V.Attachment} attachment
 * @param {QueryOptions} [options]
 * @returns {IteratorObject<[V.ValueKey, V.OutputValue | V.Value], undefined, unknown>}
 */
export function query(state, attachment, { keyPred = null, encoded = true } = {}) {
    if (!(state instanceof CommitState))
        throw new TypeError(
            'query(state, attachment): state must be an immutable CommitState. ' +
            'Snapshot a mutable source first — CommitState.state(commitDatabase, commitId).');
    // The keys of an attachment are ValueKeys; AttachmentGetting.keys() declares a plain ValueSet.
    const pairs = /** @type {Generator<[V.ValueKey, V.OutputValue | V.Value], void, unknown>} */ (
        rows(state.attachmentGetting(), attachment, { keyPred, encoded }));
    return Iterator.from(pairs);
}

// The lazy generator over the frozen read surface, given an AttachmentGetting directly.
// query(CommitState) is the guarded entry point; rows() is the engine (and the seam where
// the laziness tests feed a fake getting with a get() counter).
// keyPred rejects a key BEFORE its get() (key-pushdown: zero get() on a rejected key);
// nil documents are skipped, the same shape as enumerate().
/**
 * The lazy [key, document] generator over a frozen read surface.
 * @template A, K, D
 * @param {RowGetting<A, K, D>} attachmentGetting
 * @param {A} attachment
 * @param {{ keyPred?: ((key: K) => boolean) | null, encoded?: boolean }} [options]
 * @returns {Generator<[K, D], void, unknown>}
 */
export function* rows(attachmentGetting, attachment, { keyPred = null, encoded = true } = {}) {
    for (const key of attachmentGetting.keys(attachment)) {
        if (keyPred && !keyPred(key)) continue;
        const document = attachmentGetting.get(attachment, key);
        if (!document.isNil()) yield [key, document.unwrap(encoded)];
    }
}
