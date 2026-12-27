import type { KinesisPlugin } from '@shared/plugin-sdk';
import { sessionSnapshotPlugin } from './session-snapshot';
import { readerFocusPlugin } from './reader-focus';
import { pageNavigationPlugin } from './page-navigation';

export const BUILTIN_SDK_PLUGINS: KinesisPlugin[] = [
  sessionSnapshotPlugin,
  readerFocusPlugin,
  pageNavigationPlugin,
];
