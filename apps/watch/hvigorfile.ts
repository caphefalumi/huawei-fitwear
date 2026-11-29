import { appTasks } from '@ohos/hvigor-ohos-plugin';
import { execSync } from 'child_process';
import { resolve } from 'path';

// SyncProto.js is not committed: write it from proto/ before anything compiles. Needs Bun on
// the PATH and `bun install` run once at the repository root.
execSync('bun run proto:sync', { cwd: resolve(__dirname, '../..'), stdio: 'inherit' });

export default {
  system: appTasks, /* Built-in plugin of Hvigor. It cannot be modified. */
  plugins: []       /* Custom plugin to extend the functionality of Hvigor. */
}