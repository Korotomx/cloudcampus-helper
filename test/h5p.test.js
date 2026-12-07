import test from 'node:test';
import assert from 'node:assert/strict';
import { extractH5PContent } from '../src/h5p.js';

test('extractH5PContent parses jsonContent strings, objects, and inline content', () => {
  const integration = {
    contents: {
      'cid-1': {
        jsonContent: JSON.stringify({ questions: [{ text: 'Hello' }] }),
        url: 'https://example.test/content/1',
        library: 'H5P.DragText 1.10',
        title: 'Vocabulary match',
      },
      'cid-2': { jsonContent: { pages: [] } },
      'cid-3': { content: { title: 'inline' } },
    },
  };

  const contents = extractH5PContent(integration);

  assert.equal(contents.length, 3);
  assert.deepEqual(contents[0].content, { questions: [{ text: 'Hello' }] });
  assert.equal(contents[0].id, 'cid-1');
  assert.equal(contents[0].url, 'https://example.test/content/1');
  assert.equal(contents[0].library, 'H5P.DragText 1.10');
  assert.equal(contents[0].title, 'Vocabulary match');
  assert.equal(contents[2].content.title, 'inline');
});
