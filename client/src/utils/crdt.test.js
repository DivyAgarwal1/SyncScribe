import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { computeTextStats } from './textStats';
import { setPendingImport, consumePendingImport } from './importBuffer';

describe('Client Utilities & CRDT Convergence', () => {
  it('computes accurate word and character counts', () => {
    expect(computeTextStats('')).toEqual({ words: 0, chars: 0 });
    expect(computeTextStats('   \n  ')).toEqual({ words: 0, chars: 0 });
    expect(computeTextStats('Hello collaborative world')).toEqual({ words: 3, chars: 25 });
  });

  it('consumes pending import buffer exactly once', () => {
    setPendingImport({ type: 'txt', content: 'sample text' });
    expect(consumePendingImport()).toEqual({ type: 'txt', content: 'sample text' });
    expect(consumePendingImport()).toBeNull();
  });

  it('converges concurrent Yjs document edits without conflicts', () => {
    const docA = new Y.Doc();
    const docB = new Y.Doc();

    docA.getText('quill').insert(0, 'SyncScribe ');
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    // Concurrent edits while offline
    docA.getText('quill').insert(11, 'CRDT ');
    docB.getText('quill').insert(11, 'Editor');

    // Sync updates in both directions
    const updateA = Y.encodeStateAsUpdate(docA);
    const updateB = Y.encodeStateAsUpdate(docB);
    Y.applyUpdate(docB, updateA);
    Y.applyUpdate(docA, updateB);

    expect(docA.getText('quill').toString()).toBe(docB.getText('quill').toString());
    expect(docA.getText('quill').toString()).toContain('SyncScribe');
    expect(docA.getText('quill').toString()).toContain('CRDT');
    expect(docA.getText('quill').toString()).toContain('Editor');

    docA.destroy();
    docB.destroy();
  });
});
