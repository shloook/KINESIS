/// <reference types="node" />
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DownloadItem } from '@shared/types';
import { DownloadsView } from '@renderer/views/DownloadsView';

const SAMPLE_DOWNLOADS: DownloadItem[] = [
  {
    id: 'dl-1',
    filename: 'kinesis-report.pdf',
    url: 'https://www.docs.example.com/files/kinesis-report.pdf',
    savePath: '/tmp/kinesis-report.pdf',
    totalBytes: 2048,
    receivedBytes: 2048,
    state: 'completed',
    startedAt: 1700000000000,
    workspaceId: 'personal',
  },
  {
    id: 'dl-2',
    filename: 'bundle.tar.gz',
    url: 'https://releases.kinesis.dev/bundle.tar.gz',
    savePath: '/tmp/bundle.tar.gz',
    totalBytes: 1000,
    receivedBytes: 500,
    state: 'progressing',
    startedAt: 1700000100000,
    workspaceId: 'work',
  },
  {
    id: 'dl-3',
    filename: 'failed-archive.zip',
    url: 'https://cdn.example.net/failed-archive.zip',
    savePath: '',
    totalBytes: 4096,
    receivedBytes: 1024,
    state: 'interrupted',
    startedAt: 1700000200000,
    workspaceId: 'personal',
  },
  {
    id: 'dl-4',
    filename: 'canceled-image.png',
    url: 'https://images.example.org/canceled-image.png',
    savePath: '',
    totalBytes: 512,
    receivedBytes: 0,
    state: 'cancelled',
    startedAt: 1700000300000,
    workspaceId: 'research',
  },
];

test('DownloadsView: renders empty state cleanly with search/filter controls and no Clear All button', () => {
  const html = renderToStaticMarkup(<DownloadsView downloads={[]} />);
  assert.ok(html.includes('No downloads yet'));
  assert.ok(html.includes('Search downloads'));
  assert.ok(html.includes('Filter downloads by status'));
  assert.equal(html.includes('Clear All'), false);
});

test('DownloadsView: renders items, status badges, metadata, and item/bulk actions', () => {
  const html = renderToStaticMarkup(
    <DownloadsView
      downloads={SAMPLE_DOWNLOADS}
      onOpen={() => {}}
      onReveal={() => {}}
      onCancel={() => {}}
      onRetry={() => {}}
      onRemove={() => {}}
      onClearCompleted={() => {}}
      onClearAll={() => {}}
    />
  );
  assert.ok(html.includes('kinesis-report.pdf'));
  assert.ok(html.includes('docs.example.com'));
  assert.ok(html.includes('bundle.tar.gz'));
  assert.ok(html.includes('50%'));
  assert.ok(html.includes('Completed'));
  assert.ok(html.includes('In Progress'));
  assert.ok(html.includes('Failed'));
  assert.ok(html.includes('Canceled'));
  assert.ok(html.includes('Show in Folder'));
  assert.ok(html.includes('Cancel'));
  assert.ok(html.includes('Retry'));
  assert.ok(html.includes('Remove kinesis-report.pdf'));
  assert.ok(html.includes('Clear Finished'));
  assert.ok(html.includes('Clear All'));
});
