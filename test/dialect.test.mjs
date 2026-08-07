// The shared dialect corpus: this implementation must answer exactly what the corpus says.
//
// test/dialect_cases.json is byte-identical in dsviper-query. Neither suite compares itself
// to the other — each checks itself against the same written expectations, so the two
// languages stay in agreement without either repository needing the other checked out.
//
// Every case is an EDGE: absence versus nil, unrelated kinds, containers, dotted paths into
// nothing. Two independent implementations never drift on {a: 1} against {a: 1}; they drift
// on whether a missing field is nil, whether true is 1, and whether comparing a string to a
// number answers or throws. Each of those was a real divergence between the twins.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';

import { match } from '../src/index.mjs';

const CASES = JSON.parse(
    fs.readFileSync(new URL('./dialect_cases.json', import.meta.url), 'utf8'));

for (const { id, spec, doc, expected } of CASES) {
    test(`dialect: ${id}`, () => {
        // A filter must answer, never throw — assert.doesNotThrow would hide which case.
        const got = match(spec)(doc);
        assert.equal(got, expected);
    });
}
